'use strict';

function createMediaProbe({
  app,
  path,
  fs,
  baseDir,
  localMediaEnv,
  proc = process,
  execFile = require('child_process').execFile,
  readMergeInfo = require('../../native/merge-plan').readMergeInfo,
}) {
  function findFileRecursive(dir, fileName, depth) {
    if (depth < 0) return null;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      return null;
    }
    for (const e of entries) {
      if (e.isFile() && e.name.toLowerCase() === fileName.toLowerCase()) return path.join(dir, e.name);
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const r = findFileRecursive(path.join(dir, e.name), fileName, depth - 1);
      if (r) return r;
    }
    return null;
  }

  function resolveFfmpeg(name) {
    const executable = proc.platform === 'win32' ? `${name}.exe` : name;
    // 正式包只用随包二进制。PATH / WinGet 只留给开发运行，避免打包后误用系统上的任意同名程序。
    const devLookup = typeof app !== 'undefined' && app.isPackaged !== true;
    let userBinDir = null;
    try {
      if (typeof app !== 'undefined' && typeof app.getPath === 'function') {
        userBinDir = path.join(app.getPath('userData'), 'bin');
      }
    } catch (_) {}
    const candidates = [
      // 可执行资源必须位于 asar 外；优先按需下载的 userData/bin 与随包 resources/bin。
      userBinDir ? path.join(userBinDir, executable) : null,
      proc.resourcesPath ? path.join(proc.resourcesPath, 'bin', executable) : null,
    ];
    if (devLookup) {
      candidates.push(
        path.join(baseDir, 'build', 'ffmpeg', `${proc.platform}-${proc.arch}`, executable),
        path.join(baseDir, 'build', 'ffmpeg', executable),
      );
      for (const dir of (proc.env.PATH || '').split(path.delimiter)) {
        const bare = proc.platform === 'win32' ? dir.replace(/^"(.*)"$/, '$1') : dir;
        if (bare) candidates.push(path.join(bare, executable));
      }
    }
    for (const c of candidates) {
      if (!c) continue;
      try {
        fs.accessSync(c, proc.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
        if (fs.statSync(c).isFile()) return c;
      } catch (_) {}
    }
    // 兜底：开发时扫 winget 安装目录
    if (!devLookup || proc.platform !== 'win32' || !proc.env.LOCALAPPDATA) return null;
    try {
      const base = path.join(proc.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
      if (base && fs.existsSync(base)) {
        for (const d of fs.readdirSync(base)) {
          if (!/ffmpeg/i.test(d)) continue;
          const exe = path.join(base, d);
          const found = findFileRecursive(exe, `${name}.exe`, 6);
          if (found) return found;
        }
      }
    } catch (_) {}
    return null;
  }

  function requireBytevc2Executable() {
    const executable = resolveFfmpeg('librempeg');
    if (!executable) throw Object.assign(new Error('未找到内置 ByteVC2 解码组件，请重新下载完整版本后重试'), { code: 'LOCAL_MEDIA_TOOL_ERROR' });
    return executable;
  }

  function probeDuration(ffprobePath, file, task) {
    return new Promise((resolve) => {
      const child = execFile(ffprobePath, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file],
        { timeout: 30000, env: localMediaEnv() },
        (err, stdout) => {
          if (task?.child === child) delete task.child;
          if (err) return resolve(0);
          const d = parseFloat(String(stdout).trim());
          resolve(Number.isFinite(d) ? d : 0);
        });
      if (task) task.child = child;
    });
  }

  function probeVideoInfo(ffprobePath, file, task, rejectToolErrors = false) {
    return new Promise((resolve, reject) => {
      const child = execFile(ffprobePath, ['-v', 'error', '-show_data_hash', 'sha256',
        '-show_entries', 'stream=codec_type,codec_name,codec_tag_string,profile,level,width,height,pix_fmt,sample_aspect_ratio,r_frame_rate,time_base,extradata_hash,sample_rate,channels,channel_layout,bit_rate,color_range,color_space,color_transfer,color_primaries,field_order:format=duration,bit_rate,size', '-of', 'json', file],
        { timeout: 30000, env: localMediaEnv() }, (err, stdout) => {
          if (task?.child === child) delete task.child;
          if (err) {
            if (rejectToolErrors && (typeof err.code === 'string' || err.killed)) {
              return reject(Object.assign(new Error('视频检查工具无法运行，请检查安装与权限后重试'), { code: 'LOCAL_MEDIA_TOOL_ERROR', cause: err }));
            }
            return resolve(null);
          }
          try { resolve(readMergeInfo(JSON.parse(stdout))); }
          catch (_) { resolve(null); }
        });
      if (task) task.child = child;
    });
  }

  return {
    resolveFfmpeg,
    requireBytevc2Executable,
    findFileRecursive,
    probeDuration,
    probeVideoInfo,
  };
}

module.exports = { createMediaProbe };
