# 工作站页面样式统一（对齐放映厅 v4）

日期：2026-12-12
范围：推荐流与播放页之外的所有页面——发现顶栏与左导航、片库、榜单、追剧与历史、收藏与预约、账号、设置、搜索/下载、新剧、详情页及其对话框。只改视觉，不改功能、接口、数据流与文案。

## 1. 统一方案

视觉基准取自推荐流/播放页 v4（暖黑 × 金色）：

| 角色 | 取值 | 用途 |
| --- | --- | --- |
| 画布 | `#0B0906` | 页面与窗口底色 |
| 面板 | `#17140F` | 卡片、工具栏、侧栏面板 |
| 抬升面 | `#0E0C08` / `#1C1811` / `#241F17` | 输入框、悬浮层、逐级抬升 |
| 发丝边 | `#2E281F`（强调 `#4A4032`） | 1px 边框、分隔线 |
| 纸白 | `#F7F3EA` | 主文字 |
| 次字 | `#B8AFA0` | 说明、元信息 |
| 主金 | `#E7C365` | 已选、当前项、次级悬停 |
| 深金 | `#C9A74D` | 主操作填充（配深炭字 `#17140F`） |
| 金色软底 | `rgba(201,167,77,.14)` | 页签、筹码、开关选中态 |
| 金色描边 | `rgba(231,195,101,.34)` | 选中态 1px 描边、焦点环 |

排版：页名使用衬线体（`--font-serif`），正文使用 `--v4-font-ui`（Noto Sans SC / Source Han Sans SC / PingFang SC / Microsoft YaHei）。

组件约定：
- 面板：`#17140F` 实体面、1px `#2E281F` 发丝边、14px 圆角，不叠毛玻璃。
- 页签/筹码：默认次字与透明底；已选为金色软底 + 金色描边 + 金色文字。
- 分段控件：已选为深金填充 + 深炭字。
- 主按钮：深金填充 + 深炭字，悬停提到主金。
- 进度：仅用金色；红色仅保留给错误、删除等破坏性操作与 `error` 语义。
- 图标：1.5 档线重；实心只用于播放与已选。

## 2. 共享层改动

### `tailwind.config.cjs`
- `theme.extend.colors` 从冷灰/绯红改为 v4 暖黑色阶：`background/surface`、`surface-container-*`、`on-surface`、`primary`（金）、`primary-container`（深金）、`outline` 等。所有 `bg-surface-*`、`text-on-surface`、`text-primary` 工具类随之一致，无需逐页改 JSX。

### `src/tokens.css`
- `--font-sans` 指向 `--v4-font-ui`，全站 UI 字体与放映厅一致。

### `src/components/studio-gold.css`（新增，在 `main.jsx` 中最后加载）
- 暗色根令牌整体替换为 v4：`--primary/--accent/--cta` → 金，`--cta-text` → `#17140F`，`--bg-*`、`--card-bg`、`--border-*`、`--text-*` → 暖黑/纸白；焦点、选区、阴影改为金色。这样通过 Portal 挂到 `body` 的对话框也能拿到统一配色。
- `:root` 的 `--cinema-accent*` 默认值改为金色；播放页/推荐流舞台内仍由各自作用域覆盖。
- 旧顶栏（详情页与移动端使用）同步暖黑化：`.window-toolbar`、`.toolbar-search-*`、`.atelier-nav-tab.active`、`.atelier-util-btn.active`、`.studio-account-btn`、`.studio-version-badge`。
- 单独成文件并放在 `index.css`、`tokens.css` 之后加载，避免改动既有 `index.css` 的换行格式，也让“全站统一配色”只有一个可回退的入口。

### `src/components/workbench.css`
- 新增 `--ws-canvas/panel/panel-raised/line/line-strong/text/muted/faint/gold/gold-deep/gold-soft/gold-line/on-gold/radius`。
- 工作站作用域 `.app-layout.layout-landscape:not(.player-focused):not(.recommend-focused)` 覆盖旧变量（`--primary`、`--accent*`、`--cta*`、`--cinema-accent*`、`--studio-accent`、`--bg-*`、`--text-*`、`--border-*`、`--glass-*`），并把窗口底色与字体切到 v4。
- 发现顶栏：暖黑 88% + `#2E281F` 发丝边；页名衬线；检索框暖底、金色焦点；通知点与图标悬停改金。
- 视图页签/筛选筹码/分段控件：白滑块全部替换为金色软底/金色描边/深金填充。
- 左栏：品牌描边、当前项底色、当前图标、分隔线全部改金。
- 页面标题：`.stitch-page h1`、`.settings-header h2`、`.hg-library-title h2`、`.hg-hero-content h1`、`.hongguo-hero h2`、`.drama-feed-header h2` 使用衬线；页头 h1 统一 28px。
- 焦点环统一为金色；面板与 `.stitch-page` 文本色统一为纸白。
- 片库主按钮、胶囊已选态改金，并按深金底配深炭字。

### `src/components/studio-pages.css`
- 追剧视图滑块由白色改为金色软底 + 金色描边。
- 卡片底部进度末端指示灯由红色改为金色。

## 3. 各页面改动说明

### 发现顶栏与左导航（所有工作站页）
- 文件：`DiscoverRail.jsx`、`workbench.css`、`studio-gold.css`。
- 改动：画布暖黑、顶栏半透明暖黑、页名衬线；左栏与推荐流采用同一套窄导航和同一 `0.8` 设计缩放——`< 1600px` 设计宽 64px（渲染约 51px，≤1200px 为 60px／约 48px），44px 方块（约 35px）、10px 圆角、20px 图标（约 16px）；当前项金色软底 `rgba(201,167,77,.12)` + 金色图标，悬停为 10% 纸白底；分隔线 40px、账号/设置在底部组；`≥ 1600px` 展开 104px（约 83px）并显示「发现」「我的」分组标签与文字。入口与推荐流一致：推荐／找剧／排行／新剧｜收藏／历史｜账号／设置，其中新剧打开近期上新、收藏打开我的片单、历史打开观看历史。移除独立品牌方块，推荐入口仍返回推荐流。
- 功能：导航、悬停预取、检索、通知行为不变。

### 片库（Browse）
- 文件：`DiscoverStudio.css`、`Browse.css`、`workbench.css`。
- 改动：面板/侧卡/焦点卡统一暖黑面与发丝边；主按钮、选中胶囊、悬浮播放键由红金渐变改为金色渐变并配深炭字；`#ffb4aa/#ff1e29/#b80710` 等红色字面量全部改为 `var(--cinema-accent*)`；侧卡遮罩、筛选标签、页码选中、检查器选中态同步；片名与栏目题使用衬线。
- 功能：筛选、分页、悬停预览、详情跳转不变。

### 榜单（Rankings）
- 文件：`Rankings.css`、`Rankings.jsx`。
- 改动：榜单切换胶囊、体裁筹码、时间窗按钮、领奖台、行内播放入口统一金色选中态（深金填充配深炭字或金色软底配金字）；遥测柱由红渐变改为金色渐变；冷灰表面（`#16161b/#1c1b1b/#2a2a2a/#353534`）改为暖黑阶；榜单页背景渐变改 `#0B0906`。
- 功能：榜单切换、刷新、滚动分页、领奖台交互不变。

### 追剧与历史（WatchHistory）
- 文件：`WatchHistory.jsx`、`WatchHistory.css`、`studio-pages.css`、`follow/FollowHubHeader.jsx`。
- 改动：页名与 Hero 标题衬线；继续观看/重看/恢复主按钮由白底改为深金底 + 深炭字；删卡、播放、更多等圆形按钮悬停改金色软底；Hero 压暗层、工具浮层、封面占位改暖黑；追剧视图滑块改金色软底、选中文字改金。
- 功能：追剧/历史切换、筛选、管理、继续播放、删除行为不变。

### 收藏与预约（ReleaseCalendar）
- 文件：`ReleaseCalendar.jsx`、`ReleaseCalendar.css`。
- 改动：页名衬线；“我的片单/近期上新”切换选中态由白色改为金色软底 + 金字；批量管理选中态、批量复选框、空状态主按钮改金；删除按钮悬停金底深字；空状态面板与压暗层暖黑化。
- 功能：视图切换、批量选择、预约/取消、打开播放不变。

### 账号（AccountManagement）
- 文件：`AccountManagement.jsx`、`AccountManagement.css`、`workbench.css`。
- 改动：Hero 与所有 `acct-panel` 使用暖黑面、14–18px 圆角与发丝边；头像渐变由红改为金配深炭字；对话框、设备/同步/偏好面板的冷灰表面改暖黑；复选框、扫描光束沿用金色 accent；在线/成功的绿色与错误红色保留为语义色。
- 功能：登录、设备管理、同步范围、偏好保存不变。

### 设置（Settings）
- 文件：`workbench.css`、`studio-gold.css`、`Settings.css`（沿用变量）。
- 改动：设置卡、分组分隔、输入框/下拉、代理状态行、内置来源开关统一暖黑面 + 发丝边 + 10–14px 圆角；开关/单选/录制态由 `--accent` 驱动改为金色；主按钮金色胶囊。
- 功能：所有设置项、代理测试、来源开关、快捷键录制不变。

### 搜索 / 下载页（HongguoDownload）
- 文件：`HongguoDownload.css`、`workbench.css`、`studio-gold.css`。
- 改动：Hero 标题衬线；模式页签、卡片、集数格、搜索卡通过根令牌变为暖黑面；主按钮、选中集、批量导出勾选跟随金色 accent；错误提示保留红色语义。
- 功能：搜索、选集、导出、下载流程不变。

### 发现页搜索弹层（DiscoverSearchSheet）
- 文件：`DiscoverSearchSheet.jsx`、`index.css`（`.search-sheet` 根令牌）。
- 改动：来源筛选与「正统系列／其他版本」切换由红／白改为金色软底与深金填充；系列卡、海报卡改暖黑面与发丝边，悬停金色描边；播放圆钮与「上次在看」标记改金底深字；搜索历史、结果计数与「加载更多」改暖黑胶囊；错误提示保留红色。
- 封面补全：官网搜索对部分条目（常见于 `video_data` 为空或模糊版本）只返回标题与集数时，解析器补读 `cover_url`／`thumb_url` 等字段；主进程用已登记剧库的封面补全，海报墙再按 `series_id` 复用相关作品聚合卡里同一部剧的封面。仍然没有封面的条目才显示占位图标。
- 功能：搜索、来源筛选、直接播放、加载更多与系列聚合逻辑不变。

### 新剧（DramaFeed）
- 文件：`DramaFeed.css`、`workbench.css`。
- 改动：页头标题衬线；来源选择、刷新、主按钮、榜单标签、卡片表面随根令牌暖黑化与金色化。
- 功能：来源切换、目录线路、随机/刷新、跳转播放不变。

### 详情页（SeriesDetail）
- 文件：`design/detail.css`、`SeriesDetail.jsx`。
- 改动：`html/body` 与 `.cinema-canvas` 改暖黑渐变（金色微光）；骨架屏暖黑；标题衬线；海报占位、推荐卡表面暖黑；季切换与当前集通过根 `--cinema-accent` 获得金色。
- 功能：选集、季切换、相关推荐、返回不变。

### 通用对话框与浮层
- 文件：`studio-gold.css` 根令牌、各组件自身 CSS。
- 改动：Portal 到 `body` 的对话框继承暗色根令牌，因此面板、输入框、主按钮、焦点环与页面一致；未逐个改组件逻辑。
- 功能：无变化。

## 4. 明确保留的语义色

- 错误、失败、删除确认：`--danger` 红色系（如清空记录确认、表单错误）。
- 在线/成功、设备在线：绿色系。
- 推荐流/播放页内部既有的红色签名元素未改动（本次以它们为基准，不回改基准页面）。

## 5. 验证

- `npm run build:react`：通过（Vite 7.57s）。
- `npm run lint`：通过（193 个源码文件 + 3 个 JSON；IPC 170 方法 / 140 通道 / 140 handler）。
- 受影响检查单独运行通过：`check-ui-state`、`check-player-controls`、`check-watch-history`、`check-watch-history-display`、`check-watch-history-integration`、`check-calendar-playback`。
- 按用户要求未运行全量 `scripts/test.cjs`。`check-record-controls.cjs` 仍因自身旧脚手架（缺少 `readJsonPreference`/`normalizeCover` 桩、仍查找 v4 已移除的 `history-name` 标记）失败，与本次样式改动无关。
- 未做浏览器/Electron 截图验收：该渲染层依赖 Electron IPC，现有 `.claude/launch.json` 只服务 `design` 静态目录，无法在 Browser 面板复现真实页面。

## 6. 边界

- 本次只改 CSS、设计令牌与一处纯视觉的选中文字 class；未改任何 IPC、数据、路由或交互回调。
- 2026-12-13 用户确认：产品只提供深色主题；设置里的浅色/跟随系统入口已移除，`theme.js` 固定 `data-theme="dark"`。旧版浅色令牌不再暴露。

## 7. 2026-12-21 补记：播放器（窗口全集态）左栏与全站统一

- 文件：`src/components/RecommendFeed.jsx`、`src/components/feed-cinema.css`。
- 播放器（`theaterMode`）改为渲染与推荐流、工作站相同的 `.feed-cinema-nav` 左栏（`!fullscreen` 时渲染，随 chrome 渐隐；指针悬停 `.feed-cinema-nav` 不触发自动隐藏）；`≤1279px` 不再隐藏推荐流左栏（`≤1024px` 仍保留给 Android 竖屏）。
- 播放器底栏控制行 `.feed-cinema-row.is-immersive` `padding-left: 92px`（`≤1599px` 52px）让开左栏，进度线与胶片带保持全宽；返回键 `.feed-cinema-left` 与左栏同轴并补 `transform` 过渡（`:active` 缩放可中断）；mac `.feed-cinema-nav { top: 82px }` 对齐工作站 18px 顶距。
- Windows 窗口控制键让位由 `.feed-cinema-top { padding-right: 196px }` 改为 `.feed-cinema-actions { margin-right: 172px }`，居中列（剧名／页签）真正居中。
- 验证（Vite 预览，真机画布 1280 宽）：1280×720 下推荐首页／片库（`.studio-rail`）／播放器左栏均为 `[0,64,52,620]`，菜单项 `[8,70,36,36]`，底部组 bottom 684，标题中心 X=640；1920×1080 下均为 `[0,64,84,980]`、底部组 bottom 1044，中心 X=960。`npm run lint`、`npm test`、`npm run build:react` 通过。

## 8. 2026-12-22 补记：播放页去掉左栏，沉浸态去掉右侧互动栏

- 文件：`src/components/RecommendFeed.jsx`、`src/components/feed-cinema.css`、`src/components/feed/feed-ui.css`。
- 撤销第 7 节中“播放页渲染左栏”的规则：`.feed-cinema-nav` 仅在推荐流首页（`!immersiveView`）渲染，进入窗口全集（`theaterMode`）或全屏后不再渲染；底栏控制行的 `padding-left: 92px / 52px` 让位与返回键 `margin-left` 同轴规则一并移除，恢复顶栏 24px、底栏 96px 的左右对称内缩，底栏三列网格居中列保持真正居中。
- 播放页沉浸观看（`is-immersive.is-chrome-hidden`，窗口全集与全屏一致）时 `.feed-actions` 完全退场（`opacity: 0; visibility: hidden; pointer-events: none`，`visibility` 延迟 0.26s 与渐隐同步），移除旧版保留 0.3 半透明残影的规则；播控可见时右侧互动轨仍显示。
- Windows 窗口控制键让位与返回键按压过渡保留。
