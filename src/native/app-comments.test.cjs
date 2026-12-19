const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAppComments, fetchAppEpisodeComments } = require('./app-comments');

test('parseAppComments parses valid episode comments and stores continuation cursor', () => {
  const payload = {
    code: 0,
    data: {
      common_list_info: {
        has_more: true,
        cursor: '{"session_id":"s1","offset":20}',
        total: 100,
      },
      data_list: [
        {
          comment: {
            comment_id: 'c1',
            common: {
              group_id: '7717612485255105561',
              status: 1,
              create_timestamp: 1730000000,
              content: { text: '第44集太好笑了' },
              user_info: { base_info: { user_name: '观众A', user_avatar: 'https://example.com/a.jpg' } },
            },
            expand: { book_id: '7717612454926109720' },
            stat: { digg_count: 12, reply_count: 3 },
          },
        },
        {
          comment: {
            comment_id: 'c-bad-ep',
            common: { group_id: '9999999999999999999', status: 1, content: { text: 'wrong ep' } },
            expand: { book_id: '7717612454926109720' },
          },
        },
      ],
    },
  };
  const parsed = parseAppComments(payload, {
    seriesId: '7717612454926109720',
    vid: '7717612485255105561',
    offset: 0,
    count: 20,
  });
  assert.equal(parsed.success, true);
  assert.equal(parsed.source, 'app');
  assert.equal(parsed.total, 100);
  assert.equal(parsed.has_more, true);
  assert.equal(parsed.next_offset, 20);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].content, '第44集太好笑了');
  assert.equal(parsed.items[0].author, '观众A');
  assert.equal(parsed.items[0].likes, 12);
  assert.equal(parsed.items[0].replies, 3);
});

test('fetchAppEpisodeComments rejects invalid IDs without network calls', async () => {
  const res = await fetchAppEpisodeComments({ seriesId: 'bad', vid: '123' });
  assert.equal(res.success, false);
  assert.equal(res.code, 'APP_COMMENTS_INVALID');
});
