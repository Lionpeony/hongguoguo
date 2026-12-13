'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { METHODS, INVOKE_BY_CHANNEL, assertInvokeChannel, validateInvokeArgs } = require('./ipc-contract');

test('契约方法名唯一且字段完整', () => {
  const methods = new Set();
  for (const entry of METHODS) {
    assert.ok(entry.method, 'method 不能为空');
    assert.ok(entry.channel, `method ${entry.method} 缺少 channel`);
    assert.ok(['invoke', 'event', 'send'].includes(entry.kind), `method ${entry.method} kind 无效`);
    assert.equal(methods.has(entry.method), false, `method 重复：${entry.method}`);
    methods.add(entry.method);
  }
});

test('invoke 通道都有非负 arity', () => {
  for (const [channel, spec] of INVOKE_BY_CHANNEL) {
    assert.ok(Number.isInteger(spec.arity) && spec.arity >= 0, `${channel} arity 无效`);
  }
});

test('未知通道在注册期直接失败', () => {
  assert.throws(() => assertInvokeChannel('not-a-real-channel'), /IPC 契约缺少通道/);
  assert.doesNotThrow(() => assertInvokeChannel('get-public-details'));
});

test('参数个数超过契约上限会被拒绝', () => {
  assert.doesNotThrow(() => validateInvokeArgs('get-public-details', ['1', '2']));
  assert.throws(() => validateInvokeArgs('get-public-details', ['1', '2', '3']), /IPC 参数过多/);
});

test('声明的参数类型会被校验', () => {
  assert.doesNotThrow(() => validateInvokeArgs('set-stealth-mode', [true]));
  assert.throws(() => validateInvokeArgs('set-stealth-mode', ['true']), /IPC 参数类型错误/);
  assert.doesNotThrow(() => validateInvokeArgs('set-playback-source-order', [['app', 'web']]));
  assert.throws(() => validateInvokeArgs('set-playback-source-order', ['app']), /IPC 参数类型错误/);
});

test('可选尾参允许缺省或 undefined', () => {
  assert.doesNotThrow(() => validateInvokeArgs('download-series-to-nas', ['1']));
  assert.doesNotThrow(() => validateInvokeArgs('download-series-to-nas', ['1', '1080p', undefined]));
  assert.throws(() => validateInvokeArgs('download-series-to-nas', ['1', '1080p', null]), /IPC 参数类型错误/);
});
