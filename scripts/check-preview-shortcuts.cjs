// Pure shortcut preferences and keyboard boundaries; no media, network, or app profile writes.
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');

(async () => {
  const storage = new Map();
  const win = new EventTarget();
  win.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
    get length() { return storage.size; },
    key: index => [...storage.keys()][index] ?? null,
  };
  // shortcuts.js 复用 ./lib/preferences.mjs；data: 模块无法解析相对导入，先打包成 CJS 再求值。
  // 用 new Function 而不是 vm：保持与断言同一个 realm，冻结对象的原型比较才成立。
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/shortcuts.js')],
    bundle: true, format: 'cjs', platform: 'neutral', write: false, logLevel: 'silent',
  }).outputFiles[0].text;
  const module = { exports: {} };
  const factory = new Function('module', 'exports', 'window', 'Event', 'CustomEvent', 'console', 'process', 'setTimeout', 'clearTimeout', bundled);
  factory(module, module.exports, win, Event, CustomEvent, console, process, setTimeout, clearTimeout);
  const { DEFAULT_SHORTCUTS, SHORTCUT_STORAGE_KEY, SHORTCUT_ACTIONS, adjustPlaybackRate, formatShortcut, ignoresPlaybackShortcut, readShortcuts, saveShortcuts, shortcutKey, subscribeShortcuts, validateShortcuts } = module.exports;
  assert.deepEqual(readShortcuts(), DEFAULT_SHORTCUTS);
  assert.equal(validateShortcuts(DEFAULT_SHORTCUTS), '');
  assert.equal(DEFAULT_SHORTCUTS.holdSpeed, 'space', 'Space defaults to both tap-to-play and hold-for-speed');
  assert.equal(DEFAULT_SHORTCUTS.speedStep, 0.25, 'S/D keep the existing quarter-step default');
  assert.equal(adjustPlaybackRate(1, 'faster', 1), 2);
  assert.equal(adjustPlaybackRate(2, 'slower', 1), 1);
  assert.equal(adjustPlaybackRate(3.5, 'faster', 1), 4, 'keyboard speed changes remain inside 0.25x–4x');
  assert.equal(adjustPlaybackRate(0.5, 'slower', 1), 0.25);
  assert.ok(SHORTCUT_ACTIONS.some(action => action.id === 'holdSpeed'), 'settings must expose temporary speed as its own action');
  assert.equal(shortcutKey({ key: ' ', code: 'Space' }), 'space');
  assert.equal(shortcutKey({ key: 'J', code: 'KeyJ', shiftKey: true }), 'shift+j');
  assert.equal(formatShortcut('shift+arrowright'), 'Shift + →');
  for (const modifier of ['metaKey', 'ctrlKey', 'altKey', 'isComposing']) {
    assert.equal(shortcutKey({ key: 'f', code: 'KeyF', [modifier]: true }), null);
  }
  for (const key of ['Escape', 'Tab', 'Enter', 'Backspace', 'F5', 'Meta']) assert.equal(shortcutKey({ key }), null);
  assert.equal(shortcutKey({ key: ' ', code: 'Space', shiftKey: true }), null);
  assert.match(validateShortcuts({ ...DEFAULT_SHORTCUTS, play: 'a' }), /冲突/);
  assert.match(validateShortcuts({ ...DEFAULT_SHORTCUTS, play: 'ctrl+p' }), /不可用/);
  let observed;
  const stop = subscribeShortcuts(value => { observed = value; });
  const custom = { ...DEFAULT_SHORTCUTS, play: 'shift+j' };
  saveShortcuts(custom);
  assert.deepEqual(readShortcuts(), custom);
  assert.deepEqual(observed, custom, 'same-window changes notify the mounted player');
  const independent = { ...custom, holdSpeed: 'shift+k', fullscreen: 'g' };
  saveShortcuts(independent);
  assert.deepEqual(readShortcuts(), independent, 'play, temporary speed and fullscreen persist independently');
  const fasterStep = { ...custom, speedStep: 1 };
  saveShortcuts(fasterStep);
  assert.deepEqual(readShortcuts(), fasterStep, 'S/D step persists with the shortcut map');
  assert.deepEqual(observed, fasterStep, 'step changes reach a mounted player immediately');
  saveShortcuts(custom);
  assert.throws(() => saveShortcuts({ ...custom, next: 'shift+j' }), /冲突/);
  assert.deepEqual(readShortcuts(), custom, 'rejected binding must not replace saved preferences');
  saveShortcuts({ ...DEFAULT_SHORTCUTS });
  assert.deepEqual(observed, DEFAULT_SHORTCUTS);
  stop();
  storage.set(SHORTCUT_STORAGE_KEY, '{broken');
  assert.deepEqual(readShortcuts(), DEFAULT_SHORTCUTS);
  storage.set(SHORTCUT_STORAGE_KEY, JSON.stringify({ ...custom, next: 'shift+j' }));
  assert.deepEqual(readShortcuts(), DEFAULT_SHORTCUTS, 'damaged maps restore together, without partial-map conflicts');
  assert.match(validateShortcuts({ ...DEFAULT_SHORTCUTS, holdSpeed: 'arrowdown' }), /冲突/, 'only play and hold-speed may share a key');
  const legacy = { ...DEFAULT_SHORTCUTS, play: 'shift+j', next: 'space', fullscreen: 'g' };
  delete legacy.holdSpeed;
  storage.set(SHORTCUT_STORAGE_KEY, JSON.stringify(legacy));
  assert.deepEqual(readShortcuts(), { ...legacy, holdSpeed: legacy.play }, 'old bindings survive migration even if Space has another action');
  assert.equal(ignoresPlaybackShortcut({ isContentEditable: true }), true);
  for (const selector of ['input', 'textarea', 'select', '[data-shortcut-settings]', '[role="dialog"]']) {
    assert.equal(ignoresPlaybackShortcut({ closest: query => query.split(', ').includes(selector) ? {} : null }), true, selector);
  }
  assert.equal(ignoresPlaybackShortcut({ closest: query => query === 'button, a' ? {} : null }), true, 'outside-player buttons retain keyboard activation');
  assert.equal(ignoresPlaybackShortcut({ closest: () => null }), false);
  console.log('PASS preview shortcuts: defaults, recording keys, conflicts, persistence, live updates, reset, input boundaries');
})().catch(error => { console.error(error); process.exitCode = 1; });
