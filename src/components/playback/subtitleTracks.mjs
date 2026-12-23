// 外挂 SRT / WebVTT 字幕解析与格式转换工具（供原生 <video> 与软解播放器共用）。

function parseTimestamp(raw) {
  const clean = String(raw || '').trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length < 2 || parts.length > 3) return NaN;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
  if (parts.length === 2) return nums[0] * 60 + nums[1];
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

function formatVttTime(seconds) {
  const sec = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec - Math.floor(sec)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function parseSubtitleCues(rawText = '') {
  const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd()).filter(Boolean);
    if (!lines.length) continue;
    if (/^WEBVTT\b/i.test(lines[0]) || /^(?:NOTE|STYLE|REGION)\b/i.test(lines[0])) continue;
    let timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx < 0) continue;
    const [startRaw, endRawWithMeta] = lines[timeLineIdx].split('-->');
    const endRaw = String(endRawWithMeta || '').trim().split(/\s+/)[0];
    const start = parseTimestamp(startRaw);
    const end = parseTimestamp(endRaw);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const body = lines.slice(timeLineIdx + 1).join('\n').trim();
    if (!body) continue;
    cues.push({ start, end, text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function srtToWebVtt(rawText = '') {
  const cues = parseSubtitleCues(rawText);
  if (!cues.length) return 'WEBVTT\n\n';
  const rows = cues.map((cue) => `${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}\n${cue.text}`);
  return `WEBVTT\n\n${rows.join('\n\n')}\n`;
}

export function findActiveSubtitleText(cues = [], currentTime = 0) {
  const t = Number(currentTime);
  if (!Number.isFinite(t) || !Array.isArray(cues) || !cues.length) return '';
  // cues 已按 start 升序排列：二分定位最后一个 start <= t 的下标。
  let lo = 0;
  let hi = cues.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (idx < 0) return '';
  const hits = [];
  for (let i = idx; i >= 0; i -= 1) {
    const cue = cues[i];
    if (cue.end >= t) {
      hits.push(cue.text);
    } else if (t - cue.start > 30) {
      // 超过 30 秒前的非重叠字幕不再继续回溯，避免长字幕文件退化为线性扫描。
      break;
    }
  }
  if (!hits.length) return '';
  return hits.length === 1 ? hits[0] : hits.reverse().join('\n');
}
