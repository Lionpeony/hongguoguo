'use strict';
// Tauri sidecar 入口：在 Node 中加载现有 Electron 主进程（main.js），
// stdin 收 JSON 请求行，stdout 只发 JSON 协议行；其余输出一律改走 stderr 以免污染协议流。
const path = require('node:path');
const Module = require('node:module');
const readline = require('node:readline');
const { createShim } = require('./shim.cjs');

const ROOT = path.resolve(__dirname, '..', '..');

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
    const result = await handler(shim.makeIpcEvent(), ...args);
    writeLine({ id, ok: true, result: result === undefined ? null : result });
  } catch (error) {
    writeLine({ id, ok: false, error: String(error?.message || error) });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const text = line.trim();
  if (!text) return;
  let message;
  try { message = JSON.parse(text); } catch (_) { return; }
  handleRequest(message).catch((error) => {
    process.stderr.write(`[sidecar] handleRequest: ${error?.stack || error}\n`);
  });
});
rl.on('close', () => {
  // Rust 侧关闭 stdin（正常退出或主进程崩溃）即结束。
  process.exit(0);
});

writeLine({ ready: true });
