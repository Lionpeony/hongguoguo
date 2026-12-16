#!/usr/bin/env node
// i18n 覆盖率报告：扫描源码里的静态 t('…') 键，与英/繁中词条和模板比对。
// 默认只报告（exit 0）；加 --strict 时存在缺口 exit 1，便于 CI 拦截。
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const has = (dict, key) => Object.prototype.hasOwnProperty.call(dict, key);

const en = readJson(path.join(root, 'src/i18n/en.json'));
const enTpl = readJson(path.join(root, 'src/i18n/templates.json'));
const tw = readJson(path.join(root, 'src/i18n/zh-TW.json'));
const twTpl = readJson(path.join(root, 'src/i18n/templates.zh-TW.json'));

const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full);
    } else if (/\.(jsx?|mjs)$/.test(entry.name)) {
      files.push(full);
    }
  }
})(path.join(root, 'src'));

const keys = new Set();
const re = /\bt\(\s*(['"`])((?:(?!\1).)*)\1/g;
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  let match;
  while ((match = re.exec(text))) {
    const key = match[2];
    if (!key || key.includes('${') || key.length > 200) continue;
    keys.add(key);
  }
}

const missingEn = [...keys].filter(key => !has(en, key) && !has(enTpl, key));
const missingTw = [...keys].filter(key => !has(tw, key) && !has(twTpl, key));
const strict = process.argv.includes('--strict');

console.log(`i18n coverage: static keys ${keys.size}; missing en ${missingEn.length}; missing zh-TW ${missingTw.length}`);
for (const [label, list, limit] of [['en/templates missing', missingEn, 60], ['zh-TW missing', missingTw, 40]]) {
  if (!list.length) continue;
  console.log(`\n[${label}]`);
  for (const key of list.slice(0, limit)) console.log(' -', key);
  if (list.length > limit) console.log(` ... ${list.length - limit} more`);
}
if (strict && (missingEn.length || missingTw.length)) process.exitCode = 1;
