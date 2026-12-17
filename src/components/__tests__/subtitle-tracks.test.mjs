import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSubtitleCues, srtToWebVtt, findActiveSubtitleText } from '../playback/subtitleTracks.mjs';

test('parseSubtitleCues parses SRT and VTT timestamps cleanly', () => {
  const srt = `1
00:00:01,200 --> 00:00:03,500
第一句台词

2
00:00:04,000 --> 00:00:06,250
第二句
换行台词
`;
  const cues = parseSubtitleCues(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].start, 1.2);
  assert.equal(cues[0].end, 3.5);
  assert.equal(cues[1].text, '第二句\n换行台词');
  assert.equal(findActiveSubtitleText(cues, 2.0), '第一句台词');
  assert.equal(findActiveSubtitleText(cues, 3.8), '');
});

test('srtToWebVtt outputs valid WEBVTT header and dot timestamps', () => {
  const vtt = srtToWebVtt('1\n00:01:02,050 --> 00:01:05,000\n你好');
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.match(vtt, /00:01:02\.050 --> 00:01:05\.000/);
  assert.match(vtt, /你好/);
});
