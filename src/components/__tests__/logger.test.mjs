import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeLogValue } from '../../lib/logger.mjs';

test('敏感字段在日志中脱敏', () => {
  const value = sanitizeLogValue({
    token: 'abcdefghijk',
    nested: { password: 'secret-value', cookie: 'xyz' },
    list: [1, 'ok', { authorization: 'Bearer abcdefghijk' }],
  });
  assert.equal(value.token, 'abcd***jk');
  assert.equal(value.nested.password, 'secr***ue');
  assert.equal(value.nested.cookie, '***');
  assert.equal(value.list[2].authorization, 'Bear***jk');
});

test('错误对象只保留必要字段', () => {
  const error = Object.assign(new Error('boom'), { code: 'E_X' });
  assert.deepEqual(sanitizeLogValue(error), { name: 'Error', message: 'boom', code: 'E_X' });
});

test('深层对象截断，避免日志爆量', () => {
  const deep = { a: { b: { c: { d: { e: 1 } } } } };
  assert.equal(sanitizeLogValue(deep).a.b.c.d, '[object]');
});
