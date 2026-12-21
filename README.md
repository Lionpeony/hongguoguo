<p align="center">
  <img src="build/icon.png" alt="红果短剧图标" width="112" height="112">
</p>

<h1 align="center">红果短剧</h1>

<p align="center"><strong>暖黑 × 金色的桌面短剧放映厅</strong><br>
基于 <strong>Tauri 2（纯 Rust 宿主）+ React 18 + Vite 5 + Tailwind CSS 3</strong> 打造的桌面短剧播放器，发现、追剧、连播、下载与投屏一站完成。</p>

<p align="center">
  <img alt="版本 v1.0.0" src="https://img.shields.io/badge/version-1.0.0-E7C365?style=flat-square">
  <img alt="Tauri 2 + Rust" src="https://img.shields.io/badge/Tauri_2-Rust-1A1814?style=flat-square">
  <img alt="React 18 + Vite 5" src="https://img.shields.io/badge/React_18-Vite_5-149ECA?style=flat-square">
  <img alt="Node.js >= 22.12" src="https://img.shields.io/badge/Node.js-%3E%3D22.12-555555?style=flat-square">
  <img alt="平台 Windows x64" src="https://img.shields.io/badge/platform-Windows_x64-55746b?style=flat-square">
  <a href="LICENSE"><img alt="GPL-3.0 许可证" src="https://img.shields.io/badge/license-GPL--3.0-555555?style=flat-square"></a>
</p>

<p align="center">
  <a href="#为什么是它"><strong>定位</strong></a> ·
  <a href="#核心特性">核心特性</a> ·
  <a href="#架构">架构</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#构建与测试">构建与测试</a> ·
  <a href="#项目结构">项目结构</a> ·
  <a href="#许可与致谢">许可与致谢</a>
</p>

---

## 为什么是它

- **一个窗口看完一整部剧**：官方推荐流刷剧、发现片库找剧、四类热播榜、追剧与观看历史、账号同步，全部收在一个桌面窗口里，不用在网页和 App 之间来回切。
- **放映厅级的界面语言**：全站统一的「暖黑 × 金色」影院色板（画布 `#0B0906`、纸白 `#F7F3EA`、主金 `#E7C365`），页名衬线体、发丝边面板、金色只留给主操作与当前项；左栏导航在推荐流、播放器与所有工作站页保持同一几何与入口顺序。
- **1280 设计画布等比缩放**：宿主按「窗口逻辑宽 ÷ 1280 × 用户缩放」设置 WebView zoom，版式不随窗口重排；界面比例在所有分辨率下稳定一致。
- **纯 Rust 桌面宿主**：没有 Node sidecar、没有 Python 宿主。取源、签名、CENC 流式解密、下载队列、合并转码、投屏与账号客户端全部是 Rust 命令，安装包轻、内存占用低、启动快。
- **干净的产品边界**：不包含任何会员、付费解锁、订阅或广告逻辑；不连接上游发行源；凭据仅保存在本机并经 Windows DPAPI 加密。

---

## 核心特性

### 发现与刷剧
- **官方推荐流**：关注 / 漫剧 / 真人剧 / 推荐 / 猜你喜欢分栏，滚轮与方向键切集、真实点赞 / 评论 / 收藏计数、Canvas 弹幕、热门评论入口、全屏静止自动隐藏控件。
- **发现片库与榜单**：分类目录、题材筛选与分页；综合、AI、漫剧、真人四类实时热播榜。
- **新剧日历**：近期上新与来源线路切换，随机 / 刷新直达。
- **多来源搜索**：红果、西饭、河马三来源聚合浮层，支持搜索历史、来源筛选与多季同 IP 聚合。
- **独立剧集详情**：50 集分页网格 / 列表与快速跳集、多季关联、相关推荐、追剧关注与本机收藏。

### 剧场播放
- **本地优先、在线流式**：DASH 直连、CENC-AES-CTR 加密流式解密（Rust 回环媒体代理，无需整段下载），以及整段下载解密缓存回退。
- **连播与预缓存**：当前集预加载、后续集预缓存、断点续播、自动连播、自动跳片尾。
- **完整播控**：0.25×–4× 倍速（16 档）、画面比例、清晰度切换、外部字幕（SRT / WebVTT）、画中画、小窗与隐身小窗。
- **画质与音频**：兼容转码（H.264 / 可选 GPU 快速编码）、`@libmedia/avplayer` Wasm 软解兜底、Anime4K / 锐化画质增强、Web Audio 响度均衡（AGC + 软拐点限幅）。
- **媒体诊断浮层**：实时查看分辨率、编码、硬解 / 软解模式、片源通道、缓冲时长、帧率与响度衰减。
- **弹幕与评论**：Canvas 弹幕引擎自动避让标题栏、右侧栏与进度条；右侧挤压栏集成选集与评论。

### 下载、导出与投屏
- **批量下载**：1–10 并发队列、自动 / 1080P / 720P 清晰度、范围选集（如 `1-30,35`）、断点续传与自动重试、任务持久化。
- **合并与导出**：智能快速合并或兼容 H.264 合并导出 MP4；弹幕 / 评论 / 剧评后台文字导出（同目录原子写入）。
- **投屏与整理**：DLNA 局域网电视投屏；NAS 目录整理导出；看完自动删除。

### 账号与同步
- 红果账号扫码 / 验证码登录，云端收藏与观看历史同步，多设备管理与同步范围偏好；账号客户端为纯 Rust 实现，凭据以 Windows DPAPI 加密落盘。

### 桌面体验
- 无边框窗口、横竖屏布局、窗口置顶、系统画中画、老板键 / 隐身模式与鼠标穿透、托盘常驻。
- 全部快捷键与调速步长可在「设置」中自定义并检查冲突。
- 中文（简体 / 繁體）与 English 三语界面（994 条文案，缺失 0）。

### 技术与安全
- **纯 Rust Tauri 2 宿主**：213 个桥接方法（182 invoke / 30 event / 1 send）由 IPC 契约单源生成 `bridge.js`，映射到 189 个 `#[tauri::command]`；CSP 收紧、capabilities 仅授予主窗口 `core:default`。
- **动态取源策略包**：只接受 Ed25519 签名 JSON，不执行远程脚本；支持主备密钥、镜像回退、用户排序、手动检查与回滚。
- **隐私**：日志脱敏、凭据不硬编码、不连接上游更新与公告源；应用更新源接入自有发布仓库后按 6 小时间隔检查。

---

## 架构

```mermaid
flowchart LR
  UI["React 18 渲染层<br/>dist-react"] -->|"window.electronAPI.*"| Bridge["bridge.js<br/>IPC 契约单源生成 · 213 方法"]
  Bridge -->|"invoke('hg_native_*') / event.listen"| Host["Tauri 2 纯 Rust 宿主<br/>src-tauri/src/main.rs"]
  Host --> Core["commands/core · runtime · hotkeys<br/>窗口 · 托盘 · 全局快捷键"]
  Host --> Media["commands/media · media_proxy · mp4_decrypt<br/>回环代理 · CENC 流式解密"]
  Host --> Hongguo["hongguo/*<br/>目录 · 搜索 · 推荐流 · 详情 · 弹幕 · 播放解析 · 账号"]
  Host --> Downloads["downloads · text_export · commands/status<br/>下载队列 · 合并转码 · NAS · 文字导出"]
  Host --> Prefs["commands/prefs · store · source_pack · announcements · dpapi<br/>偏好 · 签名策略包 · DPAPI"]
```

**取源优先级**：`openhongguo → SDK → App 动态策略 → 官网公开`，任一路不可用时自动回退。

**媒体链路**：`commands/hongguo.rs` 解析播放模型后按片源优先级尝试直连、CENC 加密流式解密（`MediaTarget::EncryptedRemote`）或整段下载解密缓存（`online-cache`）；本地与远端媒体统一经由 `media_proxy.rs`（`127.0.0.1:0` + 会话 token）提供给 `<video>`。

---

## 功能概览

| 模块 | 主要能力 |
|---|---|
| **推荐流与榜单** | 官方推荐流分栏刷剧（点赞 / 收藏 / 评论 / 弹幕 / 清晰度 / 倍速 / 画面比例 / 不感兴趣）；四类实时热播榜 |
| **发现与详情** | 三来源搜索与聚合浮层；分类目录、题材筛选、分享链接与剧集 ID 解析；独立剧集详情与多季关联 |
| **剧场播放** | 本地优先与在线流式播放、断点续播、自动连播、后续集预缓存、16 档倍速、媒体诊断浮层 |
| **画质与音频** | 兼容转码、Wasm 软解兜底、Anime4K / 锐化增强、Web Audio 响度均衡 |
| **窗口与交互** | 横竖屏布局、窗口置顶、系统画中画、小窗 / 隐身小窗、自定义快捷键 |
| **下载与导出** | 1–10 并发批量下载、范围选集、快速合并 / 兼容 H.264 合并导出 MP4、文字导出 |
| **剧库与账号** | 追剧与历史、收藏与上新、看完自动删、DLNA 投屏、NAS 整理导出、扫码 / 验证码登录与云端同步 |

### 播放快捷键（默认）

| 按键 | 功能 |
|---|---|
| `空格` | 播放 / 暂停 |
| `←` / `→` | 后退 / 前进 5 秒 |
| `↑` / `↓` | 上一集 / 下一集 |
| `A` | 开启 / 关闭自动连播 |
| `S` / `D` | 按步长降低 / 提高倍速（默认 0.25×） |
| `F` | 切换全屏 |
| `Esc` | 退出全屏 / 关闭当前浮层或弹窗 |

---

## 界面预览

| 剧场播放页 | 推荐视频流 |
| :---: | :---: |
| ![剧场播放页](build/player-final.png) | ![推荐视频流](build/feed-final.png) |

---

## 快速开始

### 环境要求

| 依赖 | 版本 / 说明 |
|---|---|
| **Node.js** | `22.12` 或更新版本（含 npm） |
| **Rust** | 稳定版工具链（`cargo`） |
| **WebView2** | Windows 10 / 11 自带或可单独安装 |
| **ffmpeg / ffprobe** | 可选；合并转码与状态探测时从系统 `PATH` 读取 |

### 启动开发模式

```sh
cd hongguo-drama-二创
npm install
npm run tauri:dev
```

Windows 用户也可直接双击根目录的 [开发模式.bat](开发模式.bat)，自动检测 Node.js、安装依赖并启动 Vite + Tauri 开发窗口。

> [!TIP]
> 仅调试界面时可运行 `npm run dev:react` 启动 Vite 开发服务（浏览器预览，无 Rust 宿主能力）。`npm run build:react` 会先执行 `prebuild:react`（`check:ipc` + `setup:software`），从 `raw.githubusercontent.com` 拉取并校验 `@libmedia/avplayer` Wasm 软解资源到 `public/software`。离线环境本地已有缓存时可设置 `SKIP_SOFTWARE_SETUP=1`。

---

## 构建与测试

### 常用检查

```sh
npm test                    # 单元测试 + 前端行为检查 + 全部脚本检查
npm run lint                # 代码规范检查 + IPC 契约检查
npm run check:i18n          # 三语文案完整性检查
npm run test:source-pack    # 动态取源策略包签名与结构检查
npm run tauri:check         # cargo check 检查 Rust 宿主
```

### 桌面端构建命令

| 用途 | 命令 | 说明 |
|---|---|---|
| **开发宿主** | `npm run tauri:dev` | 启动 Vite 开发服务与 Tauri 窗口 |
| **前端构建** | `npm run build:react` | 仅构建 React 前端到 `dist-react/`（自动先跑 `prebuild:react`） |
| **发行构建** | `npm run tauri:build` | 构建前端与 Rust 宿主，Windows 生成 NSIS 安装包（`src-tauri/target/release/`） |
| **宿主检查** | `npm run tauri:check` | `cargo check` 检查 Rust 宿主 |
| **重新生成桥接** | `npm run gen:tauri-bridge` | 修改 `src/native/ipc-contract.js` 后重新生成 `src-tauri/bridge/bridge.js` |

> [!NOTE]
> Tauri 2 配置位于 [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json)（`productName`「红果短剧」、NSIS `currentUser` 安装、CSP 收紧）。当前发行目标为 **Windows x64**；macOS 与 Linux 的原生宿主适配仍在推进中。

---

## 项目结构

```text
hongguo-drama-二创/
├── index.html                  # 渲染层入口
├── DESIGN.md / AGENTS.md       # 设计系统与工程规范
├── src-tauri/                  # Tauri 2 纯 Rust 宿主
│   ├── src/
│   │   ├── main.rs             # 入口：注册 189 个命令、托管状态、创建主窗口
│   │   ├── runtime.rs          # 托盘、隐身模式、关闭/退出、开机任务、窗口缩放
│   │   ├── media_proxy.rs      # 回环媒体代理与 CENC 流式区间解密
│   │   ├── downloads.rs        # 下载引擎：持久化、并发、续传、解密
│   │   ├── source_pack.rs      # Ed25519 签名策略包
│   │   ├── commands/           # core · media · hongguo · library · prefs · status · account · ffmpeg · announcements
│   │   └── hongguo/            # 取源、签名、目录、搜索、推荐流、详情、弹幕、解密、播放解析、账号客户端
│   ├── bridge/bridge.js        # 由 IPC 契约生成的 window.electronAPI 注入脚本
│   └── tauri.conf.json         # 窗口、资源与 NSIS 打包配置
├── src/
│   ├── App.jsx                 # 应用壳层、页面懒加载与悬停预热
│   ├── components/             # 页面与组件（推荐流、片库、榜单、播放、下载、账号、设置、对话层…）
│   ├── lib/                    # 日志脱敏、偏好、遥测、下载重试策略
│   ├── native/                 # IPC 契约、source-pack 校验、许可文本
│   ├── i18n/                   # zh-CN / zh-TW / en 三语文案
│   └── ...                     # 主题、快捷键、本地剧库、播放策略、画质增强
├── source-packs/               # 动态取源策略包（签名 JSON）
├── announcements/              # 公告配置
├── scripts/                    # 桥接生成、契约/规范检查、软解资源准备
├── build/                      # 图标、界面截图与许可文本
└── docs/                       # 架构、设计统一、Tauri 2 迁移与历史发行记录
```

---

## 许可与致谢

本软件以 **[GNU General Public License v3.0](LICENSE)** 开源，保留上游修改与来源声明（详见 [NOTICE](NOTICE)、[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 与 [src/native/licenses/NOTICE.txt](src/native/licenses/NOTICE.txt)）。

感谢以下开源项目与贡献者提供的早期基础与参考：

- **[jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama)**：早期核心架构与功能灵感来源，历史贡献者记录见 [CONTRIBUTORS.md](CONTRIBUTORS.md)。
- **[zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader)** 与 **[327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)**：早期桌面端项目。
- **[woshishiq1/drpys](https://github.com/woshishiq1/drpys)**、**[N3urda/hongguoTV](https://github.com/N3urda/hongguoTV)** 与 **[Hululu007/drpy-node](https://github.com/Hululu007/drpy-node)**：片源算法与接口参考。

### 使用边界

开源许可仅适用于软件代码本身，不授予任何剧集内容的再分发权。本软件不包含任何剧集媒体文件，作品版权归原平台及创作者所有。请仅处理你有权访问、下载或备份的内容，遵守平台服务条款及相关法律法规；平台接口可能随时调整，不保证所有片源长期可用。

### 问题反馈

请通过本项目的 Issue 区反馈问题。提交截图与日志前，请先移除个人账号、Cookie、代理凭据与本地路径信息。
