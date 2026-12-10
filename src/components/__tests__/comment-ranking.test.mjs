import test from 'node:test';
import assert from 'node:assert/strict';
import { sortComments, pickFeatured, FEATURED_MIN_LIKES } from '../feed/commentRanking.mjs';

const c = (id, likes, createdAt) => ({ id, likes, createdAt });

test('最热：按点赞降序，并列取更早发布', () => {
  const items = [c('a', 10, 300), c('b', 50, 200), c('c', 50, 100)];
  assert.deepEqual(sortComments(items, 'hot').map(x => x.id), ['c', 'b', 'a']);
});

test('最新：按发布时间降序', () => {
  const items = [c('a', 10, 300), c('b', 50, 200), c('c', 1, 400)];
  assert.deepEqual(sortComments(items, 'new').map(x => x.id), ['c', 'a', 'b']);
});

test('缺少 createdAt 时排序保持稳定', () => {
  const items = [{ id: 'a', likes: 5 }, { id: 'b', likes: 5 }, { id: 'c', likes: 5 }];
  assert.deepEqual(sortComments(items, 'hot').map(x => x.id), ['a', 'b', 'c']);
  assert.deepEqual(sortComments(items, 'new').map(x => x.id), ['a', 'b', 'c']);
});

test('神评：没有超过 100 赞的评论时返回 null', () => {
  assert.equal(pickFeatured([]), null);
  assert.equal(pickFeatured([c('a', 99, 1), c('b', 100, 2)]), null);
});

test('神评：100 赞不达标，101 赞达标（严格大于）', () => {
  assert.equal(FEATURED_MIN_LIKES, 100);
  assert.equal(pickFeatured([c('a', 100, 1)]), null);
  assert.equal(pickFeatured([c('a', 101, 1)])?.id, 'a');
});

test('神评：只取点赞最高的一个', () => {
  const items = [c('a', 120, 1), c('b', 900, 2), c('c', 300, 3)];
  assert.equal(pickFeatured(items).id, 'b');
});

test('神评：最高赞并列时取最早发布', () => {
  const items = [c('late', 500, 200), c('early', 500, 100)];
  assert.equal(pickFeatured(items).id, 'early');
});
