// 官方「系列剧 / 相关作品」协议：/reading/bookapi/plan/v:version/ (from=detail_page_more_related)
// 对齐 hongguoTV / hongguo-android RelatedWorks.kt
const { signedMetadataRequest, requestJson, parseSearchInteger, METADATA_HOSTS } = require('./app-source');
const { catalogCover } = require('./hongguo-app-catalog');
const { cleanTitle } = require('./hongguo-app-search');

const PLAN_API = '/reading/bookapi/plan/v:version/';
const ONLINE_TYPES = new Set([1, 1004]);
const UPCOMING_TYPES = new Set([1002, 1007]);

function parseChineseSeason(text) {
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  let total = 0;
  let digit = 0;
  for (const c of text) {
    if (c === '十' || c === '百') {
      const mul = c === '十' ? 10 : 100;
      total += Math.max(1, digit) * mul;
      digit = 0;
    } else if (digits[c] !== undefined) {
      digit = digits[c];
    } else {
      return 0;
    }
  }
  return total + digit;
}

function parseSeasonNumber(text = '') {
  const str = String(text || '').trim();
  const numMatch = /第(\d{1,3})[季部]/.exec(str);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (n > 0) return n;
  }
  const zhMatch = /第([零〇一二两三四五六七八九十百]{1,5})[季部]/.exec(str);
  if (zhMatch) return parseChineseSeason(zhMatch[1]);
  return 0;
}

function parseRelatedPayload(root, currentId) {
  if (!root || Number(root.code) !== 0 || !Array.isArray(root.data)) {
    throw new Error('官方相关作品接口返回异常');
  }
  const seen = new Set();
  const seasons = [];
  const sameIpWorks = [];
  for (const cell of root.data) {
    if (Number(cell?.show_type) !== 547 && cell?.cell_name !== '相关作品') continue;
    const rows = Array.isArray(cell?.video_data) ? cell.video_data : [];
    for (const row of rows) {
      const id = String(row?.series_id || '').trim();
      const title = cleanTitle(row?.title || row?.series_title || row?.book_name);
      const type = Number(row?.content_type);
      const upcoming = UPCOMING_TYPES.has(type);
      const episodes = parseSearchInteger(row?.episode_cnt) || 0;
      if (!/^\d{1,30}$/.test(id) || id === String(currentId) || !title) continue;
      if (!upcoming && (!ONLINE_TYPES.has(type) || row?.disable_play === true || episodes === 0)) continue;
      if (seen.has(id)) continue;
      seen.add(id);

      const rawTag = String(row?.tag_info?.text || '').trim();
      const rawIndex = Number(row?.season_index) > 0 ? Math.floor(Number(row.season_index)) : 0;
      const sameIp = rawTag.toLowerCase() === '同ip';
      const seasonNumber = sameIp ? 0 : (parseSeasonNumber(rawTag) || rawIndex || parseSeasonNumber(title) || 0);
      const seasonBadge = rawTag || (seasonNumber > 0 ? `第${seasonNumber}季` : '');
      const item = {
        series_id: id,
        series_title: title,
        cover: catalogCover(String(row?.cover || row?.series_cover || '')),
        description: cleanTitle(row?.video_desc || row?.series_intro || ''),
        episode_count: episodes,
        play_count: Number(row?.play_count || row?.play_cnt || row?.social_info?.play_count || 0) || 0,
        seasonBadge,
        seasonNumber,
        upcoming,
        source: 'hongguo',
      };
      if (!sameIp && seasonNumber > 0) {
        seasons.push(item);
      } else {
        sameIpWorks.push(item);
      }
    }
  }
  seasons.sort((a, b) => a.seasonNumber - b.seasonNumber);
  return {
    seasons: seasons.slice(0, 40),
    sameIpWorks: sameIpWorks.slice(0, 24),
  };
}

async function fetchRelatedBundle(seriesId, options = {}) {
  const id = String(seriesId || '').trim();
  if (!/^\d{1,30}$/.test(id)) return { seasons: [], sameIpWorks: [] };
  const deadline = Number(options.deadline) || (Date.now() + 10000);
  const params = {
    scene: '10',
    from: 'detail_page_more_related',
    book_id: id,
    new_search_middle_page: 'false',
    bookstore_tab_type: '0',
    query_history_removed: 'false',
    user_is_login: '0',
    bookstore_tab: '0',
    search_middle_page_version: '0',
    pad_column_detail: '0',
    hot_word_exchange: 'false',
    device_level: '3',
    limit: '0',
    offset: '0',
    is_horizontal_screen: 'false',
    reader_single_col_from_ip_strategy: 'false',
  };
  let lastError = null;
  for (const host of METADATA_HOSTS) {
    if (Date.now() >= deadline) break;
    try {
      const signed = signedMetadataRequest(PLAN_API, params, null, { host });
      const payload = await requestJson(signed.url, {
        method: 'GET',
        headers: signed.headers,
        preserveLargeIntegerFields: ['series_id', 'book_id', 'vid', 'item_id'],
      }, Math.min(deadline, Date.now() + 6000));
      return parseRelatedPayload(payload, id);
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  return { seasons: [], sameIpWorks: [] };
}

async function fetchRelatedWorks(seriesId, options = {}) {
  const bundle = await fetchRelatedBundle(seriesId, options);
  return bundle.seasons;
}

module.exports = { fetchRelatedWorks, fetchRelatedBundle, parseRelatedPayload };
