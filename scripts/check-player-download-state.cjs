// Component behavior via the existing in-memory hook/media harness; no app, network or user data.
const i18nStub = { t: require('../src/i18n/translator.mjs').formatMessage, useLanguage() {}, getLanguage: () => 'zh-CN' };
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { transformSync } = require('esbuild');
const { mount } = require('./check-player-resume.cjs');

function fixture() {
  const saved = new Map();
  return {
    apiOverrides: {
      getSeriesList: async () => [{ series_id: 'A', updatedAt: 2 }, { series_id: 'B', updatedAt: 1 }],
      getSeriesEpisodes: async seriesId => ({ success: true, data: {
        series_id: seriesId, series_title: seriesId, total: 2,
        episodes: [1, 2].map(vid_index => ({ vid_index, vid: `${seriesId}-${vid_index}`, status: 'missing' })),
      } }),
      savePlaybackPosition: async (seriesId, vid_index, currentTime) => saved.set(seriesId, { vid_index, currentTime }),
      getPlaybackPosition: async seriesId => saved.get(seriesId),
    },
  };
}
const start = async (f, props = {}) => {
  const ui = mount({ props: { target: { seriesId: 'A', vidIndex: 1, ts: 1 }, ...props }, apiOverrides: f.apiOverrides });
  await ui.flush(); ui.metadata(); return ui;
};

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
    if (name.endsWith('pageLifecycle.mjs')) return { pauseHiddenMedia() {} };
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
    player: () => nodes().find(n => n.type === './components/Player') };
}

(async () => {
  let failures = 0;
  const test = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failures++; console.error(`FAIL ${name}: ${e.message}\n${String(e.stack).split('\n').slice(1, 4).join('\n')}`); } };
  await test('feed roundtrip consumes point-play once and keeps the latest episode and second', async () => {
    const f = fixture(), app = mountApp(); app.request({ seriesId: 'A', vidIndex: 1 });
    const ui = await start(f, app.player().props);
    const initialPrepares = ui.prepares.length;
    app.render(); Object.assign(ui.props, app.player().props); await ui.flush();
    assert.equal(ui.prepares.length, initialPrepares, 'consuming the command must not restart the mounted player');
    ui.episode(2); await ui.flush(); ui.metadata(); ui.media.currentTime = 28;
    const src = ui.find(n => n.type === 'video').props.src;
    const preparesAfterSelect = ui.prepares.length;
    app.go('recommend'); assert.equal(app.player().props.active, false);
    app.go('player'); assert.equal(app.player().props.active, true);
    await ui.flush();
    assert.equal(ui.find(n => n.type === 'video').props.src, src, 'returning must keep the selected episode');
    assert.equal(ui.media.currentTime, 28);
    assert.equal(ui.prepares.length, preparesAfterSelect, 'leaving and returning must not restart playback');
    ui.unmount();
  });
  process.exitCode = failures ? 1 : 0;
})();
