'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOnlinePlayback } = require('./online-playback');

test('trim evicts the oldest unpinned entry and keeps playing keys', () => {
  const playback = createOnlinePlayback({ maxBytes: 13 });
  const now = Date.now();
  playback.cache.set('playing', { size: 6, lastUsed: now - 50 });
  playback.cache.set('old', { size: 6, lastUsed: now - 30 });
  playback.cache.set('new', { size: 6, lastUsed: now - 10 });
  playback.createSession({ vid: 'playing', seriesId: '1', vidIndex: 1, requestId: 'r1', prefetch: false, cacheKey: 'playing' });
  playback.trim();
  assert.equal(playback.cache.has('playing'), true);
  assert.equal(playback.cache.has('old'), false);
  assert.equal(playback.cache.has('new'), true);
});

test('releaseSession aborts requests and shared job only when unused', () => {
  const playback = createOnlinePlayback();
  let requestAborted = false;
  let jobAborted = false;
  const request = { abort: () => { requestAborted = true; } };
  const job = { controller: { abort: () => { jobAborted = true; } }, promise: Promise.resolve() };
  const { streamId, session } = playback.createSession({ vid: '11', seriesId: '2', vidIndex: 3, requestId: 'r2', prefetch: true, cacheKey: '11' });
  session.requests.add(request);
  session.job = job;
  playback.preparing.set('11', job);
  playback.releaseSession(streamId);
  assert.equal(playback.sessions.has(streamId), false);
  assert.equal(requestAborted, true);
  assert.equal(jobAborted, true);
  assert.equal(playback.preparing.has('11'), false);
});

test('promote clears prefetch only for the matching request', () => {
  const playback = createOnlinePlayback();
  const first = playback.createSession({ vid: '1', seriesId: '1', vidIndex: 1, requestId: 'a', prefetch: true, cacheKey: '1' });
  const second = playback.createSession({ vid: '2', seriesId: '1', vidIndex: 2, requestId: 'b', prefetch: true, cacheKey: '2' });
  playback.promote('a');
  assert.equal(first.session.prefetch, false);
  assert.equal(second.session.prefetch, true);
});

test('status and seriesEntries report cache metadata', () => {
  const playback = createOnlinePlayback();
  playback.cache.set('11', { size: 4, vidIndex: 1, seriesId: '9', lastUsed: 0 });
  playback.cache.set('12', { size: 5, vidIndex: 2, seriesId: '9', lastUsed: 0 });
  playback.createSession({ vid: '11', seriesId: '9', vidIndex: 1, requestId: 'r', prefetch: false, cacheKey: '11' });
  assert.deepEqual(playback.status(), {
    count: 2,
    bytes: 9,
    items: [
      { vid: '11', size: 4, vidIndex: 1, seriesId: '9' },
      { vid: '12', size: 5, vidIndex: 2, seriesId: '9' },
    ],
  });
  const owned = playback.seriesEntries('9');
  assert.equal(owned.sessions.length, 1);
  assert.deepEqual(owned.cacheKeys, ['11', '12']);
});
