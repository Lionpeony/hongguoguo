import test from 'node:test';
import assert from 'node:assert/strict';
import { updateVisitedPages } from './pageLifecycle.mjs';

test('updateVisitedPages retains pinned and most recently visited pages within limit', () => {
  let pages = ['recommend'];
  pages = updateVisitedPages(pages, 'browse', { max: 4, pinned: ['recommend'] });
  pages = updateVisitedPages(pages, 'rankings', { max: 4, pinned: ['recommend'] });
  pages = updateVisitedPages(pages, 'history', { max: 4, pinned: ['recommend'] });
  assert.deepEqual(pages, ['recommend', 'browse', 'rankings', 'history']);

  // 再访问 calendar，应淘汰最早的非固定页 browse，保留 recommend。
  pages = updateVisitedPages(pages, 'calendar', { max: 4, pinned: ['recommend'] });
  assert.equal(pages.length, 4);
  assert.ok(pages.includes('recommend'));
  assert.ok(!pages.includes('browse'));
  assert.equal(pages.at(-1), 'calendar');

  // 重新访问 rankings 会刷新其热度，不会在下一次被优先淘汰。
  pages = updateVisitedPages(pages, 'rankings', { max: 4, pinned: ['recommend'] });
  pages = updateVisitedPages(pages, 'settings', { max: 4, pinned: ['recommend'] });
  assert.ok(pages.includes('recommend'));
  assert.ok(pages.includes('rankings'));
  assert.ok(!pages.includes('history'));
});
