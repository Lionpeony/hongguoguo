// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// 本地自动化性能基准脚本（无网络、不触碰用户真实目录）。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const root = path.resolve(__dirname, '..');

function dirSize(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

function mb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function measure(label, fn) {
  const t0 = performance.now();
  const result = fn();
  const ms = (performance.now() - t0).toFixed(2);
  return { label, ms: Number(ms), result };
}

function run() {
  const report = {
    timestamp: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    bundles: {
      distReact: mb(dirSize(path.join(root, 'dist-react'))),
      buildFfmpeg: mb(dirSize(path.join(root, 'build', 'ffmpeg'))),
      distInstallers: fs.existsSync(path.join(root, 'dist'))
        ? fs.readdirSync(path.join(root, 'dist'))
            .filter((f) => /\.(exe|dmg|AppImage|zip)$/i.test(f))
            .map((f) => ({ name: f, size: mb(fs.statSync(path.join(root, 'dist', f)).size) }))
        : [],
    },
    timingsMs: {},
    storageBench: {},
  };

  // 1. 模块冷加载耗时
  report.timingsMs.loadStore = measure('store', () => require('../src/store')).ms;
  report.timingsMs.loadSourceOrder = measure('source-order', () => require('../src/native/source-order')).ms;
  report.timingsMs.loadAppRace = measure('app-race-source', () => require('../src/native/app-race-source')).ms;
  report.timingsMs.loadHongguo = measure('hongguo', () => require('../src/native/hongguo')).ms;

  // 2. 存储分片迁移与读写压测（构造约 10 MB 模拟 data.json）
  const store = require('../src/store');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-bench-'));
  try {
    const dataFile = path.join(tmpDir, 'data.json');
    const sampleSeries = Array.from({ length: 200 }, (_, i) => ({
      series_id: `bench-${i}`,
      series_title: `基准测试短剧 ${i}`,
      episodes: Array.from({ length: 100 }, (__, j) => ({
        vid: `${1000000 + i * 1000 + j}`,
        vid_index: j + 1,
        title: `第 ${j + 1} 集剧情简介 `.repeat(15),
        content_type: '1004',
      })),
    }));
    const legacyDoc = { settings: { root: '/downloads', ui_zoom: 1 }, series: sampleSeries, tasks: [], mergeTasks: [] };
    fs.writeFileSync(dataFile, JSON.stringify(legacyDoc));
    const legacyBytes = fs.statSync(dataFile).size;

    const legacySaveMs = measure('legacy-write', () => {
      fs.writeFileSync(path.join(tmpDir, 'legacy-copy.json'), JSON.stringify(legacyDoc));
    }).ms;

    const migrateMs = measure('migrate', () => store.init(dataFile)).ms;
    const stats = store.getStorageStats();
    const coldInitShardedMs = measure('reinit-sharded', () => store.init(dataFile)).ms;
    const saveSettingsMs = measure('save-settings-sharded', () => store.saveSettings({ root: '/downloads', ui_zoom: 1.1 })).ms;
    const savePlaybackMs = measure('save-playback', () => store.savePlayback({ 'bench-0': { vid_index: 5, currentTime: 32 } })).ms;

    report.storageBench = {
      legacyBytes: mb(legacyBytes),
      mainAfterShardBytes: `${(stats.mainBytes / 1024).toFixed(2)} KB`,
      seriesShardBytes: mb(stats.seriesBytes),
      legacyFullWriteMs: legacySaveMs,
      migrateMs,
      coldInitShardedMs,
      saveSettingsShardedMs: saveSettingsMs,
      savePlaybackMs,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(JSON.stringify(report, null, 2));
}

run();
