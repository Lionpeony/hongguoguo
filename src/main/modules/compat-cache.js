'use strict';

const DEFAULT_COMPAT_MAX_BYTES = 4 * 1024 * 1024 * 1024; // 转码缓存上限

function createCompatCache({
  app,
  path,
  fs,
  createHash,
  sanitizeFolderName,
  playbackQuality,
  getCompatPreparing,
  maxBytes = DEFAULT_COMPAT_MAX_BYTES,
}) {
  let compatDir = null;

  function getCompatDir() {
    if (!compatDir) {
      compatDir = path.join(app.getPath('userData'), 'compat-cache');
      try { fs.mkdirSync(compatDir, { recursive: true }); } catch (_) {}
      // No jobs have used this directory yet; remove leftovers from an interrupted run.
      try {
        for (const name of fs.readdirSync(compatDir)) {
          if ((name.startsWith('.tmp_') && name.endsWith('.mp4')) || name.endsWith('.mp4.part')) {
            try { fs.unlinkSync(path.join(compatDir, name)); } catch (_) {}
          }
        }
      } catch (_) {}
    }
    return compatDir;
  }

  function compatSeriesStem(seriesId) {
    const raw = String(seriesId || '');
    const safe = sanitizeFolderName(raw);
    if (safe === raw && safe) return safe;
    const hash = createHash('sha256').update(raw).digest('hex').slice(0, 12);
    return `${safe || 'series'}-${hash}`;
  }

  function compatFileName(seriesId, vidIndex, quality = 'auto') {
    if (!['string', 'number'].includes(typeof vidIndex) || !/^[1-9]\d*$/.test(String(vidIndex))
      || !Number.isSafeInteger(Number(vidIndex))) throw new Error('集数必须是有效正整数');
    return `${compatSeriesStem(seriesId)}_${String(Number(vidIndex)).padStart(3, '0')}${quality === 'auto' ? '' : `_${playbackQuality(quality)}`}.mp4`;
  }

  function compatPathFor(seriesId, vidIndex, quality = 'auto') {
    return path.join(getCompatDir(), compatFileName(seriesId, vidIndex, quality));
  }

  function compatCacheStatus() {
    const dir = getCompatDir();
    let files = 0;
    let bytes = 0;
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.mp4') || f.startsWith('.tmp_')) continue;
        try { bytes += fs.statSync(path.join(dir, f)).size; files++; } catch (_) {}
      }
    } catch (_) {}
    return { dir, files, bytes };
  }

  function trimCompatCache(currentOutput) {
    const dir = getCompatDir();
    const protectedFiles = new Set([currentOutput]);
    const preparing = typeof getCompatPreparing === 'function' ? getCompatPreparing() : null;
    if (preparing) {
      for (const [output, job] of preparing) {
        protectedFiles.add(output);
        for (const file of job.files || []) protectedFiles.add(file);
      }
    }
    let entries = [];
    try {
      entries = fs.readdirSync(dir)
        .filter((f) => f.endsWith('.mp4') && !f.startsWith('.tmp_'))
        .map((f) => {
          const p = path.join(dir, f);
          const st = fs.statSync(p);
          return { p, size: st.size, at: st.atimeMs || st.mtimeMs };
        });
    } catch (_) { return; }
    let total = entries.reduce((s, e) => s + e.size, 0);
    if (total <= maxBytes) return;
    entries.sort((a, b) => a.at - b.at); // 最早访问的先删
    for (const e of entries) {
      if (total <= maxBytes) break;
      if (protectedFiles.has(e.p)) continue;
      try { fs.unlinkSync(e.p); total -= e.size; } catch (_) {}
    }
  }

  function conversionNotice(meta) {
    if (!meta?.fastConversion) return '';
    if (meta.hardwareFallbackReason === 'unavailable') return '显卡加速不可用，已回退CPU转换';
    if (meta.hardwareFallbackReason) return '显卡加速失败，已回退CPU转换';
    return meta.encoder && meta.encoder !== 'libx264' ? '正在使用显卡加速转换' : '';
  }

  return {
    COMPAT_MAX_BYTES: maxBytes,
    getCompatDir,
    compatSeriesStem,
    compatFileName,
    compatPathFor,
    compatCacheStatus,
    trimCompatCache,
    conversionNotice,
  };
}

module.exports = { createCompatCache, DEFAULT_COMPAT_MAX_BYTES };
