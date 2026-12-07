# Design System: 红果短剧桌面端 (Hongguo Drama Desktop)

> **适用范围**：红果短剧电脑端（Windows / macOS，Electron + React + Vite）  
> **文档定位**：基于 Stitch `taste-design` 与 `design-md` 语义设计规范撰写，既是前端样式重构的单一事实来源（Single Source of Truth），也可直接用于 Google Stitch（`stitch::generate-design` / `stitch::manage-design-system`）生成高保真桌面端界面。  
> **v1 视觉范围（2026-12-08）**：首版只交付深色影院主题。页面结构（204px 左栏、Bento 主推、响应式片库、编辑式榜单）沿用本文件；深色颜色、材质与播放器局部 token 采用 `.stitch/DESIGN.md` 的深色规范（`#131313` / `#e50914`）。本文件的浅色 Porcelain Daylight 与 `#F43F5E` 暗色变体保留为 P2，不参与首版验收。

---

## 1. Visual Theme & Atmosphere（视觉基调与氛围）

- **产品气质**：**Editorial Cinema Desktop（杂志感桌面影院）** — 兼顾内容浏览效率与剧集海报的视觉沉浸感，像原生桌面媒体中心一样克制、通透、响应迅速，而非传统网页端表单堆砌。
- **双模质感**：
  - **浅色模式（Porcelain Daylight）**：瓷白画布搭配浅灰磨砂侧边栏与高光内描边卡片，轻量通透、适合白天高密度选剧。
  - **深色模式（Obsidian Cinema）**：深炭黑曜石基底（禁用纯黑 `#000000`）搭配低饱和极光氛围光晕，突出 3:4 剧集海报色彩与夜间观影专注度。
- **审美刻度（Taste Spectrum）**：
  - **信息密度（Density: 6/10）**：日常桌面应用平衡密度——首屏信息充实但不拥挤，卡片留白精准。
  - **版式变化（Variance: 7/10）**：拒绝千篇一律的三列均分卡片；采用「Bento 主次橱窗 + 7 列响应式片库 + 编辑式单列榜单」的混合节奏。
  - **动效克制（Motion: 5/10）**：仅使用 GPU 合成属性（`transform` / `opacity`），以 `cubic-bezier(0.22, 1, 0.36, 1)` 呈现干脆有力的物理微反馈。

---

## 2. Color Palette & Functional Roles（色彩校准与语义角色）

严格遵循 **单主强调色原则**（饱和度控制得当，严禁 AI 紫/蓝霓虹发光与纯黑 `#000000`）。

### 2.1 浅色模式（Light Theme）

| 语义名称 | Hex / RGBA | 功能角色 |
| :--- | :--- | :--- |
| **Porcelain Canvas** | `#F7F7F9` | 主内容区画布背景，柔和护眼，与纯白卡片形成层级差 |
| **Mist Sidebar** | `#EFEFF2` | 左侧 `204px` 导航栏背景，确立桌面原生分栏边界 |
| **Pure Elevated Card** | `#FFFFFF` | 卡片、弹窗、精选橱窗基底表面 |
| **Soft Inset Well** | `#EBEBF0` | 分段控制器槽位、搜索框默认底色、次级标签底色 |
| **Frosted Toolbar Glass** | `rgba(247, 247, 249, 0.80)` | 顶部 `44px` 集成标题栏与悬浮浮层毛玻璃背景 |
| **Crimson Rose（主强调）** | `#E11D48` | 主行动按钮（播放/提交）、导航高亮竖条、热播选中态 |
| **Crimson Hover** | `#BE123C` | 主按钮悬停态与高对比度强调文本（`--accent-text`） |
| **Rose Whisper** | `rgba(225, 29, 72, 0.085)` | 选中胶囊底色、热度标签柔光底色 |
| **Ink Primary** | `#111114` | 剧名、一级标题与高对比正文 |
| **Slate Secondary** | `#52525B` | 剧情简介、副标题、导航常规态 |
| **Muted Tertiary** | `#71717A` | 集数/分类辅助信息、占位符文本 |
| **Hairline Border** | `rgba(15, 23, 42, 0.085)` | 卡片与分栏物理分割线 |

### 2.2 深色模式（Dark Theme）

| 语义名称 | Hex / RGBA | 功能角色 |
| :--- | :--- | :--- |
| **Obsidian Base** | `#0A0A0B` | 主画布深色基底（非纯黑，保留微弱层次） |
| **Charcoal Sidebar** | `#0E0E10` | 左侧导航栏深色背景 |
| **Graphite Card** | `#161618` | Bento 橱窗、榜单行与弹窗卡片底色 |
| **Deep Inset Well** | `#1D1D22` | 分段控件凹槽、搜索输入框与标签底色 |
| **Dark Frosted Glass** | `rgba(12, 12, 15, 0.82)` | 顶部集成标题栏与玻璃浮层背景 |
| **Vibrant Rose（主强调）** | `#F43F5E` | 暗色高对比主按钮与激活指示色 |
| **Coral Highlight** | `#FB7185` / `#FDA4AF` | 暗色强调文本（热度/点赞/焦点环），保证 ≥ 4.5:1 对比度 |
| **Alabaster Primary** | `#F4F4F5` | 暗色一级标题与剧名 |
| **Zinc Secondary** | `#A1A1AA` | 暗色简介与次级说明文字 |
| **Glass Rim Highlight** | `rgba(255, 255, 255, 0.09)` | 卡片顶部 1px 内高光描边，塑造暗色立体材质感 |

---

## 3. Typography & Hierarchy（字体与排版层级）

- **字体栈**：`"Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei UI", sans-serif`（Windows/macOS 原生桌面字体族，保证中文与数字混排锐利）。
- **等宽数字约束**：所有排名序号、热度值（`8377万热度`）、集数（`全 78 集`）、评分与时间码强制启用 `font-variant-numeric: tabular-nums`，杜绝数字跳动与列宽偏移。
- **字阶规范**：
  - **橱窗主标题**：`22px`，字重 `800`，字距 `-0.025em`，行高 `1.24`，最多 2 行截断。
  - **页面区块标题 / 榜单剧名**：`15.5px–19px`，字重 `700`，行高 `1.35`。
  - **网格卡片剧名**：`12.5px–13px`，字重 `600`，行高 `1.36`，最多 2 行。
  - **正文与剧情简介**：`12.5px–13px`，字重 `400`，行高 `1.5–1.55`，单行控制阅读舒适宽度。
  - **微元信息（点分隔）**：`11.5px–12px`，使用中点 `·` 连接（如 `全 78 集 · 已完结 · 爱情 · 都市爱情`），减少胶囊框堆叠造成的视觉噪音。

---

## 4. Surface Materials & Elevation（材质、光影与几何语言）

1. **三明治玻璃材质（Frosted Glass Chrome）**
   - 顶部集成标题栏（`44px`）、毛玻璃筛选浮层、全局搜索弹窗遮罩、播放器底部控制栏与悬浮播放按钮统一采用 `backdrop-filter: blur(20px–28px) saturate(180%)` + `1px` 内高光描边（`inset 0 1px 0 var(--glass-border)`）。
2. **极光氛围光晕（Ambient Poster Aura）**
   - 「今日精选」Bento 主卡背景复用当前主推剧集的海报图，施加 `filter: blur(48px) saturate(1.7); opacity: 0.24`，让卡片表面带有随剧集变化的柔和环境光，同时绝不喧宾夺主。
3. **物理多阶投影（Layered Shadows）**
   - **轻层（卡片常规）**：`0 1px 2px rgba(15, 23, 42, 0.06)`（浅）/ `0 2px 6px rgba(0, 0, 0, 0.32)`（深）。
   - **中层（Bento 橱窗 / 悬停海报）**：`0 14px 34px -10px rgba(15, 23, 42, 0.16)`。
   - **高层（全局搜索浮层 / 选集抽屉）**：`0 28px 68px -12px rgba(15, 23, 42, 0.24)`。
4. **圆角体系（Unified Geometry）**
   - 窗口级大容器/Bento 卡片：`16px–18px`；3:4 竖版海报：`12px–13px`；按钮与输入框：`8px–10px`；状态胶囊与榜单标签：`999px`（全圆角）。

---

## 5. Layout Architecture & Page Redesign（空间架构与核心页面重构规范）

### 5.1 全局桌面壳层（App Shell）
- **无边框集成标题栏（`44px`）**：Windows 采用 `titleBarStyle: 'hidden'` + `titleBarOverlay` 融合系统控制按钮；macOS 预留左侧红绿灯安全区。
- **唯一全局交互搜索栏**：标题栏中部放置唯一搜索输入框（`.toolbar-search-bar`），支持在任意页面直接输入剧名、粘贴分享链接或输入剧集 ID；提交后以**非破坏式毛玻璃居中浮层**（`.search-sheet`）展开搜索结果或分集解析，按 `Esc` 退出，绝不打断用户当前页面上下文。
- **左侧分栏导航（`204px`）**：
  - **发现**：`发现短剧`、`排行榜`、`推荐视频`
  - **我的**：`我的剧库`、`观看记录`、`收藏与上新`、`下载管理`、`红果账号`
  - **底部固定**：`设置` + 版本角标
- **默认窗口尺寸**：横屏默认 **`1380×880`**（按屏幕工作区自动留白限幅，最小 `960×640`），全屏模式下内容区自动放开 `max-width`，消除超宽屏左右留黑。

### 5.2 发现短剧页（Browse）——「导航置顶 + Bento 主次橱窗 + 7 列片库」
- **结构自上而下**：
  1. **置顶控制区**：左侧分段导航严格按 **`AI剧 · 漫剧 · 真人剧`** 排序；右侧放置 `摇一摇`、`换一批`、`刷新` 与毛玻璃聚合筛选浮层（来源 / 线路 / 完结状态）。
  2. **题材流标签**：单行可折叠题材芯片（`全部` + 题材列表），超出一行自动折叠为 `更多题材 (N)`。
  3. **Bento 精选橱窗（主焦点）**：
     - **左栏主卡（`1.65fr`）**：原比例 3:4 大海报（`clamp(156px, 11.5vw, 224px)`，严禁裁切人像），搭配 `今日精选` 胶囊、剧名、点分隔元信息、2–3 行简介及 `立即播放` / `选集与下载` 按钮。
     - **右栏「本页热选」（`1fr`）**：第 2–4 部剧集紧凑列表（`42×56px` 缩略图 + 剧名 + 集数/热度 + 悬停播放按钮）。
  4. **发现片库网格（次级内容）**：
     - 全屏 / 宽屏采用 **7 列等比网格**（`repeat(7, minmax(0, 1fr))`），随视口断点平滑降级（`6 → 5 → 4 → 3 → 2` 列）。
     - 卡片海报尺寸始终小于上方精选主海报，保持明确主次；右上角/左上角使用微透明磨砂角标（`已完结` / `更新中` / `已下载`），悬停上浮并滑出毛玻璃操作条（`播放` + `下载`）。

### 5.3 热播排行榜页（Rankings）——「精简顶栏 + 编辑式单列榜单」
- **顶部切换**：精简为单行胶囊切换（`综合热播榜 · AI 热播榜 · 漫剧热播榜 · 真人热播榜`）+ 右侧轻量刷新按钮，统一采用红果官网实时数据源并自动并发补全详情。
- **榜单行结构（4 层信息清晰对齐）**：
  1. **左侧排名**：斜体等宽数字（Top 3 为红 `#FF2442` / 橙 `#F97316` / 金 `#EAB308`，4+ 为柔和灰阶）。
  2. **海报封面**：`76×102px` 3:4 圆角海报，悬停微缩放。
  3. **中部四层信息**：剧名 + 热度角标 → 点分隔元信息（集数 · 题材 · 主演）→ 2 行剧情简介 → 底部统计条（`热度 · 点赞 · 收藏 · 评分`）。
  4. **右侧克制操作**：默认弱化透明度，悬停/聚焦时高亮 `播放` 与 `选集`；点击整行直接触发播放。

### 5.4 沉浸播放器与推荐流（Player & RecommendFeed）
- **宽屏影院舞台**：播放容器放宽至 `1720px`，右侧滑出 **380px 非阻塞停靠式评论/剧评抽屉**（`.has-comments-dock`），打开评论区时视频画面自适应缩进，不遮挡正常播放，支持免登录本地留评与弹幕互动。

### 5.5 收藏与上新（ReleaseCalendar）
- 顶部采用双态分段切换：**官方收藏**（同步红果 App 云端书架海报网格 + 站内搜索）与 **近期上新**（按日分组的 7 天上新排期），打开即自动静默同步已登录账号数据。

---

## 6. Motion & Micro-Interactions（动效与微交互哲学）

- **唯一动效通道**：仅允许过渡 `transform`、`opacity`、`background-color`、`border-color` 与 `box-shadow`；严禁动画化 `width`、`height`、`top`、`left`。
- **物理缓动曲线**：统一使用 `cubic-bezier(0.22, 1, 0.36, 1)`（快速起步、优雅落定，时长 `140ms–280ms`）。
- **列表级联入场**：海报网格使用 `--card-delay` 递增延迟（最大封顶 `260ms`）做轻量上浮淡入。
- **骨架屏与非阻塞刷新**：已有缓存数据时禁止清空画面显示整页旋转器，改用顶部悬浮毛玻璃「正在更新片单…」提示条或卡片局部微调透明度。
- **减弱动效支持**：完整遵循 `@media (prefers-reduced-motion: reduce)` 与播放器无障碍设置。

---

## 7. Stitch Prompt Blueprints（可直接用于 Stitch 生成的提示词）

以下提示词已按 `enhance-prompt` 与 `taste-design` 规则结构化，可直接粘贴至 `stitch::generate-design` 使用：

### Prompt A：发现短剧页（Discovery Desktop Screen）
> Design a native desktop streaming discovery interface for a Chinese short-drama app ("红果短剧") in 1440x900 landscape aspect ratio, following a Porcelain Daylight light theme (`#F7F7F9` canvas, `#EFEFF2` 204px left sidebar, `#FFFFFF` elevated cards, `#E11D48` crimson rose accent) and also adaptable to Obsidian Dark (`#0A0A0B` canvas, `#161618` cards, `#F43F5E` accent).
> At the top, include a 44px frosted-glass integrated window titlebar with a centered unified search input ("搜索短剧、粘贴链接或剧集 ID…") and right-aligned window controls.
> Below the titlebar, place a clean horizontal segmented category bar ordered strictly as "AI剧", "漫剧", "真人剧" on the left, utility controls ("摇一摇", "换一批", "红果·App") on the right, and a single-row genre chip strip underneath.
> Below the filters, create a 2-column Bento Spotlight section: on the left (1.65fr), a frosted card with a subtle blurred poster aura, featuring an uncropped 3:4 portrait poster (176x234px), "今日精选" pill, bold 22px title, dot-separated metadata, 2-line synopsis, and primary "立即播放" + secondary "选集与下载" buttons; on the right (1fr), a "本页热选" card listing 3 compact quick-pick rows with 42x56px thumbnails.
> Underneath the Bento Spotlight, render a crisp 7-column poster grid of 14 vertical 3:4 drama cards with subtle frosted corner status badges, 2-line titles, and dot-separated genre metadata. No pure black, no neon glows, no cropped vertical faces.

### Prompt B：热播排行榜页（Editorial Rankings Screen）
> Design a desktop editorial ranking board screen for "红果短剧" matching the same Porcelain/Obsidian design system (`#E11D48` / `#F43F5E` accent, tabular numerals, frosted glass surfaces).
> Top bar: compact pill tabs ("综合热播榜", "AI 热播榜", "漫剧热播榜", "真人热播榜") with active crimson pill and a subtle right-aligned refresh button.
> Main body: a single-column vertical list of horizontal ranked drama cards (`gap: 8px`). Each row features: (1) an italic tabular rank numeral on the left (crimson/orange/gold for top 3, muted gray for 4+), (2) a 76x102px 3:4 rounded poster, (3) 4 clean typographic layers: bold title with inline heat metric ("8377万热度"), dot-separated metadata ("全 187 集 · 漫剧 · 玄幻 · 主演"), 2-line synopsis, and a subtle bottom stat strip ("热度 · 点赞 · 收藏 · 评分"), and (4) quiet hover-revealed "播放" and "选集" action pills on the far right.

---

## 8. Anti-Patterns（严禁出现的设计反模式）

- **严禁将竖版 3:4 海报强行横幅裁切**：禁止做宽幅矮黑框把人物额头/下巴裁掉，精选主图必须保持 3:4 原比例完整展示。
- **严禁视觉主次倒置**：精选主卡海报尺寸必须明显大于下方普通片库网格卡片。
- **严禁重复搜索入口**：全应用只保留顶部标题栏唯一搜索输入框，禁止在页面内再放第二套搜索跳转按钮。
- **严禁使用纯黑 `#000000` 与 AI 紫/蓝霓虹发光**：所有暗色基底使用 `#0A0A0B`–`#161618` 炭黑阶，仅保留单一玫瑰红强调色。
- **严禁伪造数据与虚构指标**：禁止出现假热度、假评分或装饰性假系统监控面板；所有字段均来自真实接口或留空隐藏。
- **严禁使用 Emoji 替代矢量图标**：统一使用项目 `icons.jsx` 线性 SVG 图标（`strokeWidth: 1.75`）。
