'use strict';

/**
 * One-off Phase 0 spike. It uses the user's authorized single test post,
 * reads it back, and deletes it. Nothing is written to the project data.
 */

const fs = require('node:fs');
const path = require('node:path');
const axios = require('axios');
const { AccountHost } = require('../src/native/account-host');

const SERIES_ID = '7703408432757361688';
const VIDEO_ID = '7703410922106145816';
const TEXT = '测试评论，稍后删除';
const OUT = path.join(__dirname, 'account-host-test');
const QR = path.join(OUT, 'login-qr.png');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function readReviews() {
  const response = await axios.get('https://hongguoduanju.com/api/pc/comments', {
    params: { series_id: SERIES_ID, group_id: SERIES_ID, scope: 'series', offset: 0, count: 30 },
    timeout: 15000,
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  const data = response.data?.data;
  return { total: Number(data?.total_count || 0), items: Array.isArray(data?.items) ? data.items : [] };
}

async function findMine(commentId) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const page = await readReviews();
    const item = page.items.find(row => String(row.id) === String(commentId) || row.content === TEXT);
    if (item) return item;
    await wait(3000);
  }
  return null;
}

async function waitForLogin(host) {
  const qr = await host.qrStart();
  if (!qr?.qrImage) throw new Error('扫码图片未返回');
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(QR, Buffer.from(qr.qrImage.split(',')[1], 'base64'));
  try { require('node:child_process').execFile('rundll32.exe', ['url.dll,FileProtocolHandler', QR]); } catch {}
  console.log(`QR=${QR}`);
  console.log(`SESSION=${qr.sessionId} EXPIRES=${qr.expiresIn}s`);
  const deadline = Date.now() + Math.min(240000, Math.max(30000, Number(qr.expiresIn || 60) * 1000));
  while (Date.now() < deadline) {
    await wait(2000);
    let poll;
    try { poll = await host.qrPoll(qr.sessionId); }
    catch (error) { console.log(`POLL_ERROR=${error.message}`); continue; }
    console.log(`PHASE=${poll.phase} VERIFIED=${poll.identityVerified} NAME=${poll.displayName || ''}`);
    if (poll.phase === 'confirmed' || poll.identityVerified) {
      const status = await host.qrCommit(qr.sessionId);
      console.log(`LOGIN=${JSON.stringify({ authenticated: status.authenticated, user: Boolean(status.userId), name: status.displayName || '' })}`);
      if (!status.authenticated) throw new Error('扫码后仍未登录');
      return status;
    }
    if (['expired', 'cancelled', 'error'].includes(poll.phase)) throw new Error(`扫码状态 ${poll.phase}`);
  }
  throw new Error('扫码超时');
}

(async () => {
  const host = new AccountHost({ devicePath: path.join(OUT, 'device.bin') });
  try {
    const status = await host.status();
    if (status.authenticated) {
      console.log(`ALREADY_LOGGED_IN=${Boolean(status.userId)}`);
    } else {
      await waitForLogin(host);
    }
    const current = await host.status();
    if (!current.userId) throw new Error('缺少账号作者 ID');
    const requestId = require('node:crypto').randomUUID();
    console.log('PUBLISHING');
    const receipt = await host.publish({
      kind: 'reviews',
      seriesId: SERIES_ID,
      videoId: SERIES_ID,
      text: TEXT,
      offsetMs: 0,
      durationMs: 0,
      requestId,
    });
    console.log(`RECEIPT=${JSON.stringify(receipt)}`);
    if (receipt.state !== 'accepted' || !receipt.commentId) {
      console.log('STOP=not_accepted');
      return;
    }
    const found = await findMine(receipt.commentId);
    console.log(`READBACK=${found ? 'found' : 'not_found'} ID=${found?.id || ''}`);
    console.log('DELETING');
    const deleted = await host.deleteComment({
      kind: 'reviews',
      seriesId: SERIES_ID,
      commentId: String(found?.id || receipt.commentId),
      authorId: String(current.userId),
      requestId: require('node:crypto').randomUUID(),
    });
    console.log(`DELETE=${JSON.stringify(deleted)}`);
    await wait(3000);
    const after = await readReviews();
    console.log(`AFTER_DELETE=${after.items.some(row => String(row.id) === String(found?.id || receipt.commentId)) ? 'still_present' : 'gone'}`);
  } catch (error) {
    console.log(`ERROR=${error.code || ''} ${error.message}`);
  } finally {
    host.dispose();
  }
})();
