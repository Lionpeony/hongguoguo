'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verifyHelperIntegrity } = require('./sdk-playback');

function fixture(content, manifest) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-integrity-'));
  const executable = path.join(dir, 'hongguo-sdk-playback.exe');
  fs.writeFileSync(executable, content);
  if (manifest !== undefined) fs.writeFileSync(path.join(dir, 'SHA256SUMS'), manifest);
  return { dir, executable };
}

const hashOf = value => crypto.createHash('sha256').update(value).digest('hex');

test('清单匹配时允许执行', () => {
  const { executable } = fixture('binary', `${hashOf('binary')}  hongguo-sdk-playback.exe\n`);
  assert.doesNotThrow(() => verifyHelperIntegrity({ isPackaged: true }, executable));
});

test('二进制被替换后拒绝执行', () => {
  const { dir, executable } = fixture('binary', `${hashOf('binary')}  hongguo-sdk-playback.exe\n`);
  fs.writeFileSync(executable, 'tampered-binary');
  fs.writeFileSync(path.join(dir, 'SHA256SUMS'), `${hashOf('binary')}  hongguo-sdk-playback.exe\n`);
  assert.throws(() => verifyHelperIntegrity({ isPackaged: true }, executable), /校验失败/);
});

test('打包环境缺少清单时拒绝执行', () => {
  const { executable } = fixture('binary');
  assert.throws(() => verifyHelperIntegrity({ isPackaged: true }, executable), /完整性清单/);
});

test('开发环境缺少清单时放行', () => {
  const { executable } = fixture('binary');
  assert.doesNotThrow(() => verifyHelperIntegrity({ isPackaged: false }, executable));
});

test('清单格式错误时拒绝执行', () => {
  const { executable } = fixture('binary', 'not-a-hash  hongguo-sdk-playback.exe\n');
  assert.throws(() => verifyHelperIntegrity({ isPackaged: true }, executable), /清单无效/);
});
