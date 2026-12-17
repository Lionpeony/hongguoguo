'use strict';
// Electron 启动冒烟：真实启动应用，确认窗口、preload 桥与 React 根节点都可用。
// 需要图形会话，默认不进入 npm test；用 npm run smoke:electron 手动或发布前运行。
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const electron = require('electron');
const port = 9300 + (process.pid % 500);
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-smoke-'));
const logs = [];
let child;

function cleanup() {
  if (child && child.pid) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
}

function fail(message) {
  console.error(`Electron 冒烟失败：${message}`);
  if (logs.length) console.error(logs.slice(-15).join('\n'));
  cleanup();
  process.exit(1);
}

function listTargets() {
  return new Promise(resolve => {
    const request = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 1000 }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => {
        try { resolve(JSON.parse(body)); } catch { resolve(null); }
      });
    });
    request.on('timeout', () => { request.destroy(); resolve(null); });
    request.on('error', () => resolve(null));
  });
}

async function waitForPage(timeoutMs = 40000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const targets = await listTargets();
    const page = Array.isArray(targets) && targets.find(target => target.type === 'page' && target.webSocketDebuggerUrl);
    if (page) return page;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return null;
}

function evaluate(page, expression) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    const timer = setTimeout(() => { try { socket.close(); } catch (_) {} reject(new Error('CDP 评估超时')); }, 10000);
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    });
    socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.id !== 1) return;
      clearTimeout(timer);
      try { socket.close(); } catch (_) {}
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result?.result?.value);
    });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP 连接失败')); });
  });
}

async function main() {
  const args = ['.', `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${port}`, '--disable-gpu'];
  if (process.platform === 'linux') args.push('--no-sandbox');
  child = spawn(electron, args, { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', chunk => logs.push(String(chunk).trim()));
  child.stderr.on('data', chunk => logs.push(String(chunk).trim()));
  child.on('exit', code => { if (code && code !== 0) fail(`应用提前退出（code=${code}）`); });

  const page = await waitForPage();
  if (!page) fail('40 秒内没有可调试窗口');

  await new Promise(resolve => setTimeout(resolve, 1500));
  const result = await evaluate(page, `JSON.stringify({
    api: typeof window.electronAPI,
    root: document.querySelector('#root')?.childElementCount || 0,
    errorBoundary: document.querySelector('.error-boundary')?.innerText || '',
    title: document.title
  })`);
  const state = JSON.parse(result || '{}');
  if (state.api !== 'object') fail(`preload 桥不可用：${result}`);
  if (!state.root) fail(`React 根节点为空：${result}`);
  if (state.errorBoundary) fail(`界面触发 ErrorBoundary：${state.errorBoundary}`);
  console.log(`Electron 冒烟通过：title=${state.title} rootChildren=${state.root} api=${state.api}`);
  cleanup();
  process.exit(0);
}

process.on('SIGINT', () => { cleanup(); process.exit(130); });
process.on('SIGTERM', () => { cleanup(); process.exit(143); });

main().catch(error => fail(error.message));
