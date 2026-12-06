const { test } = require('node:test');
const assert = require('node:assert/strict');

// 用受控的 requestJson/signedMetadataRequest 替换 app-source，隔离网络与签名。
const appSourcePath = require.resolve('./app-source');
const realAppSource = require(appSourcePath);
let mockHandler = async () => { throw new Error('未设置 mock'); };
const captured = [];
const stub = {
  ...realAppSource,
  signedMetadataRequest: (apiPath, values, payload, options) => {
    captured.push({ path: apiPath, values, options });
    return { url: `https://stub.test${apiPath}`, headers: {} };
  },
  requestJson: async (url, options) => mockHandler(url, options),
};
require.cache[appSourcePath] = { id: appSourcePath, filename: appSourcePath, loaded: true, exports: stub };
for (const name of ['./hongguo-recommend', './hongguo-app-catalog', './hongguo-app-search']) {
  delete require.cache[require.resolve(name)];
}
const recommend = require('./hongguo-recommend');

const video = (id, title) => ({
  series_id: id,
  series_title: title,
  series_cover: 'https://p3-novel.byteimg.com/x.jpg',
  episode_cnt: 10,
  series_intro: '简介',
  sub_title_list: [{ content: '悬疑' }, { content: '都市' }],
});
const tabPayload = (videos, extra = {}) => ({
  code: 0,
  data: {
    tab_item: [{
      tab_type: 16,
      session_id: 'sess',
      cell_data: [{ cell_id_str: '747009', cell_data: [{ video_data: videos }] }],
      ...extra,
    }],
  },
});
const cellPayload = (videos, nextOffset) => ({
  code: 0,
  data: { session_id: 'sess2', cell_view: { cell_data: [{ video_data: videos }] }, next_offset: nextOffset },
});

test('推荐首屏走 tab/v1，队列内续发不再请求；开启单列无限流后改走 cell/change/v1 续刷', async () => {
  recommend.resetRecommend();
  captured.length = 0;
  let call = 0;
  mockHandler = async () => {
    call += 1;
    if (call === 1) {
      return tabPayload([video('111111111111111111', '剧一'), video('222222222222222222', '剧二')],
        { bottom_unlimited: true, client_template: 7, bookstore_id: '123', version_tag: 'vt' });
    }
    return cellPayload([video('333333333333333333', '剧三')], 10);
  };

  const first = await recommend.nextRecommendations(1);
  assert.equal(first.success, true);
  assert.equal(first.items[0].series_id, '111111111111111111');
  assert.deepEqual(first.items[0].tags, ['悬疑', '都市']);
  assert.equal(captured[0].path, '/reading/bookapi/bookmall/tab/v1/');
  assert.equal(captured[0].values.tab_type, '16');
  assert.equal(captured[0].values.client_req_type, '1');

  // 第二部来自同一批队列，不产生新请求。
  const second = await recommend.nextRecommendations(1);
  assert.equal(second.items[0].series_id, '222222222222222222');
  assert.equal(captured.length, 1);

  // 队列耗尽后续刷：走 cell/change/v1 且携带 cellFlow 与 filter_ids。
  const third = await recommend.nextRecommendations(1);
  assert.equal(third.items[0].series_id, '333333333333333333');
  assert.equal(captured[1].path, '/reading/bookapi/bookmall/cell/change/v1/');
  assert.equal(captured[1].values.cell_id, '747009');
  assert.equal(captured[1].values.plan_id, '123');
  assert.equal(captured[1].values.version_tag, 'vt');
  assert.equal(captured[1].values.client_template, '7');
  assert.match(captured[1].values.filter_ids, /111111111111111111,222222222222222222/);
  assert.ok(captured[1].options.host.includes('fqnovel.com'));
});

test('整批重复时重置服务端会话，回落到 tab/v1 继续拿新剧', async () => {
  recommend.resetRecommend();
  captured.length = 0;
  const seen = video('444444444444444444', '重复剧');
  const fresh = video('555555555555555555', '新剧');
  let call = 0;
  mockHandler = async () => {
    call += 1;
    if (call === 1) return tabPayload([seen], { bottom_unlimited: true, client_template: 7, bookstore_id: '123', version_tag: 'vt' });
    if (call <= 4) return cellPayload([seen], 10 + call);
    return tabPayload([fresh], { bottom_unlimited: true, client_template: 7, bookstore_id: '123', version_tag: 'vt' });
  };

  const first = await recommend.nextRecommendations(1);
  assert.equal(first.items[0].series_id, '444444444444444444');
  const next = await recommend.nextRecommendations(1);
  assert.equal(next.success, true);
  assert.equal(next.items[0].series_id, '555555555555555555');
  assert.equal(captured.at(-1).path, '/reading/bookapi/bookmall/tab/v1/');
  assert.equal(captured.at(-1).values.offset, '0');
});

test('部分字段缺失或重复卡片不会进入返回队列', async () => {
  recommend.resetRecommend();
  captured.length = 0;
  mockHandler = async () => tabPayload([
    video('666666666666666666', '有效剧'),
    { series_id: 'bad', series_title: '坏 ID' },
    video('666666666666666666', '重复剧'),
  ]);
  const result = await recommend.nextRecommendations(5);
  assert.equal(result.success, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].series_id, '666666666666666666');
});

test('单节点网络失败时换节点重试同一批，而不是整轮失败', async () => {
  recommend.resetRecommend();
  captured.length = 0;
  let call = 0;
  mockHandler = async () => {
    call += 1;
    if (call === 1) throw Object.assign(new Error('网络连接失败，请稍后重试'), { code: 'ERR_NETWORK' });
    return tabPayload([video('777777777777777777', '换节点后的剧')]);
  };
  const result = await recommend.nextRecommendations(1);
  assert.equal(result.success, true);
  assert.equal(result.items[0].series_title, '换节点后的剧');
  assert.equal(captured.length, 2);
  assert.notEqual(captured[1].options.host, captured[0].options.host);
});
