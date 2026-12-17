// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createAppRaceSource, DEFAULT_ROUTE_KINDS } = require('./app-race-source');

function makeModel(url = 'https://qznovelvod.com/race-ok.mp4') {
  return {
    video_id: 'race-vid',
    video_duration: 70,
    video_list: {
      hd: {
        codec_type: 'hevc',
        vwidth: 1080,
        vheight: 1920,
        quality_desc: '1080p',
        main_url: url,
        encrypt_info: { encrypt: false },
      },
    },
  };
}

test('default route order puts video_tab first', () => {
  assert.equal(DEFAULT_ROUTE_KINDS[0], 'video_tab');
});

test('retries video_tab on a second edge host when the first host returns EMPTY_RESPONSE', async () => {
  const attempts = [];
  let deviceSeq = 0;
  const race = createAppRaceSource({
    edgeHosts: ['host-a.fqnovel.com', 'host-b.fqnovel.com', 'host-c.fqnovel.com'],
    preloadHosts: ['preload.snssdk.com'],
    hedgeDelaysMs: [0, 200, 400],
    registerPacingMs: 0,
    registerDevice: async () => {
      deviceSeq += 1;
      return { device_id: String(1000 + deviceSeq), iid: String(2000 + deviceSeq), cdid: `cdid-${deviceSeq}` };
    },
    buildRaceRequest: (kind, identity, vid, contentType, host) => ({
      url: `https://${host}/${kind}?vid=${vid}`,
      method: 'GET',
      headers: { 'x-device': identity.device_id },
      body: null,
    }),
    requestJson: async (url) => {
      attempts.push(url);
      if (url.includes('host-a.fqnovel.com/video_tab')) {
        throw Object.assign(new Error('empty'), { code: 'EMPTY_RESPONSE', status: 200 });
      }
      if (url.includes('host-b.fqnovel.com/video_tab')) {
        return { code: 0, data: { video_model_data: { '7714657356302273598': { video_model: makeModel() } } } };
      }
      throw Object.assign(new Error('empty'), { code: 'EMPTY_RESPONSE', status: 200 });
    },
    resolveAppPlayModel: async (model, vid) => ({
      url: model.video_list.hd.main_url,
      vid,
      quality: '1080p',
      width: 1080,
      height: 1920,
      codec: 'hevc',
    }),
  });

  const result = await race.fetchAppRacePlayUrl('7714657356302273598', { quality: 'auto' });
  assert.equal(result.url, 'https://qznovelvod.com/race-ok.mp4');
  assert.equal(result.raceRoute, 'video_tab');
  assert.equal(result.raceHost, 'host-b.fqnovel.com');
  assert.equal(attempts[0], 'https://host-a.fqnovel.com/video_tab?vid=7714657356302273598');
  assert.equal(attempts[1], 'https://host-b.fqnovel.com/video_tab?vid=7714657356302273598');
});

test('keeps healthy video_tab ahead of dead preload/player routes even when batchVids is provided', async () => {
  const attempts = [];
  const race = createAppRaceSource({
    edgeHosts: ['host-a.fqnovel.com', 'host-b.fqnovel.com'],
    preloadHosts: ['preload.snssdk.com'],
    hedgeDelaysMs: [0, 300, 600],
    registerPacingMs: 0,
    registerDevice: async () => ({ device_id: '1001', iid: '2001', cdid: 'cdid-1' }),
    buildRaceRequest: (kind, identity, vid, contentType, host) => ({
      url: `https://${host}/${kind}?vid=${vid}`,
      method: 'GET',
      headers: {},
      body: null,
    }),
    requestJson: async (url) => {
      attempts.push(url);
      if (url.includes('/video_tab')) {
        return { code: 0, data: { video_model_data: { '123': { video_model: makeModel() } } } };
      }
      throw Object.assign(new Error('empty'), { code: 'EMPTY_RESPONSE', status: 200 });
    },
    resolveAppPlayModel: async (model, vid) => ({
      url: model.video_list.hd.main_url,
      vid,
      quality: '1080p',
      width: 1080,
      height: 1920,
      codec: 'hevc',
    }),
  });

  const result = await race.fetchAppRacePlayUrl('123', { quality: 'auto', batchVids: ['124', '125'] });
  assert.equal(result.raceRoute, 'video_tab');
  assert.equal(attempts[0], 'https://host-a.fqnovel.com/video_tab?vid=123');
});

test('empty response from dead preload route does not poison the device slot', async () => {
  let deviceSeq = 0;
  let nowTs = 1000;
  const race = createAppRaceSource({
    edgeHosts: ['host-a.fqnovel.com'],
    preloadHosts: ['preload.snssdk.com'],
    routeKinds: ['video_tab', 'preload'],
    hedgeDelaysMs: [0, 10],
    registerPacingMs: 0,
    deviceCooldownMs: 45000,
    now: () => nowTs,
    registerDevice: async () => {
      deviceSeq += 1;
      return { device_id: String(1000 + deviceSeq), iid: String(2000 + deviceSeq), cdid: `cdid-${deviceSeq}` };
    },
    buildRaceRequest: (kind, identity, vid, contentType, host) => ({
      url: `https://${host}/${kind}?vid=${vid}&d=${identity.device_id}`,
      method: 'GET',
      headers: {},
      body: null,
    }),
    requestJson: async (url) => {
      if (url.includes('/preload')) {
        throw Object.assign(new Error('empty'), { code: 'EMPTY_RESPONSE', status: 200 });
      }
      await new Promise(resolve => setTimeout(resolve, 40));
      return { code: 0, data: { video_model_data: { '456': { video_model: makeModel() } } } };
    },
    resolveAppPlayModel: async (model, vid) => ({
      url: model.video_list.hd.main_url,
      vid,
      quality: '1080p',
      width: 1080,
      height: 1920,
      codec: 'hevc',
    }),
  });

  await race.fetchAppRacePlayUrl('456', { quality: 'auto' });
  const acquired = await race._devicePool.acquire({ preferSlot: 1 });
  assert.equal(acquired.slotIndex, 1);
  assert.equal(deviceSeq, 2);
});
