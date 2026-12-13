import test from 'node:test';
import assert from 'node:assert/strict';
import { allowsLowerQuality, normalizePlaybackQuality, playbackQualityPolicy } from '../../playbackQualityPolicy.mjs';

test('auto 允许较低清晰度以保证可播', () => {
  assert.deepEqual(playbackQualityPolicy('auto'), { quality: 'auto', allowLowerQuality: true });
});

test('显式清晰度不静默降级', () => {
  assert.equal(allowsLowerQuality('720p'), false);
  assert.equal(allowsLowerQuality('1080p'), false);
});

test('未知值回退 auto', () => {
  assert.equal(normalizePlaybackQuality('4k'), 'auto');
  assert.equal(normalizePlaybackQuality(undefined), 'auto');
  assert.equal(allowsLowerQuality('4k'), true);
});

test('播放页与推荐流使用同一策略', () => {
  // 两端都只应通过该函数决定 allowLowerQuality
  for (const quality of ['auto', '720p', '1080p']) {
    assert.equal(playbackQualityPolicy(quality).allowLowerQuality, quality === 'auto');
  }
});
