'use strict';
// IPC 契约检查：preload 是否由契约生成、主进程 handler 是否与契约一致。
const fs = require('fs');
const path = require('path');
const { METHODS, INVOKE_BY_CHANNEL } = require('../src/native/ipc-contract');
const { generatePreload } = require('./generate-preload.cjs');

const root = path.join(__dirname, '..');
const failures = [];
const fail = message => failures.push(message);
const normalize = text => String(text).replace(/\r\n/g, '\n');

const contractMethods = new Set(METHODS.map(entry => entry.method));
if (contractMethods.size !== METHODS.length) fail('契约存在重复的 method 名称');

const contractChannels = new Set(INVOKE_BY_CHANNEL.keys());
for (const entry of METHODS) {
  if (!['invoke', 'event', 'send'].includes(entry.kind)) fail(`契约条目 kind 无效：${entry.method}`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(entry.channel)) fail(`契约通道名不合法：${entry.channel}`);
  if (entry.kind === 'invoke' && (!Number.isInteger(entry.arity) || entry.arity < 0)) {
    fail(`契约 invoke 缺少合法 arity：${entry.method}`);
  }
}

// 1. preload 必须与契约生成结果逐字一致（忽略换行差异）。
const preloadPath = path.join(root, 'preload.js');
const preloadText = normalize(fs.readFileSync(preloadPath, 'utf8'));
const generated = normalize(generatePreload());
if (preloadText !== generated) {
  fail('preload.js 与契约不同步，请运行 npm run gen:preload');
}

// 2. 从 preload 实际代码反查方法/通道，避免生成器自身错误。
const preloadMethods = new Set();
for (const match of preloadText.matchAll(/\bapi\.([A-Za-z_$][\w$]*)\s*=/g)) preloadMethods.add(match[1]);
for (const method of contractMethods) {
  if (!preloadMethods.has(method)) fail(`preload 缺少契约方法：${method}`);
}
for (const method of preloadMethods) {
  if (!contractMethods.has(method)) fail(`preload 存在契约外方法：${method}`);
}

const preloadChannels = new Set();
for (const match of preloadText.matchAll(/ipcRenderer\.(?:invoke|on|send)\(\s*'([^']+)'/g)) preloadChannels.add(match[1]);
for (const match of preloadText.matchAll(/\bsubscribe\(\s*'([^']+)'/g)) preloadChannels.add(match[1]);
const declaredChannels = new Set(METHODS.map(entry => entry.channel));
for (const channel of declaredChannels) {
  if (!preloadChannels.has(channel)) fail(`preload 未引用契约通道：${channel}`);
}

// 3. 主进程注册的 handler 集合必须与契约 invoke 通道一致。
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'dist-react', '.git', '.claude'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(?:js|cjs)$/.test(entry.name) && !/\.test\.cjs$/.test(entry.name) && !/fixture/i.test(entry.name)) out.push(full);
  }
  return out;
}

const sourceFiles = [path.join(root, 'main.js'), ...walk(path.join(root, 'src', 'main')), ...walk(path.join(root, 'src', 'native'))];
const handlers = new Set();
for (const file of sourceFiles) {
  const text = fs.readFileSync(file, 'utf8');
  for (const match of text.matchAll(/\bipc(?:Main)?\.handle\(\s*'([^']+)'/g)) handlers.add(match[1]);
}

for (const channel of handlers) {
  if (!contractChannels.has(channel)) fail(`handler 未登记到契约：${channel}`);
}
for (const channel of contractChannels) {
  if (!handlers.has(channel)) fail(`契约通道没有 handler：${channel}`);
}

if (failures.length) {
  console.error('IPC 契约检查失败：');
  for (const message of failures) console.error(`  - ${message}`);
  process.exit(1);
}

console.log(`IPC 契约通过：${METHODS.length} 个方法 / ${contractChannels.size} 个 invoke 通道 / ${handlers.size} 个 handler`);
