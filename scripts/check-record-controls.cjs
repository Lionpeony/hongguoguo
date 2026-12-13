// In-memory records only. Never reads the user's local storage or Electron profile.
const i18nStub = { t: require('../src/i18n/translator.mjs').formatMessage, useLanguage() {}, getLanguage: () => 'zh-CN' };
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function fixture() {
  const storage = new Map(), events = new Map();
  const window = {
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name),
    dispatchEvent: event => events.get(event.type)?.(event), electronAPI: {},
  };
  // 组件现在复用 src/lib/preferences.mjs 等纯函数模块：按相对路径加载真实实现，
  // 其余未知依赖（样式、图标、子组件）仍用空桩，保持这些测试不触网、不写用户数据。
  const sourceRoot = path.join(__dirname, '../src');
  const sourceModules = new Map();
  const loadSource = file => {
    if (sourceModules.has(file)) return sourceModules.get(file).exports;
    const mod = { exports: {} };
    sourceModules.set(file, mod);
    const code = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'js', format: 'cjs' }).code;
    vm.runInNewContext(code, {
      module: mod, exports: mod.exports,
      require: name => {
        if (name.startsWith('.')) {
          const base = path.resolve(path.dirname(file), name);
          for (const candidate of [base, `${base}.mjs`, `${base}.js`]) if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return loadSource(candidate);
        }
        return {};
      },
      window, Event, CustomEvent, console, setTimeout, clearTimeout,
    });
    return mod.exports;
  };
  const resolveSource = (fromFile, name) => {
    if (!name.endsWith('.mjs')) return null;
    const file = path.resolve(path.dirname(path.join(sourceRoot, fromFile)), name);
    return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
  };
  const load = (file, imports = {}) => {
    const module = { exports: {} };
    const code = transformSync(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), { loader: file.endsWith('.jsx') ? 'jsx' : 'js', format: 'cjs' }).code;
    vm.runInNewContext(code, { module, exports: module.exports, require: name => name === '../i18n' ? i18nStub : name === './historyGroups.mjs' ? require('../src/components/historyGroups.mjs') : resolveSource(file, name) ? loadSource(resolveSource(file, name)) : name === '../localLibrary' ? loadSource(path.join(sourceRoot, 'localLibrary.js')) : imports[name] || {}, window, Event, setTimeout, clearTimeout });
    return module.exports;
  };
  const mount = (file, imports = {}, props = {}) => {
    let cursor = 0, tree;
    const slots = [], effects = [], cleanups = [];
    const react = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
      useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
      useRef: initial => { const i = cursor++; return slots[i] ||= { current: initial }; },
      useMemo: fn => { cursor++; return fn(); },
      useEffect: (fn, deps) => { const i = cursor++; if (!slots[i] || deps.some((v, j) => !Object.is(v, slots[i][j]))) { slots[i] = deps; effects.push(fn); } },
    };
    react.useLayoutEffect = react.useEffect;
    const component = load(file, { ...imports, react }).default;
    const render = () => { cursor = 0; tree = component(props); effects.splice(0).forEach(fn => { const cleanup = fn(); if (cleanup) cleanups.push(cleanup); }); };
    const nodes = () => { const result = []; const visit = n => { if (!n || typeof n !== 'object') return; result.push(n); n.children?.forEach(visit); }; visit(tree); return result; };
    render();
    return { render, nodes, find: fn => nodes().find(fn), unmount: () => cleanups.splice(0).forEach(fn => fn()), flush: async () => { for (let i = 0; i < 8; i++) { await Promise.resolve(); render(); } } };
  };
  return { storage, window, load, mount };
}

test('one search history term is removed and a failed write keeps stored history', () => {
  const h = fixture(), search = h.load('searchHistory.js');
  search.saveSearchTerm('甲'); search.saveSearchTerm('乙');
  assert.equal(typeof search.removeSearchTerm, 'function');
  assert.equal(JSON.stringify(search.removeSearchTerm('甲')), '["乙"]');
  h.window.localStorage.setItem = () => { throw new Error('full'); };
  search.removeSearchTerm('乙');
  assert.equal(JSON.stringify(search.readSearchHistory()), '["乙"]', 'failed persistence must keep stored history intact');
});

test('favorite poster survives toggle and removal preserves other records and corrupt storage', () => {
  const h = fixture(), library = h.load('localLibrary.js');
  library.saveLocalSeries({ id: 'a', title: '甲', favorite: true, cover: 'https://fixture.invalid/poster.jpg' });
  library.saveLocalSeries({ id: 'b', title: '乙', favorite: true });
  let saved = library.saveLocalSeries({ id: 'a', title: '甲', favorite: false });
  assert.equal(saved.items.find(item => item.id === 'a').cover, 'https://fixture.invalid/poster.jpg');
  saved = library.removeLocalSeries('a');
  assert.equal(JSON.stringify(saved.items.map(item => item.id)), '["b"]');
  h.window.localStorage.setItem = () => { throw new Error('full'); };
  assert.match(library.removeLocalSeries('b').error, /full/);
  assert.equal(library.readLocalLibrary().items.length, 1);
  h.storage.set('hongguo:public-library:v1', '{broken');
  assert.ok(library.removeLocalSeries('b').error);
  assert.equal(h.storage.get('hongguo:public-library:v1'), '{broken');
});

test('search x deletes a term without selecting it or starting a search', async () => {
  const h = fixture(), search = h.load('searchHistory.js');
  search.saveSearchTerm('甲'); search.saveSearchTerm('乙');
  const media = { sources: [{ id: 'hongguo', label: '红果' }], revision: 0, loading: false };
  const ui = h.mount('components/SearchPanel.jsx', { '../searchHistory': search, './useMediaSources': { default: () => media, __esModule: true } });
  const remove = ui.find(n => n.props['aria-label'] === '删除搜索历史：甲');
  assert.ok(remove);
  remove.props.onClick(); await ui.flush();
  assert.equal(JSON.stringify(search.readSearchHistory()), '["乙"]');
  assert.equal(ui.find(n => n.type === 'input').props.value, '');
  assert.ok(!ui.find(n => n.props['aria-label'] === '删除搜索历史：甲'));
});

test('search dismisses native suggestions on container scroll and resize without losing the keyword', () => {
  const h = fixture(), search = h.load('searchHistory.js');
  const media = { sources: [{ id: 'hongguo', label: '红果' }], revision: 0, loading: false };
  const ui = h.mount('components/SearchPanel.jsx', { '../searchHistory': search, './useMediaSources': { default: () => media, __esModule: true } });
  const input = ui.find(n => n.type === 'input');
  let blurs = 0;
  input.props.ref.current = { blur: () => blurs++ };
  input.props.onChange({ target: { value: '测试剧名' } }); ui.render();
  h.window.dispatchEvent(new Event('scroll'));
  h.window.dispatchEvent(new Event('resize'));
  assert.equal(blurs, 2, 'native datalist must close when its anchor moves');
  assert.equal(ui.find(n => n.type === 'input').props.value, '测试剧名');
  ui.unmount();
  h.window.dispatchEvent(new Event('scroll'));
  h.window.dispatchEvent(new Event('resize'));
  assert.equal(blurs, 2, 'unmounted search must remove both listeners');
});

test('watch row removal calls only the removal API and retains row on error', async () => {
  const h = fixture(); let fail = true, calls = 0, removed = false;
  h.window.electronAPI = {
    getWatchHistory: async () => ({ success: true, results: removed ? [] : [{ series_id: 'a', series_title: '甲', vid_index: 1, total: 2, updatedAt: Date.now() }] }),
    removeWatchHistory: async id => { assert.equal(id, 'a'); calls++; if (!fail) removed = true; return fail ? { success: false, error: 'fixture failure' } : { success: true }; },
  };
  const ui = h.mount('components/WatchHistory.jsx'); await ui.flush();
  const remove = () => ui.find(n => n.props['aria-label'] === '移出 甲');
  assert.ok(remove());
  await remove().props.onClick({ stopPropagation() {} }); await ui.flush();
  assert.ok(remove(), 'failed persistence must retain the row');
  assert.ok(ui.find(n => n.props.role === 'alert'));
  fail = false; await remove().props.onClick({ stopPropagation() {} }); await ui.flush();
  assert.equal(calls, 2); assert.ok(!remove());
});

test('watch filters require completion evidence and retain resume, removal, counts and update behavior', async () => {
  const h = fixture(); let updated, played, removed;
  let rows = [
    { series_id: 'done', series_title: '已到片尾', vid_index: 2, total: 2, completed: true },
    { series_id: 'partial', series_title: '末集未完', vid_index: 2, total: 2, completed: false },
    { series_id: 'legacy', series_title: '旧记录', vid_index: 2, total: 2 },
  ].map(row => ({ ...row, currentTime: 30, updatedAt: Date.now() }));
  h.window.electronAPI = {
    getWatchHistory: async () => ({ success: true, results: rows }),
    onWatchHistoryUpdated: fn => { updated = fn; return () => {}; },
    playSeries: async request => { played = request; return { success: true }; },
    acknowledgeWatchUpdates: async () => ({ success: true }),
    removeWatchHistory: async id => { removed = id; rows = rows.filter(row => row.series_id !== id); return { success: true }; },
  };
  const ui = h.mount('components/WatchHistory.jsx'); await ui.flush();
  const filter = label => ui.find(n => n.type === 'button' && n.children.join('') === label);
  const visible = () => ui.nodes().filter(n => n.type === 'h3' && typeof n.props.title === 'string').map(n => n.props.title);
  assert.equal(filter('全部').props['aria-pressed'], true);
  assert.deepEqual(visible(), ['末集未完', '旧记录'], 'only unfinished rows belong to the watching list');
  filter('已完结').props.onClick(); await ui.flush();
  assert.deepEqual(visible(), ['已到片尾'], 'completed filter shows rows with completion evidence');
  filter('全部').props.onClick(); await ui.flush();
  await ui.find(n => n.props.id === 'hero-play-btn').props.onClick(); await ui.flush();
  assert.equal(JSON.stringify(played), JSON.stringify({ seriesId: 'done', vidIndex: 2, resume: true }));
  rows = rows.map(row => row.series_id === 'done' ? { ...row, total: 3, completed: false } : row);
  updated(); await ui.flush();
  filter('已完结').props.onClick(); await ui.flush();
  assert.deepEqual(visible(), []);
  assert.ok(ui.find(n => n.type === 'h2' && n.children.includes('还没有已完结的短剧')));
  filter('全部').props.onClick(); await ui.flush();
  assert.equal(visible().length, 3);
  await ui.find(n => n.props['aria-label'] === '移出 旧记录').props.onClick({ stopPropagation() {} }); await ui.flush();
  assert.equal(removed, 'legacy');
  assert.deepEqual(visible(), ['已到片尾', '末集未完']);
  rows = rows.map(row => ({ ...row, completed: true })); updated(); await ui.flush();
  assert.deepEqual(visible(), [], 'completion evidence removes rows from the watching list');
  assert.ok(ui.find(n => n.type === 'h2' && n.children.includes('还没有观看记录')));
});

test('calendar displays saved poster and removes only the selected entry', () => {
  const h = fixture(), library = h.load('localLibrary.js');
  library.saveLocalSeries({ id: 'a', title: '甲', favorite: true, cover: 'https://fixture.invalid/poster.jpg' });
  library.saveLocalSeries({ id: 'b', title: '乙', favorite: false });
  const ui = h.mount('components/ReleaseCalendar.jsx', { '../localLibrary': library });
  assert.equal(ui.find(n => n.type === 'img')?.props.src, 'https://fixture.invalid/poster.jpg');
  const remove = ui.find(n => n.props['aria-label'] === '移除《甲》');
  assert.ok(remove); remove.props.onClick(); ui.render();
  assert.equal(JSON.stringify(library.readLocalLibrary().items.map(item => item.id)), '["b"]');
});

test('legacy calendar uses local catalog posters without restoring removed rows', async () => {
  const h = fixture(), library = h.load('localLibrary.js');
  library.saveLocalSeries({ id: 'a', title: '甲', favorite: true });
  let resolve;
  h.window.electronAPI.getSeriesList = () => new Promise(done => { resolve = done; });
  const ui = h.mount('components/ReleaseCalendar.jsx', { '../localLibrary': library });
  assert.equal(typeof resolve, 'function');
  resolve([{ series_id: 'a', cover: 'https://fixture.invalid/old.jpg' }]); await ui.flush();
  assert.equal(ui.find(n => n.type === 'img')?.props.src, 'https://fixture.invalid/old.jpg');
  ui.find(n => n.props['aria-label'] === '移除《甲》').props.onClick(); await ui.flush();
  assert.equal(library.readLocalLibrary().items.length, 0);
  assert.ok(!ui.find(n => n.type === 'img'));
});
