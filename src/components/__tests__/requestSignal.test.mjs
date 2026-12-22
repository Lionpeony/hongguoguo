import assert from 'node:assert/strict';
import test from 'node:test';
import { withTimeout, withAbort, boundedSignal, classifyRequestError } from '../../lib/requestSignal.mjs';

test('withTimeout resolves fast promises and rejects slow ones with ETIMEDOUT', async () => {
  const ok = await withTimeout(Promise.resolve('done'), 200, '超时');
  assert.equal(ok, 'done');
  await assert.rejects(
    () => withTimeout(new Promise((r) => setTimeout(() => r('late'), 200)), 25, '加载超时'),
    (err) => err.code === 'ETIMEDOUT' && err.message === '加载超时',
  );
});

test('boundedSignal and withAbort propagate cancellation cleanly', async () => {
  const parent = new AbortController();
  const bounded = boundedSignal(parent.signal, 500, '超时');
  const pending = new Promise(() => {});
  const task = withAbort(pending, bounded.signal);
  parent.abort();
  await assert.rejects(() => task, (err) => err.code === 'ERR_CANCELED');
  bounded.dispose();
});

test('classifyRequestError categorizes common failure messages', () => {
  assert.equal(classifyRequestError(new Error('搜索请求被拒绝（HTTP 444，疑似限流）')), 'RATE_LIMITED');
  assert.equal(classifyRequestError(new Error('App 搜索网络异常：ENOTFOUND')), 'NETWORK');
  assert.equal(classifyRequestError(new Error('响应解析失败：invalid json')), 'BAD_RESPONSE');
  assert.equal(classifyRequestError(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), 'TIMEOUT');
  assert.equal(classifyRequestError(Object.assign(new Error('abort'), { name: 'AbortError' })), 'CANCELED');
  assert.equal(classifyRequestError(new Error('未知错误')), 'UNKNOWN');
});
