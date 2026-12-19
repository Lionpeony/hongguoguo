'use strict';
// 从 src/native/ipc-contract.js 生成 Tauri 注入脚本 src-tauri/bridge/bridge.js。
// 与 preload.js 同源：渲染层只认 window.electronAPI，不关心宿主是 Electron 还是 Tauri。
const fs = require('fs');
const path = require('path');
const { METHODS } = require('../src/native/ipc-contract');

function generateBridge() {
  const manifest = METHODS.map(({ method, channel, kind, arity, shape }) => ({
    method, channel, kind, arity: Number.isInteger(arity) ? arity : null, shape: shape || null,
  }));
  return `// AUTO-GENERATED FILE. 由 scripts/gen-tauri-bridge.cjs 生成，请勿手改。
// 在页面脚本之前注入，提供与 preload.js 同形的 window.electronAPI。
(function () {
  if (window.electronAPI) return;
  var METHODS = ${JSON.stringify(manifest)};
  var api = {};
  // 每次调用时再取 __TAURI__：注入时机早于宿主注入该对象。
  METHODS.forEach(function (entry) {
    if (entry.kind === 'event') {
      api[entry.method] = function (callback) {
        var t = window.__TAURI__;
        if (!t) return function () {};
        var unlisten = null;
        var disposed = false;
        t.event.listen(entry.channel, function (event) { callback(event.payload); })
          .then(function (fn) { if (disposed) fn(); else unlisten = fn; })
          .catch(function () {});
        return function () { disposed = true; if (unlisten) unlisten(); };
      };
      return;
    }
    api[entry.method] = function () {
      var t = window.__TAURI__;
      if (!t) return Promise.reject(new Error('TAURI_UNAVAILABLE'));
      var args = Array.prototype.slice.call(arguments);
      var payload = entry.arity === null ? args : args.slice(0, entry.arity);
      if (entry.shape === 'files-option') payload = [args[0], { deleteFiles: args[1] }];
      else if (entry.shape === 'aspect-ratio') payload = [{ width: args[0], height: args[1] }];
      return t.core.invoke('hg_invoke', { channel: entry.channel, args: payload });
    };
  });
  window.electronAPI = api;
})();
`;
}

if (require.main === module) {
  const target = path.join(__dirname, '..', 'src-tauri', 'bridge', 'bridge.js');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, generateBridge(), 'utf8');
  console.log(`wrote ${target} (${METHODS.length} methods)`);
}

module.exports = { generateBridge };
