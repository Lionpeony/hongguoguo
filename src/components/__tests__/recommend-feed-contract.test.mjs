import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const downloadRetryPolicy = require('../../main/modules/download-queue.js');
const feedSource = fs.readFileSync(new URL('../RecommendFeed.jsx', import.meta.url), 'utf8');
const feedStorageSource = fs.readFileSync(new URL('../feed/feedStorage.mjs', import.meta.url), 'utf8');
const episodeDockSource = fs.readFileSync(new URL('../feed/FeedEpisodeDock.jsx', import.meta.url), 'utf8');

test('RecommendFeed mounts extracted playback panels and shared playback helpers', () => {
  assert.match(feedSource, /import \{ FeedQualityPanel, FeedSkipPanel, FeedSpeedPanel \} from '\.\/feed\/FeedPlaybackPanels'/);
  assert.match(feedSource, /import \{ FeedDanmakuPanel \} from '\.\/feed\/FeedDanmakuPanel'/);
  assert.match(feedSource, /import \{ FeedEpisodeDock \} from '\.\/feed\/FeedEpisodeDock'/);
  assert.match(feedSource, /<FeedQualityPanel\b/);
  assert.match(feedSource, /<FeedSkipPanel\b/);
  assert.match(feedSource, /<FeedSpeedPanel\b/);
  assert.match(feedSource, /<FeedDanmakuPanel\b/);
  assert.match(feedSource, /<FeedEpisodeDock\b/);
  assert.match(feedStorageSource, /normalizePlaybackPrefs/);
  assert.match(feedSource, /isPipShortcut/);
  assert.match(feedSource, /toggleNativePictureInPicture/);
  assert.match(feedSource, /recordStall\(/);
});

test('RecommendFeed error handler downgrades to 720p before switching to software decode', () => {
  const errIdx = feedSource.indexOf('onError: (event) => {');
  assert.ok(errIdx > 0, 'RecommendFeed must handle video onError');
  const block = feedSource.slice(errIdx, errIdx + 1600);
  const downgradeIdx = block.indexOf("setQuality('720p')");
  const softIdx = block.indexOf('setSoftwareSrc(v.src)');
  assert.ok(downgradeIdx > 0 && softIdx > downgradeIdx, 'quality downgrade must run before software decode fallback');
});

test('RecommendFeed enforces locked episode guard and leaves external/NAS bridges out', () => {
  assert.match(episodeDockSource, /disabled=\{ep\.locked === true\}/);
  assert.match(feedSource, /seasonTab/);
  assert.doesNotMatch(feedSource, /openEpisodeExternal/);
  assert.doesNotMatch(feedSource, /<NasDownload/);
});

test('RecommendFeed supports configured playback rate options and 2.5x long-press', () => {
  assert.match(feedStorageSource, /RATE_OPTIONS\s*=\s*Array\.from/);
  assert.match(feedSource, /playbackRate\s*=\s*2\.5/);
  assert.match(feedSource, /playbackRate\s*=\s*rateRef\.current/);
});

test('RecommendFeed does not swallow tab switches when source signature changes', () => {
  assert.match(feedSource, /const switchingTab = loadedTabRef\.current !== tab;/);
  assert.match(feedSource, /if \(!switchingTab && itemsRef\.current\.length\) return;/);
});

test('RecommendFeed keeps warm stream cache on tab switch and blacklists timed-out items', () => {
  assert.match(feedSource, /const abortPreloadOnly = useCallback/);
  assert.match(feedSource, /if \(slowId\) \{ recordSeenId\(slowId\); markBadFeedId\(slowId\); \}/);
  assert.match(feedSource, /warmVideoUrl\(res\.entry\.url\)/);
});

test('RecommendFeed history resume validates episode match, playable guard and preserves sameItem semantics', () => {
  assert.match(feedSource, /const sameSavedEp = Number\(saved\?\.vid_index\) === wantIdx;/);
  assert.match(feedSource, /eps\.find\(e => Number\(e\.vid_index\) === wantIdx && playable\(e\)\)/);
  assert.match(feedSource, /target_vid:\s*targetVid/);
  assert.match(feedSource, /theaterMode && current\?\.target_vid \? String\(current\.target_vid\) : ''/);
});

test('RecommendFeed season switching clears stale episodes, passes contentType and honors sort order', () => {
  assert.match(feedSource, /setSeasonEpisodes\(\[\]\);\s*setSeasonLoading\(false\);/);
  assert.match(feedSource, /current\?\.content_type \? \{ contentType: current\.content_type \} : undefined/);
  assert.match(feedSource, /epSortDesc \? \[\.\.\.seasonEpisodes\]\.reverse\(\) : seasonEpisodes/);
  assert.match(feedSource, /Math\.floor\(targetPos \/ 20\)/);
});

test('RecommendFeed guards cloud favorite updates and passes episode vid with rollback on like failure', () => {
  assert.match(feedSource, /if \(Array\.isArray\(res\.results\)\)/);
  assert.match(feedSource, /videoId:\s*String\(episode\?\.vid \|\| current\?\.vid \|\| ''\)/);
  assert.match(feedSource, /const reverted = new Set\(prev\);/);
});

test('RecommendFeed preserves full episodes detail for theaterTarget next-episode navigation', () => {
  assert.match(feedSource, /detailCache\.current\.set\(sid,\s*\{ \.\.\.info, episodes: eps \}\)/);
  assert.match(feedSource, /const preloadedDetail = detailCache\.current\.get\(currentId\) \|\| null;/);
  assert.match(feedSource, /setDetail\(prev => \(prepared\.detail\?\.episodes\?\.length \? prepared\.detail : \(prev\?\.episodes\?\.length \? prev : prepared\.detail\)\)\)/);
});

test('RecommendFeed auto-next honors episodeLock and resets resume position on episode end', () => {
  assert.match(feedSource, /if \(theaterMode \|\| episodeLock\) \{\s*if \(autoNext && nextEpisode\)/);
  assert.match(feedSource, /resumeRef\.current = \{ time: 0, playing: true \};\s*pendingSeekRef\.current = 0;\s*setSelectedVid\(String\(nextEpisode\.vid\)\);/);
});

test('download-queue retry policy classifies transient, rejected and public-limited errors', () => {
  const {
    SOURCE_RETRY_DELAYS,
    TRANSFER_RETRY_DELAYS,
    REJECTION_RETRY_DELAYS,
    isTransientRegistrationFailure,
    isDownloadSourceRejection,
    sourceFailureIsTransient,
    sourceFailureHasEmpty,
    sourceFailureIsPublicLimited,
    isDeferrableSourceError,
  } = downloadRetryPolicy;

  assert.equal(SOURCE_RETRY_DELAYS.length, 3);
  assert.equal(TRANSFER_RETRY_DELAYS.length, 3);
  assert.equal(REJECTION_RETRY_DELAYS.length, 6);

  assert.equal(isTransientRegistrationFailure({ code: 'DEVICE_REGISTRATION_FAILED', registrationFailure: 'TIMEOUT' }), true);
  assert.equal(isTransientRegistrationFailure({ code: 'DEVICE_REGISTRATION_FAILED', registrationFailure: 'HTTP_403' }), false);
  assert.equal(isDownloadSourceRejection({ code: 'DEVICE_REGISTRATION_FAILED', registrationFailure: 'HTTP_403' }), true);
  assert.equal(isDownloadSourceRejection({ code: 'DEVICE_REGISTRATION_FAILED', registrationFailure: 'HTTP_503' }), false);

  assert.equal(sourceFailureIsTransient({ sources: [{ source: 'app', code: 'HTTP_403' }, { source: 'web', code: 'TIMEOUT' }] }), false);
  assert.equal(sourceFailureIsTransient({ sources: [{ source: 'web', code: 'HTTP_404' }] }), true);
  assert.equal(sourceFailureHasEmpty({ sources: [{ source: 'app', code: 'EMPTY_RESPONSE' }] }), true);
  assert.equal(sourceFailureIsPublicLimited({ code: 'SOURCE_UNAVAILABLE', sources: [{ code: 'PUBLIC_ACCESS_LIMITED' }] }), true);

  const task = { hongguoInfo: { vid: '1234567890' }, downloadQuality: 'auto' };
  const norm = q => q || 'auto';
  assert.equal(isDeferrableSourceError(task, { code: 'EMPTY_RESPONSE' }, norm), true);
  assert.equal(isDeferrableSourceError(task, { code: 'SOURCE_UNAVAILABLE', sources: [{ code: 'PUBLIC_ACCESS_LIMITED' }] }, norm), false);
  assert.equal(isDeferrableSourceError(task, { mediaStatus: 503 }, norm), true);
  assert.equal(isDeferrableSourceError(task, { mediaStatus: 404 }, norm), true);
  assert.equal(isDeferrableSourceError({ hongguoInfo: { vid: 'xifan:abc' } }, { code: 'EMPTY_RESPONSE' }, norm), false);
});
