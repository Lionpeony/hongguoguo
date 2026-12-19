'use strict';
// sidecar 自检：用隔离的 HG_USER_DATA 拉起 index.cjs，验证协议行往返（ready / get-app-info / get-settings）。
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const pkg = require(path.join(ROOT, 'package.json'));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-sidecar-selftest-'));
  const child = spawn(process.execPath, [path.join(__dirname, 'index.cjs')], {
    cwd: ROOT,
    env: { ...process.env, HG_USER_DATA: userData },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  const lines = [];
  let notify = null;
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += String(chunk);
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      lines.push(JSON.parse(line));
      if (notify) notify();
    }
  });

  function waitFor(predicate, label, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        notify = null;
        reject(new Error(`timeout waiting for ${label}\nstderr tail:\n${stderr.slice(-2000)}`));
      }, timeoutMs);
      const check = () => {
        const found = lines.find(predicate);
        if (found) { clearTimeout(timer); notify = null; resolve(found); return; }
        notify = check;
      };
      check();
    });
  }

  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);

  function httpGet(port, headers, reqPath = '/') {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: reqPath, method: 'GET', headers }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }));
      });
      req.on('error', reject);
      req.end();
    });
  }

  try {
    const readyMsg = await waitFor((m) => m.ready === true, 'ready');
    assert(Number.isInteger(readyMsg.mediaPort) && readyMsg.mediaPort > 0, `invalid mediaPort: ${readyMsg.mediaPort}`);
    assert(typeof readyMsg.mediaToken === 'string' && readyMsg.mediaToken.length >= 32, 'missing mediaToken');

    send({ id: 1, channel: 'get-app-info', args: [] });
    const info = await waitFor((m) => m.id === 1, 'get-app-info');
    assert(info.ok === true, `get-app-info failed: ${info.error}`);
    assert(info.result && info.result.version === pkg.version, `unexpected version: ${JSON.stringify(info.result)}`);

    send({ id: 2, channel: 'get-settings', args: [] });
    const settings = await waitFor((m) => m.id === 2, 'get-settings');
    assert(settings.ok === true, `get-settings failed: ${settings.error}`);
    assert(settings.result && typeof settings.result.name_format === 'string',
      `unexpected settings: ${JSON.stringify(settings.result).slice(0, 200)}`);

    const forbidden = await httpGet(readyMsg.mediaPort, { 'x-hg-target-url': 'hongguo-stream://play/nonexistent' });
    assert(forbidden.status === 403, `expected 403 without token, got ${forbidden.status}`);

    const streamMissing = await httpGet(readyMsg.mediaPort, {
      'x-hg-media-token': readyMsg.mediaToken,
      'x-hg-target-url': 'hongguo-stream://play/nonexistent',
    });
    assert(streamMissing.status === 404 && streamMissing.body === 'not ready',
      `unexpected stream status/body: ${streamMissing.status} ${streamMissing.body}`);

    // 查询参数直连模式（与 WebView2 <video> 真实调用一致）
    const queryMissing = await httpGet(
      readyMsg.mediaPort,
      {},
      `/stream?token=${encodeURIComponent(readyMsg.mediaToken)}&url=${encodeURIComponent('hongguo-stream://play/nonexistent')}`,
    );
    assert(queryMissing.status === 404 && queryMissing.body === 'not ready',
      `unexpected query stream status/body: ${queryMissing.status} ${queryMissing.body}`);

    const wrongToken = await httpGet(
      readyMsg.mediaPort,
      {},
      `/stream?token=invalid-token&url=${encodeURIComponent('hongguo-stream://play/nonexistent')}`,
    );
    assert(wrongToken.status === 403, `expected 403 with wrong query token, got ${wrongToken.status}`);

    // 核心 IPC 通道 smoke 校验（覆盖历史/片库/账号/下载/合并/片源健康）
    const smokeChannels = [
      'get-source-health',
      'get-watch-history',
      'get-series-list',
      'get-account-status',
      'get-download-tasks',
      'get-merge-tasks',
      'get-window-opacity',
      'get-boss-key-state',
    ];
    for (let i = 0; i < smokeChannels.length; i += 1) {
      const id = 10 + i;
      const channel = smokeChannels[i];
      send({ id, channel, args: [] });
      const res = await waitFor((m) => m.id === id, channel);
      assert(res.ok === true, `IPC ${channel} failed: ${res.error}`);
    }

    // 独立代理 Range 206 流式字节读取校验（模拟真实视频起播与 seek）
    {
      const { createShim } = require('./shim.cjs');
      const shimRange = createShim({ root: ROOT, writeLine: () => {} });
      const payload = Buffer.from('0123456789ABCDEF');
      shimRange.electron.protocol.handle('hongguo-local', (req) => {
        const range = req.headers.get('range');
        if (range === 'bytes=2-5') {
          return new Response(payload.subarray(2, 6), {
            status: 206,
            headers: {
              'Content-Type': 'video/mp4',
              'Content-Range': `bytes 2-5/${payload.length}`,
              'Content-Length': '4',
            },
          });
        }
        return new Response(payload, { status: 200, headers: { 'Content-Type': 'video/mp4' } });
      });
      const proxy = await shimRange.startMediaProxy();
      try {
        const r = await httpGet(
          proxy.port,
          { Range: 'bytes=2-5' },
          `/stream?token=${encodeURIComponent(proxy.token)}&url=${encodeURIComponent('hongguo-local://file/sample.mp4')}`,
        );
        assert(r.status === 206, `expected 206 Range response, got ${r.status}`);
        assert(r.body === '2345', `expected range body 2345, got ${r.body}`);
        assert(r.headers['accept-ranges'] === 'bytes', 'missing accept-ranges header');
        assert(r.headers['access-control-allow-origin'] === '*', 'missing CORS header');
      } finally {
        proxy.close();
      }
    }

    if (process.platform === 'win32') {
      const { createShim } = require('./shim.cjs');
      const shim = createShim({ root: ROOT, writeLine: () => {} });
      assert(shim.electron.safeStorage.isEncryptionAvailable() === true, 'expected dpapi available');
      assert(shim.electron.safeStorage.getSelectedStorageBackend() === 'dpapi', 'expected dpapi backend');
      const secret = 'hg-dpapi-test-密码-123';
      const cipher = shim.electron.safeStorage.encryptString(secret);
      assert(Buffer.isBuffer(cipher) && cipher.length > 0 && cipher.toString('utf8') !== secret, 'invalid cipher');
      assert(shim.electron.safeStorage.decryptString(cipher) === secret, 'dpapi decrypt mismatch');

      // 通知与全局快捷键协议断言
      assert(shim.electron.Notification.isSupported() === true, 'expected Notification supported on win32');
      const emitted = [];
      const shim2 = createShim({ root: ROOT, writeLine: (msg) => emitted.push(msg) });
      let hit = 0;
      assert(shim2.electron.globalShortcut.register('Control+Shift+H', () => { hit += 1; }) === true, 'hotkey register failed');
      assert(shim2.electron.globalShortcut.isRegistered('Control+Shift+H') === true, 'hotkey should be registered');
      shim2.dispatchHotkey('Control+Shift+H');
      assert(hit === 1, `expected hotkey hit=1, got ${hit}`);
      shim2.handleHotkeyFailed('Control+Shift+H');
      assert(shim2.electron.globalShortcut.isRegistered('Control+Shift+H') === false, 'hotkey failed should clear map');
      assert(emitted.some((m) => m.winop === 'registerHotkey' && m.data === 'Control+Shift+H'), 'missing registerHotkey winop');

      // 多窗口 / 悬浮窗 label 映射与隐藏窗口不误创建断言
      const w1 = new shim2.electron.BrowserWindow({ width: 1200, height: 800 });
      const w2 = new shim2.electron.BrowserWindow({ width: 480, height: 270, alwaysOnTop: true, show: true });
      const w3 = new shim2.electron.BrowserWindow({ width: 800, height: 600, show: false });
      assert(w1._id === 'main' && w2._id === 'win-1' && w3._id === 'win-2',
        `unexpected window ids: ${w1._id}, ${w2._id}, ${w3._id}`);
      assert(emitted.some((m) => m.winop === 'createWindow' && m.window === 'win-1'), 'missing createWindow winop');
      assert(!emitted.some((m) => m.winop === 'createWindow' && m.window === 'win-2'), 'hidden window should not emit createWindow');
      w2.setOpacity(0.8);
      assert(emitted.some((m) => m.winop === 'setOpacity' && m.window === 'win-1' && m.data === 0.8), 'missing win-1 setOpacity');
    }

    console.log('PASS sidecar selftest');
  } catch (error) {
    console.error(`FAIL sidecar selftest: ${error.message}`);
    process.exitCode = 1;
  } finally {
    child.kill();
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((error) => {
  console.error(`FAIL sidecar selftest: ${error.stack || error}`);
  process.exitCode = 1;
});
