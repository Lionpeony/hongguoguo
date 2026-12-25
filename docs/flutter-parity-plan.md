# Flutter 版功能对齐实施方案（对标原版 Tauri 桌面端）

- **制定时间**：2026-12-25
- **当前基线**：
  - Flutter 原生客户端目录：`desktop-flutter/`（已跑通 `libmpv` 硬解推荐流、10 个页面结构与 120Hz 动效）
  - 本地核心桥接：`src-tauri/src/core_bridge.rs`（`hongguo-drama.exe --core-server`）
  - 现有 7 个 HTTP 接口：`/api/health`、`/api/recommend`、`/api/browse`、`/api/search`、`/api/episodes`、`/api/play`、`/api/cover`
- **明确排除项**：按既有约束，**导入 / 导出**功能始终不纳入迁移范围，不预留入口或占位逻辑。

---

## 一、现状与差距总览

| 模块 | 当前 Flutter 状态 | 原版 Tauri 对应源码 | 优先级 |
| :--- | :--- | :--- | :--- |
| 推荐流核心播放（硬解/切集/进度/追剧） | 已接通并实测可播 | `src/components/RecommendFeed.jsx`、`src-tauri/src/hongguo/app_feed.rs` | 已完成 |
| 独立剧场播放页（选集侧栏/清晰度/倍速/连播/全屏） | **缺失**（点剧回跳推荐流首槽） | `src/components/ProgramSheet.jsx`、`src/components/PlayerStatsOverlay.jsx` | **P0** |
| 热门评论与官方弹幕 | **缺失** | `src/components/CommentDanmaku.jsx`、`src/components/OfficialDanmaku.jsx` | **P0** |
| 账号扫码登录、同步与消息 | **缺失**（仅本机状态展示） | `src-tauri/src/commands/account.rs`、`src/components/AccountManagement.jsx` | **P0** |
| 详情页多季切换与同源/系列作品 | **缺失** | `src/components/SeriesDetail.jsx`、`src/components/useSeriesSeasons.js` | **P0** |
| 片库多维筛选、AI 剧与随机抽剧 | **缺失**（仅全部/真人/漫剧） | `src/components/Browse.jsx`、`src/components/RandomDrama.jsx` | **P1** |
| 榜单真实三榜区分 | **部分**（三榜共用同一列表） | `src/components/Rankings.jsx`、`src-tauri/src/hongguo/app_catalog.rs` | **P1** |
| 追剧 4 分页（继续/历史/收藏/预约） | **部分**（仅本机继续/追剧） | `src/components/WatchHistory.jsx`、`src/components/OfficialFavorites.jsx`、`src/components/ReleaseCalendar.jsx` | **P1** |
| 离线下载与 FFmpeg 队列 | **缺失** | `src/components/HongguoDownload.jsx`、`src-tauri/src/commands/ffmpeg.rs` | **P1** |
| 设置持久化与桌面系统能力 | **部分**（界面已还原，未落盘/未接热键） | `src-tauri/src/commands/prefs.rs`、`src-tauri/src/hotkeys.rs`、`src-tauri/src/runtime.rs`、`src/components/Settings.jsx` | **P2** |

---

## 二、分阶段实施规划

### 阶段 1（P0-A）：独立剧场播放页 + 清晰度/倍速/连播/全屏
- **Rust 端 (`src-tauri/src/core_bridge.rs`)**：
  - 扩展 `/api/play` 参数：支持 `quality`（`auto` / `1080p` / `720p` / `540p` / `360p`）并返回可用清晰度列表 `qualities`。
- **Flutter 端**：
  - 新增 `desktop-flutter/lib/pages/player_page.dart`，独立承载全集播放态（不占用推荐流首槽）。
  - 接入 `libmpv` 原生能力：`setRate`（`0.75x / 1x / 1.25x / 1.5x / 2x`）、`windowManager.setFullScreen` 真全屏、自动连播开关、上一集/下一集、选集抽屉侧栏（复用 `/api/episodes`）、播控静止 3 秒自动隐藏。
  - 修改 `desktop-flutter/lib/main.dart`：`_playDrama` 改为打开 `PlayerPage` 覆盖层，退出时精准保存观看进度到 `LocalLibraryStore`。
- **验收标准**：从片库/榜单/详情点击任意一集直接进入独立播放页，可切集、切倍速、切清晰度、进退真全屏，退出后追剧进度正确刷新。

### 阶段 2（P0-B）：热门评论与官方弹幕
- **Rust 端 (`src-tauri/src/core_bridge.rs`)**：
  - 新增 `/api/comments?seriesId=...&vid=...&page=...`
  - 新增 `/api/danmaku?vid=...`
  - 直接复用 `src-tauri/src/hongguo/` 下既有评论/弹幕拉取与解析服务，不重复造轮子。
- **Flutter 端**：
  - 在 `desktop-flutter/lib/core_client.dart` 新增 `fetchComments`、`fetchDanmaku`。
  - 新增 `desktop-flutter/lib/widgets/danmaku_layer.dart`：基于 `CustomPainter` / `Ticker` 实现 120Hz 弹幕轨道渲染（比 DOM/Canvas 更省 CPU）。
  - 新增 `desktop-flutter/lib/widgets/comments_drawer.dart`：接入 `PlayerPage` 与 `FeedPage` 右侧栏。
- **验收标准**：播放时弹幕开关实时生效且无掉帧；点击评论入口展示真实公开热评，空数据/失败态有明确提示。

### 阶段 3（P0-C）：账号扫码登录、云端同步与消息
- **Rust 端 (`src-tauri/src/core_bridge.rs`)**：
  - 桥接 `src-tauri/src/commands/account.rs` 核心能力：
    - `GET /api/account/status`（登录态、设备与上次同步时间）
    - `POST /api/account/qr/start`、`GET /api/account/qr/poll`（扫码登录状态机）
    - `POST /api/account/sync`（云端观看记录与收藏双向同步）
    - `POST /api/account/logout`
    - `GET /api/account/messages`、`GET /api/account/creator?id=...`
- **Flutter 端**：
  - 升级 `desktop-flutter/lib/pages/account_page.dart`：接入真实二维码弹窗、轮询状态、立即同步、切换/退出账号、消息列表与创作者查询。
  - 将 `LocalLibraryStore` 扩展为「本机缓存 + 云端同步合并」。
- **验收标准**：扫码登录成功后重启客户端登录态保留；云端收藏与观看记录能正确合入 `追剧` 页。

### 阶段 4（P0-D）：详情页多季切换与系列作品
- **Rust 端 (`src-tauri/src/core_bridge.rs`)**：
  - 新增 `/api/series/detail?seriesId=...`，返回完整季列表（`seasons`）与同源/系列作品（`related`）。
- **Flutter 端**：
  - 升级 `desktop-flutter/lib/pages/detail_page.dart`：补齐季切换胶囊、当前集高亮、分集列表/网格视图切换、同源系列海报行。
- **验收标准**：多季短剧可平滑切季并重新加载对应分集，点击系列作品可直接跳转详情。

### 阶段 5（P1）：片库多维筛选、三榜拆分、追剧 4 分页与下载队列
- **Rust 端**：
  - 扩展 `/api/browse` 支持 `board`（`hot` / `new` / `rec`）、`contentType`（`all` / `live` / `comic` / `ai`）、`genre`、`status`、`sort`。
  - 新增 `/api/calendar`（预约/新剧日历数据源拆分，避免与新剧页重复）。
  - 桥接下载任务队列（复用 `src-tauri/src/commands/ffmpeg.rs` 与下载逻辑）：`/api/download/list`、`/api/download/enqueue`、`/api/download/cancel`。
- **Flutter 端**：
  - `library_page.dart`：补齐 `AI剧`、题材标签条、多维筛选弹层、随机抽剧入口。
  - `rankings_page.dart`：三榜各自请求独立参数。
  - `follow_page.dart`：还原 `继续观看 / 观看历史 / 收藏 / 预约` 4 分页与批量管理。
  - 新增 `downloads_page.dart`（或在设置/追剧下挂入口）展示真实下载进度。

### 阶段 6（P2）：设置持久化与桌面进阶能力
- **Rust 端**：
  - 暴露 `prefs.rs` 读写接口（`/api/prefs` GET/PUT），统一与原版 Tauri 共享配置（缩放、默认清晰度、海报密度、代理地址、老板键、更新检查、公告通知）。
- **Flutter 端**：
  - 升级 `desktop-flutter/lib/pages/settings_page.dart`：接入真实持久化，并按原版补齐 `搜索与追剧`、`网络与代理`、`已修改` 分类；接入全局快捷键与隐身小窗控制。

---

## 三、构建与环境约定（防踩坑）

1. **磁盘约束**：`C:` 空间紧张，所有 Flutter / Pub / Temp 缓存必须指向 `F:`：
   ```powershell
   $env:TEMP='F:\qa-tools\tmp'
   $env:TMP='F:\qa-tools\tmp'
   $env:PUB_CACHE='F:\flutter-cache\pub'
   $env:FLUTTER_ROOT='F:\flutter'
   ```
2. **中文路径规避**：Flutter Windows 构建必须从 ASCII Junction **`F:\hg-flutter-dev`** 执行（避免 MSBuild `gen_snapshot` 中文路径乱码）：
   ```powershell
   Set-Location 'F:\hg-flutter-dev'
   & 'F:\flutter\bin\flutter.bat' build windows --release
   ```
3. **Rust 核心重编**：修改 `src-tauri/src/core_bridge.rs` 后需先确认无运行中的旧 `hongguo-drama.exe`，再执行 `cargo build --release`。
4. **安全与边界**：严禁在日志、文档或提交记录中写入登录凭据或带签名的媒体 URL；全流程测试保持静音。
5. **建议执行节奏**：每个阶段单独完成「后端接口 → Flutter 接线 → 冒烟校验 → 构建验收 → 用户确认」，避免一次性大改导致回归难以定位。
