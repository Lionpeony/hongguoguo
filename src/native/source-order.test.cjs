const assert = require('node:assert/strict');
const { test } = require('node:test');
const order = require('./source-order');

test('playback source order drops unknowns, duplicates and appends missing providers', () => {
  assert.deepEqual(order.getSourceOrder(), ['app_race', 'app', 'web', 'openhongguo', 'sdk']);
  assert.deepEqual(order.normalizeSourceOrder(['sdk', 'bad', 'sdk', 'app']), ['sdk', 'app', 'app_race', 'web', 'openhongguo']);
  assert.deepEqual(order.normalizeSourceOrder([]), ['app_race', 'app', 'web', 'openhongguo', 'sdk']);
  assert.deepEqual(order.setSourceOrder(['web', 'sdk']), ['web', 'sdk', 'app_race', 'app', 'openhongguo']);
  assert.deepEqual(order.getSourceOrder(), ['web', 'sdk', 'app_race', 'app', 'openhongguo']);
  order.setSourceOrder(['app_race', 'app', 'web', 'openhongguo', 'sdk']);
});

test('source order stores are isolated from each other', () => {
  const { createSourceOrderStore } = order;
  const first = createSourceOrderStore(['web']);
  const second = createSourceOrderStore();
  assert.deepEqual(first.getSourceOrder(), ['web', 'app_race', 'app', 'openhongguo', 'sdk']);
  assert.deepEqual(second.getSourceOrder(), ['app_race', 'app', 'web', 'openhongguo', 'sdk']);
  first.setSourceOrder(['sdk', 'web']);
  assert.deepEqual(second.getSourceOrder(), ['app_race', 'app', 'web', 'openhongguo', 'sdk']);
});

test('resolveEffectiveSourceOrder upgrades legacy default order while preserving custom order', () => {
  assert.deepEqual(
    order.resolveEffectiveSourceOrder(['openhongguo', 'sdk', 'app', 'web']),
    ['app_race', 'app', 'web', 'openhongguo', 'sdk'],
  );
  assert.deepEqual(
    order.resolveEffectiveSourceOrder(['web', 'openhongguo', 'app', 'sdk']),
    ['web', 'openhongguo', 'app', 'sdk', 'app_race'],
  );
  assert.deepEqual(
    order.resolveEffectiveSourceOrder(undefined),
    ['app_race', 'app', 'web', 'openhongguo', 'sdk'],
  );
});
