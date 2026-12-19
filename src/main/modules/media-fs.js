'use strict';

function createMediaFs({
  app,
  path,
  fs,
  randomUUID,
  proc = process,
  readFileIdentity,
  sameFileObject,
  nasDirectoryIdentityCurrent,
  getCurrentSettings,
  getDownloadTasks,
  getMergeTasks,
  hasCompleteTaskFile,
}) {
  function pathInside(root, target) {
    if (!root || !target) return false;
    let base = path.resolve(String(root));
    let file = path.resolve(String(target));
    try { if (fs.existsSync(base)) base = fs.realpathSync(base); } catch (_) {}
    try { if (fs.existsSync(file)) file = fs.realpathSync(file); } catch (_) {}
    if (proc.platform === 'win32') {
      base = base.toLowerCase();
      file = file.toLowerCase();
    }
    const rel = path.relative(base, file);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
  }

  function readDirectoryIdentity(directory) {
    directory = fs.realpathSync(directory);
    // 与核验路径保持一致，统一用 lstat：避免符号链接被跟随，也让两处读到同一个精确 inode。
    const stat = fs.lstatSync(directory, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('下载目录不可用');
    // NTFS 文件索引常超出 Number 安全整数范围；以字符串保存精确值，旧版数字身份仍可兼容比较。
    return { directory, device: Number(stat.dev), ino: stat.ino.toString() };
  }

  function sameDirectoryInode(stored, current) {
    if (stored === undefined || stored === null || stored === '' || stored === '0' || stored === 0) return true;
    try {
      if (typeof stored === 'string') return current.toString() === stored;
      const exact = typeof current === 'bigint' ? current : BigInt(current);
      if (Number.isSafeInteger(stored)) return exact === BigInt(stored);
      // 旧记录可能已把大 inode 存成四舍五入的 Number，仅能比较它的规范化数值。
      return Number(exact) === stored;
    } catch { return false; }
  }

  function fileIdentityMatches(identity, file) {
    try {
      const current = readFileIdentity(file);
      return ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'birthtimeNs', 'contentHash']
        .every(key => identity?.[key] === current[key]);
    } catch (_) { return false; }
  }

  // ctime/mtime can change without replacing the file; destructive actions still require the full identity.
  function fileIdentityStillSameObject(identity, file) {
    try {
      const current = readFileIdentity(file, { content: false });
      if (!sameFileObject(identity, current)) return false;
      if (!identity.contentHash) return true;
      if (current.mtimeNs === identity.mtimeNs && current.ctimeNs === identity.ctimeNs
        && current.birthtimeNs === identity.birthtimeNs) return true;
      return sameFileObject(identity, readFileIdentity(file));
    } catch (_) { return false; }
  }

  function legacyFileMatches(task, file) {
    try {
      const started = Number(task.startTime);
      const ended = Number(task.endTime);
      if (!Number.isFinite(started) || started <= 0 || !Number.isFinite(ended) || ended < started) return false;
      const stat = fs.lstatSync(file);
      const birth = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
      return stat.isFile() && !stat.isSymbolicLink()
        && birth >= started - 2000 && birth <= ended + 2000;
    } catch (_) { return false; }
  }

  function validateDirectoryIdentity(identity, file) {
    try {
      const stat = fs.lstatSync(identity.directory, { bigint: true });
      if (!stat.isDirectory() || stat.isSymbolicLink() || Number(stat.dev) !== identity.device
        || fs.realpathSync(identity.directory) !== identity.directory
        || fs.realpathSync(path.dirname(file)) !== identity.directory) throw new Error();
      // shortcut: same path+device can be a fresh replacement; the exact inode disambiguates on stable-ID filesystems.
      if (!sameDirectoryInode(identity.ino, stat.ino)) throw new Error();
    } catch (_) { throw new Error('下载目录不可用或挂载已变化，已保留文件和任务记录；请确认原目录后重试'); }
  }

  /** 同步核验 NAS 根目录、目标目录的设备与真实路径，防止错挂载同名文件被误认。 */
  function nasDestinationCurrent(destination, file) {
    try {
      if (!destination?.root || !destination?.directory) return false;
      const root = fs.lstatSync(destination.root);
      if (!root.isDirectory() || root.isSymbolicLink() || root.dev !== destination.device
        || fs.realpathSync(destination.root) !== destination.root) return false;
      const directory = fs.lstatSync(destination.directory);
      if (!directory.isDirectory() || directory.isSymbolicLink() || directory.dev !== destination.device
        || fs.realpathSync(destination.directory) !== destination.directory) return false;
      if (!nasDirectoryIdentityCurrent(destination)) return false;
      return pathInside(destination.directory, file);
    } catch (_) { return false; }
  }

  function mediaRoots() {
    const roots = [];
    try {
      const root = String(getCurrentSettings().root || '').trim();
      if (root) roots.push(root);
    } catch (_) {}
    try {
      const downloads = app.getPath('downloads');
      if (downloads) roots.push(downloads);
    } catch (_) {}
    return roots;
  }

  function isInsideMediaRoot(target) {
    return mediaRoots().some((root) => pathInside(root, target));
  }

  function isRegularFile(file) {
    try { return fs.lstatSync(file).isFile(); } catch (_) { return false; }
  }

  function fileOwnedByRecord(record, file, recordedPath) {
    if (!recordedPath || path.resolve(recordedPath) !== path.resolve(file)) return false;
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) return false;
    } catch (error) {
      // The final file may already be gone while an exact teammate temporary remains.
      return error.code === 'ENOENT';
    }
    return record.fileIdentity ? fileIdentityMatches(record.fileIdentity, file) : legacyFileMatches(record, file);
  }

  function ownsRecordedMediaFile(file) {
    const target = path.resolve(file);
    return getDownloadTasks().some(task => fileOwnedByRecord(task, target, task.savePath))
      || getMergeTasks().some(task => fileOwnedByRecord(task, target, task.output));
  }

  function matchingFileRecord(file) {
    const target = path.resolve(file);
    const download = getDownloadTasks().find(task => task.savePath && fileOwnedByRecord(task, target, task.savePath));
    if (download) return { record: download, recordedPath: download.savePath };
    const merge = getMergeTasks().find(task => task.output && fileOwnedByRecord(task, target, task.output));
    return merge ? { record: merge, recordedPath: merge.output } : null;
  }

  function restoreQuarantinedFile(quarantine, original) {
    if (fs.existsSync(original)) return false;
    try { fs.renameSync(quarantine, original); return true; }
    catch (_) { return false; }
  }

  /** Move first, then re-check the moved object so a replacement cannot be deleted. */
  function quarantineAndRemove(file) {
    const original = path.resolve(file);
    if (!fs.existsSync(original)) return { count: 0, freed: 0, failed: 0 };
    const match = matchingFileRecord(original);
    let before;
    try { before = readFileIdentity(original); }
    catch (_) { return { count: 0, freed: 0, failed: 0, warning: `文件已变化或不再是普通文件（${path.basename(original)}），已保留` }; }
    const quarantine = path.join(path.dirname(original),
      `.hongguo-delete-${randomUUID()}${path.extname(original)}`);
    try {
      fs.renameSync(original, quarantine);
      const stillOwned = match
        ? (match.record.fileIdentity
            ? fileIdentityStillSameObject(match.record.fileIdentity, quarantine)
            : legacyFileMatches(match.record, quarantine))
        : fileIdentityStillSameObject(before, quarantine);
      if (!stillOwned) {
        const restored = restoreQuarantinedFile(quarantine, original);
        return { count: 0, freed: 0, failed: 0,
          warning: restored
            ? `文件在删除前发生变化（${path.basename(original)}），已保留`
            : `文件在删除前发生变化（${path.basename(original)}），已隔离保留为 ${path.basename(quarantine)}` };
      }
      const stat = fs.lstatSync(quarantine);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('文件类型已变化');
      fs.unlinkSync(quarantine);
      return { count: 1, freed: stat.size, failed: 0 };
    } catch (error) {
      if (fs.existsSync(quarantine)) restoreQuarantinedFile(quarantine, original);
      return { count: 0, freed: 0, failed: 1, warning: `文件删除失败（${path.basename(original)}）：${error.message}` };
    }
  }

  function isRecordedMediaFile(target, episode) {
    try {
      if (!isRegularFile(target)) return false;
      const matches = (recorded, dir) => typeof recorded === 'string'
        && path.relative(path.resolve(recorded), path.resolve(target)) === ''
        && pathInside(dir || path.dirname(recorded), target);
      const taskMatches = task => {
        if (!matches(task.savePath, task.customDir)) return false;
        if (!task.nasDestination && !task.nasTargets?.length && task.directoryIdentity) {
          try { validateDirectoryIdentity(task.directoryIdentity, task.savePath); } catch (_) { return false; }
        }
        return true;
      };
      if (getDownloadTasks().some(task => taskMatches(task)
        && (!episode || (hasCompleteTaskFile(task)
          && String(task.hongguoInfo?.series_id) === String(episode.seriesId)
          && Number(task.hongguoInfo?.vid_index) === Number(episode.vidIndex)
          && (!episode.vid || String(task.hongguoInfo?.vid) === String(episode.vid)))))) return true;
      return !episode && getMergeTasks().some(task => matches(task.output));
    } catch (_) { return false; }
  }

  return {
    pathInside,
    readDirectoryIdentity,
    sameDirectoryInode,
    fileIdentityMatches,
    fileIdentityStillSameObject,
    legacyFileMatches,
    validateDirectoryIdentity,
    nasDestinationCurrent,
    mediaRoots,
    isInsideMediaRoot,
    isRegularFile,
    fileOwnedByRecord,
    ownsRecordedMediaFile,
    matchingFileRecord,
    restoreQuarantinedFile,
    quarantineAndRemove,
    isRecordedMediaFile,
  };
}

module.exports = { createMediaFs };
