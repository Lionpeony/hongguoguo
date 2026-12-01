const axios = require('axios');
const sign = require('../src/native/danmaku-sign');
const fs = require('node:fs');

const BASE = 'https://api5-normal-sinfonlineb.fqnovel.com';
const UA = 'com.phoenix.read/73532 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3; Cronet/TTNetVersion:04657795 2026-01-23 QuicVersion:c67e9834 2025-09-08)';
const seriesId = '7711774188112972825';

(async () => {
  const id = { deviceId: sign.newDeviceId(), installId: sign.newDeviceId() };
  const stampMs = Date.now();
  const stamp = Math.floor(stampMs / 1000);
  const nonce = require('node:crypto').randomBytes(sign.NONCE_BYTES);
  const rawQuery = sign.buildQuery({ stampMs, deviceId: id.deviceId, installId: id.installId });
  const headers = {
    'User-Agent': UA, Accept: 'application/json', 'X-XS-From-Web': '0', 'Sdk-Version': '2',
    'Content-Type': 'application/json; charset=utf-8', 'Comment-Source': '601', 'Server-Channel': '1000',
    ...sign.signCommentHeaders({ rawQuery, stamp, nonce }),
  };
  for (const body of [
    { comment_source: 601, server_channel: 1000, group_id: seriesId, group_type: 1, comment_type: 2, sort: 1, count: 20, cursor: '', aid: 8662, compliance_status: 0, business_param: { book_id: seriesId } },
    { comment_source: 601, server_channel: 1000, group_id: seriesId, group_type: 1, comment_type: 20, sort: 1, count: 20, cursor: '', aid: 8662, compliance_status: 0, business_param: { book_id: seriesId } },
  ]) {
    try {
      const url = `${BASE}/novel/commentapi/comment/list/${seriesId}/v1/?${rawQuery}`;
      const r = await axios.post(url, JSON.stringify(body), { headers, timeout: 20000, responseType: 'text', maxContentLength: 8 * 1024 * 1024 });
      const root = JSON.parse(r.data);
      const rows = root?.data?.data_list || [];
      console.log('body', body.group_type, body.comment_type, 'code', root.code, 'rows', rows.length, 'keys', rows[0] ? Object.keys(rows[0]) : []);
      const hit = rows.find(row => JSON.stringify(row).includes('测试评论'));
      if (hit) console.log('HIT', JSON.stringify(hit).slice(0, 1000));
      if (rows[0]) console.log('sample', JSON.stringify(rows[0]).slice(0, 500));
    } catch (error) {
      console.log('ERR', error.message, error.response?.status, String(error.response?.data || '').slice(0, 200));
    }
  }
})();
