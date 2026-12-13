const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { readFileIdentity, readFileIdentityAsync, sameFileObject } = require('./file-identity');

function fileIdentity(resolved) {
  try { return readFileIdentity(resolved); }
  catch (_) { return null; }
}

async function fileIdentityAsync(resolved) {
  try { return await readFileIdentityAsync(resolved); }
  catch (_) { return null; }
}

function createMediaAccess(devUrl) {
  const files = new Map(), ids = new Map(), validation = new Map();
  // 一次播放会连续发很多 Range 请求；同一文件的校验结果在短时间内复用，
  // 避免每个 seek 都重做 lstat + 三处 16KB 抽样哈希，拖慢首字节。
  const VALIDATION_TTL_MS = 2500;
  const dropValidation = id => { validation.delete(id); };
  const evict = id => {
    const entry = files.get(id);
    if (entry && ids.get(entry.file) === id) ids.delete(entry.file);
    files.delete(id);
    dropValidation(id);
  };
  const devOrigin = devUrl ? new URL(devUrl).origin : '';
  const allowed = origin => origin === 'null' || origin === 'file://' || (!!devOrigin && origin === devOrigin);
  function register(file, identity, validate) {
    const resolved = path.resolve(String(file));
    let id = ids.get(resolved);
    if (id) {
      const entry = files.get(id);
      if (!sameFileObject(entry.identity, identity)) { ids.delete(resolved); files.delete(id); dropValidation(id); id = undefined; }
      else {
        entry.identity = identity;
        if (typeof validate === 'function') entry.validate = validate;
        dropValidation(id);
      }
    }
    if (!id) { id = randomUUID(); ids.set(resolved, id); files.set(id, { file:resolved, identity, validate }); }
    return `hongguo-local://f/${id}`;
  }
  return {
    localUrl(file, validate) {
      const resolved = path.resolve(String(file));
      const identity = fileIdentity(resolved);
      return register(resolved, identity, validate);
    },
    async localUrlAsync(file, validate) {
      const resolved = path.resolve(String(file));
      const identity = await readFileIdentityAsync(resolved);
      return register(resolved, identity, validate);
    },
    localUrlWithIdentity(file, identity, validate) {
      if (!identity || typeof identity.contentHash !== 'string' || !identity.contentHash) throw new Error('下载视频身份不完整');
      return register(file, { ...identity }, validate);
    },
    resolveLocal(value) {
      const url = new URL(value);
      if (url.hostname !== 'f' || url.search || url.hash) return null;
      return files.get(url.pathname.slice(1))?.file || null;
    },
    isValid(value) {
      try {
        const url = new URL(value);
        const id = url.hostname === 'f' && !url.search && !url.hash ? url.pathname.slice(1) : null;
        const entry = id && files.get(id);
        if (!entry) return false;
        if (entry.identity === null) return false;
        if (!sameFileObject(entry.identity, fileIdentity(entry.file))) {
          evict(id);
          return false;
        }
        return typeof entry.validate === 'function' && entry.validate(entry.file) === true;
      } catch (_) { return false; }
    },
    async isValidAsync(value) {
      try {
        const url = new URL(value);
        const id = url.hostname === 'f' && !url.search && !url.hash ? url.pathname.slice(1) : null;
        const entry = id && files.get(id);
        if (!entry) return false;
        if (entry.identity === null) return false;
        const cached = validation.get(id);
        if (cached && cached.entry === entry && Date.now() - cached.at < VALIDATION_TTL_MS) return cached.ok;
        // 先只读元数据：绝大多数请求在时间窗内都能命中，不必打开文件抽样哈希。
        let meta = null;
        try { meta = await readFileIdentityAsync(entry.file, { content: false }); } catch (_) { meta = null; }
        const drift = !!meta && !!entry.identity.contentHash
          && (meta.mtimeNs !== entry.identity.mtimeNs || meta.ctimeNs !== entry.identity.ctimeNs
            || meta.birthtimeNs !== entry.identity.birthtimeNs);
        if (!meta || !sameFileObject(entry.identity, meta) || drift) {
          // 元数据变了才做全量抽样；内容一致就刷新身份，不一致才判定失效。
          const full = await fileIdentityAsync(entry.file);
          if (!full || !sameFileObject(entry.identity, full)) {
            if (files.get(id) === entry) evict(id);
            else dropValidation(id);
            return false;
          }
          entry.identity = full;
        }
        const ok = typeof entry.validate === 'function' && entry.validate(entry.file) === true;
        if (files.get(id) === entry) validation.set(id, { entry, at: Date.now(), ok });
        return ok;
      } catch (_) { return false; }
    },
    corsHeaders(request) {
      const origin = request.headers.get('origin');
      // Opaque origins are not identities: unguessable media capabilities remain mandatory.
      if ((origin && !allowed(origin)) || (request.initiatorOrigin && !allowed(request.initiatorOrigin))) return null;
      if (origin && request.initiatorOrigin && origin !== request.initiatorOrigin && !(origin === 'null' && request.initiatorOrigin === 'file://')) return null;
      return { 'Access-Control-Allow-Origin': origin || 'null', Vary: 'Origin', 'Cache-Control': 'no-store' };
    },
    clear() { files.clear(); ids.clear(); validation.clear(); },
  };
}
module.exports = { createMediaAccess };
