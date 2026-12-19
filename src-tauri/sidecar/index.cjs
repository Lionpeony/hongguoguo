'use strict';
// Tauri sidecar 入口：在 Node 中加载现有 Electron 主进程（main.js），
// stdin 收 JSON 请求行，stdout 只发 JSON 协议行；其余输出一律改走 stderr 以免污染协议流。
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const readline = require('node:readline');
const { createShim } = require('./shim.cjs');

function resolveAppRoot() {
  const candidates = [
    process.env.HG_APP_ROOT,
    path.resolve(__dirname, '..'),
    path.resolve(__dirname, '..', '..'),
    path.resolve(__dirname, '..', '_up_'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'main.js'))) {
      return dir;
    }
  }
  return path.resolve(__dirname, '..', '..');
}

const ROOT = resolveAppRoot();
process.env.HG_TAURI_SIDECAR = '1';

const rawStdoutWrite = process.stdout.write.bind(process.stdout);
// console / 第三方库直接写 process.stdout 会破坏协议行，统一改道 stderr。
process.stdout.write = process.stderr.write.bind(process.stderr);

function writeLine(message) {
  let line;
  try { line = JSON.stringify(message); } catch (_) { return; }
  try { rawStdoutWrite(`${line}\n`); } catch (_) {}
}

const shim = createShim({ root: ROOT, writeLine });

// 拦截 require('electron')：main.js 与 src/ 无需任何改动。
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return shim.electron;
  return originalLoad.call(this, request, parent, isMain);
};

require(path.join(ROOT, 'main.js'));

process.on('uncaughtException', (error) => {
  process.stderr.write(`[sidecar] uncaughtException: ${error?.stack || error}\n`);
});
process.on('unhandledRejection', (reason) => {
  process.stderr.write(`[sidecar] unhandledRejection: ${reason?.stack || reason}\n`);
});

const MEDIA_CHANNELS = new Set([
  'prepare-online-play',
  'promote-online-play',
  'transcode-for-playback',
  'play-series',
  'play-account-favorite',
  'play-account-history',
  'get-series-episodes',
]);

function rewriteCustomMediaUrls(value, proxy, depth = 0) {
  if (!proxy || !proxy.port || !proxy.token || value == null || depth > 4) return value;
  if (typeof value === 'string') {
    if (value.startsWith('hongguo-stream://') || value.startsWith('hongguo-local://')) {
      return `http://127.0.0.1:${proxy.port}/stream?token=${proxy.token}&url=${encodeURIComponent(value)}`;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteCustomMediaUrls(item, proxy, depth + 1));
  }
  if (typeof value === 'object') {
    const out = { ...value };
    for (const key of Object.keys(out)) {
      const v = out[key];
      if (typeof v === 'string' && (v.startsWith('hongguo-stream://') || v.startsWith('hongguo-local://'))) {
        out[key] = rewriteCustomMediaUrls(v, proxy, depth + 1);
      } else if (v && typeof v === 'object') {
        out[key] = rewriteCustomMediaUrls(v, proxy, depth + 1);
      }
    }
    return out;
  }
  return value;
}

async function handleRequest(message) {
  const id = message?.id;
  const channel = message?.channel;
  if (!Number.isInteger(id) || typeof channel !== 'string') return;
  const args = Array.isArray(message.args) ? message.args : [];

  const win = await shim.waitForWindow(30000);
  if (!win) {
    writeLine({ id, ok: false, error: `SIDECAR_WINDOW_NOT_READY: ${channel}` });
    return;
  }

  const handler = shim.handlers.get(channel);
  if (typeof handler !== 'function') {
    // main.js 没有 ipcMain.on；未注册 handle 的通道只能是 ipcRenderer.send（如悬浮窗比例）。
    shim.dispatchSend(channel, args);
    writeLine({ id, ok: true, result: null });
    return;
  }

  try {
    const rawResult = await handler(shim.makeIpcEvent(), ...args);
    const result = MEDIA_CHANNELS.has(channel) ? rewriteCustomMediaUrls(rawResult, mediaProxy) : rawResult;
    writeLine({ id, ok: true, result: result === undefined ? null : result });
  } catch (error) {
    writeLine({ id, ok: false, error: String(error?.message || error) });
  }
}

let mediaProxy = null;

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const text = line.trim();
  if (!text) return;
  let message;
  try { message = JSON.parse(text); } catch (_) { return; }
  if (shim.resolveHostResponse(message)) return;
  if (typeof message.hotkey === 'string') {
    shim.dispatchHotkey(message.hotkey);
    return;
  }
  if (typeof message.hotkeyFailed === 'string') {
    shim.handleHotkeyFailed(message.hotkeyFailed);
    return;
  }
  handleRequest(message).catch((error) => {
    process.stderr.write(`[sidecar] handleRequest: ${error?.stack || error}\n`);
  });
});
rl.on('close', () => {
  // Rust 侧关闭 stdin（正常退出或主进程崩溃）即结束。
  mediaProxy?.close?.();
  process.exit(0);
});

shim.startMediaProxy()
  .then((proxy) => {
    mediaProxy = proxy;
    writeLine({ ready: true, mediaPort: proxy.port, mediaToken: proxy.token });
  })
  .catch((error) => {
    process.stderr.write(`[sidecar] media proxy failed: ${error?.stack || error}\n`);
    writeLine({ ready: true, mediaPort: 0, mediaToken: '' });
  });
