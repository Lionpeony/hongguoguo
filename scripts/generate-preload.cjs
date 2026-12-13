'use strict';
// 从 src/native/ipc-contract.js 生成 preload.js。
// 不要手改 preload.js；修改契约后运行 npm run gen:preload。
const fs = require('fs');
const path = require('path');
const { METHODS } = require('../src/native/ipc-contract');

function generatePreload() {
  const lines = [];
  lines.push("'use strict';");
  lines.push('// AUTO-GENERATED FILE. 由 src/native/ipc-contract.js 生成，请勿手改。');
  lines.push('// 修改契约后运行：npm run gen:preload');
  lines.push("const { contextBridge, ipcRenderer } = require('electron');");
  lines.push('');
  lines.push('const subscribe = (channel, callback) => {');
  lines.push('  const listener = (_event, data) => callback(data);');
  lines.push('  ipcRenderer.on(channel, listener);');
  lines.push('  return () => ipcRenderer.removeListener(channel, listener);');
  lines.push('};');
  lines.push('');
  lines.push('const api = {};');
  for (const entry of METHODS) {
    if (entry.kind === 'invoke') {
      if (entry.shape === 'files-option') {
        lines.push(`api.${entry.method} = (...args) => ipcRenderer.invoke('${entry.channel}', args[0], { deleteFiles: args[1] });`);
      } else if (entry.arity > 0) {
        lines.push(`api.${entry.method} = (...args) => ipcRenderer.invoke('${entry.channel}', ...args.slice(0, ${entry.arity}));`);
      } else {
        lines.push(`api.${entry.method} = () => ipcRenderer.invoke('${entry.channel}');`);
      }
    } else if (entry.kind === 'event') {
      lines.push(`api.${entry.method} = callback => subscribe('${entry.channel}', callback);`);
    } else if (entry.kind === 'send') {
      if (entry.shape === 'aspect-ratio') {
        lines.push(`api.${entry.method} = (...args) => ipcRenderer.send('${entry.channel}', { width: args[0], height: args[1] });`);
      } else {
        lines.push(`api.${entry.method} = (...args) => ipcRenderer.send('${entry.channel}', ...args);`);
      }
    }
  }
  lines.push('');
  lines.push("contextBridge.exposeInMainWorld('electronAPI', api);");
  lines.push('');
  return lines.join('\n');
}

if (require.main === module) {
  const target = path.join(__dirname, '..', 'preload.js');
  fs.writeFileSync(target, generatePreload(), 'utf8');
  console.log(`wrote ${target} (${METHODS.length} methods)`);
}

module.exports = { generatePreload };
