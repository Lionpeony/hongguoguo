import test from 'node:test';
import assert from 'node:assert/strict';
import {
  recordDecoderFailure,
  recordDecoderSuccess,
  shouldPreferSoftware,
  resetDecoderLessons,
} from '../../lib/decoderLessons.mjs';

function createMemoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

test('decoderLessons: 单次失败不切软解，达到2次后自动跳过硬解', () => {
  const storage = createMemoryStorage();
  resetDecoderLessons({ storage });
  const now = 1_000_000;
  assert.equal(shouldPreferSoftware({ codec: 'hevc', quality: '1080p' }, { storage, now }), false);
  assert.equal(recordDecoderFailure({ codec: 'hevc', quality: '1080p' }, { storage, now }), 1);
  assert.equal(shouldPreferSoftware({ codec: 'hevc', quality: '1080p' }, { storage, now }), false);
  assert.equal(recordDecoderFailure({ codec: 'HEVC', quality: '1080P' }, { storage, now }), 2);
  assert.equal(shouldPreferSoftware({ codec: 'hevc', quality: '1080p' }, { storage, now }), true);
  // 不影响其他编码
  assert.equal(shouldPreferSoftware({ codec: 'h264', quality: '1080p' }, { storage, now }), false);
});

test('decoderLessons: 成功后清理记录，超过24h自动过期', () => {
  const storage = createMemoryStorage();
  resetDecoderLessons({ storage });
  const now = 1_000_000;
  recordDecoderFailure({ codec: 'hevc', quality: '720p' }, { storage, now });
  recordDecoderFailure({ codec: 'hevc', quality: '720p' }, { storage, now });
  assert.equal(shouldPreferSoftware({ codec: 'hevc', quality: '720p' }, { storage, now }), true);
  // 过期后恢复硬解尝试
  assert.equal(
    shouldPreferSoftware({ codec: 'hevc', quality: '720p' }, { storage, now: now + 25 * 60 * 60 * 1000 }),
    false,
  );
  recordDecoderFailure({ codec: 'hevc', quality: '720p' }, { storage, now });
  recordDecoderFailure({ codec: 'hevc', quality: '720p' }, { storage, now });
  recordDecoderSuccess({ codec: 'hevc', quality: '720p' }, { storage, now });
  assert.equal(shouldPreferSoftware({ codec: 'hevc', quality: '720p' }, { storage, now }), false);
});
