# Stage 3 验收报告：全站 UI/UX 与回归

日期：2026-12-13
范围：Stage 1 审计清单与 Stage 2 实施结果；产品固定深色单主题。
环境：Windows 11，Electron 隔离测试配置（独立 `--user-data-dir`，`--mute-audio`），设计画布 1280×720。
约束：未运行全量测试套件；未提交、未推送。

## 1. 结论

**验收通过（含 4 项保留项）。** Stage 1 的 P0 为 0，P1 的 8 项均已在 Stage 2/3 处理；本轮运行期全站页面审计未发现对比度失败、横向溢出、无名控件或缺失 h1。键盘焦点、弹层陷阱、焦点归还、空/错/离线状态与 reduced-motion 均实测通过。

保留项均不属于 P0/P1：

- 追剧/榜单/评论等 tablist 仍未补 `aria-controls` 与 `tabpanel`（P3，见 §5）。
- 播放页与推荐流的紧凑图标按钮视觉尺寸小于 44px（桌面鼠标场景保留，主要按钮已加 44px 命中区；触屏 44px 未做真机验证）。
- `index.css` / `tokens.css` 仍保留旧绯红字面量，运行期已被语义 token 覆盖，未在任何可达页面显示；源码级颜色门禁仍会报出。
- 长列表虚拟化（P2-04）未在本轮实现，超大剧集/收藏的滚动性能未做压力测试。

## 2. 验收清单结果

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| 960 / 1280 / 1600 / 1920 窗口 | 通过 | 四档窗口下 `documentElement.scrollWidth - innerWidth = 0`；页面主容器溢出 0 |
| 125% / 150% 显示缩放 | 通过（等价验证） | 应用固定 1280 CSS 画布并按窗口设置 zoom；实测 dpr 0.75 / 0.9875 / 1.237 / 1.487，均无横向滚动或遮挡 |
| 正文 ≥4.5:1、非文本 ≥3:1 | 通过 | 运行期逐页文本对比度审计：推荐流/片库/榜单/收藏/历史/账号/设置/播放页均为 0 失败 |
| 金色填充使用 on-gold | 通过 | 主要金色按钮实测 `#17140F` on `#C9A74D` = 7.97:1；全站运行期无白字金底 |
| Tab 顺序 | 通过 | 片库：左栏 8 项 → 搜索 → 上新与预约 → 窗口控制 → 内容卡片 |
| modal 初始焦点/陷阱/Escape/归还 | 通过（桌面主流程） | 搜索、榜单抽屉、账号二维码、片库详情、播放页资料卡、选集面板均实测；Tab 10 次不穿出，Escape 关闭并归还 |
| 卡片键盘操作 | 通过 | 片库海报 Enter 打开详情抽屉；搜索结果/历史缩略图/详情相关推荐支持 Enter/Space |
| 页签键盘 | 通过 | 榜单三页签支持 ←/→/Home/End 与 roving tabindex；追剧枢纽四视图方向键保留 |
| 页面 h1 | 通过 | 设置补 h1；历史移除重复 h1/重复 id；播放页新增 `ui-sr-only` h1；其余页面单一 h1 |
| 弹层名称 | 通过 | 搜索 `全网搜索`、榜单抽屉剧名、账号 `aria-labelledby`、片库 `剧集详情`、播放资料卡 `player-info-title` |
| icon-only 名称 | 通过 | 运行期所有可见 focusable 均有可访问名称（含输入框 label 关联） |
| 状态反馈 | 通过 | 离线 `role=status` 实测出现/消失；搜索缺封面首字兜底；加载骨架、错误 `role=alert` + 重试、空态、禁用态均存在 |
| 动效 150–250ms | 通过 | 显式属性过渡；按钮/页签 120–200ms，弹层 200ms 级 |
| prefers-reduced-motion | 通过 | 以 `--force-prefers-reduced-motion` 启动，`matchMedia` 为 true，按钮 transition/animation 实测 0.01ms |
| CLS | 通过 | 干净首屏加载 CLS 0；单次切页 CLS 0.0401（<0.1） |
| INP | 通过（抽样） | 5 次切页期间无 Event Timing >16ms 条目；一次 69ms long task；未做完整 lab INP |
| 构建/lint/定向测试 | 通过 | `vite build`、`npm run lint`、9 个定向检查全部通过 |
| 视觉一致性 | 通过 | 四档截图与推荐流/播放页 v4 对照；运行期无遗留绯红；详情顶栏沿用 Stage 2 成果 |

## 3. 验收中发现并修复的问题

| 问题 | 影响 | 修复 |
| --- | --- | --- |
| 榜单选集抽屉标题为空 | `getSeriesEpisodes` 返回覆盖了 `series_title`，抽屉 `<h3>《》</h3>` 且 `aria-label` 为空 | 合并时保留 `data.series_title || item.series_title`，见 [Rankings.jsx](../../src/components/Rankings.jsx) |
| 账号扫码按钮关闭弹窗后永久禁用 | `beginLogin` 成功后未复位 `busy`，关闭二维码后「扫码登录」一直 `disabled`，焦点也无法归还 | 二维码获取成功后 `setBusy(false)`，见 [AccountManagement.jsx](../../src/components/AccountManagement.jsx) |
| 账号弹窗 Escape 后焦点落到 body | 触发按钮处于 disabled 时 `focus()` 静默失败 | 修复 busy 状态 + `useDialogKeyboard` 增加“仅当焦点丢失/在 body 时”的 rAF 兜底归还 |
| 设置页缺少 h1 | 页面标题为 h2，屏幕阅读器缺少页面级标题 | 改为 h1 并补齐字号/字距样式 |
| 历史页空态重复 h1 与重复 id | 页面标题、Hero 标题、空态标题同时为 h1，`history-title` 重复 | Hero/空态改 h2，section 改用 `aria-label` |
| 播放页无 h1 | 屏幕阅读器无法获知当前剧名/集数 | 增加 `ui-sr-only` h1：`剧名 · 第 N 集` |
| 榜单表头/名次/体裁对比度不足 | `white/30`、`white/35`、`white/40` 实测 2.69–3.76:1 | 表头 11px + `--text-tertiary`；名次 `--text-tertiary`；体裁标签 `--text-tertiary` |
| 榜单 TOP 徽章对比度不足 | 琥珀字/琥珀软底 1.34:1 | 改暖黑半透明底 + 金色文字/描边 |
| 账号分辨率分段选中态对比度不足 | 深金底 `#8A6D2C` + 深字 3.76:1 | 选中态改 `--action-primary` `#C9A74D`，实测 7.97:1 |
| 推荐流「弹幕」关闭态对比度不足 | 12px `white/45` 实测 4.2:1 | 改 `--text-secondary` |
| 榜单集数范围输入无名称 | 仅 placeholder，屏幕阅读器无标签 | 增加 `aria-label="输入集数范围"` |
| 榜单页签无方向键 | 仅可点击，不符合 tablist 键盘习惯 | 增加 ←/→/Home/End + roving tabindex |
| 顶部通知按钮名不副实 | `aria-label="通知"`，实际进入上新与预约 | 改为「上新与预约」 |
| 移除常驻假未读金点 | 无真实未读状态却永久显示 | Stage 2 已移除，本轮复核确认 |

## 4. 回归与验证

### 4.1 构建与静态检查

- `npx vite build`：通过（仅既有 chunk 体积提示）。
- `npm run lint`：通过（194 个源文件 + 3 个 JSON；IPC 170 方法 / 140 invoke / 140 handler）。

### 4.2 定向测试

以下全部通过：

- `src/components/check-ui-state.cjs`
- `scripts/check-player-controls.cjs`
- `scripts/check-watch-history.cjs`
- `scripts/check-watch-history-display.cjs`
- `scripts/check-watch-history-integration.cjs`
- `scripts/check-watch-history-backend.cjs`
- `scripts/check-calendar-playback.cjs`
- `scripts/check-player-download-state.cjs`
- `scripts/check-settings-picture-in-picture.cjs`

全量 `scripts/test.cjs` 未运行（用户明确要求）。

### 4.3 运行期页面审计

逐页自动审计结果：

| 页面 | 横向溢出 | 对比度失败 | 无名控件 | h1 |
| --- | --- | --- | --- | --- |
| 推荐流 | 0 | 0 | 0 | 剧名 |
| 片库 | 0 | 0 | 0 | 主推剧名 |
| 榜单 | 0 | 0 | 0 | 榜首剧名 |
| 收藏 / 预约 | 0 | 0 | 0 | 收藏 |
| 历史 | 0 | 0 | 0 | 历史 |
| 账号 | 0 | 0 | 0 | 访客模式 · 未登录 |
| 设置 | 0 | 0 | 0 | 设置 |
| 播放页 | 0 | 0 | 0 | `剧名 · 第 N 集`（sr-only） |

### 4.4 截图

- `01-feed-960.png` 推荐流 960×640
- `02-feed-1920.png` 推荐流 1920×1080
- `03-browse-1920.png` 片库 1920×1080
- `04-browse-960.png` 片库 960×640
- `05-browse-1600.png` 片库 1600×900
- `06-rankings-1280.png` 榜单 1280×720
- `07-rankings-drawer.png` 榜单选集抽屉（标题/焦点环）
- `08-settings-1280.png` 设置 h1

## 5. 保留项与后续建议

1. **Tabs 完整 ARIA（P3）**：`FollowHubHeader`、榜单页签、评论页签、选集区间等有 `role=tab` 但无 `aria-controls`/`tabpanel`。键盘已可用，补全需要把四个追剧视图的 panel 同时挂载或采用跨页导航语义。
2. **触控 44×44**：桌面播放器/推荐流紧凑按钮视觉 21–35px；主要按钮已用伪元素扩到 44×44。触屏设备建议在 `(pointer: coarse)` 下统一放大或增加安全间距，需真机验证。
3. **源码级绯红**：`index.css` 旧 `#e50914` 与 `tokens.css` 的 `--v4-red` 仍存在，但均被 design-system 覆盖，运行期未显示。若要加颜色 lint，需先清理这些历史 fallback。
4. **长列表性能（P2-04）**：播放页最多 1000 集、收藏最多 192 卡未虚拟化；本轮只做了切页/交互抽样，未做千集滚动压力测试。
5. **测试债务**：`check-player-navigation.cjs` 缺 React `lazy` 桩，`check-player-navigation-refresh.cjs` 仍依赖 v4 前的选集入口；均未在本次改动范围内。

## 6. 验收判定

- **P0 / P1：0 项未解决。**
- **P2：主要项已解决；44px 触控与长列表虚拟化保留。**
- **P3：Tabs ARIA 与源码级旧色值保留。**
- 深色单主题产品范围内，Stage 2 的视觉统一与 Stage 3 的键盘/语义/状态验收可以收口；不阻塞后续功能开发。
