// Run: node src/components/check-ui-state.cjs. No browser, network or media playback.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const episode = (n) => ({ vid: `vid${n}`, vid_index: n, status: 'missing' });
const detail = (id) => ({ series_id: id, series_title: id, total: 2, episodes: [episode(1), episode(2)] });
const ok = data => ({ success: true, data });
const memoryStorage = (entries = {}) => ({ memory: new Map(Object.entries(entries)), getItem(key) { return this.memory.get(key) ?? null; }, setItem(key, value) { this.memory.set(String(key), String(value)); }, removeItem(key) { this.memory.delete(key); } });

const transformed = new Map();
function compile(file) {
  if (transformed.has(file)) return transformed.get(file);
  const ext = path.extname(file);
  const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: ext === '.mjs' || ext === '.js' ? 'js' : 'jsx', format: 'cjs', jsx: 'transform' }).code;
  transformed.set(file, code);
  return code;
}
async function mount(file, api, props = {}, storage = null) {
  const slots = [], effects = [], cleanups = [], cache = new Map();
  const timers = new Map();
  let timerId = 0;
  let cursor = 0, tree, Component, queued = false;
  const changed = (old, deps) => !old || deps.some((d, i) => !Object.is(d, old[i]));
  const requestRender = () => { queued = true; };
  const scheduleEffect = (fn, deps) => { const i = cursor++; if (changed(slots[i], deps)) { slots[i] = deps; effects.push(() => { cleanups[i]?.(); cleanups[i] = fn(); }); } };
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    Fragment: 'fragment',
    lazy: factory => `./components/${String(factory).match(/components\/([\w/]+)/)?.[1] || 'Lazy'}`,
    Suspense: ({ children }) => children,
    useState: initial => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => {
        const next = typeof value === 'function' ? value(slots[i]) : value;
        if (Object.is(next, slots[i])) return;
        slots[i] = next;
        requestRender();
      }];
    },
    useRef: initial => { const i = cursor++; return slots[i] ||= { current: initial }; },
    useMemo: (fn, deps) => { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; },
    useCallback: (fn, deps) => react.useMemo(() => fn, deps),
    useEffect: scheduleEffect,
    useLayoutEffect: scheduleEffect,
    useId: () => { const i = cursor++; if (!(i in slots)) slots[i] = `r${i}`; return slots[i]; },
    useSyncExternalStore: (subscribe, getSnapshot) => {
      const i = cursor++;
      if (!slots[i]) slots[i] = true;
      if (!cleanups[i]) effects.push(() => { cleanups[i] = subscribe(() => requestRender()); });
      return getSnapshot();
    },
  };
  const localStorage = storage || memoryStorage();
  const fallback = () => Promise.resolve({});
  const window = new EventTarget();
  const document = { documentElement: { dataset: {} }, hidden: false, fullscreenElement: null, activeElement: null, body: {}, exitFullscreen: async () => {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, createElement: () => Object.assign(new EventTarget(), { style: {}, setAttribute() {}, appendChild() {} }) };
  Object.assign(window, {
    document, localStorage, navigator: { platform: 'Linux', userAgent: 'test' },
    electronAPI: new Proxy(api, { get: (obj, key) => (key in obj ? obj[key] : key === 'getMediaSources' ? undefined : typeof key === 'string' && key.startsWith('on') ? () => () => {} : fallback) }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    location: { href: 'http://localhost/' },
  });
  class ResizeObserver { observe() {} unobserve() {} disconnect() {} }
  const shared = { window, document, localStorage, navigator: window.navigator, console, crypto: require('node:crypto').webcrypto, Event, CustomEvent, URL, URLSearchParams, TextEncoder, TextDecoder, AbortController, queueMicrotask, structuredClone, ResizeObserver, setTimeout: (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; }, clearTimeout: id => timers.delete(id), setInterval: () => 1, clearInterval() {}, requestAnimationFrame: fn => { const id = ++timerId; timers.set(id, { fn, delay: 16 }); return id; }, cancelAnimationFrame: id => timers.delete(id) };
  const loadModule = (resolved) => {
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const module = { exports: {} };
    cache.set(resolved, module);
    const localRequire = (spec) => {
      if (spec === 'react' || spec === 'react/jsx-runtime' || spec === 'react/jsx-dev-runtime') return react;
      if (spec === '../i18n' || spec === './i18n' || spec === '../../i18n') return { t: require('../i18n/translator.mjs').formatMessage, useLanguage() {}, getLanguage: () => 'zh-CN' };
      if (spec === 'react-dom') return { createPortal: children => children };
      if (spec.endsWith('.css')) return {};
      if (spec.startsWith('.')) {
        const base = path.resolve(path.dirname(resolved), spec);
        const hit = [base, `${base}.js`, `${base}.jsx`, `${base}.mjs`, `${base}.cjs`].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
        if (!hit) throw new Error(`Cannot resolve ${spec} from ${resolved}`);
        return loadModule(hit);
      }
      return require(spec);
    };
    const sandbox = vm.createContext({ ...shared, module, exports: module.exports, require: localRequire, __dirname: path.dirname(resolved), __filename: resolved });
    vm.runInContext(compile(resolved), sandbox, { filename: resolved });
    return module.exports;
  };
  const Loaded = loadModule(path.resolve(__dirname, `${file}.jsx`)).default;
  Component = (next) => Loaded(file === 'Player' ? { setEpisodesOpen() {}, ...next } : next);
  const render = () => {
    let guard = 0;
    do {
      queued = false;
      cursor = 0;
      tree = Component(props);
      effects.splice(0).forEach((fn) => fn());
      guard += 1;
    } while (queued && guard < 25);
    if (guard > 1) {
      cursor = 0;
      tree = Component(props);
      effects.splice(0).forEach((fn) => fn());
    }
    return tree;
  };
  const nodes = () => { const out = []; const walk = n => { if (!n || typeof n !== 'object') return; out.push(n); n.children?.forEach(walk); }; walk(tree); return out; };
  const text = n => typeof n === 'string' || typeof n === 'number' ? String(n) : n?.children?.map(text).join('') || '';
  const find = predicate => nodes().find(predicate);
  const button = label => find(n => n.type === 'button' && text(n).includes(label));
  const flush = async () => { for (let i = 0; i < 30; i++) { await Promise.resolve(); render(); } };
  render();
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
    await Promise.resolve();
    if (!queued) break;
    render();
  }
  const advanceTimers = (ms, exact = false) => { for (const [id, timer] of [...timers]) if (exact ? timer.delay === ms : timer.delay <= ms) { timers.delete(id); timer.fn(); } };
  return { render, flush, find, nodes, button, advanceTimers, timerDelays: () => [...timers.values()].map(timer => timer.delay), dispatchEvent: event => window.dispatchEvent(event), localStorage, setProps: next => { props = { ...props, ...next }; render(); }, text: () => text(tree), unmount: () => cleanups.forEach(fn => fn?.()) };
}

(async () => {
  let failures = 0;
  const test = async (name, fn) => { if (process.argv[2] && !new RegExp(process.argv[2]).test(name)) return; try { await fn(); console.log(`PASS ${name}`); } catch (e) { failures++; console.error(`FAIL ${name}: ${e.stack}`); } };
  await test('builtin sources settings lock hongguo and persist toggles with failure recovery', async () => {
    let enabled = true, fail = false;
    const saved = [];
    const ui = await mount('BuiltinSources', {
      getMediaSources: async () => ({ success: true, sources: [{ id: 'hongguo', label: '红果' }, ...(enabled ? [{ id: 'xifan', label: '西饭' }] : []), { id: 'hema', label: '河马' }] }),
      setBuiltinSourceEnabled: async (id, value) => {
        saved.push([id, value]);
        if (fail) return { success: false, error: '磁盘空间不足' };
        enabled = value; ui.dispatchEvent(new Event('custom-sources-changed'));
        return { success: true };
      },
    });
    await ui.flush();
    const toggle = id => ui.find(n => n.props['aria-label'] === `${id}来源`);
    assert.equal(toggle('红果').props.checked, true);
    assert.equal(toggle('红果').props.disabled, true);
    await toggle('西饭').props.onChange({ target: { checked: false } }); await ui.flush();
    assert.deepEqual(saved, [['xifan', false]]);
    assert.equal(toggle('西饭').props.checked, false);
    assert.equal(toggle('河马').props.checked, true);
    fail = true;
    await toggle('西饭').props.onChange({ target: { checked: true } }); await ui.flush();
    assert.equal(toggle('西饭').props.checked, false);
    assert.ok(ui.text().includes('磁盘空间不足'));
    ui.unmount();
  });
  await test('builtin source changes invalidate global search and catalogs including late responses', async () => {
    for (const component of ['SearchPanel', 'Browse', 'DramaFeed', 'RandomDrama']) {
      let enabled = true;
      const calls = [], late = deferred();
      const ui = await mount(component, {
        getMediaSources: async () => ({ success: true, sources: [{ id: 'hongguo', label: '红果' }, ...(enabled ? [{ id: 'xifan', label: '西饭' }] : [])] }),
        getSeriesList: async () => [], browseCategories: async () => [],
        browseList: async request => { calls.push(request.source); return request.source === 'xifan' ? late.promise : { success: true, results: [] }; },
        searchSeries: async (kw, request) => { calls.push(request.source); return request.source === 'xifan' ? late.promise : { success: true, results: [] }; },
      }, { active: true });
      await ui.flush();
      if (component === 'Browse') {
        ui.find(n => typeof n.props.onSource === 'function').props.onSource('xifan'); await ui.flush();
      } else {
        const source = ui.find(n => n.type === 'select' && n.children.some(c => c?.type === 'option' && c.props.value === 'xifan'));
        source.props.onChange({ target: { value: 'xifan' } }); await ui.flush();
      }
      if (component === 'SearchPanel') {
        ui.find(n => n.type === 'input' && n.props.type === 'text').props.onChange({ target: { value: '测试短剧' } }); ui.render();
        ui.button('搜索').props.onClick(); await ui.flush();
      }
      enabled = false;
      ui.dispatchEvent(new Event('custom-sources-changed')); await ui.flush();
      assert.equal(ui.find(n => n.type === 'option' && n.props.value === 'xifan'), undefined, component);
      late.resolve({ success: true, results: [{ series_id: 'xifan:drama:1', series_title: '已关闭来源的迟到片单' }] }); await ui.flush();
      assert.ok(!ui.text().includes('已关闭来源的迟到片单'), component);
      if (component === 'SearchPanel') {
        calls.length = 0; ui.button('搜索').props.onClick(); await ui.flush();
        assert.deepEqual(calls, ['hongguo']);
      } else assert.equal(calls.at(-1), 'hongguo', component);
      ui.unmount();
    }
  });
  await test('feed source switching recovers from failure and cancels stale lists and playback', async () => {
    const custom = 'custom:550e8400-e29b-41d4-a716-446655440000';
    const registry = deferred(), lateList = deferred(), latePlay = deferred(), requests = [], resolved = [], played = [];
    let delayHongguo = false;
    const ui = await mount('DramaFeed', {
      getMediaSources: () => registry.promise,
      browseList: request => {
        requests.push(request);
        if (request.source === 'hongguo') return delayHongguo
          ? lateList.promise : Promise.resolve({ success: false, error: '红果连接失败' });
        return Promise.resolve({ success: true, results: [
          { series_id: request.source === 'xifan' ? 'xifan:drama:7' : `${custom}:8`, series_title: request.source === 'xifan' ? '西饭真实短剧' : '自定义真实短剧', rank: 1 },
          { series_id: '123456', series_title: '混入的红果剧集' },
        ] });
      },
      searchResolve: id => {
        resolved.push(id);
        if (id === 'xifan:drama:7') return latePlay.promise;
        const data = detail(id); data.episodes[0].locked = true;
        return Promise.resolve(ok(data));
      },
      playSeries: async request => { played.push(request); return { success: true }; },
    });
    await ui.flush();
    assert.equal(ui.button('取消加载'), undefined, 'source registry loading must not expose an ineffective list cancellation');
    registry.resolve({ success: true, sources: [
      { id: 'hongguo', label: '红果短剧' }, { id: 'xifan', label: '西饭短剧' },
      { id: 'hema', label: '河马短剧', enabled: false }, { id: custom, label: '测试片库' },
    ] });
    await ui.flush();
    assert.ok(ui.text().includes('红果连接失败'));
    const source = () => ui.find(n => n.props['aria-label'] === '推荐来源');
    assert.ok(source(), 'failed feed must still expose source switching');
    assert.equal(ui.find(n => n.type === 'option' && n.props.value === 'hema'), undefined, 'disabled sources stay hidden');
    delayHongguo = true;
    ui.button('重新加载').props.onClick(); await ui.flush();
    source().props.onChange({ target: { value: 'xifan' } }); await ui.flush();
    assert.ok(ui.text().includes('西饭真实短剧'));
    assert.ok(ui.text().includes('西饭短剧'));
    assert.ok(!ui.text().includes('榜单第 1 名'), 'directory order must not be presented as rankings');
    assert.ok(!ui.text().includes('混入的红果剧集'));
    assert.equal(requests.at(-1).source, 'xifan'); assert.equal(requests.at(-1).category, 'real-drama');
    lateList.resolve({ success: true, results: [{ series_id: '654321', series_title: '过期的红果榜单', rank: 2 }] }); await ui.flush();
    assert.ok(!ui.text().includes('过期的红果榜单'));
    ui.button('在剧库播放').props.onClick(); await ui.flush();
    source().props.onChange({ target: { value: custom } }); await ui.flush();
    latePlay.resolve(ok(detail('xifan:drama:7'))); await ui.flush();
    assert.equal(played.length, 0, 'switching sources must prevent a pending resolve opening the old player');
    assert.ok(ui.text().includes('自定义真实短剧'));
    assert.equal(ui.button('在剧库播放').props.disabled, false, 'switching source resets playback loading');
    assert.equal(requests.at(-1).source, custom);
    await ui.button('在剧库播放').props.onClick(); await ui.flush();
    assert.equal(resolved.at(-1), `${custom}:8`, 'the new source ID must reach episode resolution');
    assert.equal(played.length, 1);
    assert.equal(played[0].seriesId, `${custom}:8`);
    assert.equal(played[0].vidIndex, 2, 'the new source must open its first unlocked episode');
    assert.equal(ui.button('在剧库播放').props.disabled, false);
    assert.equal(ui.find(n => n.props.role === 'alert'), undefined, 'successful playback must not leave an error');
    source().props.onChange({ target: { value: 'hongguo' } }); await ui.flush();
    assert.ok(ui.text().includes('榜单第 2 名'), 'returning to Hongguo preserves real ranking metadata');
    ui.button('漫剧').props.onClick(); await ui.flush();
    assert.equal(requests.at(-1).category, 'hot-comic-drama');
    ui.button('摇一摇').props.onClick(); await ui.flush();
    assert.ok(ui.find(n => n.type?.name === 'RandomDrama'), 'random discovery remains available');
    ui.unmount();
  });
  await test('feed channel defaults to App and remembers its own route without changing discovery', async () => {
    const calls = [], storage = memoryStorage({ 'hongguo.catalog.channel.v1': 'web' });
    const api = { browseList: async request => {
      calls.push(request);
      return { success: true, results: [{ series_id: request.source === 'xifan' ? 'xifan:drama:7' : '7000001', series_title: '测试片单' }] };
    } };
    const ui = await mount('DramaFeed', api, {}, storage); await ui.flush();
    const route = () => ui.find(n => n.props['aria-label'] === '推荐目录线路');
    assert.ok(route(), 'Hongguo feed must expose a route selector'); assert.equal(route().props.value, 'app');
    assert.ok(calls.every(request => request.catalogChannel === 'app'));
    assert.ok(ui.text().includes('红果 App 热播榜')); assert.ok(!ui.text().includes('榜单来自红果公开页面'));
    route().props.onChange({ target: { value: 'web' } }); await ui.flush();
    assert.equal(calls.at(-1).catalogChannel, 'web'); assert.ok(ui.text().includes('红果官网热播榜'));
    assert.equal(storage.getItem('hongguo.feed.catalog.channel.v1'), 'web');
    assert.equal(storage.getItem('hongguo.catalog.channel.v1'), 'web');
    ui.button('真人短剧').props.onClick(); await ui.flush(); assert.equal(calls.at(-1).catalogChannel, 'web');
    ui.find(n => n.props['aria-label'] === '推荐来源').props.onChange({ target: { value: 'xifan' } }); await ui.flush();
    assert.equal(route(), undefined); assert.equal(calls.at(-1).catalogChannel, undefined);
    ui.find(n => n.props['aria-label'] === '推荐来源').props.onChange({ target: { value: 'hongguo' } }); await ui.flush();
    assert.equal(route().props.value, 'web');
    ui.button('摇一摇').props.onClick(); await ui.flush(); assert.equal(route(), undefined); ui.unmount();
    calls.length = 0;
    const next = await mount('DramaFeed', api, {}, storage); await next.flush();
    assert.equal(next.find(n => n.props['aria-label'] === '推荐目录线路').props.value, 'web');
    assert.ok(calls.length && calls.every(request => request.catalogChannel === 'web'));
    next.find(n => n.props['aria-label'] === '推荐目录线路').props.onChange({ target: { value: 'app' } }); await next.flush();
    assert.equal(storage.getItem('hongguo.catalog.channel.v1'), 'web', 'feed preference must not change discovery preference'); next.unmount();
  });
  await test('feed channel stays switchable after App timeout without automatic fallback', async () => {
    const calls = [];
    const ui = await mount('DramaFeed', { browseList: async request => {
      calls.push(request);
      return request.catalogChannel === 'web' ? { success: true, results: [{ series_id: '7000001', series_title: '官网可用片单' }] }
        : { success: false, error: 'App 目录加载超时，可重试或切换官网', code: 'APP_TIMEOUT' };
    } }); await ui.flush();
    assert.ok(ui.text().includes('App 目录加载超时'));
    const route = ui.find(n => n.props['aria-label'] === '推荐目录线路'); assert.ok(route); assert.ok(!route.props.disabled);
    assert.ok(calls.every(request => request.catalogChannel === 'app'), 'failure must not silently fetch the website');
    const before = calls.length; route.props.onChange({ target: { value: 'web' } }); await ui.flush();
    assert.equal(calls.length, before + 1); assert.equal(calls.at(-1).catalogChannel, 'web');
    assert.ok(ui.text().includes('官网可用片单')); assert.ok(!ui.text().includes('App 目录加载超时')); ui.unmount();
  });
  await test('feed channel isolates cached playlists and cancels stale list and playback callbacks', async () => {
    const list = (id, title) => ({ success: true, results: [{ series_id: id, series_title: title }] });
    const webFirst = deferred(), appRefresh = deferred(), webRefresh = deferred(), oldPlay = deferred(), played = [];
    const responses = { app: Promise.resolve(list('7000001', 'App缓存片单')), web: webFirst.promise };
    const ui = await mount('DramaFeed', {
      browseList: request => responses[request.catalogChannel], searchResolve: () => oldPlay.promise,
      playSeries: async request => { played.push(request); return { success: true }; },
    }); await ui.flush();
    const route = () => ui.find(n => n.props['aria-label'] === '推荐目录线路'); assert.ok(route());
    assert.ok(ui.text().includes('App缓存片单'));
    route().props.onChange({ target: { value: 'web' } }); await ui.flush();
    assert.ok(!ui.text().includes('App缓存片单'), 'a route without cache must clear the previous route immediately');
    webFirst.resolve(list('7000002', '官网缓存片单')); await ui.flush(); assert.ok(ui.text().includes('官网缓存片单'));
    responses.app = appRefresh.promise; route().props.onChange({ target: { value: 'app' } }); await ui.flush();
    assert.ok(ui.text().includes('App缓存片单')); assert.ok(!ui.text().includes('官网缓存片单'));
    const opening = ui.button('在剧库播放').props.onClick(); await ui.flush();
    responses.web = webRefresh.promise; route().props.onChange({ target: { value: 'web' } }); await ui.flush();
    assert.ok(ui.text().includes('官网缓存片单')); assert.ok(!ui.text().includes('App缓存片单'));
    appRefresh.resolve(list('7000003', '过期App结果')); oldPlay.resolve(ok(detail('7000001'))); await opening; await ui.flush();
    assert.equal(played.length, 0); assert.ok(!ui.text().includes('过期App结果'));
    webRefresh.resolve({ success: false, error: '官网本次失败' }); await ui.flush();
    assert.ok(ui.text().includes('官网缓存片单')); assert.ok(ui.text().includes('官网本次失败'));
    responses.app = Promise.resolve({ success: false, error: 'App本次失败' });
    route().props.onChange({ target: { value: 'app' } }); await ui.flush();
    assert.ok(ui.text().includes('App缓存片单')); assert.ok(!ui.text().includes('过期App结果'));
    assert.ok(!ui.text().includes('官网缓存片单')); assert.ok(!ui.text().includes('官网本次失败')); ui.unmount();
  });
  await test('feed channel repeated App refresh reuses the existing in-flight transport', async () => {
    const { fixture, rankPayload } = require('../../scripts/check-app-catalog.cjs');
    const pending = deferred();
    const h = fixture((_call, count) => count === 1 ? rankPayload('hot-drama') : pending.promise);
    const ui = await mount('DramaFeed', { browseList: h.browse }); await ui.flush();
    assert.equal(h.calls.length, 1);
    ui.button('刷新片单').props.onClick(); await ui.flush();
    ui.button('刷新片单').props.onClick(); await ui.flush();
    assert.equal(h.calls.length, 2, 'two overlapping refresh clicks must issue only one new transport request');
    pending.resolve(rankPayload('hot-drama')); await ui.flush();
    assert.ok(ui.text().includes('测试 & 剧')); assert.ok(!ui.text().includes('正在更新片单')); ui.unmount();
  });
  await test('feed keeps the current playlist during background refresh and after failures', async () => {
    const gates = new Map();
    const requests = [];
    const lists = {
      'hot-drama': [
        { series_id: '1000001', series_title: '热播旧片单', rank: 1 },
        { series_id: '1000002', series_title: '热播第二部', rank: 2 },
      ],
      'hot-real-drama': [{ series_id: '2000001', series_title: '真人新片单', rank: 1 }],
    };
    const ui = await mount('DramaFeed', {
      getMediaSources: async () => ({ success: true, sources: [{ id: 'hongguo', label: '红果短剧' }] }),
      browseList: request => {
        requests.push(request);
        const gate = gates.get(request.category);
        return gate ? gate.promise : Promise.resolve({ success: true, results: lists[request.category] || [] });
      },
    });
    await ui.flush();
    assert.ok(ui.text().includes('热播旧片单'), 'first load must render the ranking');
    ui.button('下一部').props.onClick(); await ui.flush();
    assert.ok(ui.text().includes('第 2 / 2 部'));

    const failed = deferred(); gates.set('hot-drama', failed);
    ui.button('刷新片单').props.onClick(); await ui.flush();
    assert.ok(ui.text().includes('热播第二部'), 'manual refresh must keep the current playlist while it loads');
    assert.ok(ui.text().includes('正在更新片单'), 'background refresh needs a visible status');
    assert.equal(requests.at(-1).forceRefresh, true, 'manual refresh must bypass caches');
    failed.resolve({ success: false, error: '目录加载超时，请重试' }); await ui.flush();
    assert.ok(ui.text().includes('热播第二部'), 'failed refresh must keep the old playlist');
    assert.ok(ui.text().includes('目录加载超时'));
    assert.ok(ui.text().includes('第 2 / 2 部'), 'failed refresh must keep the current selection');

    const reordered = deferred(); gates.set('hot-drama', reordered);
    ui.button('刷新片单').props.onClick(); await ui.flush();
    reordered.resolve({ success: true, results: [
      { series_id: '1000002', series_title: '热播第二部', rank: 1 },
      { series_id: '1000001', series_title: '热播旧片单', rank: 2 },
    ] }); await ui.flush();
    assert.ok(ui.text().includes('第 1 / 2 部'), 'successful refresh must keep the selected drama instead of jumping to the first entry');
    assert.ok(ui.find(n => n.type === 'h3')?.children?.includes('热播第二部'), 'selected drama must follow its series id');

    const real = deferred(); gates.set('hot-real-drama', real);
    ui.button('真人短剧').props.onClick(); await ui.flush();
    assert.ok(ui.text().includes('正在加载真实片单'), 'a category without cache still shows its first-load state');
    assert.ok(!ui.text().includes('热播第二部'), 'another category must not show the previous list');
    real.resolve({ success: true, results: lists['hot-real-drama'] }); await ui.flush();
    assert.ok(ui.text().includes('真人新片单'));

    const back = deferred(); gates.set('hot-drama', back);
    ui.button('热播总榜').props.onClick(); await ui.flush();
    assert.ok(ui.text().includes('热播第二部'), 'returning to a category must paint its cached list first');
    assert.ok(ui.text().includes('正在更新片单'));
    assert.ok(!requests.at(-1).forceRefresh, 'background revalidation must not force a bypass');
    back.resolve({ success: true, results: [] }); await ui.flush();
    assert.ok(ui.text().includes('热播第二部'), 'an empty response must not wipe the last good playlist');
    assert.ok(ui.text().includes('没有返回片单'));

    const cancelled = deferred(); gates.set('hot-drama', cancelled);
    ui.button('刷新片单').props.onClick(); await ui.flush();
    ui.button('取消加载').props.onClick(); await ui.flush();
    assert.ok(ui.text().includes('已取消更新'), 'cancelling a background refresh needs feedback');
    assert.ok(ui.text().includes('热播第二部'));
    cancelled.resolve({ success: true, results: [] }); await ui.flush();
    assert.ok(ui.text().includes('热播第二部'), 'a cancelled request must not replace the visible list');
    ui.unmount();
  });
  await test('feed preserves selection made while a cached category revalidates', async () => {
    let pending;
    const results = [
      { series_id: '1000001', series_title: '第一部', rank: 1 },
      { series_id: '1000002', series_title: '第二部', rank: 2 },
    ];
    const ui = await mount('DramaFeed', {
      getMediaSources: async () => ({ success: true, sources: [{ id: 'hongguo', label: '红果' }] }),
      browseList: request => request.category === 'hot-drama' && pending ? pending.promise : Promise.resolve({ success: true, results }),
    });
    try {
      await ui.flush();
      ui.button('真人短剧').props.onClick(); await ui.flush();
      pending = deferred();
      ui.button('热播总榜').props.onClick(); await ui.flush();
      ui.button('下一部').props.onClick(); await ui.flush();
      assert.ok(ui.find(n => n.type === 'h3').children.includes('第二部'));
      pending.resolve({ success: true, results }); await ui.flush();
      assert.ok(ui.find(n => n.type === 'h3').children.includes('第二部'), 'background completion must retain the selection made while browsing cached items');
    } finally { ui.unmount(); }
  });
  await test('feed cancels pending playback when source configuration changes', async () => {
    const pending = deferred(), played = [];
    let slow = true, registryLoads = 0;
    const ui = await mount('DramaFeed', {
      getMediaSources: async () => { registryLoads++; return { success: true, sources: [{ id: 'hongguo', label: '红果' }] }; },
      browseList: async () => ({ success: true, results: [{ series_id: '1000001', series_title: '第一部', rank: 1 }] }),
      searchResolve: id => slow ? pending.promise : Promise.resolve(ok(detail(id))),
      playSeries: async request => { played.push(request); return { success: true }; },
    });
    try {
      await ui.flush();
      const opening = ui.button('在剧库播放').props.onClick(); await ui.flush();
      ui.dispatchEvent(new Event('custom-sources-changed')); await ui.flush();
      assert.equal(registryLoads, 2, 'source event must reach the real registry store');
      pending.resolve(ok(detail('1000001'))); await opening; await ui.flush();
      assert.equal(played.length, 0, 'a resolve from before the source revision must not open the player');
      slow = false;
      assert.equal(ui.button('在剧库播放').props.disabled, false);
      await ui.button('在剧库播放').props.onClick(); await ui.flush();
      assert.equal(played.length, 1, 'playback must work again with the new source revision');
    } finally { ui.unmount(); }
  });
  await test('download latest parse wins over a late earlier parse', async () => {
    const first = deferred(), second = deferred(); let count = 0;
    const ui = await mount('HongguoDownload', { hongguoResolve: () => ++count === 1 ? first.promise : second.promise });
    ui.button('粘贴链接').props.onClick(); ui.render();
    const input = () => ui.find(n => n.props['aria-label'] === '短剧分享链接或剧集 ID');
    input().props.onChange({ target: { value: 'A' } }); ui.render(); input().props.onKeyDown({ key: 'Enter' }); ui.render();
    input().props.onChange({ target: { value: 'B' } }); ui.render(); input().props.onKeyDown({ key: 'Enter' });
    second.resolve(ok(detail('B'))); await ui.flush(); first.resolve(ok(detail('A'))); await ui.flush();
    assert.ok(ui.text().includes('《B》')); assert.ok(!ui.text().includes('《A》')); ui.unmount();
  });
  await test('download play opens the selected series in the library without downloading', async () => {
    for (const id of ['123', 'xifan:test:123', 'hema:123']) {
      let navigate, downloaded = false, played;
      const app = await mount('../App', { getAppInfo: async () => ({}), onNavigate: fn => { navigate = fn; return () => {}; } });
      const ui = await mount('HongguoDownload', { playSeries: async p => { played = p; navigate({ page: 'player', payload: p }); return { success: true }; }, hongguoDownloadBatch: async () => { downloaded = true; } });
      const data = detail(id); data.episodes[0].locked = true;
      ui.find(n => n.props.onSelectSeries).props.onSelectSeries(data); ui.render();
      const button = ui.button('立即播放'); assert.ok(button, 'selected-series header must expose play');
      await button.props.onClick(); await ui.flush(); app.render();
      assert.equal(played.seriesId, id); assert.equal(played.vidIndex, 2); assert.equal(downloaded, false);
      const player = app.find(n => n.props.theaterTarget?.seriesId === id); assert.ok(player); assert.equal(player.props.active, true); assert.equal(player.props.theaterMode, true); assert.equal(player.props.theaterTarget.vidIndex, 2);
      ui.unmount(); app.unmount();
    }
  });
  await test('download play disables fully locked series', async () => {
    let called = false; const data = detail('hema:123'); data.episodes.forEach(ep => { ep.locked = true; });
    const ui = await mount('HongguoDownload', { playSeries: async () => { called = true; } });
    ui.find(n => n.props.onSelectSeries).props.onSelectSeries(data); ui.render();
    const button = ui.button('立即播放'); assert.ok(button); assert.equal(button.props.disabled, true);
    await button.props.onClick(); assert.equal(called, false); ui.unmount();
  });
  await test('download play prevents duplicate requests and exposes failures', async () => {
    const pending = deferred(); let calls = 0;
    const ui = await mount('HongguoDownload', { playSeries: () => { calls++; return pending.promise; } });
    ui.find(n => n.props.onSelectSeries).props.onSelectSeries(detail('123')); ui.render();
    const button = ui.button('立即播放'); assert.ok(button); button.props.onClick(); button.props.onClick(); ui.render();
    assert.equal(calls, 1); assert.ok(ui.find(n => n.type === 'button' && n.props.disabled && n.children.some(c => c?.children?.includes('正在打开…'))));
    pending.resolve({ success: false, error: '打开失败示例' }); await ui.flush();
    assert.ok(ui.text().includes('打开失败示例')); assert.equal(ui.button('立即播放').props.disabled, false); ui.unmount();
  });
  await test('download ignores search selection after leaving its search panel', async () => {
    const ui = await mount('HongguoDownload', { hongguoResolve: async () => ok(detail('B')) });
    const oldSearchResult = ui.find(n => n.props.onSelectSeries).props.onSelectSeries;
    ui.button('粘贴链接').props.onClick(); ui.render();
    ui.find(n => n.props['aria-label'] === '短剧分享链接或剧集 ID').props.onChange({ target: { value: 'B' } }); ui.render();
    ui.button('获取剧集').props.onClick(); await ui.flush(); oldSearchResult(detail('A')); ui.render();
    assert.ok(ui.text().includes('《B》')); assert.ok(!ui.text().includes('《A》')); ui.unmount();
  });
  await test('reselecting active search tab preserves pending search selection', async () => {
    const ui = await mount('HongguoDownload', {});
    const searchResult = ui.find(n => n.props.onSelectSeries).props.onSelectSeries;
    ui.button('搜索剧集').props.onClick();
    // React does not rerender when setTab receives the same value.
    searchResult(detail('A')); ui.render();
    assert.ok(ui.text().includes('《A》')); ui.unmount();
  });
  const studioResults = (prefix, count = 5) => Array.from({ length: count }, (_, index) => ({
    series_id: `90000${index}`,
    series_title: `${prefix}${index + 1}`,
    episode_count: 40 + index,
    tags: index === 2 ? ['特别题材'] : ['爱情'],
    completion_status: index % 2 ? 'ongoing' : 'completed',
  }));
  const posterCards = ui => ui.nodes().filter(n => typeof n.props.className === 'string'
    && n.props.className.includes('hg-poster-card') && !n.props.className.includes('hg-skeleton'));
  const refreshStudio = ui => ui.find(n => typeof n.props.onRefresh === 'function').props.onRefresh();
  await test('browse studio renders the featured hero, poster wall and catalog filters', async () => {
    const requests = [];
    const ui = await mount('Browse', {
      getSeriesList: async () => [],
      browseCategories: async () => [{ slug: 'real-drama', label: '真人剧' }, { slug: 'comic-drama', label: '漫剧' }],
      browseList: async request => { requests.push(request); return { success: true, results: studioResults('片库'), total: 48, genres: [{ slug: 'romance', label: '爱情' }] }; },
    });
    await ui.flush();
    assert.equal(requests.length, 1);
    assert.ok(ui.text().includes('本期主推'), 'hero feature must render');
    assert.ok(ui.text().includes('片库1'), 'hero uses the first result');
    assert.equal(posterCards(ui).length, 4, 'the poster wall keeps the remaining results');
    assert.ok(ui.text().includes('共 48 部'));
    assert.ok(ui.button('真人剧') && ui.button('漫剧'), 'category pills must render');
    assert.ok(ui.button('爱情'), 'genre chips must render');
    ui.unmount();
  });
  await test('browse studio refresh keeps the last good wall when the source fails', async () => {
    let fail = false;
    const ui = await mount('Browse', {
      getSeriesList: async () => [],
      browseCategories: async () => [{ slug: 'real-drama', label: '真人剧' }],
      browseList: async () => fail ? { success: false, error: '刷新失败示例' }
        : { success: true, results: studioResults('刷新前'), total: 48 },
    });
    await ui.flush();
    const before = posterCards(ui).length;
    assert.equal(before, 4);
    fail = true;
    refreshStudio(ui); await ui.flush();
    assert.equal(posterCards(ui).length, before, 'a failed refresh must keep the previous wall');
    assert.ok(ui.text().includes('仍显示上次片单'));
    assert.ok(ui.text().includes('刷新失败示例'));
    ui.unmount();
  });
  await test('browse studio category switches isolate late responses and restore their cache', async () => {
    const late = deferred();
    let calls = 0;
    const ui = await mount('Browse', {
      getSeriesList: async () => [],
      browseCategories: async () => [{ slug: 'real-drama', label: '真人剧' }, { slug: 'comic-drama', label: '漫剧' }],
      browseList: async request => {
        calls++;
        if (request.category === 'real-drama' && calls === 2) return late.promise;
        return { success: true, results: studioResults(request.category === 'comic-drama' ? '漫剧片' : '真人片', 5), total: 48 };
      },
    });
    await ui.flush();
    ui.button('真人剧').props.onClick(); await ui.flush();
    ui.button('漫剧').props.onClick(); await ui.flush();
    assert.ok(ui.text().includes('漫剧片2'), 'the current category must render');
    late.resolve({ success: true, results: studioResults('过期真人片', 5), total: 48 }); await ui.flush();
    assert.ok(!ui.text().includes('过期真人片'), 'a late response for the previous category must be ignored');
    ui.button('真人剧').props.onClick(); await ui.flush();
    assert.ok(ui.text().includes('真人片2'), 'returning must load the category again');
    ui.unmount();
  });
  await test('browse studio channel switch persists and keeps late app replies out', async () => {
    const calls = [];
    const late = deferred();
    const storage = memoryStorage({});
    const ui = await mount('Browse', {
      getSeriesList: async () => [],
      browseCategories: async () => [{ slug: 'real-drama', label: '真人剧' }],
      browseList: async request => {
        calls.push(request);
        if (request.catalogChannel !== 'web') return late.promise;
        return { success: true, results: [{ series_id: '7000001', series_title: '官网片单', total: 12 }], total: 12 };
      },
    }, {}, storage);
    await ui.flush();
    ui.find(n => typeof n.props.onChannel === 'function').props.onChannel('web'); await ui.flush();
    assert.equal(calls.at(-1).catalogChannel, 'web');
    assert.equal(storage.getItem('hongguo.catalog.channel.v1'), 'web');
    assert.ok(ui.text().includes('官网片单'));
    late.resolve({ success: true, results: [{ series_id: '8000001', series_title: '过期App片单' }], total: 48 }); await ui.flush();
    assert.ok(!ui.text().includes('过期App片单'));
    ui.unmount();
  });
  await test('browse studio live query filters the poster wall without hiding the hero', async () => {
    const ui = await mount('Browse', {
      getSeriesList: async () => [],
      browseCategories: async () => [{ slug: 'real-drama', label: '真人剧' }],
      browseList: async () => ({ success: true, results: [
        { series_id: '1', series_title: '主推剧', episode_count: 20 },
        { series_id: '2', series_title: '副推剧', episode_count: 21 },
        { series_id: '3', series_title: '侧推剧', episode_count: 22 },
        { series_id: '4', series_title: '普通剧', episode_count: 23 },
        { series_id: '5', series_title: '特别剧', tags: ['特别题材'], episode_count: 24 },
        { series_id: '6', series_title: '另一部', episode_count: 25 },
      ], total: 6 }),
    }, { liveQuery: '特别' });
    await ui.flush();
    assert.ok(ui.text().includes('主推剧'), 'hero stays visible while filtering');
    assert.equal(posterCards(ui).length, 1, 'only matching posters remain');
    assert.ok(ui.text().includes('已筛选 1 部'));
    ui.unmount();
  });
  await test('all-source search merges both sources and resolves the original source ID', async () => {
    const first = deferred(), second = deferred(), calls = [], resolved = [], picked = [];
    const ui = await mount('SearchPanel', { searchSeries: (kw, options) => { calls.push([kw, options.source]); return options.source === 'hongguo' ? first.promise : options.source === 'xifan' ? second.promise : Promise.resolve({ success: true, results: [] }); }, searchResolve: async id => { resolved.push(id); return ok(detail(id)); } }, { onSelectSeries: d => picked.push(d) });
    assert.equal(ui.find(n => n.props['aria-label'] === '短剧来源').props.value, 'all');
    assert.ok(ui.find(n => n.type === 'option' && n.props.value === 'all'));
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '同名剧' } }); ui.render(); ui.button('搜索').props.onClick();
    assert.deepEqual(calls, [['同名剧', 'hongguo'], ['同名剧', 'xifan'], ['同名剧', 'hema']], 'all searches start without waiting for each other');
    second.resolve({ success: true, results: [{ series_id: 'xifan:test:123', series_title: '同名剧' }] });
    first.resolve({ success: true, results: [{ series_id: '123', series_title: '同名剧' }] }); await ui.flush();
    const cards = ui.nodes().filter(n => n.props.className?.startsWith('search-card '));
    assert.equal(cards.length, 2, 'same title across sources must remain separately selectable');
    assert.ok(ui.nodes().some(n => n.props.className === 'badge' && n.children.includes('红果短剧')));
    assert.ok(ui.nodes().some(n => n.props.className === 'badge' && n.children.includes('西饭短剧')));
    cards[1].props.onClick(); await ui.flush(); assert.equal(resolved[0], 'xifan:test:123'); assert.equal(picked[0].series_id, 'xifan:test:123'); ui.unmount();
  });
  await test('season search ranks matching titles and exposes supplemental failures without hiding results', async () => {
    const exact = { series_id: '123', series_title: '双子房客' }, next = { series_id: '124', series_title: '双子房客第三季' };
    const ui = await mount('SearchPanel', { searchSeries: async (_kw, { source }) => source === 'hongguo'
      ? { success: true, results: [{ series_id: '125', series_title: '其他短剧' }, next, exact, exact], partial: true, error: '补充搜索未完成：连接超时' }
      : { success: true, results: [] } });
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '双子房客' } }); ui.render(); ui.button('搜索').props.onClick(); await ui.flush();
    const cards = ui.nodes().filter(n => n.props.className?.startsWith('search-card '));
    assert.deepEqual(cards.map(card => card.props.title), ['点击查看并下载: 双子房客', '点击查看并下载: 双子房客第三季', '点击查看并下载: 其他短剧']);
    assert.ok(ui.text().includes('找到 2 部标题匹配短剧')); assert.ok(ui.text().includes('其他结果（排在后面）'));
    assert.ok(ui.text().includes('补充搜索未完成：连接超时')); assert.ok(ui.find(n => n.props.role === 'status'));
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '新的剧名' } }); ui.render();
    assert.ok(!ui.text().includes('补充搜索未完成')); ui.unmount();
  });
  await test('all-source search keeps successful results when the other source fails', async () => {
    for (const failure of [{ success: false, error: '来源暂不可用' }, new Error('连接超时')]) {
      const ui = await mount('SearchPanel', { searchSeries: async (kw, { source }) => { if (source === 'hongguo') return { success: true, results: [{ series_id: '123', series_title: '仍可查看' }] }; if (failure instanceof Error) throw failure; return failure; } });
      ui.find(n => n.type === 'input').props.onChange({ target: { value: '剧名' } }); ui.render(); ui.button('搜索').props.onClick(); await ui.flush();
      assert.ok(ui.text().includes('仍可查看')); assert.ok(ui.find(n => n.props.role === 'alert'), 'failed source must not be silently omitted');
      assert.ok(ui.text().includes(failure.message || failure.error)); assert.ok(!ui.text().includes('没有找到相关短剧')); ui.unmount();
    }
  });
  await test('all-source search failures are not shown as an empty successful search', async () => {
    const ui = await mount('SearchPanel', { searchSeries: async () => ({ success: false, error: '网络断开' }) });
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '剧名' } }); ui.render(); ui.button('搜索').props.onClick(); await ui.flush();
    assert.ok(ui.find(n => n.props.role === 'alert')); assert.ok(!ui.text().includes('没有找到相关短剧')); ui.unmount();
  });
  await test('load more locks duplicate clicks before a render', async () => {
    const pending = deferred(); let calls = 0;
    const ui = await mount('SearchPanel', {
      searchSeries: async (_kw, { source }) => ({ success: true, results: source === 'hongguo' ? [{ series_id: '1000001', series_title: '首屏' }] : [], channel: 'web', page: 1, hasMore: source === 'hongguo' }),
      searchSeriesMore: () => { calls++; return pending.promise; },
    });
    ui.find(n => n.props['aria-label'] === '搜索短剧名称').props.onChange({ target: { value: '剧名' } }); ui.render();
    await ui.button('搜索').props.onClick(); await ui.flush();
    const click = ui.button('加载更多').props.onClick;
    const first = click(), duplicate = click();
    assert.equal(calls, 1, 'a duplicate click must not issue another request for the same page');
    pending.resolve({ success: true, results: [], page: 2, hasMore: false });
    await Promise.all([first, duplicate]); await ui.flush(); ui.unmount();
  });
  for (const transition of ['keyword', 'source', 'search', 'active']) await test(`load more stale completion preserves the new lock after ${transition}`, async () => {
    const old = deferred(), current = deferred(); let calls = 0;
    const ui = await mount('SearchPanel', {
      searchSeries: async (_kw, { source }) => ({ success: true, results: [{ series_id: `${source}:1`, series_title: '当前首屏' }], channel: 'web', page: 1, hasMore: true }),
      searchSeriesMore: () => { calls++; return calls === 1 ? old.promise : current.promise; },
    });
    const source = () => ui.find(n => n.props['aria-label'] === '短剧来源');
    const input = () => ui.find(n => n.props['aria-label'] === '搜索短剧名称');
    source().props.onChange({ target: { value: 'hongguo' } }); ui.render();
    input().props.onChange({ target: { value: '旧词' } }); ui.render();
    await ui.button('搜索').props.onClick(); await ui.flush();
    const oldTask = ui.button('加载更多').props.onClick(); await ui.flush();
    if (transition === 'keyword') { input().props.onChange({ target: { value: '新词' } }); ui.render(); }
    if (transition === 'source') { source().props.onChange({ target: { value: 'hema' } }); ui.render(); }
    if (transition === 'active') { ui.setProps({ active: false }); ui.setProps({ active: true }); await ui.flush(); }
    else { await ui.button('搜索').props.onClick(); await ui.flush(); }
    const more = ui.button('加载更多');
    assert.ok(more && !more.props.disabled, 'returning to the page must allow a fresh paging request');
    const currentTask = more.props.onClick(); await ui.flush();
    old.resolve({ success: true, results: [{ series_id: '9999999', series_title: '过期第二页' }], channel: 'web', page: 2, hasMore: false });
    await oldTask; await ui.flush();
    assert.ok(ui.button('加载中…')?.props.disabled, 'an obsolete completion cannot unlock the current request');
    assert.ok(!ui.text().includes('过期第二页'), 'cancelled paging must not append its results');
    current.resolve({ success: true, results: [{ series_id: '8888888', series_title: '当前第二页' }], channel: 'web', page: 2, hasMore: false });
    await currentTask; await ui.flush();
    assert.ok(ui.text().includes('当前第二页')); ui.unmount();
  });
  await test('load more deadline keeps completed sources and retries only the unfinished page', async () => {
    const old = deferred(), retry = deferred(), calls = [];
    const ui = await mount('SearchPanel', {
      searchSeries: async (_kw, { source }) => ({ success: true, results: source === 'xifan' ? [] : [{ series_id: `${source}:1`, series_title: `${source}首屏` }], channel: 'web', page: 1, cursor: { page: 1 }, hasMore: source !== 'xifan' }),
      searchSeriesMore: (_kw, options) => {
        calls.push(options);
        if (options.source === 'hongguo') return Promise.resolve({ success: true, results: [{ series_id: '1000002', series_title: '已完成第二页' }], channel: 'web', page: 2, hasMore: false });
        return calls.filter(call => call.source === 'hema').length === 1 ? old.promise : retry.promise;
      },
    });
    ui.find(n => n.props['aria-label'] === '搜索短剧名称').props.onChange({ target: { value: '剧名' } }); ui.render();
    await ui.button('搜索').props.onClick(); await ui.flush();
    const firstTask = ui.button('加载更多').props.onClick(); await ui.flush();
    ui.advanceTimers(25000); await ui.flush();
    assert.ok(ui.text().includes('已完成第二页'), 'one hanging source must not discard a completed page');
    assert.ok(ui.text().includes('河马短剧') && ui.text().includes('超时'));
    assert.ok(!ui.button('加载更多').props.disabled, 'the deadline must release its own request lock');
    const nextTask = ui.button('加载更多').props.onClick(); await ui.flush();
    assert.equal(calls.length, 3, 'a completed source must not be requested again');
    assert.equal(calls[2].source, 'hema'); assert.equal(calls[2].page, 2); assert.equal(calls[2].cursor.page, 1);
    old.resolve({ success: true, results: [{ series_id: 'hema:8', series_title: '超时迟到页' }], channel: 'web', page: 2, hasMore: false });
    await firstTask; await ui.flush();
    assert.ok(ui.button('加载中…')?.props.disabled); assert.ok(!ui.text().includes('超时迟到页'));
    retry.resolve({ success: true, results: [{ series_id: 'hema:2', series_title: '重试第二页' }], channel: 'web', page: 2, hasMore: false });
    await nextTask; await ui.flush();
    assert.ok(ui.text().includes('已完成第二页') && ui.text().includes('重试第二页'));
    assert.equal(ui.button('加载更多'), undefined); ui.unmount();
  });
  await test('load more follows the first-page channel and merges results', async () => {
    const calls = [];
    const ui = await mount('SearchPanel', {
      searchSeries: async (_kw, { source }) => source === 'hongguo'
        ? { success: true, results: [{ series_id: '1000001', series_title: '第一部' }], channel: 'web', page: 1, hasMore: true, cursor: { page: 1, nextPage: 2 } }
        : { success: true, results: [] },
      searchSeriesMore: async (_kw, options) => {
        calls.push(options);
        return { success: true, results: [{ series_id: '1000002', series_title: '第二部' }], channel: 'web', page: 2, hasMore: false, cursor: { page: 2, nextPage: null } };
      },
    });
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '连载剧' } }); ui.render();
    ui.button('搜索').props.onClick(); await ui.flush();
    assert.ok(ui.text().includes('第一部'));
    await ui.button('加载更多').props.onClick(); await ui.flush();
    assert.equal(calls[0].source, 'hongguo');
    assert.equal(calls[0].channel, 'web');
    assert.equal(calls[0].page, 2);
    assert.equal(calls[0].cursor.page, 1);
    assert.equal(calls[0].cursor.nextPage, 2);
    assert.ok(ui.text().includes('第二部'), 'the second page must be merged into the list');
    assert.equal(ui.button('加载更多'), undefined, 'the button must disappear when no source has more');
    ui.unmount();
  });
  await test('empty hongguo results open the source page for the searched keyword', async () => {
    const opened = [];
    const ui = await mount('SearchPanel', {
      searchSeries: async () => ({ success: true, results: [] }),
      searchWindowShow: async (...args) => { opened.push(args); return { success: true }; },
    });
    ui.find(n => n.props['aria-label'] === '短剧来源').props.onChange({ target: { value: 'hongguo' } }); ui.render();
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '谁说 纨绔' } }); ui.render();
    ui.button('搜索').props.onClick(); await ui.flush();
    await ui.button('打开来源页面').props.onClick(); await ui.flush();
    assert.deepEqual(opened[0], [true, `https://hongguoduanju.com/search/${encodeURIComponent('谁说 纨绔')}`]);
    ui.unmount();
  });
  await test('a search timeout still keeps results from sources that already finished', async () => {
    const pending = deferred();
    const ui = await mount('SearchPanel', { searchSeries: (kw, options) => options.source === 'hongguo'
      ? pending.promise
      : Promise.resolve({ success: true, results: [{ series_id: 'X', series_title: '先返回的剧' }] }) });
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '剧名' } }); ui.render();
    ui.button('搜索').props.onClick(); await ui.flush(); await ui.flush();
    assert.ok(ui.text().includes('先返回的剧'), 'a fast source must render before a slow source finishes');
    ui.advanceTimers(26000); await ui.flush();
    assert.ok(ui.text().includes('先返回的剧'), 'completed sources must stay visible after another source times out');
    assert.ok(ui.text().includes('未返回结果'), 'the unfinished source must be named');
    assert.ok(ui.find(n => n.props.role === 'alert'), 'the timeout must be announced');
    pending.resolve({ success: true, results: [] }); await ui.flush(); ui.unmount();
  });
  await test('a failed progressive search pick stops loading and permits the same search again', async () => {
    const slow = deferred(); let calls = 0;
    const ui = await mount('SearchPanel', {
      searchSeries: (_kw, options) => ++calls === 1 && options.source === 'hongguo'
        ? slow.promise
        : Promise.resolve({ success: true, results: [{ series_id: options.source + ':1', series_title: '先返回的剧' }] }),
      searchResolve: async () => ({ success: false, error: '详情解析失败示例' }),
    });
    await ui.flush();
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '剧名' } }); ui.render();
    ui.button('搜索').props.onClick(); await ui.flush();
    const card = ui.find(n => n.props.className?.startsWith('search-card '));
    assert.ok(card, 'completed sources must be selectable while another source is pending');
    await card.props.onClick(); await ui.flush();
    assert.ok(ui.text().includes('详情解析失败示例'));
    assert.equal(ui.button('搜索').props.disabled, false, 'a failed detail pick must leave search enabled');
    ui.advanceTimers(26000); await ui.flush();
    assert.ok(!ui.text().includes('正在寻找相关短剧'));
    ui.button('搜索').props.onClick(); await ui.flush();
    assert.equal(calls, 6, 'the same keyword must start a new search even while an old source is pending');
    slow.resolve({ success: true, results: [{ series_id: 'old', series_title: '过期结果' }] }); await ui.flush();
    assert.ok(!ui.text().includes('过期结果'));
    assert.equal(ui.button('搜索').props.disabled, false);
    ui.unmount();
  });

  await test('a stuck all-source search stops spinning after the safety timeout', async () => {
    const pending = deferred();
    const ui = await mount('SearchPanel', { searchSeries: () => pending.promise });
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '剧名' } }); ui.render();
    ui.button('搜索').props.onClick(); await ui.flush();
    ui.advanceTimers(26000); await ui.flush();
    assert.ok(ui.text().includes('搜索超时'), 'a stuck search must surface a timeout');
    assert.ok(!ui.text().includes('正在寻找相关短剧'), 'loading copy must stop after the timeout');
    pending.resolve({ success: true, results: [] }); await ui.flush(); ui.unmount();
  });

  await test('xifan search source change ignores late searches and detail picks', async () => {
    const old = deferred(), pick = deferred(), picked = []; const calls = [];
    const ui = await mount('SearchPanel', { searchSeries: (kw, options) => { calls.push(options); return options?.source === 'xifan' ? Promise.resolve({ success: true, results: [{ series_id: 'X', series_title: '西饭搜索' }] }) : old.promise; }, searchResolve: () => pick.promise }, { onSelectSeries: d => picked.push(d) });
    ui.find(n => n.type === 'input').props.onChange({ target: { value: '剧名' } }); ui.render(); ui.button('搜索').props.onClick(); ui.render();
    const source = ui.find(n => n.props['aria-label'] === '短剧来源'); assert.ok(source, 'source selector missing');
    source.props.onChange({ target: { value: 'xifan' } }); ui.render(); ui.button('搜索').props.onClick(); await ui.flush();
    old.resolve({ success: true, results: [{ series_id: 'H', series_title: '旧搜索' }] }); await ui.flush();
    assert.ok(ui.text().includes('西饭搜索')); assert.ok(!ui.text().includes('旧搜索'));
    ui.find(n => n.props.className?.startsWith('search-card ')).props.onClick(); ui.render();
    ui.find(n => n.props['aria-label'] === '短剧来源').props.onChange({ target: { value: 'hongguo' } }); ui.render();
    pick.resolve(ok(detail('X'))); await ui.flush(); assert.equal(picked.length, 0); assert.equal(calls[0].source, 'hongguo'); ui.unmount();
  });
  await test('xifan merge progress retains completed episode count', async () => {
    let update;
    const ui = await mount('DownloadManager', { getDownloadTasks: async () => [], getSeriesList: async () => [], getMergeTasks: async () => [{ id: 'm', seriesTitle: '合并', total: 72, done: 0, progress: 0, status: 'running' }], onMergeProgress: fn => { update = fn; return () => {}; } });
    await ui.flush(); update({ id: 'm', progress: 35, done: 24 }); ui.render(); assert.ok(ui.text().includes('24/72 集')); ui.unmount();
  });
  await test('app navigation keeps visited pages and marks background pages inactive', async () => {
    let navigate;
    const ui = await mount('../App', { getAppInfo: async () => ({ platform: 'darwin' }), onNavigate: fn => { navigate = fn; return () => {}; } });
    await ui.flush();
    navigate({ page: 'browse' }); ui.render();
    navigate({ page: 'settings' }); ui.render();
    assert.ok(ui.find(n => n.props['data-page'] === 'browse')?.props.hidden, 'browse must remain mounted but hidden');
    assert.equal(ui.find(n => n.props['data-page'] === 'settings')?.props.hidden, false);
    navigate({ page: 'player' }); ui.render(); navigate({ page: 'browse' }); ui.render();
    const player = ui.find(n => n.props['data-page'] === 'recommend');
    assert.ok(player?.props.hidden, 'visited recommend/player must be retained');
    assert.equal(player.children[0]?.children[0]?.props.active, false, 'hidden player must receive inactive state');
    assert.equal(ui.nodes().filter(n => n.props['data-page'] === 'browse').length, 1);
    ui.unmount();
  });
  await test('app ordinary navigation exits theater mode cleanly and restores on replay', async () => {
    let navigate;
    const ui = await mount('../App', { getAppInfo: async () => ({ platform: 'darwin' }), onNavigate: fn => { navigate = fn; return () => {}; } });
    await ui.flush(); navigate({ page: 'player', payload: { seriesId: 'A', vidIndex: 2 } }); ui.render();
    const player = () => ui.find(n => n.props['data-page'] === 'recommend').children[0].children[0];
    const target = player().props.theaterTarget;
    assert.equal(target.seriesId, 'A'); assert.equal(target.vidIndex, 2);
    assert.equal(player().props.theaterMode, true);
    navigate({ page: 'download' }); ui.render();
    assert.equal(player().props.theaterMode, false, 'leaving playback must exit theater mode');
    assert.equal(player().props.theaterTarget, null, 'leaving playback must clear theaterTarget');
    navigate({ page: 'player', payload: { seriesId: 'A', vidIndex: 2 } }); ui.render();
    assert.equal(player().props.theaterMode, true);
    assert.equal(player().props.theaterTarget.seriesId, 'A');
    assert.equal(player().props.theaterTarget.vidIndex, 2);
    ui.unmount();
  });
  await test('search keyboard ignores IME confirmation and duplicate Enter', async () => {
    const pending = deferred(); let calls = 0;
    const ui = await mount('SearchPanel', { searchSeries: () => { calls++; return pending.promise; } });
    const input = () => ui.find(n => n.props['aria-label'] === '搜索短剧名称');
    input().props.onChange({ target: { value: '短剧' } }); ui.render();
    input().props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true }, preventDefault() {} });
    assert.equal(calls, 0, 'confirming an IME candidate must not search');
    input().props.onKeyDown({ key: 'Enter', preventDefault() {} });
    input().props.onKeyDown({ key: 'Enter', preventDefault() {} }); ui.render();
    input().props.onKeyDown({ key: 'Enter', preventDefault() {} });
    assert.equal(calls, 3, 'same pending all-source search must call each source only once');
    pending.resolve({ success: true, results: [] }); await ui.flush(); ui.unmount();
  });
  await test('resolve keyboard ignores IME confirmation and duplicate Enter', async () => {
    const pending = deferred(); let calls = 0;
    const ui = await mount('HongguoDownload', { hongguoResolve: () => { calls++; return pending.promise; } });
    ui.button('粘贴链接').props.onClick(); ui.render();
    const input = () => ui.find(n => n.props['aria-label'] === '短剧分享链接或剧集 ID');
    input().props.onChange({ target: { value: 'A' } }); ui.render();
    input().props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true }, preventDefault() {} });
    assert.equal(calls, 0);
    input().props.onKeyDown({ key: 'Enter', preventDefault() {} }); input().props.onKeyDown({ key: 'Enter', preventDefault() {} });
    assert.equal(calls, 1); pending.resolve(ok(detail('A'))); await ui.flush(); ui.unmount();
  });
  await test('proxy test ignores results after the draft changes or closes', async () => {
    const pending = deferred();
    const ui = await mount('Settings', { getSettings: async () => ({ proxy_enabled: true, proxy_mode: 'custom', proxy_host: '127.0.0.1', proxy_port: 7890 }), testProxy: () => pending.promise });
    await ui.flush(); ui.button('配置代理').props.onClick(); ui.render(); ui.button('测试连接').props.onClick(); ui.render();
    ui.find(n => n.props['aria-label'] === '代理端口').props.onChange({ target: { value: '7891' } }); ui.render();
    pending.resolve({ success: true, message: 'OLD_CONFIG_OK' }); await ui.flush();
    assert.ok(!ui.text().includes('OLD_CONFIG_OK'), 'old test result must not describe the edited draft'); ui.unmount();
  });
  await test('proxy password save and clear refresh the UI without replaying credentials', async () => {
    let stored = { proxy_enabled: true, proxy_mode: 'custom', proxy_host: '127.0.0.1', proxy_port: 7890, proxy_username: 'test-user', proxy_password: '' };
    const submitted = [];
    const ui = await mount('Settings', {
      getSettings: async () => {
        const { proxy_password, clear_proxy_password, ...visible } = stored;
        return { ...visible, proxy_password_set: !!proxy_password };
      },
      saveSettings: async next => {
        submitted.push({ ...next });
        stored = { ...stored, ...next, proxy_password: next.clear_proxy_password ? '' : next.proxy_password || stored.proxy_password };
        return { success: true };
      },
    });
    await ui.flush();
    ui.button('配置代理').props.onClick(); ui.render();
    const password = () => ui.find(n => n.props['aria-label'] === '代理密码');
    password().props.onChange({ target: { value: 'fixture-password' } }); ui.render();
    await ui.button('保存并生效').props.onClick(); await ui.flush();
    assert.equal(stored.proxy_password, 'fixture-password');
    assert.equal(ui.find(n => n.props.role === 'dialog'), undefined);
    ui.button('配置代理').props.onClick(); ui.render();
    assert.equal(password().props.value, '');
    assert.equal(password().props.placeholder, '已保存，留空表示不修改');
    assert.ok(ui.button('清除已保存密码'), 'first password save must immediately enable clearing');
    ui.button('取消').props.onClick(); ui.render();
    ui.find(n => n.props['aria-label'] === '优先使用红果 App 搜索').props.onChange({ target: { checked: true } }); ui.render();
    await ui.button('保存设置').props.onClick(); await ui.flush();
    assert.equal(Object.hasOwn(submitted.at(-1), 'proxy_password'), false, 'ordinary save must not replay the password');
    ui.button('配置代理').props.onClick(); ui.render();
    ui.button('清除已保存密码').props.onClick(); ui.render();
    await ui.button('保存并生效').props.onClick(); await ui.flush();
    assert.equal(stored.proxy_password, '');
    ui.button('配置代理').props.onClick(); ui.render();
    assert.equal(password().props.placeholder, '密码');
    assert.equal(ui.button('清除已保存密码'), undefined, 'cleared password must not appear saved');
    ui.button('取消').props.onClick(); ui.render();
    ui.find(n => n.props['aria-label'] === '优先使用红果 App 搜索').props.onChange({ target: { checked: false } }); ui.render();
    await ui.button('保存设置').props.onClick(); await ui.flush();
    assert.equal(Object.hasOwn(submitted.at(-1), 'proxy_password'), false);
    assert.equal(Object.hasOwn(submitted.at(-1), 'clear_proxy_password'), false);
    assert.equal(stored.proxy_password, '');
    ui.unmount();
  });
  await test('settings failed save reports the reason and retains the draft', async () => {
    const ui = await mount('Settings', { getSettings: async () => ({ root: '/old' }), saveSettings: async () => ({ success: false, error: '磁盘空间不足' }) });
    await ui.flush(); ui.find(n => n.props['aria-label'] === '优先使用红果 App 搜索').props.onChange({ target: { checked: true } }); ui.render();
    await ui.button('保存设置').props.onClick(); ui.render();
    assert.ok(ui.text().includes('磁盘空间不足')); assert.equal(ui.find(n => n.props['aria-label'] === '优先使用红果 App 搜索').props.checked, true);
    assert.ok(!ui.text().includes('已保存')); ui.unmount();
  });
  await test('settings reactivation reflects playback switches while keeping the draft', async () => {
    let stored = { root: '/old', auto_delete_watched: false, cache_next_episode: false, compat_mode: false };
    const ui = await mount('Settings', { getSettings: async () => ({ ...stored }) });
    await ui.flush();
    ui.find(n => n.props['aria-label'] === '优先使用红果 App 搜索').props.onChange({ target: { checked: true } }); ui.render();
    ui.setProps({ active: false });
    stored = { ...stored, auto_delete_watched: true, cache_next_episode: true, compat_mode: true };
    ui.setProps({ active: true }); await ui.flush();
    const label = text => ui.find(n => n.type === 'label' && n.children.some(child => child?.props?.className === 'proxy-switch-text' && child.children[0] === text));
    for (const [text, key] of [['看完自动清理', 'auto_delete_watched'], ['缓存后续 2 集', 'cache_next_episode'], ['自动兼容模式', 'compat_mode']]) {
      const control = label(text);
      assert.ok(control, text);
      assert.equal(control.children.find(n => n?.type === 'input').props.checked, stored[key], `${text} must reflect the latest playback setting`);
    }
    assert.equal(ui.find(n => n.props['aria-label'] === '优先使用红果 App 搜索').props.checked, true, 'refreshing must keep the unsaved draft');
    ui.unmount();
  });
  await test('settings retained drafts preserve newer playback options and retry explicit edits', async () => {
    let stored = { root: '/old', auto_delete_watched: true, cache_next_episode: true, compat_mode: true };
    let fail = true;
    const submitted = [];
    const ui = await mount('Settings', {
      getSettings: async () => ({ ...stored }),
      saveSettings: async next => {
        submitted.push({ ...next });
        if (fail) return { success: false, error: '磁盘空间不足' };
        stored = { ...stored, ...next };
        return { success: true };
      },
    });
    await ui.flush();
    ui.find(n => n.props['aria-label'] === '优先使用红果 App 搜索').props.onChange({ target: { checked: true } }); ui.render();
    ui.setProps({ active: false });
    stored = { ...stored, auto_delete_watched: false, cache_next_episode: false, compat_mode: false };
    ui.setProps({ active: true }); await ui.flush();
    await ui.button('保存设置').props.onClick(); await ui.flush();
    assert.equal(Object.hasOwn(submitted.at(-1), 'auto_delete_watched'), false, 'unrelated save must not resubmit stale auto-delete');
    assert.equal(ui.find(n => n.props['aria-label'] === '优先使用红果 App 搜索').props.checked, true, 'failed save retains draft');
    fail = false;
    await ui.button('保存设置').props.onClick(); await ui.flush();
    assert.equal(stored.search_app_enabled, true);
    for (const key of ['auto_delete_watched', 'cache_next_episode', 'compat_mode']) assert.equal(stored[key], false, `preserve latest ${key}`);
    const autoDelete = ui.find(n => n.type === 'label' && n.children.some(child => child?.props?.className === 'proxy-switch-text' && child.children[0] === '看完自动清理'));
    autoDelete.children.find(n => n?.type === 'input').props.onChange({ target: { checked: true } }); ui.render();
    await ui.button('保存设置').props.onClick(); await ui.flush();
    assert.equal(stored.auto_delete_watched, true, 'explicit user edit must still apply');
    stored.auto_delete_watched = false;
    ui.find(n => n.props['aria-label'] === '优先使用红果 App 搜索').props.onChange({ target: { checked: false } }); ui.render();
    await ui.button('保存设置').props.onClick(); await ui.flush();
    assert.equal(stored.auto_delete_watched, false, 'successful save clears the earlier edit intent');
    ui.unmount();
  });
  process.exitCode = failures ? 1 : 0;
})();
