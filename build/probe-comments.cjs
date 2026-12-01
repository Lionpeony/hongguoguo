const axios = require('axios');
const crypto = require('node:crypto');
const sign = require('../src/native/danmaku-sign');

const BASE = 'https://api5-normal-sinfonlineb.fqnovel.com';
const UA = 'com.phoenix.read/73532 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3; Cronet/TTNetVersion:04657795 2026-01-23 QuicVersion:c67e9834 2025-09-08)';
const seriesId = '7711774188112972825';
const vid = '7711774195520130072';

(async () => {
  const id = { deviceId: sign.newDeviceId(), installId: sign.newDeviceId() };
  const stampMs = Date.now();
  const stamp = Math.floor(stampMs / 1000);
  const nonce = crypto.randomBytes(sign.NONCE_BYTES);
  const rawQuery = sign.buildQuery({ stampMs, deviceId: id.deviceId, installId: id.installId });
  const headers = {
    'User-Agent': UA, Accept: 'application/json', 'X-XS-From-Web': '0', 'Sdk-Version': '2',
    'Content-Type': 'application/json; charset=utf-8', 'Comment-Source': '601', 'Server-Channel': '1000',
    ...sign.signCommentHeaders({ rawQuery, stamp, nonce }),
  };
  const variants = [
    { comment_type: 4, group_type: 30 },
    { comment_type: 20, group_type: 30 },
    { comment_type: 0, group_type: 30 },
    { comment_type: 4, group_type: 1, group_id: seriesId },
  ];
  for (const extra of variants) {
    const groupId = extra.group_id || vid;
    const body = {
      comment_source: 601, server_channel: 1000, group_id: groupId, group_type: extra.group_type,
      comment_type: extra.comment_type, sort: 1, count: 10, cursor: '', aid: 8662, compliance_status: 0,
      business_param: { book_id: seriesId },
    };
    try {
      const url = `${BASE}/novel/commentapi/comment/list/${groupId}/v1/?${rawQuery}`;
      const r = await axios.post(url, JSON.stringify(body), { headers, timeout: 20000, responseType: 'text', maxContentLength: 8 * 1024 * 1024 });
      const root = JSON.parse(r.data);
      const rows = root?.data?.data_list || [];
      const texts = rows.slice(0, 3).map(row => row?.comment?.common?.content?.text || row?.comment?.content?.text || '').filter(Boolean);
      console.log(JSON.stringify(extra), 'code', root.code, 'rows', rows.length, 'texts', texts);
    } catch (error) {
      console.log(JSON.stringify(extra), 'ERR', error.message, error.response?.status, String(error.response?.data || '').slice(0, 120));
    }
  }
})();
