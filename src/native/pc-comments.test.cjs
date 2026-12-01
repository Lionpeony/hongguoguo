const assert = require('node:assert/strict');
const axios = require('axios');
const { fetchPcComments } = require('./pc-comments');

let calls = 0;
let last = null;
axios.get = async (url, options) => {
  calls++;
  last = { url, options };
  if (options.params.series_id === '987654321') {
    return { data: { isSuccess: false, reason: 'invalid_request' } };
  }
  return {
    data: {
      isSuccess: true,
      data: {
        total_count: '432',
        has_more: true,
        next_offset: 2,
        items: [
          { id: '7704234237428204313', content: '第一条', user_name: '张艳', user_avatar: 'https://img/avatar.jpg', create_time: '1793783518', digg_count: '433', reply_count: '94', rating: 10 },
          { id: '7704234237428204314', content: '  ', user_name: '空内容' },
          { content: '没有 ID' },
          { id: '7704234237428204315', content: '第二条', create_time: 'bad', digg_count: 'x' },
        ],
      },
    },
  };
};

(async () => {
  for (const invalid of [null, {}, { seriesId: '123', groupId: '123456789', scope: 'series' },
    { seriesId: '123456789', groupId: '123456789', scope: 'other' },
    { seriesId: '123456789', groupId: '123456789', scope: 'series', count: 31 },
    { seriesId: '123456789', groupId: '123456789', scope: 'series', offset: -1 }]) {
    assert.equal((await fetchPcComments(invalid)).success, false);
  }
  assert.equal(calls, 0, 'invalid requests must not reach the website');

  const page = await fetchPcComments({ seriesId: '123456789', groupId: '123456789', scope: 'series', offset: 0, count: 20 });
  assert.equal(page.success, true);
  assert.equal(page.total, 432);
  assert.equal(page.has_more, true);
  assert.equal(page.next_offset, 2);
  assert.equal(page.items.length, 2);
  assert.deepEqual(page.items[0], {
    id: '7704234237428204313', content: '第一条', author: '张艳', avatar: 'https://img/avatar.jpg',
    createdAt: 1793783518000, likes: 433, replies: 94, rating: 10,
  });
  assert.equal(page.items[1].author, '红果用户');
  assert.equal(page.items[1].createdAt, null);
  assert.equal(page.items[1].likes, 0);
  assert.equal(calls, 1);
  assert.equal(last.url, 'https://hongguoduanju.com/api/pc/comments');
  assert.equal(last.options.headers.Cookie, undefined, 'public comments never send cookies');
  assert.equal(last.options.params.scope, 'series');

  await fetchPcComments({ seriesId: '123456789', groupId: '123456789', scope: 'series', offset: 0, count: 20 });
  assert.equal(calls, 1, 'identical pages are cached');

  const failed = await fetchPcComments({ seriesId: '987654321', groupId: '987654321', scope: 'episode', offset: 0, count: 5 });
  assert.equal(failed.success, false);
  assert.equal(failed.code, 'PC_COMMENTS_UNAVAILABLE');
  assert.match(failed.error, /invalid_request/);
  console.log('pc comments: validation, normalization, no cookies, totals, paging and cache passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
