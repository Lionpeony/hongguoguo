import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlaybackPrefs } from '../playback/playbackPrefs.mjs';
import { isPipShortcut, toggleNativePictureInPicture, PIP_SHORTCUT_LABEL } from '../playback/pipShortcut.mjs';

test('normalizePlaybackPrefs 缺省与非法值回落到默认', () => {
  assert.deepEqual(normalizePlaybackPrefs(null), { rate: 1, volume: 0.5, muted: false });
  assert.deepEqual(normalizePlaybackPrefs({ rate: 'x', volume: 2, muted: 'true' }), { rate: 1, volume: 0.5, muted: false });
});

test('normalizePlaybackPrefs 倍速范围由调用方决定', () => {
  assert.equal(normalizePlaybackPrefs({ rate: 0.25 }, { rateMin: 0.25, rateMax: 4 }).rate, 0.25);
  assert.equal(normalizePlaybackPrefs({ rate: 0.25 }, { rateMin: 0.5, rateMax: 3 }).rate, 1);
  assert.equal(normalizePlaybackPrefs({ rate: 4 }, { rateMin: 0.25, rateMax: 4 }).rate, 4);
  assert.equal(normalizePlaybackPrefs({ rate: 4 }, { rateMin: 0.5, rateMax: 3 }).rate, 1);
});

test('normalizePlaybackPrefs 保留合法音量与静音', () => {
  assert.deepEqual(normalizePlaybackPrefs({ rate: 1.5, volume: 0, muted: true }), { rate: 1.5, volume: 0, muted: true });
});

test('isPipShortcut 只匹配 Alt+Backquote', () => {
  assert.equal(isPipShortcut({ altKey: true, code: 'Backquote' }), true);
  assert.equal(isPipShortcut({ altKey: true, code: 'Backquote', shiftKey: true }), false);
  assert.equal(isPipShortcut({ altKey: true, ctrlKey: true, code: 'Backquote' }), false);
  assert.equal(isPipShortcut({ altKey: false, code: 'Backquote' }), false);
  assert.equal(isPipShortcut({ altKey: true, code: 'Backquote', isComposing: true }), false);
  assert.equal(isPipShortcut({ altKey: true, code: 'Backquote', repeat: true }), false);
  assert.equal(isPipShortcut(null), false);
});

test('PIP_SHORTCUT_LABEL 区分平台', () => {
  assert.equal(PIP_SHORTCUT_LABEL('MacIntel'), 'Option+`');
  assert.equal(PIP_SHORTCUT_LABEL('Win32'), 'Alt+`');
});

test('toggleNativePictureInPicture 进入、退出与不支持', async () => {
  const calls = [];
  const video = { requestPictureInPicture: async () => { calls.push('enter'); } };
  await toggleNativePictureInPicture(video, { pictureInPictureElement: null, pictureInPictureEnabled: true });
  const doc = { pictureInPictureElement: video, exitPictureInPicture: async () => { calls.push('exit'); } };
  await toggleNativePictureInPicture(video, doc);
  assert.deepEqual(calls, ['enter', 'exit']);
  await assert.rejects(() => toggleNativePictureInPicture(video, { pictureInPictureElement: null, pictureInPictureEnabled: false }), /不支持/);
  assert.equal(await toggleNativePictureInPicture(null), false);
});
