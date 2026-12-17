// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSourceHealthMonitor, classifyCode } = require('./source-health');
const { createSourceOrderStore } = require('./source-order');

test('classifyCode distinguishes rate_limited, access_limited, degraded and unavailable', () => {
  assert.equal(classifyCode('HTTP_444'), 'rate_limited');
  assert.equal(classifyCode('ANONYMOUS_LIMITED'), 'rate_limited');
  assert.equal(classifyCode('PUBLIC_ACCESS_LIMITED'), 'access_limited');
  assert.equal(classifyCode('EMPTY_RESPONSE'), 'degraded');
  assert.equal(classifyCode('SDK_UNAVAILABLE'), 'unavailable');
});

test('health monitor summarizes outcomes and hints clearly', () => {
  const monitor = createSourceHealthMonitor();
  monitor.recordOutcome('app_race', { ok: false, code: 'EMPTY_RESPONSE', message: 'empty' });
  monitor.recordOutcome('web', { ok: false, code: 'PUBLIC_ACCESS_LIMITED', message: 'limited' });
  let summary = monitor.getHealthSummary();
  assert.deepEqual(summary.degraded, ['app_race']);
  assert.deepEqual(summary.accessLimited, ['web']);
  assert.match(summary.hint, /空响应/);

  monitor.recordOutcome('app_race', { ok: true });
  summary = monitor.getHealthSummary();
  assert.deepEqual(summary.healthy, ['app_race']);
  assert.match(summary.hint, /当前可用/);
});

test('applyEmergencyAnnouncement demotes disabled sources to the end', () => {
  const monitor = createSourceHealthMonitor();
  const orderStore = createSourceOrderStore(['app_race', 'app', 'web', 'openhongguo', 'sdk']);
  const changed = monitor.applyEmergencyAnnouncement(
    { active: true, disabled_sources: ['app_race', 'openhongguo'] },
    orderStore,
  );
  assert.equal(changed, true);
  assert.deepEqual(orderStore.getSourceOrder(), ['app', 'web', 'sdk', 'app_race', 'openhongguo']);
});
