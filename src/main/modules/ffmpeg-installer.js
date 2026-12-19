'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const axios = require('axios');

const TOOL_NAMES = ['ffmpeg', 'ffprobe', 'librempeg'];

function getUserBinDir({ app, pathMod = path }) {
  return pathMod.join(app.getPath('userData'), 'bin');
}

function getExecutableName(name, platform = process.platform) {
  return platform === 'win32' ? `${name}.exe` : name;
}

function inspectFfmpegTools({ app, resolveFfmpeg, platform = process.platform }) {
  const binDir = getUserBinDir({ app });
  const tools = {};
  let ready = true;
  for (const name of TOOL_NAMES) {
    const resolved = typeof resolveFfmpeg === 'function' ? resolveFfmpeg(name) : null;
    tools[name] = {
      name,
      executable: getExecutableName(name, platform),
      path: resolved || null,
      installed: Boolean(resolved),
    };
    if (!resolved) ready = false;
  }
  return { ready, binDir, tools };
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return hash.digest('hex');
}

/**
 * 按需下载单个媒体工具可执行文件到 userData/bin（.part 临时文件 -> SHA256 校验 -> 原子重命名）。
 * 若未配置真实 URL，返回 MISSING_BUNDLE_URL，绝不硬编码不存在的远端地址。
 */
async function downloadMediaTool({
  app,
  name,
  url,
  expectedSha256,
  platform = process.platform,
  onProgress,
  signal,
  httpGet = axios.get,
}) {
  if (!TOOL_NAMES.includes(name)) {
    return { success: false, code: 'INVALID_TOOL', error: `不支持的媒体组件：${name}` };
  }
  const targetUrl = String(url || '').trim();
  if (!/^https:\/\//i.test(targetUrl)) {
    return { success: false, code: 'MISSING_BUNDLE_URL', error: '尚未配置媒体组件下载地址' };
  }
  const binDir = getUserBinDir({ app });
  await fsp.mkdir(binDir, { recursive: true });
  const exeName = getExecutableName(name, platform);
  const destPath = path.join(binDir, exeName);
  const partPath = `${destPath}.part`;

  try {
    const response = await httpGet(targetUrl, {
      responseType: 'stream',
      timeout: 60000,
      maxRedirects: 5,
      signal,
    });
    const total = Number(response.headers?.['content-length']) || 0;
    let received = 0;
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(partPath);
      response.data.on('data', chunk => {
        received += chunk.length;
        if (typeof onProgress === 'function') {
          onProgress({ name, received, total, percent: total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null });
        }
      });
      response.data.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      response.data.pipe(out);
    });
    if (expectedSha256) {
      const actual = await sha256File(partPath);
      if (actual.toLowerCase() !== String(expectedSha256).trim().toLowerCase()) {
        await fsp.rm(partPath, { force: true });
        return { success: false, code: 'SHA256_MISMATCH', error: `${exeName} 校验失败，已丢弃临时文件` };
      }
    }
    await fsp.rename(partPath, destPath);
    if (platform !== 'win32') await fsp.chmod(destPath, 0o755);
    return { success: true, name, path: destPath, size: received };
  } catch (error) {
    await fsp.rm(partPath, { force: true }).catch(() => {});
    return {
      success: false,
      code: error?.code === 'ERR_CANCELED' ? 'CANCELLED' : 'DOWNLOAD_FAILED',
      error: error?.message || '媒体组件下载失败',
    };
  }
}

async function removeUserBinTools({ app }) {
  const binDir = getUserBinDir({ app });
  await fsp.rm(binDir, { recursive: true, force: true });
  return { success: true, binDir };
}

module.exports = {
  TOOL_NAMES,
  getUserBinDir,
  getExecutableName,
  inspectFfmpegTools,
  downloadMediaTool,
  removeUserBinTools,
  sha256File,
};
