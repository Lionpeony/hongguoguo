'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const {
  inspectFfmpegTools,
  downloadMediaTool,
  removeUserBinTools,
} = require('./ffmpeg-installer');

test('inspectFfmpegTools reports missing and installed tools accurately', () => {
  const fakeApp = { getPath: () => path.join(os.tmpdir(), 'hg-ff-inspect') };
  const result = inspectFfmpegTools({
    app: fakeApp,
    platform: 'win32',
    resolveFfmpeg: name => (name === 'ffmpeg' ? 'C:\\bin\\ffmpeg.exe' : null),
  });
  assert.equal(result.ready, false);
  assert.equal(result.tools.ffmpeg.installed, true);
  assert.equal(result.tools.ffprobe.installed, false);
  assert.equal(result.tools.librempeg.installed, false);
});

test('downloadMediaTool rejects missing or non-https URLs without writing files', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-ff-url-'));
  try {
    const fakeApp = { getPath: () => temp };
    const missing = await downloadMediaTool({ app: fakeApp, name: 'ffmpeg', url: '' });
    assert.equal(missing.success, false);
    assert.equal(missing.code, 'MISSING_BUNDLE_URL');
    const insecure = await downloadMediaTool({ app: fakeApp, name: 'ffmpeg', url: 'http://example.com/ffmpeg.exe' });
    assert.equal(insecure.success, false);
    assert.equal(insecure.code, 'MISSING_BUNDLE_URL');
    assert.equal(fs.existsSync(path.join(temp, 'bin')), false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('downloadMediaTool verifies SHA256, discards mismatch, and installs valid binary', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-ff-dl-'));
  try {
    const fakeApp = { getPath: () => temp };
    const payload = Buffer.from('fake-ffmpeg-binary-content');
    const validSha = crypto.createHash('sha256').update(payload).digest('hex');
    const mockGet = async () => ({
      headers: { 'content-length': String(payload.length) },
      data: Readable.from([payload]),
    });

    const bad = await downloadMediaTool({
      app: fakeApp,
      name: 'ffmpeg',
      url: 'https://example.com/ffmpeg.exe',
      expectedSha256: '0'.repeat(64),
      platform: 'win32',
      httpGet: mockGet,
    });
    assert.equal(bad.success, false);
    assert.equal(bad.code, 'SHA256_MISMATCH');
    assert.equal(fs.existsSync(path.join(temp, 'bin', 'ffmpeg.exe.part')), false);

    const progress = [];
    const ok = await downloadMediaTool({
      app: fakeApp,
      name: 'ffmpeg',
      url: 'https://example.com/ffmpeg.exe',
      expectedSha256: validSha,
      platform: 'win32',
      onProgress: p => progress.push(p),
      httpGet: mockGet,
    });
    assert.equal(ok.success, true);
    assert.equal(fs.existsSync(ok.path), true);
    assert.equal(progress.at(-1)?.percent, 100);

    await removeUserBinTools({ app: fakeApp });
    assert.equal(fs.existsSync(path.join(temp, 'bin')), false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
