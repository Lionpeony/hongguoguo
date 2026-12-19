'use strict';
// sidecar 自检：用隔离的 HG_USER_DATA 拉起 index.cjs，验证协议行往返（ready / get-app-info / get-settings）。
const { spawn } = require('node:child_process');
const fs = require('node:fs');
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

  try {
    await waitFor((m) => m.ready === true, 'ready');

    send({ id: 1, channel: 'get-app-info', args: [] });
    const info = await waitFor((m) => m.id === 1, 'get-app-info');
    assert(info.ok === true, `get-app-info failed: ${info.error}`);
    assert(info.result && info.result.version === pkg.version, `unexpected version: ${JSON.stringify(info.result)}`);

    send({ id: 2, channel: 'get-settings', args: [] });
    const settings = await waitFor((m) => m.id === 2, 'get-settings');
    assert(settings.ok === true, `get-settings failed: ${settings.error}`);
    assert(settings.result && typeof settings.result.name_format === 'string',
      `unexpected settings: ${JSON.stringify(settings.result).slice(0, 200)}`);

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
