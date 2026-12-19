// 首页「推荐」feed：App 首页单列推荐，首屏 bookmall/tab/v1/（tab_type=16）；
// 服务端开启单列无限流（bottom_unlimited + client_template=7）后改走 cell/change/v1/ 续刷。
// 协议证据：N3urda/hongguoTV kotlin-tv RecommendationFeed.kt（参数、cellFlow、去重收敛）、
// hongguo-android GuessFeed.kt（无签名形态、110 回退、按节点轮询），
// JS 形态参考 hongguo-open-player 5e68b05（Plus）中的 hongguo-recommend.js。
const fs = require('fs');
const { signedMetadataRequest, requestJson, parseSearchInteger, METADATA_HOSTS } = require('./app-source');
const { catalogCover } = require('./hongguo-app-catalog');
const { cleanTitle } = require('./hongguo-app-search');

const TAB_API = '/reading/bookapi/bookmall/tab/v1/';
const CELL_API = '/reading/bookapi/bookmall/cell/change/v1/';
const SITE = 'https://hongguoduanju.com';
const TIMEOUT_MS = 12000;
const MAX_BATCH_TRIES = 3;   // 单轮内重复批最多尝试次数（has_more=false 仍可能下发新卡）
const MAX_ROUNDS = 4;        // 会话重置轮数上限，避免无限刷
const MAX_COLLECT_MS = 18000; // 单次取数总预算：渲染层超时后不再在后台无限重试
const MAX_SEEN = 2000;
const MAX_BATCH = 30;
const MAX_FILTER_IDS = 540; // Android 实测 540 条（约 12.6 KiB URL）仍返回 200
const FILTER_IDS_MAX_CHARS = 12000;
let lastLoggedOfficialTabsSig = '';

const EPISODE_VID = /^\d{1,30}$/;
/** 推荐卡里的首集提示：优先 first_vid/video_list，最低 vid_index，供播放器跳过完整分集解析。 */
function extractFirstEpisode(outer, row) {
  const direct = String(row?.first_vid || outer?.first_vid || '').trim();
  if (EPISODE_VID.test(direct)) return { vid: direct, index: 1 };
  const list = Array.isArray(row?.video_list) ? row.video_list
    : Array.isArray(outer?.video_list) ? outer.video_list : [];
  let best = '', bestIndex = Number.MAX_SAFE_INTEGER;
  for (const item of list) {
    const vid = String(item?.vid || '').trim();
    if (!EPISODE_VID.test(vid)) continue;
    const index = Number(item?.vid_index) || 0;
    if (!best || (index > 0 && index < bestIndex)) {
      best = vid;
      bestIndex = index > 0 ? index : bestIndex;
      if (bestIndex === 1) break;
    }
  }
  if (best) return { vid: best, index: bestIndex === Number.MAX_SAFE_INTEGER ? 1 : bestIndex };
  const fallback = String(outer?.vid || row?.vid || '').trim();
  return EPISODE_VID.test(fallback) ? { vid: fallback, index: 1 } : { vid: '', index: 0 };
}

/** 从最近看过的 ID 往前取，保证 query 长度可控；顺序保持由旧到新。 */
function selectFilterIds(seen, maxChars = FILTER_IDS_MAX_CHARS) {
  const ids = [...seen];
  const out = [];
  let length = 0;
  for (let i = ids.length - 1; i >= 0 && out.length < MAX_FILTER_IDS; i -= 1) {
    const id = ids[i];
    const cost = id.length + (out.length ? 1 : 0);
    if (length + cost > maxChars) break;
    out.push(id);
    length += cost;
  }
  return out.reverse();
}

const appError = (message, code = 'APP_SCHEMA') => Object.assign(new Error(message), { code });
const state = { session: '', offset: 0, cellFlow: null, seen: new Set(), queue: [], hostIndex: 0, ownerKey: '', unsignedFallback: false, ownerCheckpoints: new Map(), tabType: '16', lastTabs: [] };
let pending = Promise.resolve();

// 跨启动持久化：参考 hongguoTV 的 cursor 快照 + hongguo-android 的 seen 历史。
// 空 session 永远是同一批冷启动顶部；持久化 session/offset/cellFlow 才能「续刷」，
// 而 seen(已看) 作为 filter_ids 逐出看过的剧，保证首屏能刷出新的。
const MAX_SEEN_PERSIST = 540;
let persistPath = '';
let persistReady = false;

function initRecommend(filePath) {
  if (filePath) persistPath = filePath;
  if (persistReady) return;
  persistReady = true;
  try {
    if (!persistPath || !fs.existsSync(persistPath)) return;
    const raw = JSON.parse(fs.readFileSync(persistPath, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.session === 'string' && raw.session.length <= 4096 && !/[\r\n\0]/.test(raw.session)) state.session = raw.session;
    if (Number.isSafeInteger(raw.offset) && raw.offset >= 0 && raw.offset <= 1_000_000) state.offset = raw.offset;
    if (raw.cellFlow && typeof raw.cellFlow === 'object') {
      const cellId = String(raw.cellFlow.cellId || '');
      const planId = String(raw.cellFlow.planId || '');
      const versionTag = String(raw.cellFlow.versionTag || '');
      // 只接受与冷启动一致的单列续刷标识，避免损坏存档把分页带偏。
      if (/^[1-9]\d{0,29}$/.test(cellId) && /^[1-9]\d{0,29}$/.test(planId)
        && versionTag && versionTag.length <= 4096 && !/[\r\n\0]/.test(versionTag)) {
        state.cellFlow = { cellId, planId, versionTag };
      }
    }
    if (Array.isArray(raw.seen)) {
      for (const id of raw.seen.slice(-MAX_SEEN_PERSIST)) {
        if (typeof id === 'string' && id && id.length <= 32) state.seen.add(id);
      }
    }
  } catch { /* 损坏的存档忽略，退回冷启动 */ }
}

function persistRecommend() {
  if (!persistPath) return;
  try {
    const seen = [...state.seen].slice(-MAX_SEEN_PERSIST);
    const cellFlow = state.cellFlow ? { cellId: state.cellFlow.cellId, planId: state.cellFlow.planId, versionTag: state.cellFlow.versionTag } : null;
    fs.writeFileSync(persistPath, JSON.stringify({ session: state.session, offset: state.offset, cellFlow, seen }));
  } catch { /* 写失败不影响播放 */ }
}

function resetRecommend() {
  // 手动刷新/会话重置：丢掉游标重来，但保留 seen（已看继续作为 filter_ids 生效，才能刷出新的）。
  state.session = '';
  state.offset = 0;
  state.cellFlow = null;
  state.queue.length = 0;
  state.hostIndex = 0;
  state.ownerCheckpoints.clear();
  persistRecommend();
}

function restartSession() {
  state.session = '';
  state.offset = 0;
  state.cellFlow = null;
}

function rememberSeen(id) {
  state.seen.add(id);
  if (state.seen.size > MAX_SEEN) state.seen.delete(state.seen.values().next().value);
}

/** 指定 tab_type 的 tab 节点（默认 16）；续刷响应先归一化成同构再解析。 */
function feedTab(payload, tabType = '16') {
  if (!payload || typeof payload !== 'object' || Number(payload.code) !== 0) {
    const error = appError(`推荐暂不可用（错误码 ${Number(payload?.code ?? -1)}）`, 'APP_BUSINESS');
    error.appCode = Number(payload?.code ?? -1);
    throw error;
  }
  const tabs = payload?.data?.tab_item;
  if (!Array.isArray(tabs)) throw appError('推荐数据格式已变化', 'APP_SCHEMA');
  const wanted = String(tabType || '16');
  const exact = tabs.find((item) => String(item?.tab_type) === wanted);
  const tab = exact || (wanted === '16'
    ? (tabs.find((item) => Array.isArray(item?.cell_data) && item.cell_data.length > 0)
      || tabs.find((item) => String(item?.tab_type) === '16'))
    : null);
  if (!tab) throw appError(wanted === '16' ? '推荐数据格式已变化' : `频道 ${wanted} 暂无官方数据`, 'APP_SCHEMA');
  return tab;
}

/** 只接受服务端明确启用且标识完整的单列续刷上下文。 */
function discoverCellFlow(tab) {
  if (tab.bottom_unlimited !== true || Number(tab.client_template) !== 7) return null;
  const firstCell = Array.isArray(tab.cell_data) ? tab.cell_data[0] : null;
  const cellId = String(firstCell?.cell_id_str || firstCell?.cell_id || '');
  const planId = String(tab.bookstore_id || '');
  const versionTag = String(tab.version_tag || '');
  if (!/^[1-9]\d{0,29}$/.test(cellId) || !/^[1-9]\d{0,29}$/.test(planId)
    || !versionTag || versionTag.length > 4096 || /[\r\n\0]/.test(versionTag)) return null;
  return { cellId, planId, versionTag };
}

/** 展平 cell_data→cell_data→video_data，归一化成目录卡片结构。 */
function parseFeed(payload, tabType = '16') {
  let source = payload;
  // 续刷响应：data.cell_view 包一层，归一化成 tab 结构复用同一解析。
  if (payload?.data?.cell_view && !Array.isArray(payload?.data?.tab_item)) {
    const view = payload.data.cell_view;
    const cell = Array.isArray(view.cell_data) ? view : { cell_data: [view] };
    source = { code: 0, data: { tab_item: [{ tab_type: Number(tabType) || 16, session_id: payload.data.session_id, cell_data: [cell] }] } };
  }
  const tab = feedTab(source, tabType);
  const session = String(tab.session_id || '');
  if (session.length > 4096 || /[\r\n\0]/.test(session)) throw appError('推荐分页标记无效');
  const rows = (Array.isArray(tab.cell_data) ? tab.cell_data : []).flatMap((cell) =>
    (Array.isArray(cell?.cell_data) ? cell.cell_data : []).flatMap((card) =>
      (Array.isArray(card?.video_data) ? card.video_data : []).map((video) => ({ outer: video, row: video?.video_detail || video }))));
  const items = [];
  const seenHere = new Set();
  for (const { outer, row } of rows) {
    const id = String(row?.series_id || row?.book_id || '');
    const title = cleanTitle(row?.series_title || row?.book_name || row?.title);
    if (!/^\d{1,24}$/.test(id) || !title || seenHere.has(id) || state.seen.has(id)) continue;
    seenHere.add(id);
    const first = extractFirstEpisode(outer, row);
    items.push({
      series_id: id,
      series_title: title,
      cover: catalogCover(String(row?.series_cover || row?.cover || '')),
      episode_count: parseSearchInteger(row?.episode_cnt) || 0,
      first_vid: first.vid,
      first_vid_index: first.index,
      description: cleanTitle(row?.series_intro || row?.video_desc),
      tags: Array.isArray(row?.sub_title_list)
        ? row.sub_title_list.map((item) => cleanTitle(item?.content)).filter(Boolean).slice(0, 4) : [],
      like_count: parseSearchInteger(row?.digg_cnt ?? row?.series_like_count ?? row?.like_count ?? row?.digg_count ?? outer?.digg_count) || 0,
      favorite_count: parseSearchInteger(row?.followed_cnt ?? row?.series_favorite_count ?? row?.favorite_count ?? row?.collect_count) || 0,
      source: 'hongguo',
      url: `${SITE}/detail?series_id=${id}`,
    });
  }
  const nextOffset = Number(payload?.data?.next_offset);
  // 官方 feed 会返回多个真实推荐频道；透传给顶部 tab，避免本地写死类型。
  const rawTabs = Array.isArray(payload?.data?.tab_item) ? payload.data.tab_item : [];
  const tabSeen = new Set();
  const tabs = [];
  for (const entry of rawTabs) {
    const tabType = parseSearchInteger(entry?.tab_type);
    const title = cleanTitle(entry?.tab_title || entry?.tab_name || entry?.title || entry?.name
      || entry?.tab_desc || entry?.show_name || entry?.select_name || entry?.content);
    if (!tabType || !title || tabSeen.has(String(tabType))) continue;
    tabSeen.add(String(tabType));
    tabs.push({ tab_type: tabType, title });
  }
  // 诊断：仅当官方频道结构变化时打印一次，避免每次切栏/翻页重复刷日志。
  try {
    if (rawTabs.length) {
      const summary = tabs.map(tab => `${tab.tab_type}:${tab.title}`).join(' | ') || '(none)';
      const sig = `${rawTabs.length}:${tabs.length}:${summary}`;
      if (sig !== lastLoggedOfficialTabsSig) {
        lastLoggedOfficialTabsSig = sig;
        console.log('[Feed] official tabs', rawTabs.length, 'parsed', tabs.length, summary,
          'keys', rawTabs.slice(0, 3).map(tab => Object.keys(tab || {}).join(',')).join(' / '));
      }
    }
  } catch { /* 日志失败忽略 */ }
  return {
    items,
    session,
    rawCount: rows.length,
    cellFlow: discoverCellFlow(tab),
    nextOffset: Number.isSafeInteger(nextOffset) && nextOffset > 0 ? nextOffset : 0,
    tabs,
  };
}

async function fetchBatch(auth = null) {
  const activeTabType = String(state.tabType || '16');
  // 仅默认真人单列（tab_type=16）支持 cell/change 续刷；其它频道走 tab 分页。
  const flow = activeTabType === '16' ? state.cellFlow : null;
  const values = {
    tab_type: activeTabType, bottom_tab_type: '7', landing_bottom_tab_type: '7',
    offset: String(state.offset), client_req_type: state.offset === 0 ? '1' : '2',
  };
  if (state.session) values.session_id = state.session;
  if (flow) {
    values.cell_id = flow.cellId;
    values.plan_id = flow.planId;
    values.version_tag = flow.versionTag;
    values.client_template = '7';
    values.change_type = '0';
    values.client_req_type = '2';
    values.filter_ids = selectFilterIds(state.seen).join(',');
  }
  const host = METADATA_HOSTS[state.hostIndex % METADATA_HOSTS.length];
  const useAuth = Boolean(auth?.cookie && !state.unsignedFallback);
  const signed = signedMetadataRequest(flow ? CELL_API : TAB_API, values, null, {
    host,
    ...(useAuth && auth.identity ? { identity: auth.identity } : {}),
  });
  let payload;
  try {
    payload = await requestJson(signed.url, {
      method: 'GET',
      headers: useAuth ? { ...signed.headers, Cookie: auth.cookie } : signed.headers,
      preserveLargeIntegerFields: ['series_id', 'book_id', 'vid', 'item_id'],
    }, Date.now() + TIMEOUT_MS);
  } catch (error) {
    // 单节点网络失败：下一批换节点再试，会话保持不变。
    state.hostIndex += 1;
    throw error;
  }
  let parsed;
  try {
    parsed = parseFeed(payload, activeTabType);
  } catch (error) {
    // 110 一类业务拒绝多半是该节点/身份校验：换节点重试同一轮。
    if (error.code === 'APP_BUSINESS' || error.code === 'APP_SCHEMA') state.hostIndex += 1;
    throw error;
  }
  state.session = parsed.session || state.session;
  if (Array.isArray(parsed.tabs) && parsed.tabs.length) state.lastTabs = parsed.tabs;
  if (flow) {
    // 续刷游标由服务端给出；不前进就当作会话失效，交给上层重置。
    if (parsed.nextOffset > state.offset && parsed.nextOffset <= 1_000_000) state.offset = parsed.nextOffset;
    else throw appError('推荐续页游标未前进', 'APP_SCHEMA');
  } else {
    state.offset += parsed.rawCount;
    if (!flow && parsed.cellFlow) state.cellFlow = parsed.cellFlow;
  }
  return parsed.items;
}

async function collect(size, auth = null) {
  const deadline = Date.now() + MAX_COLLECT_MS;
  // 只要首轮拿到有效剧集就立即返回给前端开播，不再串行连发 2~4 次请求硬凑 6 条导致卡顿 3~6 秒
  const target = 1;
  let lastBatch = null;
  let emptyRounds = 0;
  for (let attempt = 0; attempt < MAX_BATCH_TRIES + 1; attempt += 1) {
    if (state.queue.length >= target) break;
    if (Date.now() >= deadline) break;
    let items;
    try {
      items = await fetchBatch(auth);
    } catch (error) {
      // 仅 110（身份/风控拒绝）才降级匿名设备；其它业务错误按会话失效处理。
      if (auth?.cookie && !state.unsignedFallback && error.appCode === 110) {
        state.unsignedFallback = true;
        restartSession();
        continue;
      }
      // 旧会话被拒绝：丢掉 session/offset 从头拉一次（本地 seen 继续去重）。
      if (state.session && (error.code === 'APP_BUSINESS' || error.code === 'APP_SCHEMA')) {
        restartSession();
        continue;
      }
      // 单节点网络失败：fetchBatch 已切到下一节点，这里直接换节点重试。
      const transient = error.code === 'ERR_NETWORK' || error.code === 'TIMEOUT' || error.code === 'ETIMEDOUT'
        || ['ECONNRESET', 'ECONNABORTED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE'].includes(error.code);
      if (transient && Date.now() < deadline) continue;
      throw error;
    }
    if (items && items.length) lastBatch = items;
    let added = 0;
    for (const item of items) {
      const id = String(item.series_id);
      if (state.seen.has(id)) continue; // 丢弃已看（参考 hongguo-android），逼出新的
      rememberSeen(id);
      state.queue.push(item);
      added += 1;
    }
    if (added === 0 && items.length === 0) {
      emptyRounds += 1;
      if (emptyRounds >= 2 && state.session) restartSession();
    }
    persistRecommend();
    if (state.queue.length >= target) break;
  }
  const out = state.queue.splice(0, Math.min(size, state.queue.length));
  if (out.length) return out;
  // 全是已看 / 无可刷新的新内容时，退回最近一批原样返回，避免空屏。
  if (lastBatch && lastBatch.length) {
    for (const item of lastBatch) rememberSeen(item.series_id);
    persistRecommend();
    return lastBatch.slice(0, Math.min(size, lastBatch.length));
  }
  return null;
}

/** 取一批未看过的推荐剧；并发请求串行化，避免游标竞态。 */
let prefetched = null;
// 启动预热：后台预取一批首页结果，留给首个真实请求直接返回（避免预取把自己吃掉）。
function prefetchRecommend(count = 12) {
  if (prefetched || !persistReady) return;
  const size = Math.min(MAX_BATCH, Math.max(1, Math.floor(Number(count) || 12)));
  nextRecommendations(size).then(r => { if (r?.success && r.items?.length) prefetched = r.items; }).catch(() => {});
}

function nextRecommendations(count = 12, options = {}) {
  const size = Math.min(MAX_BATCH, Math.max(1, Math.floor(Number(count) || 12)));
  const auth = options?.auth || null;
  const nextOwner = String(auth?.ownerKey || '');
  const requestedTab = options?.tabType != null && Number(options.tabType) > 0 ? String(options.tabType) : '';
  const task = pending.then(async () => {
    if (requestedTab && requestedTab !== state.tabType) {
      // 不同推荐频道的分页游标不能混用，切换频道即重置本频道会话。
      state.tabType = requestedTab;
      state.queue.length = 0;
      prefetched = null;
      restartSession();
    }
    if (nextOwner !== state.ownerKey) {
      // 同一账号切换回来时继续原会话，避免每次切账号都从冷启动第一批重刷。
      if (state.ownerKey) {
        state.ownerCheckpoints.set(state.ownerKey, {
          session: state.session, offset: state.offset, cellFlow: state.cellFlow,
        });
      }
      state.ownerKey = nextOwner;
      state.unsignedFallback = false;
      state.queue.length = 0;
      prefetched = null;
      const saved = state.ownerCheckpoints.get(nextOwner);
      if (saved) {
        state.session = saved.session;
        state.offset = saved.offset;
        state.cellFlow = saved.cellFlow;
      } else {
        restartSession();
      }
    }
    if (prefetched && prefetched.length) {
      const out = prefetched.slice(0, size);
      prefetched = null;
      return { success: true, items: out, tabs: state.lastTabs || [] };
    }
    try {
      const items = await collect(size, auth);
      if (!items || !items.length) {
        return { success: false, items: [], tabs: state.lastTabs || [], error: '推荐暂时刷不出新内容，请稍后再试' };
      }
      return { success: true, items, tabs: state.lastTabs || [] };
    } catch (error) {
      const message = /TIMEOUT|ETIMEDOUT|ECONNABORTED/.test(error.code || '') ? '推荐加载超时，请重试'
        : error.code?.startsWith('APP_') ? error.message : '推荐网络请求失败，请稍后重试';
      return { success: false, items: [], tabs: state.lastTabs || [], error: message };
    }
  });
  pending = task.then(() => {});
  return task;
}

module.exports = { nextRecommendations, resetRecommend, parseFeed, initRecommend, prefetchRecommend };
