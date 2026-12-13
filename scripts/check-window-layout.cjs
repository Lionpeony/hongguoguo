const assert = require('node:assert/strict');
const { fitWindowBounds, getWindowScale, getDesignScale, DESIGN_CANVAS_WIDTH, saveWindowZoom } = require('../src/native/window-layout');
const screen = { x: 0, y: 25, width: 1440, height: 850 };
const current = { x: 100, y: 100, width: 1100, height: 750 };
const portrait = fitWindowBounds('portrait', current, screen);
assert(portrait.height > portrait.width);
assert.equal(portrait.width, 620);
assert(portrait.y >= screen.y && portrait.y + portrait.height <= 875);
assert.deepEqual(fitWindowBounds('landscape', current, screen, current), current);
const secondary = { x: -1024, y: 0, width: 1024, height: 700 };
const moved = fitWindowBounds('landscape', portrait, secondary, current);
assert(moved.x >= -1024 && moved.x + moved.width <= 0);
assert(moved.height <= 700);
const small = fitWindowBounds('portrait', current, { x: 0, y: 0, width: 800, height: 600 });
assert(small.width < small.height && small.height <= 600);
assert.throws(() => fitWindowBounds('invalid', current, screen), /Invalid/);
assert.equal(getWindowScale(), 1, 'default font size is independent of window width');
assert.equal(getWindowScale(0.8), 0.8, 'only the user preference controls zoom');
for (const invalid of [undefined, null, '0.8', NaN, Infinity]) assert.equal(getWindowScale(invalid), 1);
assert.equal(getWindowScale(0.1), 0.5);
assert.equal(getWindowScale(10), 2);
assert.equal(DESIGN_CANVAS_WIDTH, 1280, 'the discover design canvas is 1280×720');
assert.equal(getDesignScale(DESIGN_CANVAS_WIDTH), 1, 'the design canvas renders at 1:1');
assert.equal(getDesignScale(1600), 1.25, 'the 1280 canvas scales up with the window');
assert.equal(getDesignScale(960), 0.75);
assert.equal(getDesignScale(2560), 2);
assert.equal(getDesignScale(3840), 3, 'design scale is clamped for very large windows');
for (const invalid of [undefined, null, 0, -1, NaN, Infinity, '1600']) assert.equal(getDesignScale(invalid), 1);
let saved = { download_quality: '720p', custom_sources: [{ id: 'kept' }] };
const store = { getSettings: () => saved, saveSettings: value => { saved = value; } };
saveWindowZoom(store, 'out');
assert.equal(saved.ui_zoom, 0.9);
assert.equal(saved.download_quality, '720p');
assert.deepEqual(saved.custom_sources, [{ id: 'kept' }]);
assert.equal(getWindowScale(store.getSettings().ui_zoom), 0.9, 'new window restores the saved preference');
saved = { ...saved, max_concurrent: 4 };
saveWindowZoom(store, 'in');
assert.equal(saved.ui_zoom, 1);
assert.equal(saved.max_concurrent, 4, 'zoom merges the latest options');
saveWindowZoom(store, 'out');
saveWindowZoom(store, 'reset');
assert.equal(saved.ui_zoom, 1);
const beforeFailure = saved;
assert.throws(() => saveWindowZoom({ ...store, saveSettings() { throw Error('disk full'); } }, 'out'), /disk full/);
assert.equal(saved, beforeFailure, 'failed zoom save does not mutate existing settings');
assert.throws(() => saveWindowZoom(store, 'invalid'), /Invalid/);
console.log('PASS window layout: portrait, round trip, moved display, small display, invalid mode');
console.log('PASS font size uses only the saved user zoom preference');
console.log('PASS design canvas: a 1280-wide layout scales with the window and stays proportional');
console.log('PASS user zoom: activation, resize/fullscreen, layout, reload, latest-setting merge, bounds, reset and save failure');

const fs = require('node:fs');
const path = require('node:path');
const sourceRoot = path.join(__dirname, '../src');
// 界面现在按 1280×720 设计画布整体缩放（见 getDesignScale）：窗口尺寸通过缩放改变整体大小，
// 响应式断点不再承担“保持字号不变”的职责，因此不再检查媒体查询内的 font-size。

// Appearance preferences use the same local profile as the existing theme.
const vm = require('node:vm');
const { transformSync } = require('esbuild');
const memory = new Map();
let failStorage = false;
const dataset = {};
const appearance = { module: { exports: {} }, window: { localStorage: {
  getItem: key => memory.get(key) ?? null,
  setItem(key, value) { if (failStorage) throw Error('disk full'); memory.set(key, value); },
} }, document: { documentElement: { dataset } } };
vm.runInNewContext(transformSync(fs.readFileSync(path.join(sourceRoot, 'theme.js'), 'utf8'), { format: 'cjs' }).code, {
  ...appearance,
  require: name => name === './lib/preferences.mjs' ? {
    readStringPreference: (key, fallback = '') => {
      try { const value = memory.get(key); return value == null ? fallback : value; } catch { return fallback; }
    },
    writeStringPreference: (key, value) => {
      try { if (failStorage) throw Error('disk full'); memory.set(key, String(value)); return true; } catch { return false; }
    },
  } : {},
});
const { getPosterSize, setPosterSize, initializePosterSize } = appearance.module.exports;
assert.equal(typeof getPosterSize, 'function', 'poster size preference is available');
assert.equal(getPosterSize(), 'standard');
initializePosterSize();
assert.equal(dataset.posterSize, 'standard');
for (const size of ['small', 'standard', 'large', 'extra-large']) {
  setPosterSize(size);
  assert.equal(getPosterSize(), size);
  assert.equal(dataset.posterSize, size);
}
assert.throws(() => setPosterSize('invalid'));
assert.equal(getPosterSize(), 'extra-large');
failStorage = true;
setPosterSize('small');
assert.equal(getPosterSize(), 'extra-large', 'failed persistence keeps the stored size');
assert.equal(dataset.posterSize, 'extra-large', 'failed persistence preserves visible size');
failStorage = false;
memory.set('hongguo-experience-preview:poster-size', 'invalid');
initializePosterSize();
assert.equal(dataset.posterSize, 'standard', 'invalid stored values fall back safely');
console.log('PASS poster size: presets, startup restore, invalid values and failed saves');
