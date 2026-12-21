'use strict';
// IPC 契约检查：契约自洽、Tauri 注入桥与契约同步、桥中通道命令已在 Rust 侧注册。
const fs = require('fs');
const path = require('path');
const { METHODS } = require('../src/native/ipc-contract');
const { generateBridge } = require('./gen-tauri-bridge.cjs');

const root = path.join(__dirname, '..');
const failures = [];
const fail = message => failures.push(message);
const normalize = text => String(text).replace(/\r\n/g, '\n');

const contractMethods = new Set();
for (const entry of METHODS) {
  if (contractMethods.has(entry.method)) fail(`契约存在重复的 method 名称：${entry.method}`);
  contractMethods.add(entry.method);
  if (!['invoke', 'send', 'event'].includes(entry.kind)) fail(`契约条目 kind 无效：${entry.method}`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(entry.channel)) fail(`契约通道名不合法：${entry.channel}`);
  if (entry.kind !== 'event' && (!Number.isInteger(entry.arity) || entry.arity < 0)) {
    fail(`契约 ${entry.kind} 缺少合法 arity：${entry.method}`);
  }
}

// 1. bridge.js 必须与契约生成结果逐字一致（忽略换行差异）。
const bridgePath = path.join(root, 'src-tauri', 'bridge', 'bridge.js');
const bridgeText = normalize(fs.readFileSync(bridgePath, 'utf8'));
if (bridgeText !== normalize(generateBridge())) {
  fail('src-tauri/bridge/bridge.js 与契约不同步，请运行 npm run gen:tauri-bridge');
}

// 2. RUST_CHANNELS 必须恰好覆盖契约中全部非事件通道。
const bridgeCommands = new Map();
const block = bridgeText.match(/var RUST_CHANNELS = \{([\s\S]*?)\n\s*\};/);
if (!block) {
  fail('bridge.js 缺少 RUST_CHANNELS 映射');
} else {
  for (const match of block[1].matchAll(/'([a-z0-9-]+)':\s*\{\s*cmd:\s*'([a-z0-9_]+)'/g)) {
    bridgeCommands.set(match[1], match[2]);
  }
}
const nonEventChannels = new Set(METHODS.filter(entry => entry.kind !== 'event').map(entry => entry.channel));
for (const channel of nonEventChannels) {
  if (!bridgeCommands.has(channel)) fail(`bridge.js 缺少非事件通道映射：${channel}`);
}
for (const channel of bridgeCommands.keys()) {
  if (!nonEventChannels.has(channel)) fail(`bridge.js 存在契约外通道映射：${channel}`);
}

// 3. 桥中每个 Rust 命令都必须在 main.rs 的 generate_handler! 中注册。
const mainRs = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'main.rs'), 'utf8');
const handlerBlock = mainRs.match(/generate_handler!\[([\s\S]*?)\]/);
const registered = new Set();
if (!handlerBlock) {
  fail('src-tauri/src/main.rs 缺少 generate_handler! 注册表');
} else {
  for (const match of handlerBlock[1].matchAll(/\b(hg_native_[a-z0-9_]+)\b/g)) registered.add(match[1]);
}
for (const [channel, cmd] of bridgeCommands) {
  if (!registered.has(cmd)) fail(`Rust 未注册命令 ${cmd}（通道 ${channel}）`);
}

if (failures.length) {
  console.error('IPC 契约检查失败：');
  for (const message of failures) console.error(`  - ${message}`);
  process.exit(1);
}

console.log(`IPC 契约通过：${METHODS.length} 个方法 / ${bridgeCommands.size} 个非事件通道 / ${registered.size} 个 Rust 命令`);
