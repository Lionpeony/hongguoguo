# 红果短剧 v4 · Design Token 与组件规范（Stage 1 提案）

日期：2026-12-13
状态：**提案，Stage 2 落地中。** 与 [stage-1-audit.md](stage-1-audit.md) 配套。

> 2026-12-13 用户确认：**产品只提供深色主题，不做浅色。** 本文 §3.2、§4.2 的浅色 token 仅作历史方案保留，不进入实现；设置里的浅色/跟随系统入口已移除。
目标：把当前散落在 39 个 CSS 文件、237 个自定义属性里的暖黑×金色视觉，收敛成一层可验证、可回退的设计系统；不改变路由、IPC、数据与业务逻辑。

---

## 1. 事实来源与冲突处理

| 文档/实现 | 内容 | 处理 |
|---|---|---|
| `AGENTS.md`（2026-12-12 工作站规范 / 放映厅 v4） | 暖黑 `#0B0906`、面板 `#17140F`、金 `#E7C365`/`#C9A74D`、8 项窄栏、0.8 缩放 | **视觉事实来源** |
| 当前运行代码 | 与 AGENTS 基本一致，但有大量旧绯红、旧顶栏、旧 token | 以本规范为目标状态 |
| `DESIGN.md` | Obsidian `#0A0A0B`、Rose `#F43F5E`、204px 栏、1380×880、Porcelain 浅色 | **过期**；Stage 2 应替换为 v4 文档 |
| `PRODUCT.md` | “单一红果红强调”“浅色不作为首版范围” | 与 v4 冲突；需同步品牌段或明确历史说明 |
| `theme.js` + 设置页 | 暴露 system/light/dark | 2026-12-13 决定：移除浅色/跟随系统，固定 dark-only |

**单一事实来源建议**：`DESIGN.md` 重写为 v4 语义层；代码里只允许 `src/tokens.css` + `src/components/studio-gold.css` 定义 primitive/semantic；页面 CSS 只能引用语义或组件 token，不得再写裸 `#c9a74d`、`#17140f`、`rgba(201,167,77,…)`。

---

## 2. Token 架构

```
primitive (原始值)
  └─ semantic (角色：surface/text/border/action/status/focus)
       └─ component (button/input/card/rail/topbar/player/dock/toast)
```

规则：

1. Primitive 只出现在 `tokens.css`；semantic 只出现在 `studio-gold.css`（暗/亮两套）；component 只出现在对应组件样式。
2. 页面不得直接使用 primitive；已有页面逐步替换。
3. 旧变量保留为 alias 一个版本，便于回滚：
   - `--primary`, `--accent`, `--cta`, `--cinema-accent` → `--action-primary`
   - `--ws-gold`, `--ws-gold-deep` → `--action-primary` / `--action-primary-strong`
   - `--player-paper`, `--dock-paper`, `--v4-paper` → `--text-primary`
   - `--player-muted`, `--dock-muted`, `--v4-muted` → `--text-secondary`
   - `--player-line`, `--dock-line`, `--ws-line`, `--v4-line` → `--border-subtle`

---

## 3. Primitive Tokens

### 3.1 色阶（暗色）

| Token | 值 | 用途 |
|---|---|---|
| `--color-ink-950` | `#0B0906` | 画布 |
| `--color-ink-900` | `#0E0C08` | 下沉面/侧栏 |
| `--color-ink-850` | `#17140F` | 面板/卡片 |
| `--color-ink-800` | `#1C1811` | 抬升面 |
| `--color-ink-750` | `#201B14` | 输入/凹槽 |
| `--color-ink-700` | `#241F17` | hover 面 |
| `--color-ink-650` | `#2A2419` | active 面 |
| `--color-ink-600` | `#2E281F` | 发丝边 |
| `--color-ink-500` | `#4A4032` | 强边/分隔 |
| `--color-paper-50` | `#F7F3EA` | 主文字 |
| `--color-paper-300` | `#B8AFA0` | 次文字 |
| `--color-paper-500` | `#8F8678` | 弱文字（≥5.1:1） |
| `--color-gold-300` | `#FFDF93` | 进度高光 |
| `--color-gold-400` | `#E7C365` | 主金/当前项 |
| `--color-gold-500` | `#C9A74D` | 深金填充 |
| `--color-gold-600` | `#8A6D2C` | 金阴影/深金文字 |
| `--color-on-gold` | `#17140F` | **金色填充上的文字/图标** |
| `--color-danger-400` | `#F87171` | 错误文字 |
| `--color-danger-600` | `#DC2626` | 删除填充 |
| `--color-success-400` | `#4ADE80` | 成功/在线 |
| `--color-warning-400` | `#FBBF24` | 警告 |

透明语义：

| Token | 值 |
|---|---|
| `--color-gold-soft` | `rgba(201,167,77,.14)` |
| `--color-gold-line` | `rgba(231,195,101,.34)` |
| `--color-paper-08` | `rgba(247,243,234,.08)` |
| `--color-paper-12` | `rgba(247,243,234,.12)` |
| `--color-scrim` | `rgba(0,0,0,.72)` |

### 3.2 色阶（浅色，建议）

| Token | 值 | 用途 |
|---|---|---|
| `--color-paper-canvas` | `#F5F0E6` | 画布 |
| `--color-paper-surface` | `#FBF8F1` | 面板 |
| `--color-paper-inset` | `#EDE5D8` | 输入/凹槽 |
| `--color-paper-line` | `#D8CDBD` | 发丝边 |
| `--color-ink-primary` | `#1C1811` | 主文字 |
| `--color-ink-muted` | `#6B6255` | 次文字（5.28:1） |
| `--color-ink-faint` | `#8A7F6E` | 装饰/禁用（3.46:1，不用于正文） |
| `--color-gold-text` | `#7A5E24` | 浅色下的金色文字（5.35:1） |
| `--color-gold-soft-light` | `rgba(201,167,77,.18)` | 选中软底 |
| `--color-danger-text-light` | `#A33A3A` | 错误文字（6.14:1） |

> 浅色不是把暗色反转：画布是暖纸白，面板比画布更亮，金只用于主操作/当前项；不使用纯白 `#FFFFFF` 做大面积画布。

### 3.3 字体

| Token | 值 |
|---|---|
| `--font-ui` | `"Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif` |
| `--font-display` | `"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif` |
| `--font-mono` | `"JetBrains Mono", "SF Mono", Consolas, monospace` |

Stage 2 需决定：
- 方案 A（推荐）：内置 Noto Sans SC / Noto Serif SC 子集（标题常用字 + 标点），保证 Windows/macOS 一致；体积换稳定。
- 方案 B：不内置，明确平台栈与回退，接受 Windows 雅黑/宋体差异；必须在 DESIGN.md 写明。

### 3.4 字阶

| Token | 字号/行高 | 用途 |
|---|---|---|
| `--text-display-lg` | 34/1.2 | 详情页剧名/大标题 |
| `--text-display` | 28/1.25 | 页面 h1 |
| `--text-title` | 22/1.35 | 区块标题/推荐流标题 |
| `--text-headline` | 18/1.4 | 卡片组标题 |
| `--text-body-lg` | 16/1.6 | 长文/简介 |
| `--text-body` | 14/1.6 | 默认正文 |
| `--text-body-sm` | 13/1.55 | 紧凑正文/按钮 |
| `--text-caption` | 12/1.45 | 元信息 |
| `--text-micro` | 11/1.4 | 角标/计数（仅非关键信息） |

规则：正文不小于 13px；11px 只用于角标；数字使用 `font-variant-numeric: tabular-nums`；正文最大 70ch；标题 `text-wrap: balance`，正文 `text-wrap: pretty`。

### 3.5 间距

| Token | 值 |
|---|---|
| `--space-0` | 0 |
| `--space-0-5` | 2px（仅图标光学对齐） |
| `--space-1` | 4px |
| `--space-2` | 8px |
| `--space-3` | 12px |
| `--space-4` | 16px |
| `--space-5` | 24px |
| `--space-6` | 32px |
| `--space-7` | 48px |
| `--space-8` | 64px |

组件内边距只允许使用这些值；9/10/11/13/14/18/22/26 等逐步清除。极小的 6px 可用 `--space-1-5: 6px` 作为例外（图标与文字间隙），但不得用于布局。

### 3.6 圆角

| Token | 值 | 用途 |
|---|---|---|
| `--radius-xs` | 4px | 角标/小 chip |
| `--radius-sm` | 8px | 按钮/输入 |
| `--radius-md` | 12px | 卡片/集号 |
| `--radius-lg` | 16px | 面板/弹层 |
| `--radius-pill` | 999px | 胶囊/开关 |

清除 7/9/10/11/14/18px 等中间值；详情页 14px 可归入 16 或保留为 `--radius-lg` 的特例。

### 3.7 阴影

| Token | 值 |
|---|---|
| `--shadow-sm` | `0 2px 6px rgba(0,0,0,.45)` |
| `--shadow-md` | `0 12px 32px -8px rgba(0,0,0,.7)` |
| `--shadow-lg` | `0 24px 64px rgba(0,0,0,.85)` |
| `--shadow-gold` | `0 4px 16px rgba(201,167,77,.32)` |

浅色用暖灰阴影，不用纯黑大阴影；阴影不替代边框，面板仍保留 1px 发丝边。

### 3.8 动效

| Token | 值 |
|---|---|
| `--ease-out` | `cubic-bezier(.23, 1, .32, 1)` |
| `--ease-in-out` | `cubic-bezier(.77, 0, .175, 1)` |
| `--ease-drawer` | `cubic-bezier(.32, .72, 0, 1)` |
| `--duration-press` | `120ms` |
| `--duration-hover` | `160ms` |
| `--duration-popover` | `180ms` |
| `--duration-modal` | `220ms` |
| `--duration-page` | `240ms` |

规则：
- 进入/退出用 ease-out；屏内移动用 ease-in-out；hover 颜色用 ease；进度/常驻运动用 linear。
- 只动 `transform`、`opacity`；允许 `clip-path`；不要动 width/height/margin/padding/top/left。
- 不用 `scale(0)`；进入从 `scale(.95–.98)+opacity:0`。
- 键盘高频动作（播放/暂停、切集、搜索打开）不做位移动画。
- `prefers-reduced-motion: reduce`：保留 opacity/颜色，去掉位移、缩放、自动滚动；弹层直接出现。

### 3.9 层级

| Token | 值 |
|---|---|
| `--z-content` | 0 |
| `--z-sticky` | 20 |
| `--z-topbar` | 30 |
| `--z-rail` | 40 |
| `--z-popover` | 60 |
| `--z-modal` | 900 |
| `--z-toast` | 1000 |

---

## 4. Semantic Tokens

### 4.1 暗色

```css
:root[data-theme="dark"] {
  --surface-canvas: var(--color-ink-950);
  --surface-panel: var(--color-ink-850);
  --surface-recessed: var(--color-ink-900);
  --surface-inset: var(--color-ink-750);
  --surface-raised: var(--color-ink-800);
  --surface-hover: var(--color-ink-700);
  --surface-active: var(--color-ink-650);

  --text-primary: var(--color-paper-50);
  --text-secondary: var(--color-paper-300);
  --text-tertiary: var(--color-paper-500);
  --text-disabled: rgba(247,243,234,.32);
  --text-on-gold: var(--color-on-gold);
  --text-danger: var(--color-danger-400);
  --text-success: var(--color-success-400);

  --border-subtle: var(--color-ink-600);
  --border-strong: var(--color-ink-500);
  --border-focus: var(--color-gold-400);

  --action-primary: var(--color-gold-500);
  --action-primary-hover: var(--color-gold-400);
  --action-primary-strong: var(--color-gold-600);
  --action-soft: var(--color-gold-soft);
  --action-soft-border: var(--color-gold-line);
  --action-text: var(--color-gold-400);
  --action-on-primary: var(--color-on-gold);

  --focus-ring: var(--color-gold-400);
  --selection: rgba(201,167,77,.24);
  --scrim: var(--color-scrim);
}
```

### 4.2 浅色

```css
:root[data-theme="light"] {
  --surface-canvas: var(--color-paper-canvas);
  --surface-panel: var(--color-paper-surface);
  --surface-recessed: #F0E9DD;
  --surface-inset: var(--color-paper-inset);
  --surface-raised: #FFFDF8;
  --surface-hover: #F2EBDD;
  --surface-active: #E9DFCE;

  --text-primary: var(--color-ink-primary);
  --text-secondary: var(--color-ink-muted);
  --text-tertiary: var(--color-ink-faint);
  --text-disabled: rgba(28,24,17,.38);
  --text-on-gold: var(--color-on-gold);
  --text-danger: var(--color-danger-text-light);
  --text-success: #226B3A;

  --border-subtle: var(--color-paper-line);
  --border-strong: #BFB09A;
  --border-focus: var(--color-gold-text);

  --action-primary: var(--color-gold-500);
  --action-primary-hover: var(--color-gold-400);
  --action-primary-strong: var(--color-gold-text);
  --action-soft: var(--color-gold-soft-light);
  --action-soft-border: rgba(122,94,36,.38);
  --action-text: var(--color-gold-text);
  --action-on-primary: var(--color-on-gold);

  --focus-ring: var(--color-gold-text);
  --selection: rgba(201,167,77,.28);
  --scrim: rgba(28,24,17,.45);
}
```

规则：暗/亮两套只换 semantic，不改组件 CSS；组件不得写 `[data-theme=dark]` 分支（播放器/推荐流舞台若必须保持暗色，用 `data-surface="cinema"` 显式声明并加说明）。

---

## 5. 组件规范

### 5.1 Button

| 属性 | primary | secondary | ghost | danger |
|---|---|---|---|---|
| 背景 | `action-primary` | `surface-raised` | transparent | `danger-600` |
| 文字 | `action-on-primary` | `text-primary` | `text-secondary`→hover `text-primary` | `#fff` |
| 边框 | transparent | `border-subtle` | transparent | transparent |
| hover | `action-primary-hover` | `surface-hover` | `surface-hover` | `#B91C1C` |
| active | `scale(.97)` | `scale(.97)` | `scale(.97)` | `scale(.97)` |
| disabled | `opacity:.45`，不改变尺寸 | 同左 | 同左 | 同左 |

尺寸：`sm` 32 高（仅桌面密集区）、`md` 40、`lg` 44；触屏/移动一律 ≥44。图标 + 文字 gap 6/8；圆角 `--radius-sm` 或 pill（按场景）。焦点 `2px solid --focus-ring; offset 2px`。加载中保留宽度，显示 14px spinner，`aria-busy="true"`。

> 禁止：`bg-[var(--cinema-accent)] text-white`。金色填充必须 `text-on-gold`。

### 5.2 IconButton

- 视觉 32/36，命中区 44×44（`::after { inset:-6px; }` 或 padding）。
- 必须 `aria-label`；有 tooltip 时 `title` 同步；toggle 用 `aria-pressed`。
- 焦点环在命中区外 2px；hover 只用 `surface-hover`，不做位移（高频）。

### 5.3 Tabs / SegmentedControl

- 外层 `role=tablist`，`aria-orientation`；每个 `role=tab`，`aria-selected`，`aria-controls` 指向 `role=tabpanel`。
- roving tabindex：选中 tab 0，其余 -1；←/→/Home/End 移动并激活（或按产品选择手动激活）。
- 视觉：选中 = `action-soft` 底 + `action-soft-border` 1px + `action-text`；未选 = `text-secondary`；不使用纯白滑块。
- 高度 40（桌面）/44（触屏）；指示 pill 用 transform 动画 160ms ease-out；reduced-motion 直接跳转。

### 5.4 Chip / Filter

- 未选：`surface-raised` + `border-subtle` + `text-secondary`；hover `surface-hover`。
- 已选：`action-soft` + `action-soft-border` + `action-text`；`aria-pressed`。
- 高度 32 视觉，命中 44；多个 chip 之间 gap 8；可横向滚动时隐藏滚动条但保留键盘。

### 5.5 MediaCard

结构建议：

```
<article class="media-card" role="group" aria-labelledby="title">
  <button class="media-card-main" aria-label="查看《标题》详情">
    <CoverImage ... />
    <span class="media-card-title" id="title">…</span>
    <span class="media-card-meta">…</span>
  </button>
  <button class="media-card-play" aria-label="播放《标题》">▶</button>
</article>
```

- 3:4 封面，`object-fit: cover; object-position: top`；缺封面用标题化渐变占位（首字/剧名 + 暖黑金渐变），不用空图标。
- 标题最多 2 行，元信息 1 行；数字 `tabular-nums`。
- hover：封面 `scale(1.03)` 160ms；卡片 `translateY(-2px)` 仅 `hover:hover`；active `scale(.99)`。
- 焦点：整卡 2px 金环；播放键独立焦点，不与主卡嵌套。
- 懒加载：`loading=lazy` + `decoding=async`；已知宽高比，避免 CLS。

### 5.6 Dialog / Sheet

- 结构：`overlay`（scrim + blur 仅浮层）→ `panel`（surface-panel + border + radius-lg + shadow-lg）。
- 必须：`role=dialog`、`aria-modal=true`、`aria-labelledby`、`tabIndex=-1`；打开时聚焦第一个可操作项或标题；Tab 循环；Escape 关闭；关闭后焦点归还触发元素；背景 `inert`/滚动锁。
- 动效：overlay opacity 180ms；panel opacity + scale(.97→1) 220ms ease-out；reduced-motion 只 fade。
- 移动端 Sheet 从底部进入，保留 44 关闭按钮；安全区 padding。
- 不使用 `alert()`/`confirm()` 原生弹窗。

### 5.7 Toast

- 单一 `ToastProvider`；`toast({ title, description, action, tone, duration })`。
- 位置：桌面顶部居中（避开顶栏）或底部居中；移动端底部安全区上方。
- 最多 3 条；3s 自动消失；hover/focus 暂停；可手动关闭；不推挤页面布局。
- `role=status`（成功/信息）/`role=alert`（错误）；错误不自动消失或延长到 6s。
- 视觉：surface-raised + border + shadow；成功金/绿、错误 danger；不使用冷黑。

### 5.8 EmptyState / ErrorState

- 结构：图标（24–32，`aria-hidden`）、标题 18/600、说明 13/1.7、主操作 + 次操作。
- 空态必须给出下一步（去片库、去登录、清除筛选、重试）；错误必须说明原因和恢复路径。
- `role=status` 用于空态；`role=alert` 用于错误；不要对装饰图标加 alt。
- 对比度：说明文字 ≥4.5；按钮 ≥44 命中。

### 5.9 Field / Select / Switch / Slider

- Field：label 始终可见（不用 placeholder 代替）；`aria-describedby` 关联 hint/error；错误在字段下方，`role=alert`。
- 高度 40/44；圆角 `--radius-sm`；聚焦 2px 金环；禁用 `opacity:.45`。
- Switch：44 命中，`role=switch`/`aria-checked`，金色开启；焦点环。
- Slider：轨道 2px→hover 3px；已播放金色渐变；未播放 `text-primary` 15%；滑块纸白 9px；`aria-valuetext`；hover 时间提示；键盘 ←/→/Home/End。

### 5.10 TopBar / Rail

- TopBar：64（紧凑）/80（宽屏）高；左页名 + 小节；中搜索；右通知 + 窗口控制；`-webkit-app-region: drag`，交互元素 `no-drag`。
- 页名在 960 仍显示（可缩短），不得因断点消失到只剩搜索。
- Rail：64 设计宽（<1600）/104（≥1600）；item 44×44；icon 20；gap 6；当前项 `action-soft` + 金图标；底部账号/设置；`aria-current=page`；hover/focus 预取。
- 触屏命中 44；标签在窄屏隐藏时必须有 `title`/`aria-label`；≥1600 显示分组标签与文字。

### 5.11 SearchSheet

- 最大宽 980；顶部标题 + 关闭；搜索框（如保留）自动聚焦；结果网格 2/3/4/5 列。
- 状态：初始（历史/提示）、加载（同尺寸卡片骨架）、空（关键词 + 建议）、错误（原因 + 重试）、加载更多（按钮 + 失败重试）。
- 缺封面：先补详情，再标题化兜底；禁止空白 3:4 卡。
- 模态：焦点陷阱、滚动锁、Escape；背景 `inert`；顶部工具栏不可聚焦。

### 5.12 Player / Feed 专属

- 播放印章 52 设计（渲染 34.7）视觉可保留，但命中区扩到 44；触屏 44。
- 进度条：已播放金渐变；未播放纸白 15–18%；hover 只加粗/放大，不改填充色；`aria-valuetext`。
- 右侧互动轨：点赞/评论/收藏/上下切集；44 命中；分隔线 1px。
- 选集/放映单：集号 17/500，tabular-nums；当前集金边+下沿；已看金点；四列 50px；44 命中。
- 侧栏 344px：暖黑渐变 + 发丝边 + 20px 内边距；评论 14/1.7；页签 13.5；44 页签。
- 片源准备/转码：暖黑覆盖层 + 金字片名 + 阶段文案 + 金色细进度 + 取消；reduced-motion 静态。
- 全屏/小窗：控制隐藏时键盘/指针可唤出；暂停常驻；Esc 退出。

---

## 6. 迁移顺序与门禁

### 6.1 顺序

1. 建 token（不改页面）→ 2. Button/IconButton/Dialog/Toast/EmptyState 五个共享件 → 3. 修 P1 页面（账号/榜单/收藏/详情/搜索/设置）→ 4. 逐页替换任意值 → 5. 浅色主题：**不做，已移除入口** → 6. 清理旧 alias。

### 6.2 自动门禁（建议加到 `npm run lint` 之外的独立脚本）

- 禁止 `text-white` 与 `bg-[var(--cinema-accent)]`/`bg-[#c9a74d]` 同元素。
- 禁止 `outline: none|0`，除非同一规则块有 `box-shadow`/`outline` 替代。
- 禁止 `transition: all`；警告 `transition-all`。
- 禁止新增 `#9B1B30`、`#F43F5E`、`#E50914` 等旧绯红；`--danger` 例外。
- 检查 `role="dialog"` 必须有 `aria-modal`/`aria-labelledby` 或 `data-popover` 标记。
- 统计 `font-size` 是否落在字阶；允许 1–2 个例外并注释。

### 6.3 验证

- `npm run build:react`、`npm run lint`；
- 定向：`node src/components/check-ui-state.cjs`、`node scripts/check-player-controls.cjs`、`node scripts/check-watch-history*.cjs`、`node scripts/check-calendar-playback.cjs`；
- 新增静态测试：on-gold 颜色、焦点环、Dialog 必填属性、搜索封面兜底；
- 截图：960/1280/1600/1920 × 深色 × 默认/reduced-motion（产品只做深色）；
- 不运行全量 `scripts/test.cjs`（用户明确禁止）。

---

## 7. 与当前实现的差距（摘要）

| 规范项 | 当前 | 差距 |
|---|---|---|
| on-gold | 29 处白字金底 | 需全局替换 + 门禁 |
| 焦点环 | 搜索/设置/评论被移除 | 需统一 2px 金环 |
| Dialog | 17 个 aria-modal，6 个焦点陷阱 | 需统一 Dialog |
| Tabs | 两套实现，无 tabpanel | 需共享 Tabs |
| Toast | 5 套 | 需 Provider |
| 卡片 | article/div/button 混用 | 需 MediaCard |
| Token | 237 个定义、多处重复 | 需三层收敛 |
| 浅色 | 2026-12-13 已移除入口，固定深色 | 无（产品决定只做深色） |
| 字体 | 无内置中文字体 | 需决策 |
| 动效 | Stage 2 已将 64 处 `transition-all` / 3 处 `transition: all` 改为显式属性 | 时长 token 统一留待 P3 |

---

## 8. 不做什么

- 不新增路由、不新增假数据、不把短剧改成音乐播放器。
- 不引入新的 UI 依赖；优先复用现有 React/Radix/Video.js。
- 不改 IPC、数据格式、下载/播放业务逻辑。
- 不为“好看”改文案含义；只改语气、层级与可读性。
- 不在 Stage 1 落地任何 token/组件；本文只是 Stage 2 的施工图。
