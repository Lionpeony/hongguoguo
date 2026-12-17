import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PLAYBACK_STATUS,
  createPlaybackState,
  playbackReducer,
  rejectsPlaybackSource,
  stopsQualityFallback,
  resolveEpisodeNavigation,
  resolveErrorAction,
  prepareOnlineWithBudget,
  classifyPlaybackErrorHint,
} from '../playback/playbackStateMachine.mjs';

test('playbackReducer transitions cleanly across lifecycle', () => {
  let state = createPlaybackState();
  assert.equal(state.status, PLAYBACK_STATUS.IDLE);
  state = playbackReducer(state, { type: 'PREPARE' });
  assert.equal(state.status, PLAYBACK_STATUS.PREPARING);
  state = playbackReducer(state, { type: 'ERROR', error: '失败', errorCode: 'EMPTY_RESPONSE' });
  assert.deepEqual(state, { status: 'error', error: '失败', errorCode: 'EMPTY_RESPONSE' });
  state = playbackReducer(state, { type: 'READY' });
  assert.deepEqual(state, { status: 'ready', error: '', errorCode: '' });
  state = playbackReducer(state, { type: 'RESET' });
  assert.equal(state.status, PLAYBACK_STATUS.IDLE);
});

test('resolveEpisodeNavigation shows target episode and next playable after 146->147 failure', () => {
  const episodes = [
    { vid: '146', vid_index: 146, locked: false },
    { vid: '147', vid_index: 147, locked: false },
    { vid: '148', vid_index: 148, locked: true },
    { vid: '149', vid_index: 149, locked: false },
  ];
  const nav = resolveEpisodeNavigation({
    episodes,
    currentEpisode: episodes[0],
    selectedVid: '147',
    status: PLAYBACK_STATUS.ERROR,
  });
  assert.equal(nav.headerEpisode.vid, '147');
  assert.equal(nav.errorNextEpisode.vid, '149');
  assert.equal(nav.nextEpisode.vid, '147');
});

test('resolveErrorAction maps theaterMode to next-episode and feed to next-item', () => {
  const theater = resolveErrorAction({ theaterMode: true, errorNextEpisode: { vid: '149' }, hasNextItem: true });
  assert.deepEqual(theater, { kind: 'next-episode', label: '下一集', disabled: false, targetVid: '149' });

  const theaterEnd = resolveErrorAction({ theaterMode: true, errorNextEpisode: null, hasNextItem: true });
  assert.equal(theaterEnd.disabled, true);

  const feed = resolveErrorAction({ theaterMode: false, errorNextEpisode: null, hasNextItem: true });
  assert.deepEqual(feed, { kind: 'next-item', label: '下一条', disabled: false, targetVid: '' });
});

test('rejectsPlaybackSource and stopsQualityFallback detect terminal errors', () => {
  assert.equal(rejectsPlaybackSource({ code: 'SECURITY_BLOCKED' }), true);
  assert.equal(rejectsPlaybackSource({ sources: [{ source: 'app', code: 'HTTP_403' }] }), true);
  assert.equal(stopsQualityFallback({ code: 'EMPTY_RESPONSE' }), true);
  assert.equal(stopsQualityFallback({ code: 'PREPARE_TIMEOUT' }), true);
  assert.equal(stopsQualityFallback({ code: 'NETWORK_ERROR' }), false);
});

test('prepareOnlineWithBudget releases session on timeout and abort', async () => {
  const released = [];
  await assert.rejects(
    prepareOnlineWithBudget({ requestId: 'req-timeout' }, 20, {
      prepareFn: () => new Promise(() => {}),
      releaseFn: (p) => released.push(p.requestId),
    }),
    { code: 'PREPARE_TIMEOUT' },
  );
  assert.ok(released.includes('req-timeout'));

  const controller = new AbortController();
  const promise = prepareOnlineWithBudget({ requestId: 'req-abort' }, 5000, {
    signal: controller.signal,
    prepareFn: () => new Promise(() => {}),
    releaseFn: (p) => released.push(p.requestId),
  });
  controller.abort();
  await assert.rejects(promise, { name: 'AbortError' });
  assert.ok(released.includes('req-abort'));
});

test('classifyPlaybackErrorHint distinguishes rate limit vs access limit', () => {
  assert.equal(classifyPlaybackErrorHint('', 'HTTP_444').category, 'rate_limited');
  assert.equal(classifyPlaybackErrorHint('官网公开片源不提供本集').category, 'access_limited');
  assert.equal(classifyPlaybackErrorHint('', 'PREPARE_TIMEOUT').category, 'timeout');
});
