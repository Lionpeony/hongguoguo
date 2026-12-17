import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canDowngradeForWeakNetwork, createStallTracker } from '../playback/weakNetworkPolicy.mjs';

test('canDowngradeForWeakNetwork allows 1080p or high-res auto, blocks 720p and software', () => {
  assert.equal(canDowngradeForWeakNetwork({ quality: '1080p' }), true);
  assert.equal(canDowngradeForWeakNetwork({ quality: 'auto', resolvedQuality: '1080p' }), true);
  assert.equal(canDowngradeForWeakNetwork({ quality: 'auto', resolvedQuality: '720p' }), false);
  assert.equal(canDowngradeForWeakNetwork({ quality: '720p' }), false);
  assert.equal(canDowngradeForWeakNetwork({ quality: '1080p', softwareDecode: true }), false);
});

test('createStallTracker triggers temporary 720p downgrade after 3 distinct stalls within window', () => {
  let ts = 1000;
  const tracker = createStallTracker({ windowMs: 20000, threshold: 3, minGapMs: 1000, now: () => ts });

  assert.equal(tracker.recordStall({ epKey: 's1:e1', quality: '1080p' }).shouldDowngrade, false);
  // 间隔过短的重复 waiting 不重复计数
  ts += 300;
  assert.equal(tracker.recordStall({ epKey: 's1:e1', quality: '1080p' }).count, 1);

  ts += 2000;
  assert.equal(tracker.recordStall({ epKey: 's1:e1', quality: '1080p' }).shouldDowngrade, false);

  ts += 2000;
  const res = tracker.recordStall({ epKey: 's1:e1', quality: '1080p' });
  assert.equal(res.shouldDowngrade, true);
  assert.equal(res.nextQuality, '720p');
  assert.equal(res.persistPreference, false);

  // 同一集不重复触发第二次降级
  ts += 3000;
  assert.equal(tracker.recordStall({ epKey: 's1:e1', quality: '1080p' }).shouldDowngrade, false);
});
