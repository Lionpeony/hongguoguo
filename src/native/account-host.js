'use strict';

/**
 * Node bridge for the vendored private account host.
 *
 * The host is the same packaged `hongguo-sdk-playback` executable, started with
 * `--account-host`. It reads one init line and then one JSON request per line,
 * replying in order with `{ok,value}` or `{ok,error}`. It never puts cookies or
 * tokens on the pipe.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_LINE = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT = 30000;
const REQUEST_ACTIONS = new Set([
  'status', 'qr_start', 'qr_poll', 'qr_commit', 'qr_cancel', 'logout',
  'social', 'comment_delete', 'comment_delete_status',
]);

function failure(message, code = 'ACCOUNT_HOST_FAILED') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function executableName() {
  return process.platform === 'win32' ? 'hongguo-sdk-playback.exe' : 'hongguo-sdk-playback';
}

/** Locate the account host without assuming a packaged build is present. */
function resolveCommand(app, options = {}) {
  if (process.platform !== 'win32') {
    return { error: failure('当前平台暂不支持红果账号发布', 'ACCOUNT_HOST_UNSUPPORTED'), unsupported: true };
  }
  const override = String(process.env.HONGGUO_ACCOUNT_HOST || '').trim();
  if (override) {
    if (override.toLowerCase().endsWith('.py')) {
      return { command: options.python || 'py', args: ['-3', override] };
    }
    return { command: override, args: ['--account-host'] };
  }
  if (options.executable) {
    try {
      if (fs.statSync(options.executable).isFile()) return { command: options.executable, args: ['--account-host'] };
    } catch {}
  }
  if (app) {
    try {
      const executable = require('./sdk-playback').executablePath(app);
      if (executable && fs.statSync(executable).isFile()) return { command: executable, args: ['--account-host'] };
    } catch {}
  }
  const root = path.resolve(__dirname, '..', '..');
  const source = path.join(root, 'scripts', 'sdk-playback', 'vendor', 'phone_account', 'phone_account_host.py');
  const candidates = [
    path.join(root, 'build', 'account-host-venv', 'Scripts', 'python.exe'),
    options.python,
    process.platform === 'win32' ? 'py' : '',
  ].filter(Boolean);
  for (const python of candidates) {
    try {
      if (python !== 'py' && !fs.statSync(python).isFile()) continue;
      if (!fs.statSync(source).isFile()) break;
      const args = path.basename(python).toLowerCase() === 'py' ? ['-3', source] : [source];
      return { command: python, args };
    } catch {}
  }
  return { error: failure('账号运行组件尚未构建，请先运行 npm run setup:sdk:win', 'ACCOUNT_HOST_UNAVAILABLE') };
}

function validRequest(action, payload = {}) {
  if (!REQUEST_ACTIONS.has(action)) throw failure('不支持的账号操作', 'ACCOUNT_HOST_INVALID');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw failure('账号请求无效', 'ACCOUNT_HOST_INVALID');
  return { ...payload, action };
}

class AccountHost {
  constructor(options = {}) {
    this.app = options.app || null;
    this.devicePath = options.devicePath || '';
    this.python = options.python;
    this.spawn = options.spawn || spawn;
    this.timeout = Number.isFinite(options.timeout) ? options.timeout : DEFAULT_TIMEOUT;
    this.child = null;
    this.ready = false;
    this.buffer = '';
    this.stderr = '';
    this.pending = null;
    this.chain = Promise.resolve();
    this.closed = false;
  }

  async ensureStarted() {
    if (this.ready) return;
    if (this.closed) throw failure('账号宿主已关闭', 'ACCOUNT_HOST_CLOSED');
    const spec = resolveCommand(this.app, { python: this.python });
    if (spec.error) throw spec.error;
    const child = this.spawn(spec.command, spec.args, {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    this.ready = true;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => this.receive(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      this.stderr = (this.stderr + chunk).slice(-4096);
    });
    const stop = () => {
      this.ready = false;
      this.child = null;
      this.buffer = '';
      this.failPending(failure('账号宿主已退出，请重新打开账号页', 'ACCOUNT_HOST_EXITED'));
    };
    child.on('error', () => stop());
    child.on('exit', () => stop());
    try {
      child.stdin.write(`${JSON.stringify({ devicePath: this.devicePath })}\n`);
    } catch {
      stop();
      throw failure('账号宿主启动失败', 'ACCOUNT_HOST_EXITED');
    }
  }

  receive(chunk) {
    this.buffer += chunk;
    if (this.buffer.length > MAX_LINE * 2) {
      this.buffer = '';
      this.failPending(failure('账号宿主响应过大', 'ACCOUNT_HOST_INVALID_RESPONSE'));
      return;
    }
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 1);
      if (!line.trim()) continue;
      let reply;
      try { reply = JSON.parse(line); }
      catch {
        this.failPending(failure('账号宿主返回了无效响应', 'ACCOUNT_HOST_INVALID_RESPONSE'));
        continue;
      }
      this.settle(reply);
    }
  }

  settle(reply) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
    if (reply && reply.ok === true) pending.resolve(reply.value);
    else pending.reject(failure(String(reply?.error || '账号操作未完成'), 'ACCOUNT_HOST_REJECTED'));
  }

  failPending(error) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
    pending.reject(error);
  }

  restart() {
    if (this.child) {
      try { this.child.stdin.end(); } catch {}
      try { this.child.kill(); } catch {}
    }
    this.child = null;
    this.ready = false;
    this.buffer = '';
  }

  request(action, payload = {}, options = {}) {
    const run = async () => {
      await this.ensureStarted();
      const body = validRequest(action, payload);
      if (this.pending) throw failure('账号宿主正忙', 'ACCOUNT_HOST_BUSY');
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (this.pending && this.pending.timer === timer) {
            this.pending = null;
            // A late reply would be delivered to the next request; restart the
            // worker so responses can never be misaligned.
            this.restart();
            reject(failure('账号操作超时，请稍后重试', 'ACCOUNT_HOST_TIMEOUT'));
          }
        }, Number.isFinite(options.timeout) ? options.timeout : this.timeout);
        this.pending = { resolve, reject, timer };
        try {
          this.child.stdin.write(`${JSON.stringify({ ...body, requestId: body.requestId || randomUUID() })}\n`);
        } catch {
          clearTimeout(timer);
          this.pending = null;
          reject(failure('账号宿主不可用', 'ACCOUNT_HOST_EXITED'));
        }
      });
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => {});
    return next;
  }

  status() { return this.request('status', {}, { timeout: 15000 }); }
  qrStart() { return this.request('qr_start', {}, { timeout: 20000 }); }
  qrPoll(sessionId) { return this.request('qr_poll', { sessionId: String(sessionId || '') }, { timeout: 20000 }); }
  qrCommit(sessionId) { return this.request('qr_commit', { sessionId: String(sessionId || '') }, { timeout: 30000 }); }
  qrCancel(sessionId) { return this.request('qr_cancel', { sessionId: String(sessionId || '') }, { timeout: 15000 }); }
  sendCode(phone) { return this.request('send', { phone: String(phone || '') }, { timeout: 30000 }); }
  login(phone, code) { return this.request('login', { phone: String(phone || ''), code: String(code || '') }, { timeout: 30000 }); }
  continueVerification() { return this.request('continue', {}, { timeout: 30000 }); }
  logout() { return this.request('logout', {}, { timeout: 20000 }); }
  publish(payload) { return this.request('social', payload, { timeout: 30000 }); }
  deleteComment(payload) { return this.request('comment_delete', payload, { timeout: 30000 }); }
  deleteStatus(payload) { return this.request('comment_delete_status', payload, { timeout: 15000 }); }

  dispose() {
    this.closed = true;
    this.failPending(failure('账号宿主已关闭', 'ACCOUNT_HOST_CLOSED'));
    if (!this.child) return;
    try { this.child.stdin.end(); } catch {}
    try { this.child.kill(); } catch {}
    this.child = null;
    this.ready = false;
  }
}

module.exports = { AccountHost, resolveCommand, validRequest };
