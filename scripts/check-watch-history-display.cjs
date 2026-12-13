const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');
const { listHistory } = require('../src/native/watch-history');

const source = transformSync(fs.readFileSync(path.join(__dirname, '../src/components/WatchHistory.jsx'), 'utf8'), {
  loader: 'jsx',
  format: 'cjs',
}).code;

function historyRows() {
  const fixtures = [
    { series_id: '1000001', series_title: '春日来信', completed: false },
    { series_id: '1000002', series_title: '春日来信第二季', completed: true },
    { series_id: 'xifan:fixture:7', series_title: '春日来信第三季', completed: true },
    { series_id: 'hema:9', series_title: '只有一季', completed: false },
    { series_id: '1000005', series_title: '无季号记录', completed: true },
    { series_id: '1000006', series_title: '年轮（2024）', completed: false },
    { series_id: 'unsupported:1', series_title: '未知来源第二季', completed: false },
    { series_id: '1000008', series_title: '无法归族第零季', completed: false },
  ];
  const series = fixtures.map(({ completed, ...item }) => ({ ...item, total: 20, episodes: [] }));
  const playback = Object.fromEntries(series.map((item, index) => [item.series_id, {
    watched: true, vid_index: 1, currentTime: 12, updatedAt: 10_000 - index,
    completedEpisode: fixtures[index].completed ? 20 : 0,
  }]));
  return listHistory(series, playback);
}

function mount(rows, storage = new Map()) {
  let cursor = 0, tree, onUpdated, checkedRequests = [];
  const slots = [], effects = [];
  const Icon = props => ({ type: 'icon', props, children: [] });
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useState: initial => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef: initial => {
      const index = cursor++;
      return slots[index] ||= { current: initial };
    },
    useEffect: (effect, dependencies) => {
      const index = cursor++;
      const previous = slots[index];
      if (!previous || dependencies.some((value, dependencyIndex) => !Object.is(value, previous[dependencyIndex]))) {
        slots[index] = dependencies;
        effects.push(effect);
      }
    },
  };
  react.useLayoutEffect = react.useEffect;
  const api = {
    getWatchHistory: async () => ({ success: true, results: rows() }),
    refreshWatchHistory: async options => {
      checkedRequests.push({ ...options });
      return { success: true, checked: 1, failed: 0, remaining: 0 };
    },
    onWatchHistoryUpdated: listener => { onUpdated = listener; return () => {}; },
    onWatchHistoryProgress: () => () => {},
  };
  const module = { exports: {} };
  const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    require: name => name === '../i18n' ? { t: require('../src/i18n/translator.mjs').formatMessage, useLanguage() {}, getLanguage: () => 'zh-CN' }
      : name === './historyGroups.mjs' ? require('../src/components/historyGroups.mjs')
      : name === './coverUrl.mjs' ? require('../src/components/coverUrl.mjs')
      : name === '../localLibrary' ? { readLocalLibrary: () => ({}) }
      : name === 'react' ? react : name === './icons' ? { Play: Icon, RefreshCw: Icon, Clock: Icon, X: Icon, Trash2: Icon, Search: Icon, Check: Icon, Filter: Icon } : {},
    localStorage,
    window: { electronAPI: api, localStorage },
    setTimeout,
    clearTimeout,
  });
  const render = () => {
    cursor = 0;
    tree = module.exports.default({ active: true });
    effects.splice(0).forEach(effect => effect());
  };
  const nodes = () => {
    const result = [];
    const visit = node => {
      if (!node || typeof node !== 'object') return;
      result.push(node);
      node.children?.forEach(visit);
    };
    visit(tree);
    return result;
  };
  const flush = async () => {
    for (let index = 0; index < 20; index++) {
      await Promise.resolve();
      render();
    }
  };
  render();
  return { nodes, find: predicate => nodes().find(predicate), flush, checkedRequests };
}

const text = node => {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return node.children?.map(text).join('') || '';
};

(async () => {
  const rows = historyRows();
  assert.equal(rows.length, 8);
  assert.equal(rows.find(row => row.series_id === '1000001').hasHigherSeason, true);
  assert.equal(rows.find(row => row.series_id === '1000002').hasHigherSeason, false);
  assert.equal(rows.find(row => row.series_id === 'unsupported:1').hasHigherSeason, false);
  assert.equal(rows.find(row => row.series_id === '1000008').hasHigherSeason, false);

  const storage = new Map();
  const ui = mount(() => rows, storage);
  await ui.flush();
  const cards = () => ui.nodes().filter(node => typeof node.props?.className === 'string'
    && node.props.className.includes('wh-resume-card') && !node.props.className.includes('skeleton'));
  assert.equal(cards().length, 5, 'following view lists the five unfinished dramas');

  const tab = label => ui.find(node => node.type === 'button' && text(node).includes(label));
  await tab('观看历史').props.onClick();
  await ui.flush();
  assert.equal(ui.nodes().filter(node => typeof node.props?.className === 'string'
    && node.props.className.includes('wh-history-row')).length, 8, 'history tab keeps every record');
  await tab('追剧中').props.onClick();
  await ui.flush();

  const manage = tab('管理');
  assert.ok(manage, 'management panel must be reachable');
  await manage.props.onClick(); await ui.flush();
  const checkbox = () => ui.find(node => node.type === 'input' && node.props.type === 'checkbox');
  assert.equal(checkbox().props.checked, false);
  await checkbox().props.onChange({ target: { checked: true } });
  await ui.flush();
  assert.equal(cards().length, 4, 'hiding lower seasons folds the unfinished first season under its finished second season');
  assert.deepEqual(ui.checkedRequests, [], 'changing the view must not run update checks');

  const scope = ui.find(node => node.props.role === 'option' && text(node).includes('仅最高季'));
  assert.ok(scope, 'detection scope options live in the management panel');
  await scope.props.onClick();
  await ui.flush();

  const restored = mount(() => rows, storage);
  await restored.flush();
  const restoredManage = restored.find(node => node.type === 'button' && text(node).includes('管理'));
  await restoredManage.props.onClick(); await restored.flush();
  const restoredCheckbox = restored.find(node => node.type === 'input' && node.props.type === 'checkbox');
  assert.equal(restoredCheckbox.props.checked, true, 'hide-low-seasons must survive a fresh page instance');
  const restoredScope = restored.find(node => node.props.role === 'option' && node.props['aria-selected'] === true);
  assert.match(text(restoredScope), /仅最高季/, 'detection scope must survive a fresh page instance');
  const checkButton = restored.find(node => node.type === 'button' && text(node).includes('检查更新'));
  await checkButton.props.onClick(); await restored.flush();
  assert.deepEqual(restored.checkedRequests, [{ scope: 'latest' }], 'the restored scope must reach the update request');

  const blockedUi = mount(() => rows, {
    get() { throw new Error('storage unavailable'); },
    set() { throw new Error('storage unavailable'); },
  });
  await blockedUi.flush();
  const blockedManage = blockedUi.find(node => node.type === 'button' && text(node).includes('管理'));
  await blockedManage.props.onClick(); await blockedUi.flush();
  await blockedUi.find(node => node.type === 'input' && node.props.type === 'checkbox')
    .props.onChange({ target: { checked: true } });
  await blockedUi.flush();
  assert.equal(blockedUi.find(node => node.type === 'input' && node.props.type === 'checkbox').props.checked, true,
    'storage failures must not block the current selection');
  assert.match(text(blockedUi.find(node => node.props.role === 'status')), /未能保存/);

  console.log('PASS watch history display: following/history views, season folding, persisted scope and storage failure');
})().catch(error => { console.error(error); process.exitCode = 1; });
