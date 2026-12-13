# Stage 2 实施报告：全站 UI 统一（深色单主题）

日期：2026-12-13
范围：红果短剧 Electron 桌面端全部工作页与共享组件；播放页 / 推荐流为视觉基准。
约束：保留现有业务逻辑、路由、IPC、数据与文案；不运行全量测试套件；不提交、不推送。

> 2026-12-13 用户确认：**产品只提供深色主题，不做浅色。** 设置里的浅色 / 跟随系统入口已移除，`theme.js` 固定 `data-theme="dark"`，浅色相关实现与截图不再产出。

---

## 1. 全局基础

### 1.1 语义 token 层

新增 `src/components/design-system.css`，在 `studio-gold.css` 之后加载，建立 primitive → semantic → component 三层中的语义层：

| 语义组 | 代表 token | 深色值 |
| --- | --- | --- |
| 画布 / 面板 | `--surface-canvas` / `--surface-panel` / `--surface-raised` | `#0B0906` / `#17140F` / `#1C1811` |
| 文本 | `--text-primary` / `--text-secondary` / `--text-tertiary` | `#F7F3EA` / `#B8AFA0` / `#8F8678` |
| 描边 | `--border-subtle` / `--border-strong` / `--border-focus` | `#2E281F` / `#4A4032` / `#E7C365` |
| 动作 | `--action-primary` / `--action-primary-strong` / `--action-text` | `#E7C365` / `#C9A74D` / `#E7C365` |
| 状态 | `--text-danger` / `--text-success` / `--text-warning` | 语义色，红只用于错误与破坏性操作 |
| 焦点 | `--focus-ring` / `--focus-halo` | 金色 2px 环 + 柔光 |

关键修正：`index.css` 里 `:root[data-theme="dark"]` 的特异性会覆盖普通 `:root`，因此 design-system 的入口改为 `:root, :root[data-theme="dark"]`，确保 `--focus-ring`、`--text-primary`、`--border-strong` 等真正生效。

旧变量通过 `studio-gold.css` 的别名层统一指向语义 token（`--bg`、`--card-bg`、`--accent`、`--text`、`--border` 等），页面不再各自维护第二套颜色。`tailwind.config.cjs` 的 `background` / `surface-*` / `primary` / `outline` / `error` 等主题色也改为引用同一组 CSS 变量；`white` 映射到 `--ui-white-rgb`，深色下为 255 255 255。

### 1.2 全局交互与状态

- **焦点环**：`button`、`a`、`[role="button"]`、`[tabindex]`、输入框、`contenteditable` 统一 2px 金色 `:focus-visible`，偏移 2px。
- **命中区**：`.icon-btn`、`.discover-top-icon`、`.glass-win-btn`、榜单行播放、片库悬浮播放/下载等图标按钮补到 44×44 伪元素命中区，视觉尺寸不变。
- **离线状态**：App 根节点监听 `online/offline`，断网时显示 `role="status"` 的顶部提示条。
- **空封面**：新增 `CoverFallback`，按剧名首字生成暖黑金封面，替换片库、搜索、详情相关推荐里的空白/裂图。
- **骨架屏**：`.hg-skeleton` 统一暖黑底 + 金色微光，不再使用高对比灰块。
- **动效**：64 处 JSX `transition-all` 与 3 处 CSS `transition: all` 改为显式属性（背景、描边、文字、透明度、变换、阴影、滤镜），保留 `active:scale-*` 按压反馈；全局 `prefers-reduced-motion` 规则继续生效。
- **通知点**：移除顶栏常驻的假未读金点，避免“永远有未读”的错误暗示；等真实未读状态接入后再恢复。

---

## 2. 页面逐项改动

| 页面 | Before | After | 证据 |
| --- | --- | --- | --- |
| 工作台左栏 / 顶栏 | 入口命名混用「找剧 / 排行」，图标与文字尺寸不一，顶栏毛玻璃偏亮 | 统一为 推荐 / 片库 / 榜单 / 新剧｜收藏 / 历史｜账号 / 设置；同宽窄栏、同图标线重、同金色软底选中态；顶栏改暖黑实体面 | [before](stage-2-dark/01-browse.png) · [after](stage-2-dark/16-browse-final.png) |
| 片库 | 海报卡整卡可点但语义是播放；无封面时空白；悬浮播放按钮层级与命中区不稳 | 主卡点击进入详情、独立播放按钮播放入口；`CoverFallback` 兜底；主卡 `aria-label` + 键盘 Enter/Space；播放入口 z-index 与 44px 命中区修正 | [before](stage-2-dark/01-browse.png) · [after](stage-2-dark/16-browse-final.png) |
| 搜索浮层 | 无封面结果直接空图；加载无骨架；错误无重试；结果卡不可键盘操作；硬编码白/红 | 结果卡 `role="button"` + 键盘操作；封面首字兜底；加载骨架网格；错误 `role="alert"` + 重试；颜色全部语义化；Tab/Escape 焦点陷阱已验证 | [before](stage-2-dark/02-search.png) · [after](stage-2-dark/10-search-final.png) |
| 榜单 | 金色/红色混用，白字金底，抽屉与完整榜单无焦点陷阱，按钮过渡为 `all` | 主操作统一深金底 + 深炭字；旧绯红替换为动作金；`rankings-full-chart` 与 `rankings-drawer` 接入 `useDialogKeyboard`；显式过渡属性 | [before](stage-2-dark/03-rankings.png) · [after](stage-2-dark/17-rankings-final.png) |
| 收藏 / 预约 | 页名固定「追剧」；季/筛选选中态白色；右侧上新栏骨架与空态不一致；金色文字落在浅底 | 页名随视图变为「收藏 / 新剧」；筛选与季切换改金色软底/深金；右栏加载骨架、空态、错误态统一；金色文字改 `--text-on-gold` / `--action-text` | [before](stage-2-dark/04-calendar-favorites.png) · [after](stage-2-dark/18-calendar-final.png) |
| 观看历史 / 继续观看 | 页名固定「追剧」；缩略图不可键盘聚焦；空态与错误态对比度低 | 页名随视图变为「历史 / 继续观看」；缩略图 `role="button"` + Enter/Space + `aria-label`；封面兜底；错误/空态使用语义色 | [before](stage-2-dark/05-history.png) · [after](stage-2-dark/21-history-final.png) |
| 账号 | 二维码弹窗与退出弹窗无焦点陷阱；金色渐变/开关/选中文字用纯白；面板硬编码黑 | 两个 `account-modal` 接入 `useDialogKeyboard`；金色底文字统一深炭；二维码容器与开关保持真实白；面板改语义面板色 | [before](stage-2-dark/06-account.png) · [after](stage-2-dark/20-account-final.png) |
| 设置 | 语言/缩放/海报大小控件焦点样式弱；主题选择器（浅色/跟随系统）与产品决定冲突 | 移除主题选择器，只保留语言、缩放、海报大小；输入/选择聚焦时金色描边 + 2px 焦点环；说明文案改为深色单主题 | [before](stage-2-dark/07-settings.png) · [after](stage-2-dark/19-settings-final.png) |
| 剧集详情 | 顶部为旧页头，返回/追更/收藏/窗口控制分散；季切换选中态白色 | 统一 `.sd-topbar` 沉浸顶栏（返回胶囊 + 品牌/剧名 + 追更/收藏 + 窗口控制）；季与范围选中态改金色；相关推荐卡键盘可操作 + 封面兜底 | [before](baseline/31-series-detail.png) · [after](stage-2-dark/11-detail.png) |
| 播放页 | 选集/资料卡焦点与金色底文字混白；进度条状态色曾不一致 | 保留 v4 舞台；资料卡接入焦点陷阱；金色底文字统一深炭；进度填充保持 `#C9A74D → #E7C365 → #FFDF93`，未播放仍为纸白低透明 | [before](baseline/09-player.png) · [after](stage-2-dark/23-player-final.png) |
| 推荐流 | 左栏入口命名与工作台不一致；评论/弹幕存在重复入口；假通知点 | 左栏改 推荐 / 片库 / 榜单 / 新剧 / 收藏 / 追剧 / 账号 / 设置；评论收敛为右下热门评论入口，弹幕只保留状态胶囊；移除假通知点 | [before](stage-2-dark/08-feed.png) · [after](stage-2-dark/15-feed-final.png) |

### 2.1 详情页顶栏

`SeriesDetail.jsx` 新增 `.sd-topbar`：左侧返回胶囊，中间品牌 eyebrow + 剧名，右侧追更、收藏与窗口控制；滚动时保持 sticky。`detail.css` 增加对应样式与 1100px 以下隐藏 eyebrow 的响应式规则，原有返回、追更、收藏、窗口控制行为不变。

### 2.2 追剧枢纽页头

`FollowHubHeader` 支持 `title`，`ReleaseCalendar` 与 `WatchHistory` 根据 `followTab` 传入「收藏 / 新剧 / 历史 / 继续观看」，页面 h1、顶栏副标题与左栏选中项保持一致。四视图的金色滑块、方向键切换与 roving tabindex 保留。

---

## 3. 可访问性与交互

- **焦点陷阱**：搜索浮层、账号二维码/退出弹窗、榜单完整榜单/抽屉、播放页资料卡、详情页（返回后焦点回归）均已接入 `useDialogKeyboard`；Escape 关闭并把焦点还给触发元素。
- **键盘语义**：片库海报主卡、搜索结果的 `article[role=button]`、观看历史缩略图、详情相关推荐卡均支持 Enter/Space；图标按钮均有 `aria-label`。
- **状态语义**：搜索错误 `role="alert"`，离线提示 `role="status"`，追更/收藏按钮 `aria-pressed`，Tab 选中 `aria-selected`，当前导航 `aria-current="page"`。
- **对比度**：金色填充一律配 `--text-on-gold`（`#17140F`），不再出现白字金底；次要文字使用 `--text-secondary` / `--text-tertiary`，满足深色 AA 目标。
- **触控**：图标按钮 44×44 命中区；密集行内按钮保持视觉尺寸，避免撑破行高。
- **动效**：保留 150–250ms 的 hover/press 反馈；`prefers-reduced-motion` 下由全局规则压缩动画与过渡。

---

## 4. 验证

### 4.1 构建与静态检查

- `npx vite build`：通过（仅有既有 chunk 体积提示）。
- `npm run lint`：通过（194 个源文件 + 3 个 JSON；IPC 契约 170 方法 / 140 invoke / 140 handler）。

### 4.2 定向测试（未运行全量套件）

以下脚本全部通过：

- `src/components/check-ui-state.cjs`
- `scripts/check-player-controls.cjs`
- `scripts/check-watch-history.cjs`
- `scripts/check-watch-history-display.cjs`
- `scripts/check-watch-history-integration.cjs`
- `scripts/check-watch-history-backend.cjs`
- `scripts/check-calendar-playback.cjs`
- `scripts/check-player-download-state.cjs`
- `scripts/check-settings-picture-in-picture.cjs`

为适配本次改动，更新了三处测试桩/断言：

- `check-calendar-playback.cjs`、`check-player-download-state.cjs`：为 App 新增的 `useDialogKeyboard` 提供空实现。
- `check-settings-picture-in-picture.cjs`：账号入口标签改为「账号」，账号与设置改为左栏底部同组，账号页标题改为访客态 h1。

### 4.3 截图

深色最终截图位于 `docs/ui-audit-2026-12-13/stage-2-dark/`：

- `15-feed-final.png` 推荐流
- `16-browse-final.png` 片库
- `17-rankings-final.png` 榜单
- `18-calendar-final.png` 收藏 / 预约
- `19-settings-final.png` 设置
- `20-account-final.png` 账号
- `21-history-final.png` 历史
- `22-program-sheet-final.png` 选集面板
- `23-player-final.png` 播放页
- `11-detail.png` 剧集详情（上一轮已采集，样式未再变动）

---

## 5. 未完成与已知问题

### P3（记录，不在本轮扩大范围）

- 追剧枢纽的四个视图跨页面切换，严格 ARIA tabs 需要每页同时提供四个 `tabpanel`；当前保留 `tablist` + roving tabindex，`aria-controls` / `tabpanel` 仍未补齐。内部榜单、评论、选集等 tablist 同样待统一。
- 搜索封面补水依赖 `searchResolve`，部分结果仍会落到首字兜底；这是数据源能力限制，不是样式问题。
- 旧组件里仍有少量 `#9B1B30` / `#F43F5E` 等历史绯红（DesignLab、ArcFocusCarousel 等非主流程页面），未在本轮全量替换。
- `docs/ui-audit-2026-12-13/token-component-spec.md` 的浅色章节保留为历史方案，不进入实现。

### 测试债务（本轮未改播放页结构）

`scripts/check-player-navigation-refresh.cjs` 与 `scripts/check-player-navigation.cjs` 仍依赖 v4 重构前的播放页选集入口 / React `lazy` 桩，抽查失败；失败点不在本次改动的组件（播放页仅新增焦点陷阱与文字颜色）。已记录，未纳入本轮通过项，也未修改这两个脚本。

---

## 6. 结论

Stage 2 已完成深色单主题下的全局 token 收敛、主要页面样式对齐、焦点/键盘/空态/错误态补齐与动效属性清理。构建、lint 与 9 个定向检查通过；全量测试按用户要求未运行。剩余问题集中在跨页 tab 的完整 ARIA 语义、少数非主流程页面的历史色值与过期测试脚本。
