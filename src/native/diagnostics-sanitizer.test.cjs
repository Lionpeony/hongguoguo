// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { sanitizeString, sanitizeValue, createRingLogger } = require('./diagnostics-sanitizer');

test('sanitizeString redacts user paths, credentials, query tokens and cookies', () => {
  assert.equal(
    sanitizeString('C:\\Users\\alice\\AppData\\Roaming\\hongguo\\data.json'),
    'C:\\Users\\<USER>\\AppData\\Roaming\\hongguo\\data.json',
  );
  assert.equal(sanitizeString('/Users/bob/Library/Logs/app.log'), '/Users/<USER>/Library/Logs/app.log');
  assert.equal(sanitizeString('/home/carol/.config/app'), '/home/<USER>/.config/app');
  assert.equal(sanitizeString('http://user1:pass99@127.0.0.1:7890'), 'http://<USER>:<REDACTED>@127.0.0.1:7890');
  assert.equal(
    sanitizeString('https://api.example.com/v1?device_id=123456&iid=789&vid=42'),
    'https://api.example.com/v1?device_id=<REDACTED>&iid=<REDACTED>&vid=42',
  );
  assert.equal(sanitizeString('Authorization: Bearer eyJhbGci.abc.def'), 'Authorization: Bearer <REDACTED>');
  assert.equal(sanitizeString('sessionid=xyz987; path=/'), 'sessionid=<REDACTED>; path=/');
});

test('sanitizeValue redacts sensitive object keys recursively', () => {
  const input = {
    version: '8.5.1',
    cookie: 'sid_tt=secret',
    nested: { device_id: '999999', proxy_password: 'pw', safe: 'ok' },
    url: 'https://host/p?token=abc',
  };
  const out = sanitizeValue(input);
  assert.equal(out.version, '8.5.1');
  assert.equal(out.cookie, '<REDACTED>');
  assert.equal(out.nested.device_id, '<REDACTED>');
  assert.equal(out.nested.proxy_password, '<REDACTED>');
  assert.equal(out.nested.safe, 'ok');
  assert.equal(out.url, 'https://host/p?token=<REDACTED>');
});

test('createRingLogger enforces cap and sanitizes entries', () => {
  const log = createRingLogger(3);
  log.push('e1', { token: 't1' });
  log.push('e2', { path: 'C:\\Users\\alice\\x' });
  log.push('e3', {});
  log.push('e4', {});
  const list = log.list();
  assert.equal(list.length, 3);
  assert.equal(list[0].event, 'e2');
  assert.equal(list[0].path, 'C:\\Users\\<USER>\\x');
});
