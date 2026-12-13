import test from 'node:test';
import assert from 'node:assert/strict';
import { pauseHiddenMedia } from '../../pageLifecycle.mjs';

function video(paused = false) {
  return { paused, pause() { this.paused = true; } };
}

function page(name, videos) {
  return {
    dataset: { page: name },
    querySelectorAll: selector => selector === 'video' ? videos : [],
  };
}

test('隐藏页的播放视频被暂停，当前页保持不变', () => {
  const hiddenVideo = video();
  const activeVideo = video();
  const container = {
    pictureInPictureElement: null,
    querySelectorAll: selector => selector === 'main.main-content'
      ? [page('home', [hiddenVideo]), page('player', [activeVideo])]
      : [],
  };
  assert.equal(pauseHiddenMedia(container, 'player'), 1);
  assert.equal(hiddenVideo.paused, true);
  assert.equal(activeVideo.paused, false);
});

test('画中画视频不被暂停', () => {
  const pip = video();
  const main = page('home', [pip]);
  const container = {
    pictureInPictureElement: pip,
    querySelectorAll: () => [main],
  };
  assert.equal(pauseHiddenMedia(container, 'player'), 0);
  assert.equal(pip.paused, false);
});

test('标记当前页 data-active 方便 CSS 与排查', () => {
  const hidden = page('home', []);
  const active = page('player', []);
  pauseHiddenMedia({ querySelectorAll: () => [hidden, active] }, 'player');
  assert.equal(hidden.dataset.active, 'false');
  assert.equal(active.dataset.active, 'true');
});
