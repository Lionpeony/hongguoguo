const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const { availableRelease } = require('../src/native/app-update');
const { registerAppUpdateIpc } = require('../src/native/app-update-ipc');
const file = path.resolve(__dirname, '../main.js'), req = createRequire(file);

// 1) 通过 main.js 验证二创版行为：不访问上游发行源，也不打开上游发布页。
const app = new EventEmitter();
Object.assign(app, { getVersion: () => '1.2.0', getPath: () => '/synthetic', commandLine: { appendSwitch() {} }, requestSingleInstanceLock: () => true, whenReady: () => ({ then() {} }) });
let settings = {}, requests = 0;
const handlers = {}, opened = [], events = [], sender = {};
const store = { setErrorHandler() {}, getSettings: () => settings, saveSettings: v => { settings = v; } };
const electron = { app, ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, protocol: { registerSchemesAsPrivileged() {} },
  shell: { openExternal: async url => { opened.push(url); } },
  session: { defaultSession: { setProxy: async () => {}, clearAuthCache: async () => {}, closeAllConnections: async () => {} } } };
const axios = { get: async () => { requests++; throw new Error('二创版不得访问上游发行源'); } };
const context = vm.createContext({ require: name => name === 'electron' ? electron : name === 'axios' ? axios : name === './src/store' ? store : req(name), __dirname: path.dirname(file), process, Buffer, URL, AbortController, setTimeout, clearTimeout, console: { log() {}, warn() {}, error() {} } });
vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
vm.runInContext('mainWindow = { webContents: testSender };', Object.assign(context, { testSender: sender }));
require('./fixtures/trusted-ipc.cjs')(context, handlers);
context.sendToRenderer = (name, value) => events.push([name, value]);
context.applyProxySettings = async () => {};
const ipc = (name, ...args) => handlers[name]({}, ...args);

// 2) 直接验证带自定义源的 IPC 逻辑（供以后接入自己的仓库时使用）。
function createHarness(updateSource) {
  const api = {}, openedUrls = [], emitted = [];
  const live = { settings: { app_updates_enabled: true }, latest: null, requests: 0, options: null, responses: [] };
  const mainWindow = { webContents: {} };
  const fakeAxios = {
    get: async (url, options) => {
      live.requests++;
      live.options = { url, ...options };
      const next = live.responses.length ? live.responses.shift() : new Error('no synthetic response');
      if (next instanceof Error) throw next;
      return next?.httpResponse || { data: await next };
    },
  };
  registerAppUpdateIpc({
    ipcMain: { handle: (name, fn) => { api[name] = fn; } },
    app: { isPackaged: true },
    shell: { openExternal: async url => { openedUrls.push(url); } },
    axios: fakeAxios,
    availableRelease,
    APP_VERSION: '1.2.0',
    IS_PREVIEW: false,
    portableConfig: {},
    proc: { platform: 'win32', env: {} },
    getMainWindow: () => mainWindow,
    getCurrentSettings: () => live.settings,
    getProxyStartupFallback: () => false,
    matchesProxyAuth: () => false,
    proxyManager: { activeAuth: {}, desired: null },
    resolveProxyConfig: () => ({}),
    applyProxyToSession: async () => {},
    sendToRenderer: (...args) => emitted.push(args),
    getAppUpdateInstallerRef: () => null,
    setAppUpdateInstallerRef: () => {},
    getAppUpdaterRef: () => null,
    setAppUpdaterRef: () => {},
    loadAutoUpdater: () => ({}),
    getLatestAppRelease: () => live.latest,
    setLatestAppRelease: value => { live.latest = value; },
    getUpdateDownloadGeneration: () => 0,
    bumpUpdateDownloadGeneration: () => {},
    getInstallBlocker: () => '',
    updateSource,
  });
  const call = (name, ...args) => api[name]({ sender: mainWindow.webContents }, ...args);
  return { call, live, openedUrls, emitted };
}

(async () => {
  assert.equal(typeof handlers['check-app-update'], 'function', 'update detection IPC must exist');
  assert.equal(typeof handlers['download-app-update'], 'function', 'in-app download IPC must exist');
  assert.equal(typeof handlers['cancel-app-update'], 'function', 'cancellation IPC must exist');
  assert.equal((await ipc('cancel-app-update')).success, true);
  assert.equal(typeof handlers['install-app-update'], 'function', 'explicit installation IPC must exist');
  assert.equal((await ipc('get-app-update-state')).supported, false, 'development app must not update itself');
  assert.equal((await ipc('download-app-update')).success, false);
  assert.equal((await ipc('install-app-update')).success, false);
  assert.equal((await ipc('get-settings')).app_updates_enabled, true);

  settings.app_updates_enabled = false;
  let result = await ipc('check-app-update');
  assert.equal(result.enabled, false);
  settings.app_updates_enabled = true;

  result = await ipc('check-app-update');
  assert.equal(result.enabled, true);
  assert.equal(result.release, null, '二创版不得提示上游新版');
  assert.match(result.error, /二创/, '手动检查需要说明这是二创版本');
  assert.equal(requests, 0, '二创版不得请求上游 GitHub 发行源');
  const opened = await ipc('open-app-update');
  assert.equal(opened.success, false, '二创版不得打开上游发布页');
  assert.equal(requests, 0);
  assert.equal((await ipc('open-app-update')).success, false);

  // 版本比较与固定发布页（只接受配置源，不信任远端返回的 URL）。
  const source = { owner: 'me', repo: 'my-drama' };
  assert.equal(availableRelease({ tag_name: 'v2.0' }, '1.2.0')?.url, '', '未配置源时不得产生可打开的远端地址');
  for (const tag of ['v1.1.9', '1.2', 'v1.2.0', 'v1.2.0-beta.1', 'garbage']) {
    assert.equal(availableRelease({ tag_name: tag, draft: false, prerelease: false }, '1.2.0', source), null, tag);
  }
  for (const flags of [{ draft: true }, { prerelease: true }]) {
    assert.equal(availableRelease({ tag_name: 'v2.0', ...flags }, '1.2.0', source), null);
  }
  const release = availableRelease({ tag_name: 'v2.1', html_url: 'https://evil.invalid/download' }, '1.2.0', source);
  assert.equal(release.version, '2.1');
  assert.equal(release.url, 'https://github.com/me/my-drama/releases/tag/v2.1');

  // 配置了源时：只请求该源，只接受该源的 302 跳转，超时与重定向策略不变。
  const custom = createHarness(source);
  custom.live.responses = [{ tag_name: 'v2.1' }];
  result = await custom.call('check-app-update');
  assert.equal(result.release?.version, '2.1');
  assert.equal(custom.live.options.url, 'https://api.github.com/repos/me/my-drama/releases/latest');
  assert.equal(custom.live.options.timeout, 10000);
  assert.equal(custom.live.options.maxRedirects, 0);
  await custom.call('open-app-update');
  assert.equal(custom.openedUrls.at(-1), 'https://github.com/me/my-drama/releases/tag/v2.1');

  custom.live.responses = [Error('HTTP 403'), { httpResponse: { status: 302, headers: { location: 'https://github.com/me/my-drama/releases/tag/v2.0' } } }];
  result = await custom.call('check-app-update');
  assert.equal(result.release?.version, '2.0', '官方最新版跳转应提供稳定版本');
  for (const location of ['https://evil.invalid/releases/tag/v2.0', 'https://github.com/other/repo/releases/tag/v2.0', 'https://github.com/me/my-drama/releases/tag/v2.0-beta.1', 'https://github.com/me/my-drama/releases/tag/v2.0?evil=1']) {
    custom.live.responses = [Error('HTTP 403'), { httpResponse: { status: 302, headers: { location } } }];
    assert.equal((await custom.call('check-app-update')).release, null, 'untrusted redirect rejected');
  }

  // 关闭设置后必须丢弃还在路上的结果。
  let finish;
  custom.live.responses = [Error('HTTP 403'), new Promise(resolve => { finish = resolve; })];
  const pending = custom.call('check-app-update');
  await Promise.resolve();
  custom.live.settings.app_updates_enabled = false;
  finish({ tag_name: 'v3.0' });
  assert.equal((await pending).enabled, false, 'disabled setting must suppress late results');
  assert.equal((await custom.call('open-app-update')).success, false);

  console.log('PASS update IPC: fork stops upstream checks, fixed release destination, disabled preference, version parsing, timeout and late-response suppression');
})().catch(e => { console.error(e); process.exitCode = 1; });
