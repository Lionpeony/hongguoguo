const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AccountHost, resolveCommand, validRequest } = require('./account-host');

assert.equal(validRequest('status').action, 'status');
assert.equal(validRequest('social', { kind: 'comments' }).kind, 'comments');
assert.throws(() => validRequest('rm -rf'), /不支持的账号操作/);
assert.throws(() => validRequest('status', null), /账号请求无效/);

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-account-host-'));
const fakeExe = path.join(temp, 'host.exe');
fs.writeFileSync(fakeExe, '');
const resolved = resolveCommand(null, { executable: fakeExe });
assert.equal(resolved.command, fakeExe);
assert.deepEqual(resolved.args, ['--account-host']);

function fakeChild(reply) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.writes = [];
  child.stdin = {
    write(line) {
      child.writes.push(line);
      if (child.writes.length === 1) return true;
      const request = JSON.parse(line.trim());
      if (typeof reply === 'function') reply(request, child);
      else setTimeout(() => child.stdout.write(`${JSON.stringify(reply)}\n`), 0);
      return true;
    },
    end() {},
  };
  child.kill = () => child.emit('exit', 0);
  return child;
}

(async () => {
  let child = fakeChild({ ok: true, value: { authenticated: false } });
  const host = new AccountHost({ devicePath: path.join(temp, 'device.bin'), spawn: () => child, timeout: 500 });
  const status = await host.status();
  assert.equal(status.authenticated, false);
  assert.equal(JSON.parse(child.writes[0].trim()).devicePath.endsWith('device.bin'), true);
  assert.equal(JSON.parse(child.writes[1].trim()).action, 'status');
  host.dispose();

  child = fakeChild({ ok: false, error: '账号操作未完成' });
  const rejected = new AccountHost({ devicePath: path.join(temp, 'device.bin'), spawn: () => child, timeout: 500 });
  await assert.rejects(() => rejected.status(), error => error.code === 'ACCOUNT_HOST_REJECTED' && /账号操作未完成/.test(error.message));
  rejected.dispose();

  child = fakeChild(() => {});
  const hung = new AccountHost({ devicePath: path.join(temp, 'device.bin'), spawn: () => child, timeout: 60 });
  await assert.rejects(() => hung.status(), error => error.code === 'ACCOUNT_HOST_TIMEOUT');
  hung.dispose();
  fs.rmSync(temp, { recursive: true, force: true });
  console.log('account host: command, request validation, pipe protocol, rejection and timeout passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
