'use strict';
// Electron API 兼容层：让现有 Electron 主进程（main.js）在 Tauri sidecar 里原样运行。
// 只实现 main.js 与 src/ 实际用到的接口；真实窗口控件由 Rust 侧按 winop 消息执行。
const { EventEmitter } = require('node:events');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { spawn, execFileSync } = require('node:child_process');

function parseDisplaySize() {
  const match = /^(\d+)x(\d+)$/.exec(process.env.HG_DISPLAY_SIZE || '');
  return { width: match ? Number(match[1]) : 1920, height: match ? Number(match[2]) : 1080 };
}

function launchDetached(program, args) {
  try {
    const child = spawn(program, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return '';
  } catch (error) {
    return String(error?.message || error);
  }
}

function createShim({ writeLine, root }) {
  const pkg = require(path.join(root, 'package.json'));
  const handlers = new Map();
  const windows = new Set();
  let primary = null;
  let nextWindowId = 1;

  const pathTable = (() => {
    const home = os.homedir();
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const userData = process.env.HG_USER_DATA || path.join(appData, pkg.name);
    return {
      home, appData, userData, sessionData: userData, temp: os.tmpdir(),
      downloads: path.join(home, 'Downloads'), documents: path.join(home, 'Documents'),
      pictures: path.join(home, 'Pictures'), videos: path.join(home, 'Videos'),
      music: path.join(home, 'Music'), desktop: path.join(home, 'Desktop'),
      logs: path.join(userData, 'logs'), cache: path.join(userData, 'Cache'),
      exe: process.execPath, module: root,
    };
  })();

  // ===== app =====
  const app = new EventEmitter();
  let appName = '红果短剧';
  let ready = false;
  let markReady;
  const readyPromise = new Promise(resolve => { markReady = resolve; });
  setImmediate(() => {
    ready = true;
    markReady();
    app.emit('ready');
  });
  Object.assign(app, {
    isPackaged: false,
    getName: () => appName,
    setName: (value) => { appName = String(value || appName); },
    getVersion: () => pkg.version,
    getLocale: () => 'zh-CN',
    getSystemLocale: () => 'zh-CN',
    getPreferredSystemLanguages: () => ['zh-CN'],
    getAppPath: () => root,
    getPath: (key) => pathTable[key] || pathTable.userData,
    setPath: (key, value) => { pathTable[key] = String(value); },
    commandLine: { hasSwitch: () => false, appendSwitch: () => {}, getSwitchValue: () => '' },
    requestSingleInstanceLock: () => true,
    releaseSingleInstanceLock: () => {},
    whenReady: () => readyPromise,
    isReady: () => ready,
    quit() {
      const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      app.emit('before-quit', event);
      if (event.defaultPrevented) return;
      app.emit('will-quit', event);
      process.exit(0);
    },
    exit: (code) => process.exit(code || 0),
    setAboutPanelOptions: () => {},
    dock: { setBadge: () => {}, show: () => {}, hide: () => {}, isVisible: () => true },
  });

  // ===== ipcMain =====
  const ipcMain = {
    handle(channel, handler) { if (typeof handler === 'function') handlers.set(channel, handler); },
    handleOnce(channel, handler) { if (typeof handler === 'function') handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); },
    on() {}, once() {}, removeListener() {}, removeAllListeners() {},
  };

  // ===== session =====
  function createSession(name) {
    return {
      name,
      setProxy: () => Promise.resolve(),
      resolveProxy: () => Promise.resolve('DIRECT'),
      setUserAgent: () => {},
      closeAllConnections: () => Promise.resolve(),
      clearCache: () => Promise.resolve(),
      clearStorageData: () => Promise.resolve(),
      getCacheSize: () => Promise.resolve(0),
      setPermissionRequestHandler: () => {},
      setPermissionCheckHandler: () => {},
      cookies: { get: async () => [], set: async () => {}, remove: async () => {} },
      webRequest: {
        onBeforeRequest: () => {}, onBeforeSendHeaders: () => {},
        onHeadersReceived: () => {}, onCompleted: () => {}, onErrorOccurred: () => {},
      },
      // 账号登录的 HTTP 请求走 session.fetch，交给 Node 全局 fetch。
      fetch: (url, options) => globalThis.fetch(url, options),
    };
  }
  const defaultSession = createSession('default');
  const partitionSessions = new Map();
  const session = {
    defaultSession,
    fromPartition(name) {
      if (!partitionSessions.has(name)) partitionSessions.set(name, createSession(name));
      return partitionSessions.get(name);
    },
  };

  // ===== protocol =====
  const protocolHandlers = new Map();
  const protocol = {
    registerSchemesAsPrivileged: () => {},
    handle(scheme, handler) { protocolHandlers.set(scheme, handler); },
    unhandle(scheme) { protocolHandlers.delete(scheme); },
  };

  // ===== webContents =====
  class ShimWebContents extends EventEmitter {
    constructor(win) {
      super();
      this._win = win;
      this._destroyed = false;
      this._url = 'about:blank';
      this._zoomFactor = 1;
      this._audioMuted = false;
      this._openHandler = null;
      this.mainFrame = { url: 'about:blank' };
      this.session = defaultSession;
    }
    getURL() { return this._url; }
    isDestroyed() { return this._destroyed; }
    send(channel, ...args) {
      if (this._destroyed) return;
      const msg = { event: channel, payload: args[0] };
      if (this._win && this._win !== primary) msg.window = this._win._id;
      writeLine(msg);
    }
    setWindowOpenHandler(handler) { this._openHandler = typeof handler === 'function' ? handler : null; }
    openHandler(info) { return this._openHandler ? this._openHandler(info) : { action: 'allow' }; }
    setZoomFactor(factor) { this._zoomFactor = Number(factor) || 1; }
    getZoomFactor() { return this._zoomFactor; }
    setAudioMuted(muted) { this._audioMuted = !!muted; }
    isAudioMuted() { return this._audioMuted; }
    setVisualZoomLevelLimits() { return Promise.resolve(); }
    // shortcut: sidecar 无法操作用户可见页面；签名搜索的 executeJavaScript 备用路径暂不可用。
    executeJavaScript() { return Promise.resolve(undefined); }
    focus() {}
    blur() {}
    reload() {}
    openDevTools() {}
    closeDevTools() {}
    sendInputEvent() {}
    loadURL(url) { this._url = String(url); this.mainFrame.url = this._url; return Promise.resolve(); }
    destroy() { this._destroyed = true; }
  }

  function makeContentView(win) {
    return {
      addChildView() {}, removeChildView() {}, on() {},
      getBounds: () => win.getBounds(),
      setBounds() {},
    };
  }

  // ===== BrowserWindow =====
  class BrowserWindow extends EventEmitter {
    constructor(options = {}) {
      super();
      this.options = options || {};
      this._destroyed = false;
      this._maximized = false;
      this._minimized = false;
      this._fullScreen = false;
      this._visible = true;
      this._focused = true;
      this._alwaysOnTop = false;
      this._opacity = 1;
      this._ignoreMouse = false;
      this._minSize = [Number(this.options.minWidth) || 0, Number(this.options.minHeight) || 0];
      this._bounds = {
        x: 0, y: 0,
        width: Math.round(Number(this.options.width) || 1600),
        height: Math.round(Number(this.options.height) || 900),
      };
      this.webContents = new ShimWebContents(this);
      this.contentView = makeContentView(this);
      windows.add(this);
      if (!primary) {
        primary = this;
        this._id = 'main';
      } else {
        this._id = `win-${nextWindowId++}`;
        this._visible = this.options.show !== false;
        if (this._visible) {
          writeLine({
            winop: 'createWindow',
            window: this._id,
            data: {
              title: String(this.options.title || '红果短剧'),
              width: this._bounds.width,
              height: this._bounds.height,
              x: Number.isFinite(Number(this.options.x)) ? Math.round(Number(this.options.x)) : null,
              y: Number.isFinite(Number(this.options.y)) ? Math.round(Number(this.options.y)) : null,
              alwaysOnTop: !!this.options.alwaysOnTop,
              resizable: this.options.resizable !== false,
              decorations: this.options.frame !== false,
              visible: true,
            },
          });
        }
      }
      app.emit('web-contents-created', {}, this.webContents);
    }
    static getAllWindows() { return [...windows]; }
    static getFocusedWindow() { return primary; }
    static fromWebContents(contents) { return [...windows].find(win => win.webContents === contents) || null; }
    _winop(op, data) {
      writeLine({ window: this._id || 'main', winop: op, data: data === undefined ? null : data });
    }
    isDestroyed() { return this._destroyed; }
    isMaximized() { return this._maximized; }
    isMinimized() { return this._minimized; }
    isFullScreen() { return this._fullScreen; }
    isFocused() { return this._focused && !this._destroyed; }
    isVisible() { return this._visible && !this._destroyed; }
    isAlwaysOnTop() { return this._alwaysOnTop; }
    isVisibleOnAllWorkspaces() { return false; }
    isMovable() { return true; }
    isResizable() { return true; }
    getBounds() { return { ...this._bounds }; }
    getNormalBounds() { return { ...this._bounds }; }
    getContentBounds() { return { ...this._bounds }; }
    getPosition() { return [this._bounds.x, this._bounds.y]; }
    getSize() { return [this._bounds.width, this._bounds.height]; }
    getMinimumSize() { return [...this._minSize]; }
    setBounds(bounds = {}) {
      const pick = (value, fallback) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : fallback);
      this._bounds = {
        x: pick(bounds.x, this._bounds.x), y: pick(bounds.y, this._bounds.y),
        width: Math.max(1, pick(bounds.width, this._bounds.width)),
        height: Math.max(1, pick(bounds.height, this._bounds.height)),
      };
      this._winop('setBounds', { ...this._bounds });
    }
    setPosition(x, y) { this.setBounds({ x, y }); }
    setSize(width, height) { this.setBounds({ width, height }); }
    setMinimumSize(width, height) { this._minSize = [Number(width) || 0, Number(height) || 0]; }
    setMaximumSize() {}
    setAspectRatio() {}
    setMenuBarVisibility() {}
    setTitleBarOverlay() {}
    setMenu() {}
    setResizable() {}
    setFullScreenable() {}
    setVisibleOnAllWorkspaces() {}
    setContentProtection() {}
    setBackgroundColor() {}
    setSkipTaskbar() {}
    setAlwaysOnTop(flag) { this._alwaysOnTop = !!flag; this._winop('setAlwaysOnTop', this._alwaysOnTop); }
    setOpacity(value) { this._opacity = Number(value); this._winop('setOpacity', this._opacity); }
    getOpacity() { return this._opacity; }
    setIgnoreMouseEvents(ignore) { this._ignoreMouse = !!ignore; this._winop('setIgnoreMouseEvents', this._ignoreMouse); }
    setTitle(title) { this._winop('setTitle', String(title)); }
    maximize() { this._maximized = true; this._minimized = false; this._winop('maximize'); }
    unmaximize() { this._maximized = false; this._winop('unmaximize'); }
    minimize() { this._minimized = true; this._winop('minimize'); }
    restore() { this._minimized = false; this._maximized = false; this._winop('restore'); }
    setFullScreen(flag) { this._fullScreen = !!flag; this._winop('setFullScreen', this._fullScreen); }
    show() { this._visible = true; this._winop('show'); }
    hide() { this._visible = false; this._winop('hide'); }
    focus() { this._focused = true; this._winop('focus'); }
    blur() { this._focused = false; }
    center() {}
    loadURL(url) { this.webContents.loadURL(url); return Promise.resolve(); }
    loadFile(file) { return this.loadURL(new URL(`file:///${String(file).replace(/\\/g, '/')}`).href); }
    close() {
      if (this._destroyed) return;
      const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      this.emit('close', event);
      if (event.defaultPrevented) return;
      this.destroy();
    }
    destroy() {
      if (this._destroyed) return;
      this._destroyed = true;
      this.webContents.destroy();
      windows.delete(this);
      this.emit('closed');
      this._winop('close');
    }
  }

  class BaseWindow extends BrowserWindow {}
  class View {
    constructor() { this._bounds = { x: 0, y: 0, width: 0, height: 0 }; }
    getBounds() { return { ...this._bounds }; }
    setBounds(bounds = {}) { this._bounds = { ...this._bounds, ...bounds }; }
    addChildView() {}
    removeChildView() {}
    on() {}
  }
  class WebContentsView extends View {
    constructor() { super(); this.webContents = new ShimWebContents(null); }
  }

  // ===== screen =====
  const displaySize = parseDisplaySize();
  const workHeight = Math.max(640, displaySize.height - 48);
  const primaryDisplay = {
    id: 1,
    bounds: { x: 0, y: 0, width: displaySize.width, height: displaySize.height },
    workArea: { x: 0, y: 0, width: displaySize.width, height: workHeight },
    workAreaSize: { width: displaySize.width, height: workHeight },
    size: { width: displaySize.width, height: displaySize.height },
    scaleFactor: 1,
    rotation: 0,
    internal: true,
  };
  const screen = Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => primaryDisplay,
    getAllDisplays: () => [primaryDisplay],
    getDisplayNearestPoint: () => primaryDisplay,
    getDisplayMatching: () => primaryDisplay,
    getCursorScreenPoint: () => ({
      x: Math.round(displaySize.width / 2), y: Math.round(displaySize.height / 2),
    }),
  });

  // ===== host 反向请求（dialog 等） =====
  let nextHostReqId = 1;
  const pendingHost = new Map();
  function callHost(op, data, timeoutMs = 120000) {
    return new Promise((resolve) => {
      const hostReqId = nextHostReqId++;
      const timer = setTimeout(() => {
        pendingHost.delete(hostReqId);
        resolve(null);
      }, timeoutMs);
      pendingHost.set(hostReqId, { resolve, timer });
      writeLine({ hostReqId, op, data: data || {} });
    });
  }
  function resolveHostResponse(message) {
    const id = message?.hostResId;
    if (!Number.isInteger(id)) return false;
    const entry = pendingHost.get(id);
    if (!entry) return true;
    pendingHost.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(message.ok ? message.result : null);
    return true;
  }
  const normalizeDialogArgs = (winOrOpts, maybeOpts) => (
    maybeOpts && typeof maybeOpts === 'object'
      ? maybeOpts
      : (winOrOpts && typeof winOrOpts === 'object' && !winOrOpts.webContents ? winOrOpts : {})
  );

  // ===== dialog / shell =====
  const dialog = {
    async showOpenDialog(winOrOpts, maybeOpts) {
      const opts = normalizeDialogArgs(winOrOpts, maybeOpts);
      const res = await callHost('dialog:open', opts);
      if (res && typeof res === 'object' && Array.isArray(res.filePaths)) return res;
      return { canceled: true, filePaths: [] };
    },
    async showSaveDialog(winOrOpts, maybeOpts) {
      const opts = normalizeDialogArgs(winOrOpts, maybeOpts);
      const res = await callHost('dialog:save', opts);
      if (res && typeof res === 'object' && 'canceled' in res) return res;
      return { canceled: true, filePath: undefined };
    },
    async showMessageBox(winOrOpts, maybeOpts) {
      const opts = normalizeDialogArgs(winOrOpts, maybeOpts);
      const res = await callHost('dialog:message', opts);
      if (res && typeof res === 'object' && typeof res.response === 'number') return res;
      return { response: 0, checkboxChecked: false };
    },
    showErrorBox(title, content) { console.error(`[dialog] ${title}: ${content}`); },
  };
  const shell = {
    async openPath(target) {
      if (typeof target !== 'string' || !target) return '路径无效';
      let stat;
      try { stat = fs.statSync(target); } catch (_) { return '路径不存在'; }
      if (process.platform === 'win32') {
        if (stat.isDirectory()) return launchDetached('explorer.exe', [target]);
        return launchDetached('rundll32.exe', ['url.dll,FileProtocolHandler', target]);
      }
      if (process.platform === 'darwin') return launchDetached('open', [target]);
      if (process.platform === 'linux') return launchDetached('xdg-open', [target]);
      return '当前平台不支持';
    },
    showItemInFolder(target) {
      if (typeof target !== 'string' || !target || !fs.existsSync(target)) return;
      if (process.platform === 'win32') launchDetached('explorer.exe', ['/select,', target]);
      else if (process.platform === 'darwin') launchDetached('open', ['-R', target]);
      else if (process.platform === 'linux') launchDetached('xdg-open', [path.dirname(target)]);
    },
    async openExternal(url) {
      let parsed;
      try { parsed = new URL(String(url)); } catch (_) { return '链接无效'; }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '仅支持打开 http/https 链接';
      if (process.platform === 'win32') return launchDetached('rundll32.exe', ['url.dll,FileProtocolHandler', parsed.href]);
      if (process.platform === 'darwin') return launchDetached('open', [parsed.href]);
      if (process.platform === 'linux') return launchDetached('xdg-open', [parsed.href]);
      return '当前平台不支持';
    },
  };

  // ===== 托盘 / 菜单 / 通知 =====
  class Tray extends EventEmitter {
    constructor(image) { super(); this.image = image; this._destroyed = false; }
    setToolTip() {}
    setContextMenu(menu) { this.menu = menu; }
    setImage(image) { this.image = image; }
    setTitle() {}
    popUpContextMenu() {}
    destroy() { this._destroyed = true; }
    isDestroyed() { return this._destroyed; }
  }
  const Menu = {
    buildFromTemplate(template) { return { template, items: [] }; },
    setApplicationMenu() {},
    getApplicationMenu: () => null,
    popup() {},
  };
  class Notification extends EventEmitter {
    static isSupported() { return process.platform === 'win32'; }
    constructor(options = {}) {
      super();
      this.title = String(options.title || '红果短剧');
      this.body = String(options.body || '');
    }
    show() {
      if (process.platform !== 'win32') return;
      callHost('notify:show', { title: this.title, body: this.body })
        .then(() => { this.emit('show'); })
        .catch(() => {});
    }
    close() { this.emit('close'); }
  }

  // ===== 杂项 =====
  function makeImage(source = {}) {
    const exists = source.path ? fs.existsSync(source.path) : source.present === true;
    return {
      isEmpty: () => !exists,
      resize: (size) => makeImage({ ...source, size }),
      setTemplateImage() {},
      isTemplateImage: () => false,
      getSize: () => ({ width: source.size?.width || 32, height: source.size?.height || 32 }),
      toPNG: () => Buffer.alloc(0),
    };
  }
  const nativeImage = {
    createEmpty: () => makeImage({}),
    createFromPath: (target) => makeImage({ path: target }),
    createFromBuffer: () => makeImage({ present: true }),
    createFromDataURL: () => makeImage({ present: true }),
  };
  const registeredShortcuts = new Map();
  function isValidAccelerator(acc) {
    return typeof acc === 'string' && acc.trim().length > 0 && acc.length <= 80;
  }
  const globalShortcut = {
    register(accelerator, callback) {
      if (process.platform !== 'win32' || !isValidAccelerator(accelerator) || typeof callback !== 'function') {
        return false;
      }
      const key = accelerator.trim();
      registeredShortcuts.set(key, callback);
      writeLine({ winop: 'registerHotkey', window: 'main', data: key });
      return true;
    },
    registerIsolated(accelerator, callback) {
      return globalShortcut.register(accelerator, callback);
    },
    isRegistered(accelerator) {
      return registeredShortcuts.has(String(accelerator || '').trim());
    },
    unregister(accelerator) {
      const key = String(accelerator || '').trim();
      if (!key) return;
      registeredShortcuts.delete(key);
      writeLine({ winop: 'unregisterHotkey', window: 'main', data: key });
    },
    unregisterAll() {
      registeredShortcuts.clear();
      writeLine({ winop: 'unregisterAllHotkeys', window: 'main', data: null });
    },
  };
  function dispatchHotkey(accelerator) {
    const cb = registeredShortcuts.get(String(accelerator || '').trim());
    if (typeof cb === 'function') {
      try { cb(); } catch (error) {
        process.stderr.write(`[sidecar] hotkey callback error: ${error?.stack || error}\n`);
      }
    }
  }
  function handleHotkeyFailed(accelerator) {
    const key = String(accelerator || '').trim();
    registeredShortcuts.delete(key);
  }
  let blockerId = 0;
  const activeBlockers = new Set();
  const powerSaveBlocker = {
    start: () => { const id = ++blockerId; activeBlockers.add(id); return id; },
    stop: (id) => { activeBlockers.delete(id); },
    isStarted: (id) => activeBlockers.has(id),
  };
  // Windows 端通过 DPAPI (ProtectedData) 同步加解密，数据经 stdin/stdout 传 Base64，不经过命令行参数。
  function runDpapi(mode, inputBase64) {
    const ps = mode === 'protect'
      ? "try { Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $o=[System.Security.Cryptography.ProtectedData]::Protect($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($o)) } catch { exit 1 }"
      : "try { Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $o=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($o)) } catch { exit 1 }";
    try {
      const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        input: inputBase64,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10000,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      return Buffer.from(String(out || '').trim(), 'base64');
    } catch (_) {
      throw new Error(`DPAPI ${mode} failed`);
    }
  }

  const dpapiAvailable = process.platform === 'win32';
  const safeStorage = {
    isEncryptionAvailable: () => dpapiAvailable,
    getSelectedStorageBackend: () => (dpapiAvailable ? 'dpapi' : 'unknown'),
    encryptString(plainText) {
      if (!dpapiAvailable) throw new Error('safeStorage 在当前运行环境不可用');
      const raw = Buffer.from(String(plainText ?? ''), 'utf8');
      return runDpapi('protect', raw.toString('base64'));
    },
    decryptString(cipherBuffer) {
      if (!dpapiAvailable) throw new Error('safeStorage 在当前运行环境不可用');
      const buf = Buffer.isBuffer(cipherBuffer) ? cipherBuffer : Buffer.from(cipherBuffer);
      return runDpapi('unprotect', buf.toString('base64')).toString('utf8');
    },
  };

  // ===== sidecar 协议辅助 =====
  function makeIpcEvent() {
    const contents = primary?.webContents || null;
    return { sender: contents, senderFrame: contents?.mainFrame || null, preventDefault() {}, returnValue: null };
  }
  function dispatchSend(channel, args) {
    for (const win of windows) {
      if (!win.webContents.isDestroyed()) win.webContents.emit('ipc-message', makeIpcEvent(), channel, ...args);
    }
  }
  function waitForWindow(timeoutMs = 30000) {
    if (primary && !primary.isDestroyed()) return Promise.resolve(primary);
    const deadline = Date.now() + timeoutMs;
    return new Promise(resolve => {
      const tick = () => {
        if (primary && !primary.isDestroyed()) return resolve(primary);
        if (Date.now() >= deadline) return resolve(null);
        setTimeout(tick, 25);
      };
      tick();
    });
  }

  const electron = {
    app, BrowserWindow, BaseWindow, View, WebContentsView, globalShortcut, ipcMain, dialog, shell,
    session, protocol, Menu, Notification, screen, safeStorage, Tray, nativeImage, powerSaveBlocker,
  };

  // ===== 本地回环流媒体代理（透出 protocol.handle 给 Tauri WebView2，支持直连 Range 流式播放） =====
  function startMediaProxy() {
    const token = crypto.randomBytes(24).toString('hex');
    const server = http.createServer(async (req, res) => {
      let queryToken = '';
      let queryUrl = '';
      if (req.url) {
        try {
          const parsed = new URL(req.url, 'http://127.0.0.1');
          queryToken = parsed.searchParams.get('token') || '';
          queryUrl = parsed.searchParams.get('url') || '';
        } catch (_) {}
      }
      const reqToken = String(req.headers['x-hg-media-token'] || queryToken || '');
      if (reqToken !== token) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('forbidden');
        return;
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, Content-Type',
        });
        res.end();
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain' });
        res.end('method not allowed');
        return;
      }
      const targetUrl = String(req.headers['x-hg-target-url'] || queryUrl || '');
      let scheme = '';
      try { scheme = new URL(targetUrl).protocol.replace(/:$/, ''); } catch (_) {}
      const handler = scheme ? protocolHandlers.get(scheme) : null;
      if (!handler) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('scheme not found');
        return;
      }
      const ac = new AbortController();
      const onClose = () => { if (!res.writableEnded) ac.abort(); };
      res.on('close', onClose);
      try {
        const headers = new Headers();
        if (req.headers.range) headers.set('range', String(req.headers.range));
        const webReq = new Request(targetUrl, { method: req.method, headers, signal: ac.signal });
        const webRes = await handler(webReq);
        if (ac.signal.aborted || res.writableEnded) return;
        const outHeaders = {};
        webRes.headers.forEach((value, key) => { outHeaders[key] = value; });
        outHeaders['access-control-allow-origin'] = '*';
        if (!outHeaders['accept-ranges']) outHeaders['accept-ranges'] = 'bytes';
        res.writeHead(webRes.status || 200, outHeaders);
        if (req.method === 'HEAD' || !webRes.body) {
          res.end();
          return;
        }
        const nodeStream = Readable.fromWeb(webRes.body);
        nodeStream.on('error', () => {
          if (!res.writableEnded) res.destroy();
        });
        res.on('close', () => {
          if (!res.writableEnded) nodeStream.destroy();
        });
        nodeStream.pipe(res);
      } catch (error) {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          res.end(String(error?.message || error));
        } else if (!res.writableEnded) {
          res.destroy();
        }
      }
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        resolve({
          port: addr && typeof addr === 'object' ? addr.port : 0,
          token,
          close: () => { try { server.close(); } catch (_) {} },
        });
      });
    });
  }

  return {
    electron, handlers, makeIpcEvent, dispatchSend, dispatchHotkey, handleHotkeyFailed, waitForWindow,
    getPrimaryWindow: () => primary,
    resolveHostResponse,
    startMediaProxy,
  };
}

module.exports = { createShim };
