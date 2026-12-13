import test from 'node:test';
import assert from 'node:assert/strict';

function installWindow() {
  const values = new Map();
  globalThis.window = {
    localStorage: {
      get length() { return values.size; },
      key: index => [...values.keys()][index] ?? null,
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key),
    },
    dispatchEvent() {},
    addEventListener() {},
    removeEventListener() {},
  };
  return values;
}

installWindow();
const prefs = await import('../../lib/preferences.mjs');

test('JSON 偏好读写与损坏回退', () => {
  assert.equal(prefs.writeJsonPreference('hongguo:test-json', { a: 1 }), true);
  assert.deepEqual(prefs.readJsonPreference('hongguo:test-json', null), { a: 1 });
  window.localStorage.setItem('hongguo:test-bad', '{oops');
  assert.equal(prefs.readJsonPreference('hongguo:test-bad', { safe: true }).safe, true);
});

test('字符串偏好保持原始格式', () => {
  prefs.writeStringPreference('hongguo:test-string', '1080p');
  assert.equal(prefs.readStringPreference('hongguo:test-string', 'auto'), '1080p');
  assert.equal(window.localStorage.getItem('hongguo:test-string'), '1080p');
});

test('订阅只在对应 key 变化时触发', () => {
  const seen = [];
  const unsubscribe = prefs.subscribePreference('hongguo:test-sub', value => seen.push(value));
  prefs.writeStringPreference('hongguo:test-other', 'x');
  prefs.writeStringPreference('hongguo:test-sub', 'y');
  unsubscribe();
  prefs.writeStringPreference('hongguo:test-sub', 'z');
  assert.deepEqual(seen, ['y']);
});

test('导出与清除只处理指定 key', () => {
  prefs.writeStringPreference('hongguo:test-export', 'v');
  const exported = prefs.exportPreferences(['hongguo:test-export']);
  assert.deepEqual(exported, { 'hongguo:test-export': 'v' });
  assert.equal(prefs.clearPreferences(['hongguo:test-export']), 1);
  assert.equal(window.localStorage.getItem('hongguo:test-export'), null);
});
