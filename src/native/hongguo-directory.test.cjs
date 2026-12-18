// Offline tests for the App directory fallback used when Web previews are incomplete.
'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const nativeDir = __dirname;
const SID = '7717169493528562750';
const HOSTS = ['api5-normal-sinfonlinea.fqnovel.com', 'api5-normal-sinfonlineb.fqnovel.com'];

function directoryPayload(rows, book = {}) {
  return {
    code: 0, message: 'SUCCESS',
    data: {
      item_data_list: rows.map(([item_id, title = '']) => ({ item_id, title })),
      book_info: { book_name: '目录测试剧', expand_thumb_url: 'https://img.example/cover.jpg', ...book },
    },
  };
}

function load({ get } = {}) {
  const calls = [];
  const axios = {
    post: async () => { throw new Error('unexpected axios.post'); },
    get: async (url, config) => {
      const host = new URL(url).hostname;
      calls.push({ url, config, host });
      if (get) return get(url, config, host);
      throw new Error('unexpected axios.get');
    },
  };
  const appSource = {
    DIRECTORY_HOSTS: HOSTS,
    signedDirectoryRequest(seriesId, host) {
      if (!/^\d{1,30}$/.test(String(seriesId))) throw Object.assign(new Error('红果剧集编号无效'), { code: 'INVALID_OPTIONS' });
      if (!HOSTS.includes(host)) throw new Error('不支持的 App 目录接口节点');
      return { url: `https://${host}/reading/bookapi/directory/all_items/v/?book_id=${seriesId}`, headers: { 'x-khronos': '1' } };
    },
    fetchAppEpisodeList: async () => { throw Object.assign(new Error('App 详情返回空响应'), { code: 'EMPTY_RESPONSE' }); },
  };
  const dependencies = {
    axios,
    './app-source': appSource,
    './openhongguo-source': { fetchEpisodeList: async () => { throw Object.assign(new Error('anonymous response was empty'), { code: 'ANONYMOUS_LIMITED' }); } },
  };
  const context = {
    Buffer, URL, URLSearchParams, AbortController, AbortSignal,
    process: { env: {} }, console: { warn() {} },
    setTimeout, clearTimeout,
    module: { exports: {} },
    require(name) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith('.')) return require(path.join(nativeDir, name));
      return require(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(nativeDir, 'hongguo.js'), 'utf8') + `
    module.exports.__test = {
      parseDirectoryEpisodeList, fetchDirectoryEpisodeList, fetchEpisodeListFresh,
      overrideWeb(fn) { fetchEpisodeListFromWeb = fn; },
      overrideApiCall(fn) { apiCall = fn; },
    };
  `, context, { filename: path.join(nativeDir, 'hongguo.js') });
  return { api: context.module.exports, calls, appSource };
}

test('directory payload becomes ordered complete episodes with metadata', () => {
  const { api } = load();
  const list = api.__test.parseDirectoryEpisodeList(SID, directoryPayload([
    ['7717000000000000001', '第1集'], ['7717000000000000002', '待遇'],
  ]));
  assert.equal(list.source, 'directory');
  assert.equal(list.series_id, SID);
  assert.equal(list.series_title, '目录测试剧');
  assert.equal(list.cover, 'https://img.example/cover.jpg');
  assert.equal(list.total, 2);
  assert.equal(list.episode_count, 2);
  assert.equal(list.complete, true);
  assert.deepEqual(Array.from(list.episodes, item => [item.vid, item.vid_index, item.title, item.series_id, item.content_type]), [
    ['7717000000000000001', 1, '第1集', SID, '1004'],
    ['7717000000000000002', 2, '待遇', SID, '1004'],
  ]);

  const fallback = api.__test.parseDirectoryEpisodeList(SID, directoryPayload([['7717000000000000003']], {
    expand_thumb_url: '', thumb_url: 'https://img.example/thumb.jpg', content_type: 1001,
  }));
  assert.equal(fallback.cover, 'https://img.example/thumb.jpg');
  assert.equal(fallback.episodes[0].title, '');
  assert.equal(fallback.episodes[0].content_type, '1001');
});

test('directory parser rejects business errors, empty lists and malformed ids', () => {
  const { api } = load();
  const parse = api.__test.parseDirectoryEpisodeList;
  assert.throws(() => parse(SID, { code: 101104, message: 'denied' }), error => error.code === 'DIRECTORY_UNAVAILABLE' && /101104/.test(error.message));
  assert.throws(() => parse(SID, { code: 110001, message: 'bad' }), /完整分集接口暂不可用/);
  assert.throws(() => parse(SID, directoryPayload([])), /完整分集数据缺失或异常/);
  assert.throws(() => parse(SID, directoryPayload([['abc']])), /完整分集数据缺失或异常/);
  assert.throws(() => parse(SID, directoryPayload([['7717000000000000001'], ['7717000000000000001']])), /完整分集数据缺失或异常/);
  assert.throws(() => parse(SID, null), /完整分集响应格式异常/);
});

test('directory request falls back to the second host and passes bounded raw options', async () => {
  const payload = directoryPayload([['7717000000000000001', '第1集']]);
  const { api, calls } = load({ get: (url, config, host) => {
    assert.equal(config.maxRedirects, 0);
    assert.equal(config.responseType, 'arraybuffer');
    assert.equal(config.validateStatus(), true);
    assert.ok(config.timeout > 0 && config.timeout <= 8000);
    assert.deepEqual(config.headers, { 'x-khronos': '1' });
    if (host === HOSTS[0]) return { status: 200, headers: {}, data: Buffer.alloc(0) };
    return { status: 200, headers: {}, data: Buffer.from(JSON.stringify(payload)) };
  } });
  const list = await api.__test.fetchDirectoryEpisodeList(SID, Date.now() + 5000);
  assert.equal(list.source, 'directory');
  assert.equal(list.total, 1);
  assert.deepEqual(calls.map(call => call.host), HOSTS);
  assert.match(calls[0].url, /\/reading\/bookapi\/directory\/all_items\/v\/\?book_id=/);
});

test('directory errors keep the 101104 business refusal and collapse transport failures', async () => {
  const { api: refused } = load({ get: () => ({ status: 200, headers: {}, data: JSON.stringify({ code: 101104, message: 'no' }) }) });
  await assert.rejects(refused.__test.fetchDirectoryEpisodeList(SID, 0),
    error => error.code === 'DIRECTORY_UNAVAILABLE' && /101104/.test(error.message));
  const { api: failed } = load({ get: () => ({ status: 500, headers: {}, data: '' }) });
  await assert.rejects(failed.__test.fetchDirectoryEpisodeList(SID, 0), error => error.code === 'DIRECTORY_FAILED');
  await assert.rejects(refused.__test.fetchDirectoryEpisodeList('abc', 0), /完整分集接口暂不可用/);
});

test('episode list falls back to the directory after Web preview and backup API fail', async () => {
  const payload = directoryPayload([
    ['7717000000000000001', '第1集'], ['7717000000000000002', '第2集'],
  ], { book_name: '完整目录剧' });
  const { api, appSource } = load({ get: () => ({ status: 200, headers: {}, data: JSON.stringify(payload) }) });
  api.__test.overrideWeb(async () => { throw Object.assign(new Error('官网仅返回 2/80 集预览'), { code: 'INCOMPLETE' }); });
  api.__test.overrideApiCall(async () => { throw Object.assign(new Error('接口返回空响应（HTTP 200，0 字节）'), { code: 'EMPTY_RESPONSE' }); });
  const original = appSource.fetchAppEpisodeList;
  let appCalls = 0;
  appSource.fetchAppEpisodeList = async (...args) => { appCalls += 1; return original(...args); };
  const list = await api.__test.fetchEpisodeListFresh(SID, { deadline: Date.now() + 15000 });
  assert.equal(list.source, 'directory');
  assert.equal(list.series_title, '完整目录剧');
  assert.equal(list.total, 2);
  assert.deepEqual(Array.from(list.episodes, item => item.vid), ['7717000000000000001', '7717000000000000002']);
  assert.equal(appCalls, 1);
});

test('episode list does not call the directory when the backup API succeeds', async () => {
  const { api, calls } = load({ get: () => { throw new Error('directory must not be requested'); } });
  api.__test.overrideWeb(async () => { throw new Error('web unavailable'); });
  api.__test.overrideApiCall(async () => ({ code: 0, data: { [SID]: { video_data: {
    series_id: SID, series_title: '备用接口剧', video_list: [{ vid: '7717000000000000009', vid_index: 1, title: '第1集' }],
  } } } }));
  const list = await api.__test.fetchEpisodeListFresh(SID, { deadline: Date.now() + 15000 });
  assert.equal(list.total, 1);
  assert.equal(list.episodes[0].vid, '7717000000000000009');
  assert.equal(calls.length, 0);
});

test('episode list reports the directory refusal when every source is unavailable', async () => {
  const { api } = load({ get: () => ({ status: 200, headers: {}, data: JSON.stringify({ code: 101104, message: 'no' }) }) });
  api.__test.overrideWeb(async () => { throw new Error('官网数据不可用'); });
  api.__test.overrideApiCall(async () => { throw Object.assign(new Error('接口返回空响应（HTTP 200，0 字节）'), { code: 'EMPTY_RESPONSE' }); });
  await assert.rejects(api.__test.fetchEpisodeListFresh(SID, { deadline: Date.now() + 15000 }), error => {
    assert.match(error.message, /获取分集失败：openhongguo/);
    assert.match(error.message, /官网数据源（官网数据不可用）/);
    assert.match(error.message, /备用接口（接口返回空响应/);
    assert.match(error.message, /完整分集接口（该剧暂不支持获取完整分集（错误码 101104）/);
    return true;
  });
});
