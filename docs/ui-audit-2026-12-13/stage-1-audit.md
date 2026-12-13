# 红果短剧桌面端 · 全站 UI/UX 审计（Stage 1）

日期：2026-12-13
范围：当前桌面产品全部可达页面、沉浸播放态与全局共享组件。
状态：**仅盘点、基线与计划；未改任何 UI/业务代码。**

---

## 1. 结论摘要

- 实际可达的桌面页面共 **10 个主表面 + 1 个按需工具页**：推荐流、播放页、剧集详情、片库、榜单、追剧枢纽（继续观看／观看历史／收藏／预约）、账号、设置、片源搜索／下载工具页；另有搜索弹层、播放器侧栏、选集单、公告/更新、Toast、错误边界等全局层。
- 需求中点名的“歌词页、媒体库/歌单详情、播放队列”在本产品中**不存在对应数据与页面**，已在第 3 节映射到现有表面并标记排除原因；没有伪造页面或假数据。
- 基线截图 21 张已保存到 `docs/ui-audit-2026-12-13/baseline/`。默认窗口在 125% 缩放下为 **1280×720 CSS**（截图 1600×900 物理像素）；另测 1920、1600、1024、960 与 2000 物理宽度。
- 审计结果：**P0 0 项、P1 8 项、P2 15 项、P3 10 项**。
- 最需要先处理的五个问题：
  1. **金色主按钮上的白字对比度仅 2.30:1**（账号、榜单、收藏/预约、详情、观看记录等 29 处），主操作在视觉上发虚，且不满足 WCAG AA。
  2. **同一目的地出现三套名字**：左栏“收藏/新剧/历史”、页面标题“追剧”、顶栏“收藏与预约”，用户无法建立稳定心智模型。
  3. **17 个 `aria-modal` 弹层中只有 6 个使用统一焦点陷阱**；搜索弹层、榜单完整榜、播放器简介、账号二维码等打开后焦点仍留在背景，Tab 可穿出。
  4. **搜索“短剧”返回 5 张无封面空海报**；缺封面兜底仍是通用网格图标，首屏观感与可信度受损。
  5. **浅色主题是可选项但实际没有实现**：选择浅色/跟随系统后 `data-theme="light"`，v4 页面仍保持暗色硬编码，部分根令牌却已切换，后续会出现不可读的组合。

---

## 2. 方法与边界

### 2.1 基线采集方式

- 使用隔离 `--user-data-dir` 启动真实 Electron 应用，`--mute-audio`，不登录、不下载、不播放声音；仅点击导航与非破坏性控件。
- 通过 CDP 截图与读取计算样式；临时采集脚本已删除，不进入测试套件。
- 截图尺寸为物理像素；当前机器 125% 缩放，1600×900 截图对应 **1280×720 CSS**。文中“CSS 宽”均指布局宽度。
- 采集时使用一次性测试资料，未触碰正式应用账号、视频与观看记录。

### 2.2 未覆盖/无法覆盖

- **320–959 宽度**：桌面 Electron `minWidth` 为 960；320–959 只属于 Android 壳（`platform === 'android'`），当前环境无法启动 Android 运行时，未做真机或模拟器验证。Stage 2 不擅自改 Android 布局，标注为“待 Android 构建验证”。
- **真实账号登录、支付/会员、下载队列**：本产品不提供会员/支付；账号登录需要真实凭据，未执行。下载管理组件在当前路由中不可达（见 4.3）。
- **全屏播放**：与播放页共用同一组件与状态，未单独截图；已有 `check-player-controls` 等定向检查覆盖控件隐藏/恢复，Stage 3 再补截图。
- **真实播放画面**：基线阶段片源正在兼容转码，截图显示转码覆盖层，不是最终画面；不把转码层当作播放验收。
- **Lighthouse/INP 实测**：Electron 渲染层依赖 IPC 与真实片源，未在本阶段做 Lighthouse；计划在 Stage 3 用 CDP Performance 与真实交互路径测 INP/CLS。

---

## 3. 实际路由、页面与排除项

### 3.1 路由与页面盘点

| 路由 ID | 用户可达名称 | 组件 | 页面职责与关键状态 | 基线 |
|---|---|---|---|---|
| `recommend` | 首页/推荐（左栏“推荐”） | `RecommendFeed` | 竖屏沉浸推荐流、分类频道、点赞/评论/收藏、弹幕、热门评论、剧场模式、窗口过小提示、片源准备/失败/重试 | [00b](baseline/00b-startup.png) · [20](baseline/20-feed-1920x1080.png) · [22](baseline/22-feed-1024x768.png) |
| `player` | 剧场（左栏无入口，播放时进入） | `Player` | 影院舞台、顶栏、右互动轨、进度/音量、选集/连播、清晰度/倍速/弹幕、全屏、小窗、评论/选集挤压栏、放映单、简介、转码/兼容覆盖层、错误恢复 | [09](baseline/09-player.png) |
| `detail` | 剧集详情（播放页标题进入） | `SeriesDetail` | 海报/评分/标签/简介、继续播放、季切换、50 集分页选集、剧集信息、相关推荐、社区面板、Toast | [31](baseline/31-series-detail.png) |
| `browse` | 片库/找剧 | `Browse` | 主推橱窗、热门题材、继续观看、分类/题材筛选、海报网格、加载更多、详情抽屉、随机抽剧、全部片库弹层、来源错误 | [01](baseline/01-browse.png) · [24](baseline/24-browse-1280x720.png) · [29](baseline/29-browse-960x640.png) · [32](baseline/32-browse-2000x1125-expanded-rail.png) |
| `rankings` | 榜单/排行 | `Rankings` | 热播/新剧/推荐榜、体裁筛选、领奖台、TOP 列表、详情抽屉、完整榜弹层、加载/错误/Toast | [02](baseline/02-rankings.png) |
| `calendar`（favorites） | 收藏 | `ReleaseCalendar` | 追剧枢纽四视图、云收藏、批量管理、收藏空态、近 7 天上新侧栏 | [03](baseline/03-calendar-favorites.png) |
| `calendar`（reservations） | 新剧/预约 | `ReleaseCalendar` | 近 7 天上新、今日首发、预约状态、筛选筹码、空态 | [04](baseline/04-calendar-reservations.png) |
| `history` | 追剧/历史 | `WatchHistory` | 追剧枢纽、继续观看焦点、剧集更新动态、观看历史分组、筛选/管理、空态 | [05](baseline/05-history.png) |
| `account` | 账号 | `AccountManagement` | 游客/登录、官网登录、二维码登录、设备列表、同步范围、云端概览、播放偏好、退出确认 | [06](baseline/06-account.png) |
| `settings` | 设置 | `Settings` + 各设置子面板 | 语言、外观（主题/缩放/海报）、代理、播放、来源、快捷键、老板键、公告、视频增强、更新 | [07](baseline/07-settings.png) |
| `download` | 搜索/片源准备 | `HongguoDownload` + `SearchPanel` | 按剧名/链接/ID 解析、选集、导出/下载；桌面无左栏入口，由错误态/空态/播放器“搜索剧集”进入 | 未截图（非主路径） |
| `feed` | — | `DramaFeed` | 旧版片单流；当前无任何可达入口，属遗留路由 | 排除 |

### 3.2 全局层（非路由）

| 层 | 组件 | 说明 | 基线/证据 |
|---|---|---|---|
| 搜索弹层 | `App.jsx` + `DiscoverSearchSheet` | 全网搜索、系列聚合、来源筛选、历史、加载更多；`role=dialog aria-modal` | [25](baseline/25-search-overlay.png) |
| 播放器侧栏 | `TheaterDock` + `FeedComments` / 选集 | 344px 挤压栏，评论/弹幕与选集共用面板规则 | 截图未单列；代码与 AGENTS 规则一致 |
| 放映单 | `ProgramSheet` | 按需集号索引、季切换、自动连播/跳片尾 | 未单列截图 |
| 公告/更新 | `AnnouncementNotice` / `AppUpdateNotice` | 启动公告、版本更新；公告层有焦点陷阱 | [00-startup](baseline/00-startup-with-notice.png) |
| 确认/合并/代理 | `PlayerDialogs` / `DownloadManager` / `Settings` | 合并导出、删除、代理设置；部分有焦点陷阱 | 代码 |
| Toast | `StudioToast`、`browse-toast`、`dm-toast`、榜单/日历固定 Toast | 至少 5 套实现 | 代码 |
| 错误边界 | `ErrorBoundary` | 渲染异常兜底、重新加载 | 代码 |
| 迷你播放器 | `useFloatingPlayer` + popup | 独立窗口承载播放器 DOM；主题只用 `data-theme` 同步 | 代码；未截图 |
| 小窗/老板键 | `useStealthWindow` + `StealthWakeRegion` | 移开暂停隐藏、唤醒区域 | 代码；未截图 |
| 移动导航 | `App.jsx` mobile 分支 | Android 专属；发现/搜索/剧库/记录 + 更多 | 代码；环境不可验 |

### 3.3 需求中点名但本产品不存在的项

| 需求项 | 结论 | 原因与映射 |
|---|---|---|
| 启动页/首页 | 无独立启动页 | 启动直接进入 `recommend`；`index.html` 只有内联红色启动占位，React 挂载后进入推荐流。 |
| 歌词页 | **不存在** | 产品是短剧播放，不是音乐播放器；没有歌词数据源、歌词组件或歌词路由。最接近的是播放器右侧评论/弹幕侧栏，但语义不同，不能当作歌词页改造。 |
| 媒体库/歌单详情 | **不存在** | 映射为片库 `browse`、剧集详情 `detail`、收藏 `calendar(favorites)`、观看历史 `history`。没有“歌单”实体，不能新建假歌单。 |
| 播放队列 | **无独立队列页** | 播放顺序由 `Player` 的选集/连播/上下切集与 `ProgramSheet` 表达；下载队列是下载任务，不是播放队列，不混用。 |
| 离线/错误页 | 无独立页 | 各页面内联空态/错误态 + `ErrorBoundary`；没有全局离线页。Stage 2 计划补全局离线提示，不新建路由。 |

---

## 4. 全局组件与复用现状

### 4.1 可复用的基础件

- `CoverImage`（`src/components/CoverImage.jsx`）：byteimg 多节点回退、`no-referrer`、失败占位；是全站封面加载的正确入口。
- `Msi`（`src/components/msi.jsx`）：Material 名称到 lucide 的集中映射，统一 `aria-hidden` 与 1.75 线重；应继续作为唯一图标入口。
- `useDialogKeyboard`（`src/components/useDialogKeyboard.js`）：已实现初始焦点、Tab 循环、Escape、焦点归还；问题是覆盖不足（仅 6 处）。
- 全局 `.btn` / `.input-field` / `.alert` / `.spin`（`src/index.css`）：仍被大量页面使用，但被 Tailwind 任意值类层层覆盖。
- `StudioToast` / `TheaterDock`（`src/components/studio/StudioUi.jsx`）：侧栏与 Toast 的共享壳，但 Toast 仍为冷黑，侧栏颜色被页面 CSS 覆盖。

### 4.2 缺失或分裂的共享件

- **Button**：没有统一 variant；页面直接用 Tailwind 拼 `bg-[var(--cinema-accent)] text-white`，导致 29 处白字金底。
- **Dialog/Sheet**：32 个 `role="dialog"`、17 个 `aria-modal`，只有 6 个接入焦点陷阱；每个页面自建遮罩、关闭按钮、Escape。
- **Tabs/SegmentedControl**：追剧枢纽有一套 `role=tab` + 方向键；榜单/收藏/筛选又各有一套，ARIA 与键盘行为不一致。
- **EmptyState/ErrorState**：至少 4 套写法，文案、图标、按钮、`role` 不统一。
- **Toast**：5 套实现，位置、自动消失、`role`、可操作按钮不一致。
- **Skeleton**：有 shimmer/pulse 多套，部分页面用旋转器代替骨架。
- **Field/Select/Switch/Slider**：播放器滑杆有完整 `aria-valuetext`，但设置页/筛选/开关样式与焦点处理各自实现。
- **MediaCard**：卡片语义分裂——有的 `<article onClick>`，有的 `<button>`，有的 `<div role=button>`；键盘可达性不一致。

### 4.3 遗留/不可达组件（排除，不在 Stage 2 改动）

`DramaFeed`、`DownloadManager`、`CommunityPanel`、`CastPanel`、`NasDownload`、`ArcFocusCarousel`、`DesignLab`、`DesignFeed`（仅 `mock-main`）、`SequelFinder`、`PageMenu` 在当前生产路由中不可达或仅开发页使用。保留代码，不纳入本次视觉与交互改动；如后续要恢复，再单独盘点。

---

## 5. 设计令牌现状

### 5.1 现有层级

| 文件 | 令牌 | 现状 |
|---|---|---|
| `src/tokens.css` | `--mm-*`、`--v4-*` | `--v4-*` 是当前视觉基准；`--mm-*` 基本是旧 Midnight Marquee 遗留。 |
| `src/components/studio-gold.css` | `--bg/--text/--border/--accent/--cta/--focus-*` | 只在 `[data-theme="dark"]` 下把旧语义令牌覆盖为暖黑/金色；浅色没有对应覆盖。 |
| `src/components/workbench.css` | `--ws-*` + 一整套 `--primary/--accent/--cta/--bg-*` | 工作站作用域再覆盖一次，值大量与 `studio-gold` 重复。 |
| `src/components/player-cinema.css` | `--player-*`、`--cinema-*` | 播放页舞台自己的 `--player-paper/muted/faint/line` 与 `--cinema-accent*`，与根层重复。 |
| `src/components/feed-cinema.css` | 同上 | 推荐流再复制一份 `--player-*`/`--cinema-*`。 |
| `tailwind.config.cjs` | `surface-*`、`on-surface`、`primary` 等 | 已改为 v4 色阶，但页面仍大量使用 `bg-[#17140f]`、`text-white/45`、`border-white/[0.06]` 等任意值。 |
| `src/index.css` | 旧 `:root` 浅色 + `[data-theme=dark]` 绯红 | 仍服务详情页/移动端旧顶栏；与 v4 金色系统并存。 |
| `design/detail.css` | 详情页专用 | 独立颜色/间距，未完全走 token。 |

统计：`src` 下 39 个 CSS 文件、237 处自定义属性定义；`--cinema-accent` 被引用 262 次、`--text-secondary` 108 次、`--accent` 50 次。值重复但语义名称不同，改一处颜色需要在 4–5 个文件同步。

### 5.2 与文档的冲突

- `DESIGN.md` 仍是旧系统：`#0A0A0B` / `#F43F5E` / 204px 左栏 / 1380×880 / Porcelain 浅色 / 7 列网格。
- `PRODUCT.md` 品牌段仍写“深炭黑基底、单一红果红强调”“浅色模式不作为首版范围”。
- 实际实现与 `AGENTS.md` 是 v4：`#0B0906` / `#E7C365` / 8 项窄栏 / 1600 默认宽 / 暗色为主。
- `theme.js` 却仍向用户暴露 `system/light/dark` 三选项，形成“文档说没有浅色、设置里能选浅色、实际又不生效”的三重矛盾。

结论：**以 AGENTS.md 的 v4 为视觉事实；Stage 2 需要把 DESIGN.md 替换为 v4 设计系统，并决定浅色主题是补齐还是暂时移除入口。** 本文第 6 节给出建议的 v4 token 规范。

### 5.3 间距、圆角、时长漂移

- 间距/尺寸高频值：12、6、10、8、16、2、11、4、14、32、20、13、24、18、22、26、9、34、42、52、64……不是 4/8 栅格。
- 圆角：9999、8、12、6、16、4、999、10、9、14、18、7、3、5、20、24、11。
- 时长：.14s（42 次）、.15s（35）、.16s（31）、0.2s（27）、.26s（22）、.18s（12）、.3s（5）。
- `transition: all` 3 处 CSS + 67 处 JSX `transition-all`。
- `:hover` 规则 369 条，只有 7 条被 `@media (hover: hover)` 保护。
- `backdrop-filter` 134 处。

这些数字直接支撑 P2-05/06/13/14/15。

---

## 6. 建议的 v4 Token 与组件规范（摘要）

完整规范见 [token-component-spec.md](token-component-spec.md)。摘要：

### 6.1 三层令牌

- **Primitive**：色阶、字阶、间距、圆角、阴影、缓动、层级。只允许在这一层出现裸值。
- **Semantic**：`surface-*`、`text-*`、`border-*`、`action-*`、`status-*`、`focus-*`。
- **Component**：`button-*`、`input-*`、`card-*`、`rail-*`、`topbar-*`、`player-*`、`dock-*`、`toast-*`。

### 6.2 暗色语义（基于现有 v4）

| 语义 | 值 |
|---|---|
| canvas | `#0B0906` |
| surface | `#17140F` |
| surface-recessed | `#0E0C08` |
| surface-inset | `#201B14` |
| surface-raised | `#1C1811` |
| line | `#2E281F` |
| line-strong | `#4A4032` |
| text | `#F7F3EA` |
| text-muted | `#B8AFA0` |
| text-faint | `#8F8678` |
| gold | `#E7C365` |
| gold-deep | `#C9A74D` |
| on-gold | `#17140F` |
| gold-soft | `rgba(201,167,77,.14)` |
| gold-line | `rgba(231,195,101,.34)` |
| danger | `#F87171`（填充 `#DC2626`，仅错误/删除） |
| success | `#4ADE80` |
| focus | `#E7C365` 2px + 2px offset |

关键规则：**所有金色填充上的文字/图标必须用 `on-gold`，不得用 `text-white`。** 白字金底对比度 2.30:1，不满足 AA。

### 6.3 浅色语义（建议）

| 语义 | 值 |
|---|---|
| canvas | `#F5F0E6` |
| surface | `#FBF8F1` |
| surface-inset | `#EDE5D8` |
| line | `#D8CDBD` |
| text | `#1C1811` |
| text-muted | `#6B6255` |
| text-faint | `#8A7F6E`（仅装饰/禁用） |
| gold-deep | `#C9A74D` |
| on-gold | `#17140F` |
| gold-text | `#7A5E24` |
| gold-soft | `rgba(201,167,77,.18)` |
| danger-text | `#A33A3A` |

已核对：`#1C1811` on `#F5F0E6` = 15.56:1，`#6B6255` = 5.28:1，`#7A5E24` = 5.35:1，`#17140F` on `#C9A74D` = 7.97:1。

### 6.4 字阶、间距、圆角、动效

- 字阶：34/28/22/18/16/14/13/12/11；行高 1.2–1.7；数字统一 `tabular-nums`；正文最大 70ch。
- 字体：正文 `Noto Sans SC → Source Han Sans SC → PingFang SC → Microsoft YaHei`；页名/剧名 `Noto Serif SC → Songti SC → SimSun`。当前没有随包字体，Windows 实际回退到雅黑/宋体；Stage 2 需决定是否内置子集。
- 间距：2（光学）、4、8、12、16、24、32、48、64。
- 圆角：4（chip）、8（control）、12（card）、16（panel）、999（pill）。
- 动效：120ms press / 160ms hover / 180ms popover / 220ms modal / 240ms page；`cubic-bezier(.23,1,.32,1)` ease-out，`cubic-bezier(.77,0,.175,1)` in-out；只动 `transform/opacity`；`prefers-reduced-motion` 保留颜色/透明度，去掉位移。

### 6.5 组件规范（摘要）

| 组件 | 目标规范 | 关键无障碍/交互 |
|---|---|---|
| Button | primary=gold-deep + on-gold；secondary=surface + line；ghost；danger；sm 32 / md 40 / lg 44 | 2px 金色焦点环；`:active scale(.97)`；loading 时 `aria-busy`；禁用不改变布局 |
| IconButton | 视觉 32–36，命中区 44×44 | `aria-label` + `title`；`aria-pressed` 用于开关 |
| Tabs/Segmented | 金色软底 + 金边表示已选；高度 40/44 | `role=tablist/tab/tabpanel`、roving tabindex、←/→/Home/End |
| Chip | 未选 surface，已选 gold-soft + gold-line | `aria-pressed`；触控命中 44 |
| MediaCard | 3:4 封面、标题 2 行、元信息 1 行；整卡可激活 | 用 `<button>`/`<a>`；播放键为独立同级按钮，避免嵌套交互；焦点环清晰 |
| Dialog/Sheet | 统一遮罩、面板、关闭、焦点陷阱、滚动锁 | 初始焦点、Escape、焦点归还、`aria-modal` + `aria-labelledby`；动效 220ms |
| Toast | 单一 Provider；顶部或底部固定；3s 自动消失，悬停暂停 | `role=status/alert`；最多 3 条；不推挤布局 |
| Skeleton | 与最终卡片同尺寸；暖黑 shimmer | `aria-hidden`；reduced-motion 静止 |
| EmptyState/ErrorState | 图标 + 标题 + 说明 + 主/次操作 | 文案说明原因与下一步；对比度 ≥4.5 |
| Field/Select | 40/44 高；label 始终可见；错误在字段下 | `aria-describedby`；金色焦点环；不要只靠 placeholder |
| Switch/Slider | 44 命中；金色开启/填充 | `aria-checked` / `aria-valuetext`；键盘可操作 |
| TopBar | 64/80 高；页名 + 小节 + 居中搜索 + 通知 + 窗口控制 | 拖动区与按钮 `no-drag`；页名不因窄屏消失 |
| Rail | 64/104 设计宽；44 方块；20 图标；≥1600 显示标签 | `aria-current`；title/aria-label；44 有效命中 |
| SearchSheet | 980 最大宽；结果网格；封面兜底；重试 | 焦点陷阱、滚动锁、Escape、初始聚焦搜索框 |
| Player | 舞台 1px 金环；右互动轨；底栏 96 设计内缩；52 金印 | 44 命中；进度 `aria-valuetext`；控制隐藏时仍可键盘唤出 |

---

## 7. P0–P3 审计表

### P0（阻断级）

**无。** 当前没有发现会导致所有用户无法启动、无法播放或数据丢失的 UI 级问题。

### P1（Stage 3 前必须解决）

| ID | 位置 | 问题 | 建议 | 影响/证据 |
|---|---|---|---|---|
| P1-01 | `AccountManagement.jsx:395/434/742/749/811/854/910`、`Rankings.jsx:827/839/898/997`、`ReleaseCalendar.jsx:696/933`、`SeriesDetail.jsx:311/359/449`、`WatchHistory.jsx:853` 等 | 金色填充按钮使用 `text-white`，实测 `rgb(255,255,255)` on `rgb(201,167,77)` = **2.30:1**；29 处活动态 + 3 处 hover 态 | 统一 `color: var(--on-gold, #17140F)`；新增 lint：`bg-[var(--cinema-accent)]` 不得同时出现 `text-white`；hover 也不得反白 | 主操作文字难读，WCAG AA 失败；账号“扫码登录”、榜单“立即播放”、收藏“去登录同步”、详情“继续播放”均受影响 |
| P1-02 | `App.jsx:27-37/332-339`、`DiscoverRail.jsx:7-22`、`FollowHubHeader.jsx:6-9/52` | 同一目的地三套命名：左栏“推荐/找剧/排行/新剧/收藏/历史”，页面标题“追剧”，顶栏“收藏与预约/今日上新与预约”；`PAGE_SUBTITLES` 不随 tab 变化 | 定一套 canonical 词表（建议左栏：推荐/片库/榜单/新剧/收藏/历史/账号/设置）；页 h1 与顶栏副标题跟随当前 tab；不再用“追剧”统称四个不同视图，或明确“追剧”是 hub 名 | 截图 03/05：左栏“收藏”、页面“追剧”、顶栏“收藏与预约”同屏；用户无法判断自己在哪 |
| P1-03 | `App.jsx:604-650`（搜索弹层）、`Rankings.jsx:1068/1103`、`Player.jsx:2414`、`AccountManagement.jsx:716/868` | 17 个 `aria-modal` 弹层中仅 6 个接入 `useDialogKeyboard`；搜索、榜单完整榜/抽屉、播放器简介、账号二维码/退出无初始焦点、无 Tab 陷阱、无焦点归还 | 所有 modal 改用统一 `Dialog`（或 Radix Dialog），接入 `useDialogKeyboard`；popover 也要在打开时把焦点移入、Escape 关闭 | 32 个 `role=dialog`、17 个 `aria-modal`、6 个 `useDialogKeyboard`；键盘用户 Tab 会跑到背景工具栏 |
| P1-04 | `Browse.jsx:1365-1392`、`Browse.jsx:84-125`、`DiscoverSearchSheet.jsx:510-535`、`SeriesDetail.jsx:516-525`、`WatchHistory.jsx:493-495`、`DownloadManager.jsx:781` | 整卡用 `<article>/<div onClick>`，无 `role/tabIndex/Enter/Space`；内层只有小播放键可聚焦，且按播放键会直接播放而非打开详情 | 用 `<button>`/`<a>` 作为整卡激活层；需要“详情 + 播放”两个动作时，用两个同级按钮或 `role=group`，不要嵌套交互 | 键盘用户无法打开详情/搜索结果的整卡；触屏以外的辅助技术也无法获知卡片可点击 |
| P1-05 | `DiscoverSearchSheet.jsx:515-520`；截图 [25](baseline/25-search-overlay.png) | 搜索“短剧”返回 5 张无封面 3:4 空卡，只有 24px 网格图标；没有骨架、没有标题化兜底 | 搜索结果缺封面时：① 用 `searchResolve`/详情接口补封面（限首批 N 条并发）；② 仍无封面则显示带剧名首字的暖黑渐变卡，不显示空图标；③ 补封面期间显示同尺寸骨架 | 首屏五张空卡，直接损害搜索可信度；这是用户此前已反馈过的问题的残留场景 |
| P1-06 | `theme.js:28-31`、`studio-gold.css:5`、`AppearanceSettings.jsx:73-77`；截图 [27](baseline/27-feed-light.png) · [28](baseline/28-browse-light.png) | 设置提供“跟随系统/浅色/深色”，但 `studio-gold` 只覆盖 `[data-theme=dark]`；选浅色后 `data-theme="light"`，v4 页面仍暗色硬编码，旧根令牌却切到浅色 | **2026-12-13 用户确认：产品只提供深色主题。** 移除设置里的浅色/跟随系统入口，`theme.js` 固定 `data-theme="dark"`，不再保留一个不生效的选项；浅色 token 不实现 | 避免系统浅色用户得到混合状态；深色是唯一设计事实来源 |
| P1-07 | `DiscoverTopBar.jsx:36`、`workbench.css:648-652`、`FeedComments.css:306`、`feed-cinema.css:847` | 搜索框 `focus:outline-none`，实测聚焦 `outline: none`，只靠 `border-white/30`（约 2:1）；设置页输入聚焦 `outline:none; box-shadow:none`；评论输入 `outline:0` | 所有可聚焦控件统一 `outline: 2px solid var(--focus); outline-offset: 2px`；若用边框替代，必须 ≥3:1 且 2px 宽；不要用 `outline:none` 除非同时给出等价指示 | 键盘用户看不到当前焦点；搜索/设置是高频入口 |
| P1-08 | `SeriesDetail.jsx:270-300`、`App.jsx:340`；截图 [31](baseline/31-series-detail.png) | 详情页自带一条独立吸顶栏（返回胶囊 + “红果·STUDIO” + 追更/收藏 + 窗口控制），不是工作站页共用的 `DiscoverTopBar`，也没有 `DiscoverRail`；其他工作站页已统一为“页名/小节 + 检索 + 通知 + 窗口控制” | 二选一：① 详情页改用 `DiscoverTopBar` + `DiscoverRail`，返回作为页名区的前置动作；② 明确详情是沉浸页，保留独立顶栏但改为同款暖黑/发丝边/字号与窗口控制布局，并说明为何无检索与左栏 | 核心详情页与全站壳层断裂；用户从播放页进入后像换了一个产品 |

### P2（应排期）

| ID | 位置 | 问题 | 建议 | 影响/证据 |
|---|---|---|---|---|
| P2-01 | 左栏/推荐流/播放器/全局按钮 | 44×44 触控目标普遍不足：左栏 44 设计×0.8=**35.2**；播放印章 52×.666=**34.7**；`.btn-sm` 30、`.btn` 34、`.icon-btn` 32、榜单行播放 28 | 视觉尺寸可保留，用 `::after`/padding 扩到 44×44；移动/触屏断点强制 44；图标按钮至少 44 命中 | 触屏 Windows/Android 上误触；与需求“44×44”不符 |
| P2-02 | `feed-cinema.css:2102`、`RecommendFeed.jsx:2364`、`workbench.css:200-202`、`main.js:5979` | 窗口最小 960×640，但推荐流 <1200×675 直接显示“请放大窗口”遮罩；<980 隐藏页名；960 下顶栏只剩搜索 | 960–1199 做紧凑布局（缩小标题/隐藏评论入口/单行播控），保留播放；页名在 960 仍显示（可缩写） | 截图 [22](baseline/22-feed-1024x768.png) 与 [29](baseline/29-browse-960x640.png)；用户把窗口缩小就失去页面身份/播放能力 |
| P2-03 | 全局（无 `navigator.onLine` 监听） | 没有全局离线/弱网状态；搜索“加载更多”失败静默；部分错误只显示文字无重试 | 增加 `useNetworkStatus` + 顶栏/页面级离线提示；搜索失败与加载更多给“重试”；保留已有数据（stale-while-revalidate） | 项目网络不稳定是已知前提；用户无法判断是“没结果”还是“断网” |
| P2-04 | `Player.jsx:2861`、`ProgramSheet.jsx:121`、`ReleaseCalendar.jsx` 网格 | 长列表未虚拟化：播放器/放映单一次渲染最多 1000 集；收藏/预约一次 192 张卡 | 超过 200 条启用窗口化或分块（`content-visibility:auto` + `contain-intrinsic-size` 先做低风险版）；放映单按区间分页 | 大剧集/大收藏下 DOM 与样式计算开销高，影响 INP/滚动 |
| P2-05 | 第 5 节 | 237 个自定义属性、39 个 CSS 文件、v4 值在 4–5 处重复；间距/圆角/时长不成体系 | 按第 6 节三层 token 收敛；旧变量作为 alias 保留一个版本；加 stylelint/grep 门禁；逐页替换任意值 | 任何颜色/尺寸调整都要多处同步，回归风险高 |
| P2-06 | `index.css:30-31`、`tokens.css:49`、`index.css` 779 处 `font-size` | 字体栈没有随包中文字体，Windows 实际回退雅黑/宋体；字号 9–34px 大量半档（10.5/11.5/12.5/13.5） | 决定内置 Noto Sans/Serif 子集或明确平台栈；建立 34/28/22/18/16/14/13/12/11 字阶；正文 ≥13，元信息 ≥12 | 跨平台字重/字宽不一致；9–11px 元信息在 125% 缩放下过小 |
| P2-07 | `Rankings.css:1235`、`FeedComments.css:318`、`index.css:105-108`、`index.html:18` | 遗留绯红仍可见：榜单行 hover `#9B1B30`、评论发送 hover `#f43f5e`、旧顶栏品牌点 `#e50914`、启动占位红色渐变 | 全部替换为金色/纸白；红色只留 `--danger`；加颜色字面量 lint（允许 error/danger 例外） | 与 v4“金色只用于主操作/当前项”冲突；hover 时突然变红像错误态 |
| P2-08 | 空态/元信息：`WatchHistory.jsx:933`、`ReleaseCalendar.jsx` 空态、`DiscoverSearchSheet.jsx:380`、`Rankings.css` 等 | `text-white/40` 在 `#17140F` 上约 3.8:1，`white/45` 约 4.5:1 临界；9–11px 元信息大量存在 | 正文/说明用 `--text-muted`（8.46:1）或 `--text-faint`（5.12:1）；禁用态才用低透明；正文最小 13px | 空态说明与元信息在暗色下偏灰，阅读吃力 |
| P2-09 | `DiscoverTopBar.jsx:57-67`、`App.jsx:332-339` | 通知按钮永远显示金点、无真实计数，点击去“收藏与预约”；顶栏副标题固定，不随 tab 变化 | 金点只在真实新剧/预约时显示；aria-label 改为“上新与预约”；副标题由当前 tab 派生 | 虚假紧迫感；用户不知道点进去会看到什么 |
| P2-10 | 全站 | 至少 5 套 Toast（`StudioToast`、`browse-toast`、`dm-toast`、榜单/日历固定 Toast、App 错误条）；至少 4 套空态；弹层壳重复 | 抽 `ToastProvider`、`EmptyState`、`Dialog`、`Sheet` 四个共享件；页面只传文案/动作 | 同样的“保存失败”在不同页面位置/样式/可关闭性不同；a11y 修复要改多处 |
| P2-11 | `index.css:140`、`App.jsx:604` | 搜索弹层 `inset: 52px 0 0 0`，顶部工具栏仍露出且可聚焦；没有 body 滚动锁 | 弹层改为覆盖全窗口或让背景 `inert`；锁滚动；焦点陷阱；顶部保留关闭入口即可 | 模态语义与实际行为不一致；滚轮可能滚到背景 |
| P2-12 | `Player.jsx:2723`、`Player.css:540-560`；截图 [09](baseline/09-player.png) | 片源准备/兼容转码覆盖层是旋转 RefreshCw + “H.264” + 百分比，技术化、缺少电影感；取消按钮层级弱 | 改成 v4 暖黑/金色加载：片名、阶段文案（取源→转码→缓冲）、金色细进度、可取消；reduced-motion 静止 | 长等待时观感像调试工具；与播放页 v4 质感不匹配 |
| P2-13 | 全站 369 条 `:hover`，仅 7 条 hover 门禁 | 触屏/混合设备上 hover 位移、浮层、缩放会“粘住” | 只对位移/浮层/缩放加 `@media (hover:hover) and (pointer:fine)`；颜色 hover 可保留 | Android/触屏 Windows 上卡片可能保持上浮/播放键常显 |
| P2-14 | CSS/JSX | 3 处 `transition: all` + 67 处 `transition-all`；时长 .14/.15/.16/.2/.26 混用 | 明确属性（`transform/opacity/background-color/border-color`）；统一 120/160/200/240ms；按压 100–160ms | 不可预测的布局/绘制开销；动效节奏不一致 |
| P2-15 | 134 处 `backdrop-filter` | 毛玻璃用在列表行、卡片、按钮等大面积；v4 规则要求“毛玻璃只用于浮层” | 列表/卡片改实体暖黑面；仅顶栏、弹层、播放器浮层保留 blur；提供降级不透明度 | GPU 合成压力，长列表滚动更明显 |

### P3（打磨/工程）

| ID | 位置 | 问题 | 建议 |
|---|---|---|---|
| P3-01 | 4.3 节 | 不可达组件/旧页面仍占 CSS 与维护面 | 标注 legacy 或移入 `legacy/`；本次不改视觉，避免误判 |
| P3-02 | `DESIGN.md`、`PRODUCT.md` | 文档仍是 Obsidian/绯红/204px/浅色首版；与 v4 冲突 | Stage 2 用 v4 规范替换 DESIGN.md；PRODUCT 品牌段同步“暖黑×金、暗色优先”；保留历史说明 |
| P3-03 | `index.html:18` | 启动占位是红色渐变 HS 方块 | 改为暖黑/金色品牌占位，避免启动闪红 |
| P3-04 | `studio.css:119-140` | Toast 仍是冷黑 `rgba(24,24,28,.9)` + 白字 | 改暖黑 surface + 金/纸白层级 |
| P3-05 | `tailwind.config.cjs` | `font-display` 映射到 `--font-sans`，但页面用 `font-display` 期望衬线；靠 `workbench.css` 覆盖补救 | 把 `font-display` 映射到 `--font-serif`，或改用 `font-serif` 类 |
| P3-06 | `ProgramSheet.css:179`、`feed-cta-link`、部分旧按钮 | 1px 焦点环，面积不足 | 统一 2px + offset |
| P3-07 | `ErrorBoundary.jsx` | 直接显示原始 `error.message`，无复制诊断/反馈入口 | 生产环境隐藏堆栈；提供“复制诊断信息”“重新加载”“返回首页” |
| P3-08 | `FollowHubHeader.jsx:70-90`、`WatchHistory.jsx:752` | `role=tab` 没有 `aria-controls`/`tabpanel`；两套 tab 实现 | 抽 Tabs 组件，补全 ARIA 与键盘 |
| P3-09 | `DiscoverSearchSheet.jsx:386-393` | 加载态只有旋转器，无同尺寸骨架 | 结果区用卡片骨架，减少 CLS |
| P3-10 | `index.css:166-180` | 页面转场底色 `#0b0b0b`，与 canvas `#0b0906` 不一致 | 改用 `--surface-canvas`；保持 240ms ease-out |

---

## 8. 优化计划（Stage 2 建议）

> 原则：先修正确性与可访问性，再收敛 token/组件，最后做页面级视觉与微交互。每一步可独立回滚，不改变路由、IPC、数据结构与业务文案。

### Phase 0 · 基线与门禁（0.5 天）

- 固定本文截图与 960/1280/1600/1920 视口；加入 `prefers-reduced-motion`、浅/暗两套截图脚本（仅开发用）。
- 加静态门禁：
  - 金色填充 + `text-white` 检测；
  - `outline: none/0` 且无替代焦点样式检测；
  - `transition: all` / `transition-all` 计数；
  - `role=dialog` 必须有 `aria-modal`/`aria-labelledby` 或显式 popover 标记。
- 不跑全量测试套件；只跑 `npm run lint`、`npm run build:react` 与受影响定向检查。

### Phase 1 · P1 正确性（2–3 天）

1. `on-gold` 颜色修复：抽 `Button`/`IconButton`，替换 29 处白字金底；hover/focus/disabled 全状态。
2. 焦点可见：统一 `--focus` 2px ring；修搜索框、设置输入、评论输入；所有 modal 接 `useDialogKeyboard` 或统一 Dialog。
3. 卡片语义：Browse、SearchSheet、SeriesDetail、WatchHistory 的整卡改为可聚焦按钮；保留内层播放键为同级操作。
4. 搜索封面：首批缺封面补详情；仍缺则标题化渐变兜底；加载骨架；错误重试。
5. IA 命名：确定 canonical 词表，页 h1/顶栏副标题跟随 tab；修通知点语义。
6. 详情页壳层：改用 v4 顶栏/统一返回与窗口控制；去掉旧红色品牌点。
7. 浅色主题决策与实现：按 6.3 补 token + 页面硬编码清理；或移除浅色入口并写清 dark-only。**这是本阶段唯一可能膨胀的工作项，先与用户确认。**

### Phase 2 · P2 系统收敛（3–5 天）

1. 44×44 命中区（左栏、播放印章、行内播放、icon button）。
2. 960–1199 紧凑布局：推荐流取消硬遮罩；工作站保留页名；测试 960/1024/1280/1600/1920。
3. 全局离线/弱网：在线状态、重试、保留旧数据；搜索加载更多失败提示。
4. 长列表：放映单/剧集栏窗口化或区间分页；卡片 `content-visibility`。
5. Token/字阶/间距/圆角/时长收敛：先建新 token 与 alias，再逐页替换；`--ws-*`/`--cinema-*`/`--player-*` 映射到语义层。
6. 遗留绯红清理 + 空态/元信息对比度 + Toast/Dialog/EmptyState 统一。
7. 播放器片源准备/转码加载重做；hover 门禁与 `transition-all` 清理；毛玻璃降级。

### Phase 3 · P3 打磨（1–2 天）

- 删除/隔离不可达组件；更新 DESIGN.md/PRODUCT.md；启动占位、Toast、ErrorBoundary、tab ARIA、搜索骨架、转场底色。
- 最终逐页键盘走查、屏幕阅读器抽检、reduced-motion 与浅/暗双主题截图。

### 风险与回滚

| 工作项 | 风险 | 回滚 |
|---|---|---|
| Token 收敛 | 视觉大面积偏移、选择器优先级冲突 | 新 token 先 alias 旧值；逐页开关；保留旧文件一个版本 |
| 浅色主题 | 页面硬编码多，工作量大 | 先移除入口或仅覆盖核心页；按页启用 |
| 卡片语义改造 | 嵌套按钮/事件冒泡回归 | 先改 1 个页面 + `check-ui-state` 断言，再铺开 |
| 焦点陷阱 | 弹层无法关闭/焦点丢失 | 统一 hook + 每类弹层 1 个测试；保留 Escape/遮罩关闭 |
| 长列表窗口化 | 当前集定位/滚动位置回归 | 先 `content-visibility` 低风险版；窗口化单独 PR |

---

## 9. Stage 3 验收清单（草案）

- [ ] 所有可达页面在 960/1280/1600/1920 与 125%/150% 缩放下无横向滚动、无遮挡、无 0×0 主操作。
- [ ] 暗色与浅色（若保留）均通过：正文 ≥4.5:1、非文本 ≥3:1、金色填充文字使用 on-gold。
- [ ] 键盘：Tab 顺序合理；所有 modal 打开即聚焦、Tab 不穿出、Escape 关闭、焦点归还；卡片/页签/滑杆可操作。
- [ ] 屏幕阅读器：页面有 h1；弹层有 `aria-modal`+labelledby；icon-only 有名称；状态有 `role=status/alert`；图表/榜单不只靠颜色。
- [ ] 状态：加载、空、错误、离线、弱网、重试、取消、禁用均有可见反馈；搜索缺封面有兜底。
- [ ] 动效：150–250ms、ease-out、只动 transform/opacity；`prefers-reduced-motion` 下无位移/自动播放。
- [ ] 性能：INP <200ms（关键路径：切页、开搜索、切集、拖动进度、开侧栏）；CLS <0.1；长列表滚动无明显掉帧。
- [ ] 回归：`npm run lint`、`npm run build:react`、受影响 `check-ui-state` / `check-player-controls` / `check-watch-history*` / `check-calendar-playback` 通过；**不运行全量测试套件**。
- [ ] 视觉：截图对照推荐流/播放页 v4；详情页壳层与工作站一致；无遗留绯红（除 danger）。

---

## 10. Stage 1 明确未做

- 未改任何 `.jsx/.css` UI 或业务逻辑；未提交、未推送。
- 未实现浅色主题、未扩大路由、未新增依赖。
- 未跑全量测试；未用真实账号登录；未下载/播放声音。
- 未对 Android 320–959 做真机验证；未把 `DramaFeed` 等不可达页面纳入改造。

---

## 11. 证据索引

- 基线截图：`docs/ui-audit-2026-12-13/baseline/`（21 张）
- 重点：`00b-startup`、`20-feed-1920x1080`、`22-feed-1024x768`、`01-browse`、`24-browse-1280x720`、`29-browse-960x640`、`32-browse-2000x1125-expanded-rail`、`02-rankings`、`03-calendar-favorites`、`04-calendar-reservations`、`05-history`、`06-account`、`07-settings`、`09-player`、`25-search-overlay`、`27-feed-light`、`28-browse-light`、`31-series-detail`。
- 计算样式证据（2026-12-13，隔离实例）：
  - 账号“扫码登录”：`color rgb(255,255,255)` / `background rgb(201,167,77)` / 80×32。
  - 榜单“立即播放”：同样白字金底 / 117×36。
  - 收藏“去登录同步”：白字金底 / 83×24。
  - 顶栏搜索聚焦：`outline: none`。
  - `role=dialog` 32、`aria-modal` 17、`useDialogKeyboard` 6。
  - `transition-all` 67（JSX）+ 3（CSS）；`:hover` 369 / hover 门禁 7；`backdrop-filter` 134。
