import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FEED_TABS, filterDismissed, formatCount, guessFeed, mergeFeedItems, normalizeFeedItem, tabLabel,
} from '../feed/feedModel.mjs';
import { FEED_INACTIVE_RELEASE_MS } from '../feed/feedLifecycle.mjs';

test('feed tabs cover app categories, following and guess', () => {
  assert.deepEqual(FEED_TABS.map(tab => tab.id), ['recommended', 'real', 'comic', 'ai', 'following', 'guess']);
  assert.equal(tabLabel('ai'), 'AI剧');
  assert.equal(tabLabel('following'), '关注');
});

test('normalizeFeedItem accepts catalog, account favorite and local library shapes', () => {
  assert.deepEqual(normalizeFeedItem({
    series_id: '123456789', series_title: ' 剧名 ', series_cover: 'https://img', episode_cnt: '21', tags: ['家庭', ' 家庭 ', '悬疑'], content_type: '1004',
  }, 'hongguo'), {
    series_id: '123456789', series_title: '剧名', cover: 'https://img', episode_count: 21,
    first_vid: '', first_vid_index: 0,
    tags: ['家庭', '悬疑'], intro: '', content_type: '1004', source: 'hongguo', account: false, favorite: false,
  });
  const account = normalizeFeedItem({ series_id: '222222222', series_title: '云端', cover: 'https://cover', total: 12, intro: '简介', account: true });
  assert.equal(account.account, true);
  assert.equal(account.episode_count, 12);
  assert.equal(account.intro, '简介');
  const local = normalizeFeedItem({ id: '333333333', title: '本机', cover: 'https://local', favorite: true });
  assert.equal(local.series_title, '本机');
  assert.equal(local.favorite, true);
  assert.equal(normalizeFeedItem({ series_id: '444', series_title: '短' }), null);
  assert.equal(normalizeFeedItem({ series_id: '444444444', series_title: '锁', locked: true }), null);
});

test('mergeFeedItems deduplicates by series id and keeps the first shape', () => {
  const merged = mergeFeedItems(
    [{ series_id: '111111111', series_title: 'A', cover: 'https://a', source: 'one' }],
    [{ series_id: '111111111', series_title: 'A2', cover: 'https://a2', source: 'two' }, { series_id: '222222222', series_title: 'B' }],
  );
  assert.deepEqual(merged.map(item => item.series_title), ['A', 'B']);
  assert.equal(merged[0].source, 'one');
});

test('filterDismissed hides only the selected ids', () => {
  const items = [{ series_id: '1', series_title: 'A' }, { series_id: '2', series_title: 'B' }];
  assert.deepEqual(filterDismissed(items, new Set(['1'])).map(item => item.series_id), ['2']);
  assert.deepEqual(filterDismissed(items, ['2']).map(item => item.series_id), ['1']);
});

test('guessFeed puts known series first and appends fresh catalog items once', () => {
  const history = [{ series_id: '100000001', series_title: '看过' }];
  const favorites = [{ series_id: '100000002', series_title: '收藏' }];
  const local = [{ id: '100000002', title: '收藏本机' }, { id: '100000003', title: '本机' }];
  const browse = [[{ series_id: '100000002', series_title: '收藏' }], [{ series_id: '100000004', series_title: '新剧' }, { series_id: '100000001', series_title: '看过' }]];
  const result = guessFeed({ history, favorites, local, browsePages: browse });
  assert.deepEqual(result.map(item => item.series_id), ['100000001', '100000002', '100000003', '100000004']);
  assert.equal(new Set(result.map(item => item.series_id)).size, result.length);
});

test('formatCount uses Chinese units and never shows decimals it does not need', () => {
  assert.equal(formatCount(0), '');
  assert.equal(formatCount(432), '432');
  assert.equal(formatCount(12000), '1.2万');
  assert.equal(formatCount(100000), '10万');
  assert.equal(formatCount(123456789), '1.2亿');
  assert.equal(formatCount(null), '');
});

test('隐藏页播放资源在离开 5 分钟后释放', () => {
  assert.equal(FEED_INACTIVE_RELEASE_MS, 5 * 60 * 1000);
});
