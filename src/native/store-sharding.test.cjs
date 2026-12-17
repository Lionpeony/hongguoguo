// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const store = require('../store');

function makeFixture(t, name, initial) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `hongguo-shard-${name}-`));
  const file = path.join(dir, 'data.json');
  fs.writeFileSync(file, JSON.stringify(initial));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    file,
    backup: `${file}.bak-pre-shard`,
    series: path.join(dir, 'data.series.json'),
    tasks: path.join(dir, 'data.tasks.json'),
    mergeTasks: path.join(dir, 'data.mergeTasks.json'),
  };
}

test('legacy data.json migrates series/tasks/mergeTasks into shards with backup and shrinks main file', (t) => {
  const bigSeries = Array.from({ length: 50 }, (_, i) => ({
    series_id: `s-${i}`,
    title: `测试短剧 ${i}`,
    description: 'x'.repeat(2000),
  }));
  const f = makeFixture(t, 'migrate', {
    settings: { root: '/downloads', ui_zoom: 1 },
    series: bigSeries,
    tasks: [{ id: 't-1', status: 'done' }],
    mergeTasks: [{ id: 'm-1', status: 'done' }],
  });
  const beforeSize = fs.statSync(f.file).size;
  assert.ok(beforeSize > 100 * 1024);

  store.init(f.file);
  assert.equal(fs.existsSync(f.backup), true);
  assert.equal(fs.existsSync(f.series), true);
  assert.equal(fs.existsSync(f.tasks), true);
  assert.equal(fs.existsSync(f.mergeTasks), true);

  const afterSize = fs.statSync(f.file).size;
  assert.ok(afterSize < 2048, `expected main data.json < 2KB, got ${afterSize}`);
  const mainDoc = JSON.parse(fs.readFileSync(f.file, 'utf8'));
  assert.equal(Object.hasOwn(mainDoc, 'series'), false);
  assert.equal(Object.hasOwn(mainDoc, 'tasks'), false);
  assert.equal(Object.hasOwn(mainDoc, 'mergeTasks'), false);
  assert.equal(store.getSeries().length, 50);
  assert.deepEqual(store.getTasks(), [{ id: 't-1', status: 'done' }]);
  assert.deepEqual(store.getMergeTasks(), [{ id: 'm-1', status: 'done' }]);

  const stats = store.getStorageStats();
  assert.equal(stats.sharded, true);
  assert.ok(stats.seriesBytes > 100 * 1024);
  assert.ok(stats.mainBytes < 2048);

  // Re-init reads migrated shards cleanly.
  store.init(f.file);
  assert.equal(store.getSeries().length, 50);
  assert.equal(store.getSettings().root, '/downloads');
});

test('saveSettings does not touch series shard and saveSeries does not touch main data.json', (t) => {
  const f = makeFixture(t, 'isolation', {
    settings: { root: '/a' },
    series: [{ series_id: 's1' }],
  });
  store.init(f.file);
  const seriesBefore = fs.readFileSync(f.series, 'utf8');
  store.saveSettings({ root: '/b' });
  assert.equal(fs.readFileSync(f.series, 'utf8'), seriesBefore);

  const mainBefore = fs.readFileSync(f.file, 'utf8');
  store.saveSeries([{ series_id: 's1' }, { series_id: 's2' }]);
  assert.equal(fs.readFileSync(f.file, 'utf8'), mainBefore);
  assert.equal(store.getSeries().length, 2);
});

test('oversized shard write preserves previous durable snapshot', (t) => {
  const f = makeFixture(t, 'limit', {
    settings: { root: '/keep' },
    series: [{ id: 'ok' }],
  });
  store.init(f.file, { shardMaxBytes: 128 });
  const before = fs.readFileSync(f.series, 'utf8');
  assert.throws(() => store.saveSeries([{ id: 'big', pad: 'z'.repeat(1024) }]), { code: 'STORE_TOO_LARGE' });
  assert.equal(fs.readFileSync(f.series, 'utf8'), before);
  assert.deepEqual(store.getSeries(), [{ id: 'ok' }]);
});
