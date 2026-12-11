import test from 'node:test';
import assert from 'node:assert/strict';
import { collapseSeriesFamilies } from '../feed/feedModel.mjs';

const item = (id, title, count = 0) => ({ series_id: id, series_title: title, episode_count: count });

test('同基础标题的季合并，保留集数更多的一条', () => {
  const list = [
    item('a', '废土黑作坊：从造一级弹开始第二季', 171),
    item('b', '废土黑作坊：从造一级弹开始第三季', 119),
    item('c', '废土黑作坊：从造一级弹开始第四季', 0),
  ];
  const out = collapseSeriesFamilies(list);
  assert.equal(out.length, 1);
  assert.equal(out[0].series_id, 'a');
});

test('没有季号的标题不参与合并', () => {
  const list = [item('a', '普通短剧', 10), item('b', '普通短剧', 20)];
  assert.equal(collapseSeriesFamilies(list).length, 2);
});

test('不同基础标题不会被合并', () => {
  const list = [item('a', '甲剧第一季', 5), item('b', '乙剧第一季', 6)];
  assert.equal(collapseSeriesFamilies(list).length, 2);
});

test('中文季号同样识别', () => {
  const list = [item('a', '某剧第一季', 12), item('b', '某剧第八季', 30)];
  const out = collapseSeriesFamilies(list);
  assert.equal(out.length, 1);
  assert.equal(out[0].series_id, 'b');
});
