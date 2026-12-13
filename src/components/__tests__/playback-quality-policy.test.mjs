import test from 'node:test';
import assert from 'node:assert/strict';
import { allowsLowerQuality, normalizePlaybackQuality, playbackQualityPolicy, shouldPersistQualityFallback } from '../../playbackQualityPolicy.mjs';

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

test('只有解码/格式错误才持久化清晰度降级', () => {
  assert.equal(shouldPersistQualityFallback(3), true, 'DECODE 错误应记住 720P');
  assert.equal(shouldPersistQualityFallback(4), true, 'SRC_NOT_SUPPORTED 错误应记住 720P');
  assert.equal(shouldPersistQualityFallback(2), false, '网络错误只做本次降级');
  assert.equal(shouldPersistQualityFallback(1), false, '中止错误不改偏好');
  assert.equal(shouldPersistQualityFallback(undefined), false);
  assert.equal(shouldPersistQualityFallback(3, { offline: true }), false, '明确离线时即使解码错误也不写偏好');
});
