// 推荐流与播放页关键不变量防回归校验脚本。
// 覆盖本轮真实排查过的 4 类高危回归：续刷缓存死锁、竖横屏切换撕裂、滑轨事件穿透、图标语义冲突。
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const feedPath = path.join(root, 'src', 'components', 'RecommendFeed.jsx');
const cssPath = path.join(root, 'src', 'components', 'feed-cinema.css');

const feed = fs.readFileSync(feedPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');

const checks = [
  {
    name: '缓存秒开分支必须初始化 tabCache',
    ok: /if\s*\(\s*!tabCache\.current\.has\(nextTab\)\s*\)\s*\{\s*tabCache\.current\.set\(nextTab/.test(feed),
  },
  {
    name: '推荐流首页切新剧不得无条件冻结 holdCanvas（防竖横屏切换撕裂）',
    ok: /if\s*\(\s*!sameItem\s*\)\s*\{[\s\S]{0,180}if\s*\(\s*theaterMode\s*\)\s*engageHoldFrame\(\);[\s\S]{0,80}else\s*hideHoldFrame\(\);/.test(feed),
  },
  {
    name: '滑轨 .feed-slide-track 不得设置 pointer-events: none（防视频点击失效）',
    ok: (() => {
      const m = /\.feed-slide-track\s*\{([^}]*)\}/.exec(css);
      return Boolean(m) && !/pointer-events\s*:\s*none/.test(m[1]);
    })(),
  },
  {
    name: '底栏弹幕设置不得与顶栏快捷设置共用 tune 图标',
    ok: !/aria-label=\{t\('弹幕设置'\)\}[\s\S]{0,180}>tune</.test(feed),
  },
];

let failed = 0;
for (const c of checks) {
  if (c.ok) {
    console.log(`[PASS] ${c.name}`);
  } else {
    failed += 1;
    console.error(`[FAIL] ${c.name}`);
  }
}

if (failed > 0) {
  process.exit(1);
}
console.log(`check-feed-invariants: ${checks.length} checks passed`);
