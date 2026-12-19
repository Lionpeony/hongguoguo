// App navigation behavior for player requests; no app, network or user data.
const i18nStub = { t: require('../src/i18n/translator.mjs').formatMessage, useLanguage() {}, getLanguage: () => 'zh-CN' };
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

// App executes its own state/effects; child Player instances use the shared media harness.
function mountApp() {
  const slots = [], pending = [];
  let cursor = 0, tree, navigateEvent;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
    useRef(initial) { const i = cursor++; return slots[i] ||= { current: initial }; },
    useCallback(fn, deps) { const i = cursor++; if (!slots[i] || deps.some((d, n) => d !== slots[i].deps[n])) slots[i] = { fn, deps }; return slots[i].fn; },
    useEffect(fn, deps) { const i = cursor++; if (!slots[i] || deps.some((d, n) => d !== slots[i][n])) { slots[i] = deps; pending.push(fn); } },
    useLayoutEffect() {},
    useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
    lazy: factory => './components/' + (String(factory).match(/components\/([\w/]+)/)?.[1] || 'Lazy'),
    Suspense: ({ children }) => children,
  };
  const api = new Proxy({ onNavigate(fn) { navigateEvent = fn; } }, { get: (o, k) => o[k] || (() => Promise.resolve({})) });
  const timers = { setTimeout, clearTimeout, setInterval, clearInterval };
  const document = Object.assign(new EventTarget(), {
    hidden: false, visibilityState: 'visible', fullscreenElement: null,
    querySelector: () => null, querySelectorAll: () => [],
    createElement: () => ({ getContext: () => ({ clearRect() {}, fillRect() {}, drawImage() {}, getImageData: () => ({ data: [] }) }) }),
    exitFullscreen: async () => {},
  });
  const browserWindow = Object.assign(new EventTarget(), { electronAPI: api, document, matchMedia: () => Object.assign(new EventTarget(), { matches: false }) });
  const context = { module: { exports: {} }, window: browserWindow, document, navigator: { platform: 'Mac' }, ...timers, require: name => {
    if (name === 'react') return react;
    if (name === './i18n') return i18nStub;
    if (name.endsWith('pageLifecycle.mjs')) return { pauseHiddenMedia() {}, updateVisitedPages: (pages, nextPage) => (Array.isArray(pages) ? [...pages.filter(id => id !== nextPage), nextPage] : [nextPage]) };
    if (name === './account-sync') return {
      startAccountSync: () => Promise.resolve(),
      subscribeAccountSync: () => () => {},
      getAccountSync: () => ({ status: 'idle', lastSyncedAt: 0, history: [], favorites: [], accountId: '', error: '' }),
      invalidateAccountSync: () => {},
    };
    if (name === './theme') return { initializeTheme() {} };
    if (name.endsWith('useStealthWindow')) return () => ({ stealthMode: false });
    if (name.endsWith('useDialogKeyboard')) return () => {};
    return name;
  } };
  context.exports = context.module.exports;
  vm.runInNewContext(transformSync(fs.readFileSync(require.resolve('../src/App.jsx'), 'utf8'), { loader: 'jsx', format: 'cjs' }).code, context);
  const nodes = () => { const out = []; const walk = n => { if (!n || typeof n !== 'object') return; out.push(n); n.children?.forEach(walk); }; walk(tree); return out; };
  const render = () => { cursor = 0; tree = context.module.exports.default({}); pending.splice(0).forEach(fn => fn()); };
  render();
  return { render, request(payload) { navigateEvent({ page: 'player', payload }); render(); },
    go(page) { navigateEvent({ page }); render(); },
    nodes: () => nodes(),
    player: () => nodes().find(n => n.type === './components/Player'),
    feed: () => nodes().find(n => n.type === './components/RecommendFeed') };
}

(async () => {
  let failures = 0;
  const test = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failures++; console.error(`FAIL ${name}: ${e.message}\n${String(e.stack).split('\n').slice(1, 4).join('\n')}`); } };
  await test('player requests enter the feed theater and leave it without a hidden app-level player', async () => {
    const app = mountApp();
    app.request({ seriesId: 'A', vidIndex: 1 });
    const feed = app.feed();
    assert.ok(feed, 'recommend feed must host the immersive player');
    assert.equal(feed.props.active, true);
    assert.equal(feed.props.theaterMode, true, 'player requests must open theater mode');
    assert.equal(feed.props.theaterTarget.seriesId, 'A');
    assert.equal(feed.props.theaterTarget.vidIndex, 1);
    assert.equal(app.player(), undefined, 'App must not keep a hidden global player');
    app.go('history');
    assert.equal(app.feed().props.active, false, 'leaving the theater must not keep capturing shortcuts');
    assert.equal(app.feed().props.theaterMode, false, 'leaving the theater drops the player target');
    app.go('recommend');
    assert.equal(app.feed().props.active, true);
    assert.equal(app.feed().props.theaterMode, false);
  });
  process.exitCode = failures ? 1 : 0;
})();
