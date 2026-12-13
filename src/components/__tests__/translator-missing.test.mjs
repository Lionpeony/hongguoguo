import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../../i18n/translator.mjs';

test('英文缺失时回报 key 并保留原文', () => {
  const seen = [];
  const t = createTranslator({ 你好: 'Hello' }, {}, { onMissing: (key, value) => seen.push([key, value]) });
  assert.equal(t('你好'), 'Hello');
  assert.equal(t('未翻译的文案'), '未翻译的文案');
  assert.deepEqual(seen, [['未翻译的文案', '未翻译的文案']]);
});

test('带插值的缺失 key 也会回报', () => {
  const seen = [];
  const t = createTranslator({}, {}, { onMissing: key => seen.push(key) });
  assert.equal(t('第 {0} 集', [3]), '第 3 集');
  assert.deepEqual(seen, ['第 {0} 集']);
  assert.deepEqual(t('第 {0} 集', [4]), '第 4 集');
});

test('命中模板不回报', () => {
  const seen = [];
  const t = createTranslator({}, { '第 {0} 集': 'Episode {0}' }, { onMissing: key => seen.push(key) });
  assert.equal(t('第 12 集'), 'Episode 12');
  assert.deepEqual(seen, []);
});
