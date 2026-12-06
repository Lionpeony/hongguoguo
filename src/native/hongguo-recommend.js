// 首页「推荐」feed：App 首页单列推荐，首屏 bookmall/tab/v1/（tab_type=16）；
// 服务端开启单列无限流（bottom_unlimited + client_template=7）后改走 cell/change/v1/ 续刷。
// 协议证据：N3urda/hongguoTV kotlin-tv RecommendationFeed.kt（参数、cellFlow、去重收敛）、
// hongguo-android GuessFeed.kt（无签名形态、110 回退、按节点轮询），
// JS 形态参考 hongguo-open-player 5e68b05（Plus）中的 hongguo-recommend.js。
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
const FILTER_IDS_LIMIT = 200; // filter_ids 只带最近看过的 ID，避免查询串过长

const appError = (message, code = 'APP_SCHEMA') => Object.assign(new Error(message), { code });
const state = { session: '', offset: 0, cellFlow: null, seen: new Set(), queue: [], hostIndex: 0 };
let pending = Promise.resolve();

function resetRecommend() {
  state.session = '';
  state.offset = 0;
  state.cellFlow = null;
  state.seen.clear();
  state.queue.length = 0;
  state.hostIndex = 0;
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

/** tab_type=16 的 tab 节点；续刷响应先归一化成同构再解析。 */
function feedTab(payload) {
  if (!payload || typeof payload !== 'object' || Number(payload.code) !== 0) {
    throw appError(`推荐暂不可用（错误码 ${Number(payload?.code ?? -1)}）`, 'APP_BUSINESS');
  }
  const tabs = payload?.data?.tab_item;
  const tab = Array.isArray(tabs) ? tabs.find((item) => String(item?.tab_type) === '16') : null;
  if (!tab) throw appError('推荐数据格式已变化', 'APP_SCHEMA');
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
function parseFeed(payload) {
  let source = payload;
  // 续刷响应：data.cell_view 包一层，归一化成 tab 结构复用同一解析。
  if (payload?.data?.cell_view && !Array.isArray(payload?.data?.tab_item)) {
    const view = payload.data.cell_view;
    const cell = Array.isArray(view.cell_data) ? view : { cell_data: [view] };
    source = { code: 0, data: { tab_item: [{ tab_type: 16, session_id: payload.data.session_id, cell_data: [cell] }] } };
  }
  const tab = feedTab(source);
  const session = String(tab.session_id || '');
  if (session.length > 4096 || /[\r\n\0]/.test(session)) throw appError('推荐分页标记无效');
  const rows = (Array.isArray(tab.cell_data) ? tab.cell_data : []).flatMap((cell) =>
    (Array.isArray(cell?.cell_data) ? cell.cell_data : []).flatMap((card) =>
      (Array.isArray(card?.video_data) ? card.video_data : []).map((video) => video?.video_detail || video)));
  const items = [];
  const seenHere = new Set();
  for (const row of rows) {
    const id = String(row?.series_id || row?.book_id || '');
    const title = cleanTitle(row?.series_title || row?.book_name || row?.title);
    if (!/^\d{1,24}$/.test(id) || !title || seenHere.has(id) || state.seen.has(id)) continue;
    seenHere.add(id);
    items.push({
      series_id: id,
      series_title: title,
      cover: catalogCover(String(row?.series_cover || row?.cover || '')),
      episode_count: parseSearchInteger(row?.episode_cnt) || 0,
      description: cleanTitle(row?.series_intro || row?.video_desc),
      tags: Array.isArray(row?.sub_title_list)
        ? row.sub_title_list.map((item) => cleanTitle(item?.content)).filter(Boolean).slice(0, 4) : [],
      source: 'hongguo',
      url: `${SITE}/detail?series_id=${id}`,
    });
  }
  const nextOffset = Number(payload?.data?.next_offset);
  return {
    items,
    session,
    rawCount: rows.length,
    cellFlow: discoverCellFlow(tab),
    nextOffset: Number.isSafeInteger(nextOffset) && nextOffset > 0 ? nextOffset : 0,
  };
}

async function fetchBatch() {
  const flow = state.cellFlow;
  const values = {
    tab_type: '16', bottom_tab_type: '7', landing_bottom_tab_type: '7',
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
    values.filter_ids = [...state.seen].slice(-FILTER_IDS_LIMIT).join(',');
  }
  const host = METADATA_HOSTS[state.hostIndex % METADATA_HOSTS.length];
  const signed = signedMetadataRequest(flow ? CELL_API : TAB_API, values, null, { host });
  let payload;
  try {
    payload = await requestJson(signed.url, {
      method: 'GET',
      headers: signed.headers,
      preserveLargeIntegerFields: ['series_id', 'book_id', 'vid', 'item_id'],
    }, Date.now() + TIMEOUT_MS);
  } catch (error) {
    // 单节点网络失败：下一批换节点再试，会话保持不变。
    state.hostIndex += 1;
    throw error;
  }
  let parsed;
  try {
    parsed = parseFeed(payload);
  } catch (error) {
    // 110 一类业务拒绝多半是该节点/身份校验：换节点重试同一轮。
    if (error.code === 'APP_BUSINESS' || error.code === 'APP_SCHEMA') state.hostIndex += 1;
    throw error;
  }
  state.session = parsed.session || state.session;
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

async function collect(size) {
  const deadline = Date.now() + MAX_COLLECT_MS;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    for (let attempt = 0; attempt < MAX_BATCH_TRIES; attempt += 1) {
      if (state.queue.length >= size) return state.queue.splice(0, size);
      if (Date.now() >= deadline) break;
      let items;
      try {
        items = await fetchBatch();
      } catch (error) {
        // 旧会话被拒绝：丢掉 session/offset 从头拉一次（本地 seen 继续去重）。
        if (state.session && (error.code === 'APP_BUSINESS' || error.code === 'APP_SCHEMA') && attempt < MAX_BATCH_TRIES - 1) {
          restartSession();
          continue;
        }
        // 单节点网络失败：fetchBatch 已切到下一节点，这里直接换节点重试同一批。
        const transient = error.code === 'ERR_NETWORK' || error.code === 'TIMEOUT' || error.code === 'ETIMEDOUT'
          || ['ECONNRESET', 'ECONNABORTED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE'].includes(error.code);
        if (transient && attempt < MAX_BATCH_TRIES - 1 && Date.now() < deadline) continue;
        throw error;
      }
      for (const item of items) {
        rememberSeen(item.series_id);
        state.queue.push(item);
      }
      if (state.queue.length >= size) return state.queue.splice(0, size);
    }
    if (Date.now() >= deadline) break;
    // 整轮都是重复卡：重置服务端会话再试（本地 seen 继续去重）。
    restartSession();
  }
  if (state.queue.length) return state.queue.splice(0, Math.min(size, state.queue.length));
  return null;
}

/** 取一批未看过的推荐剧；并发请求串行化，避免游标竞态。 */
function nextRecommendations(count = 12) {
  const size = Math.min(MAX_BATCH, Math.max(1, Math.floor(Number(count) || 12)));
  const task = pending.then(async () => {
    try {
      const items = await collect(size);
      if (!items || !items.length) {
        return { success: false, items: [], error: '推荐暂时刷不出新内容，请稍后再试' };
      }
      return { success: true, items };
    } catch (error) {
      const message = /TIMEOUT|ETIMEDOUT|ECONNABORTED/.test(error.code || '') ? '推荐加载超时，请重试'
        : error.code?.startsWith('APP_') ? error.message : '推荐网络请求失败，请稍后重试';
      return { success: false, items: [], error: message };
    }
  });
  pending = task.then(() => {});
  return task;
}

module.exports = { nextRecommendations, resetRecommend, parseFeed };
