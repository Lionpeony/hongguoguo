// 出品方/制作方：App multi-detail 接口（book_type=2）返回的 author。
// 对齐 hongguoTV Producers.kt：制作方名称取 author，media_id 作制作方编号。
const { signedAccountRequest, requestJson } = require('./app-source');
const { getPlaybackDevice } = require('./playback-device');

const HOST = 'api5-normal-sinfonlinec.fqnovel.com';
const API_PATH = '/reading/bookapi/multi-detail/v1/';
const CACHE_MS = 10 * 60 * 1000;
const MAX_CACHE = 200;
const cache = new Map();

function parseProducerPayload(payload, seriesId) {
  if (!payload || typeof payload !== 'object' || Number(payload.code ?? 0) !== 0) return null;
  const rows = Array.isArray(payload.data) ? payload.data : [];
  const sid = String(seriesId || '');
  const row = rows.find(item => String(item?.book_id ?? item?.series_id ?? '') === sid);
  if (!row) return null;
  const name = String(row.author || '').trim().slice(0, 80);
  if (!name) return null;
  const mediaId = String(row.media_id || '').trim();
  return { id: /^[1-9]\d{0,29}$/.test(mediaId) ? mediaId : '', name };
}

async function fetchProducer(seriesId, { deadline = Date.now() + 6000, request } = {}) {
  const sid = String(seriesId || '');
  if (!/^\d{1,30}$/.test(sid)) return null;
  const cached = cache.get(sid);
  if (cached && cached.expires > Date.now()) return cached.value;
  try {
    const requestJsonFn = request || requestJson;
    const identity = await getPlaybackDevice(requestJsonFn);
    const signed = signedAccountRequest(API_PATH, { book_id: sid, book_type: '2' }, identity, { host: HOST });
    const payload = await requestJsonFn(signed.url, {
      method: 'GET', headers: signed.headers,
      preserveLargeIntegerFields: ['book_id', 'media_id'],
    }, deadline);
    const value = parseProducerPayload(payload, sid);
    cache.set(sid, { expires: Date.now() + CACHE_MS, value });
    if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
    return value;
  } catch {
    return null;
  }
}

module.exports = { fetchProducer, parseProducerPayload };
