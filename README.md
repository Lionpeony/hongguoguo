<p align="center">
  <img src="build/icon.png" alt="红果短剧桌面版图标" width="112" height="112">
</p>

<h1 align="center">红果短剧 · STUDIO（桌面端二创版）</h1>

<p align="center">基于 <strong>Electron + React + Vite + Tailwind CSS</strong> 的短剧推荐流、发现片库、剧场播放、批量下载与合并导出桌面应用。</p>

<p align="center">
  <img alt="Electron + React" src="https://img.shields.io/badge/Electron-44-E50914?style=flat-square">
  <img alt="Node.js >= 22.12" src="https://img.shields.io/badge/Node.js-%3E%3D22.12-555555?style=flat-square">
  <img alt="支持平台 Windows / macOS / Linux" src="https://img.shields.io/badge/platforms-Windows_x64_%C2%B7_macOS_arm64%2Fx64_%C2%B7_Linux_x64-55746b?style=flat-square">
  <a href="LICENSE"><img alt="GPL-3.0 许可证" src="https://img.shields.io/badge/license-GPL--3.0-555555?style=flat-square"></a>
</p>

<p align="center">
  <a href="#二创特性"><strong>二创特性</strong></a> ·
  <a href="#功能概览">功能概览</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#快速开始与开发">快速开始</a> ·
  <a href="#打包构建与测试">打包构建</a> ·
  <a href="#项目结构">项目结构</a> ·
  <a href="#上游致谢与许可">上游与许可</a>
</p>

> [!NOTE]
> 本项目（[Lionpeony/hongguoguo](https://github.com/Lionpeony/hongguoguo)）为独立演进与持续重构的二创版本，采用独立版本号体系，遵循 **GPL-3.0** 协议开源。
>
> **项目定位**：本项目为开源桌面短剧播放器，**不包含任何会员、付费解锁、订阅或广告变现逻辑**。对于第三方来源中标注未开放的集数，仅作状态展示并提示前往对应官方平台观看。

---

## 二创特性

在四路取源链路（`openhongguo → 签名 App → 官网 → 旧 preload`）、多来源搜索与本地下载合并能力的基础上，本项目完成了以下架构与界面重构：

- **「红果 · STUDIO」视觉与桌面壳层**：
  - 全界面支持深炭黑与暖黑「放映厅」影院色板演进（设计规范见 [.stitch/DESIGN.md](.stitch/DESIGN.md)、[DESIGN.md](DESIGN.md) 与 [docs/desktop-product-interaction.md](docs/desktop-product-interaction.md)），内置 Tailwind CSS 与 Material Symbols 图标体系。
  - 集成无边框顶栏（`DiscoverTopBar`）与全局搜索浮层（`DiscoverSearchSheet`），支持搜索历史、三来源筛选、多季与同 IP 聚合切换；停用上游自动更新弹窗打扰。
- **悬浮胶囊导航与悬停预热**：
  - **发现**：`推荐流`（默认首页）、`剧集详情`、`发现片库`、`热播刻度`
  - **我的**：`追剧与历史`、`收藏与上新`、`剧场播放`、`账号中心`
  - **设置**：应用偏好、下载、网络代理与快捷键配置
  - 鼠标悬停导航项时自动预热目标页主数据，切换页面即点即开。
- **官方推荐流（`RecommendFeed`）**：接入官方推荐接口（`hongguo-recommend.js`）并支持多来源切换，提供「关注 / 漫剧 / 真人剧 / 推荐 / 猜你喜欢」分栏、滚轮/方向键切集、真实点赞/评论/收藏计数、Canvas 弹幕与评论抽屉，全屏静止自动隐藏且鼠标离开窗口自动收起控件。
- **独立剧集详情页（`SeriesDetail`）**：50 集分页网格/列表与快速跳集、多季关联（`useSeriesSeasons`）、关联推荐（`hongguo-related.js`）、追剧关注与本机收藏，一键直达剧场播放。
- **发现片库与热播刻度（`Browse` & `Rankings`）**：1:1 还原发现片库壳层与「全部」分类弹窗；热播刻度整合综合、AI、漫剧、真人四类实时热播榜，支持列表卡片直达播放。
- **剧场播放页（`Player`）增强**：
  - **当前集预加载与悬停分集准备**，配合重做的片源加载动画与无边框渐变沉浸舞台。
  - **媒体诊断悬浮层（`PlayerStatsOverlay`）**：实时查看分辨率、编码格式、硬解/Wasm 软解模式、当前片源通道、超前缓冲时长、帧率与响度衰减。
  - **Web Audio 响度均衡（`useAudioLoudness`）**：基于 AGC + 软拐点限幅统一不同短剧音量基准，压制突发爆音、提升低声对白。
  - **Canvas 弹幕引擎（`danmakuCanvas.js`）**：统一推荐流与剧场播放页的弹幕开关、密度与设置弹层，自动避让标题栏、右侧栏与底部进度条。
- **主进程模块化（`src/main/`）**：将原单文件主进程按 `context.js`、`ipc.js` 与 `modules/` 拆分，提升可维护性。

---

## 功能概览

| 模块 | 主要能力 |
|---|---|
| **推荐流与榜单** | 官方推荐流分栏刷剧（点赞/收藏/评论/弹幕/清晰度/倍速/画面比例/不感兴趣）；四类实时热播排行榜 |
| **发现与详情** | 红果、西饭、河马三来源搜索与聚合浮层；分类目录、题材筛选、分享链接与剧集 ID 解析；独立剧集详情与多季关联 |
| **剧场播放** | 本地优先与在线流式播放、断点续播、自动连播、后续 2 集预缓存、0.25×–4× 倍速（16 档）、媒体诊断悬浮层 |
| **画质与音频** | 兼容转码（H.264 / 可选 GPU 快速编码）、`@libmedia/avplayer` Wasm 软解兜底、Anime4K / 锐化画质增强、Web Audio 响度均衡 |
| **窗口与交互** | 横竖屏布局、窗口置顶、系统画中画、小窗模式、无边框渐变舞台、自定义快捷键 |
| **下载与导出** | 1–10 并发批量下载、自动/1080P/720P 清晰度选择、范围选集（如 `1-30,35`）、智能快速合并与兼容 H.264 合并导出 MP4 |
| **剧库、投屏与账号** | 追剧与历史、收藏与上新、看完自动删、DLNA 局域网电视投屏、NAS 整理导出；红果账号扫码/验证码登录与云端收藏/历史同步 |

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

所有快捷键及调速步长均可在「设置」中自定义并检查冲突。

---

## 界面预览

| 剧场播放页 | 推荐视频流 |
| :---: | :---: |
| ![剧场播放页](build/player-final.png) | ![推荐视频流](build/feed-final.png) |

---

## 快速开始与开发

### 环境要求

- **Node.js**：`22.12` 或更新版本
- **npm**：随 Node.js 安装
- **可选（SDK 播放/账号宿主与本地媒体工具）**：Windows 可按需构建或准备 `build/sdk-playback/` 与 `build/ffmpeg/`；macOS 构建需 Apple Command Line Tools、`pkg-config`、`make`、`git`、`curl`

### 启动开发模式

```sh
git clone https://github.com/Lionpeony/hongguoguo.git
cd hongguoguo
npm install
npm run dev
```

Windows 用户也可直接双击根目录的 [开发模式.bat](开发模式.bat)（会自动检测 Node.js、安装依赖并启动 Vite + Electron 开发窗口）。

> [!TIP]
> `npm run dev` 会先执行 `predev`（即 `check:ipc` 与 `setup:software`）从 `raw.githubusercontent.com` 拉取并校验 `@libmedia/avplayer` Wasm 软件解码资源，随后并行启动 Vite 前端开发服务与 Electron 主进程。若本地已有 `public/software` 缓存且处于离线环境，可设置环境变量 `SKIP_SOFTWARE_SETUP=1`。

> [!IMPORTANT]
> 干净源码仓库默认不包含 `build/ffmpeg/`（约 167 MB）与 `build/sdk-playback/` 预编译二进制。纯源码开发模式可直接运行；若需执行 `npm run build` / `build:mac` / `build:linux` 打出完整安装包，请先按下方指引准备对应平台的 FFmpeg 与 SDK 宿主产物。

---

## 打包构建与测试

### 常用测试与代码检查

```sh
# 运行测试套件
npm test

# 运行代码规范与静态检查
npm run lint

# 检查源码包与许可清单
npm run test:source-pack
```

### 桌面端构建命令

| 平台 | 命令 | 说明 |
|---|---|---|
| **Windows x64** | `npm run build` | 构建 React 前端并生成 NSIS 安装包（`dist/`） |
| **Windows 便携版** | `npm run build:portable` / `npm run build:zip` | 生成单文件便携 EXE 或免安装 ZIP |
| **macOS** | `npm run build:mac` | 准备 macOS FFmpeg（arm64 + x64）并生成 DMG 与 ZIP |
| **Linux x64** | `npm run build:linux` | 检查 Linux 媒体依赖并生成 AppImage |

> [!NOTE]
> 如需构建配套的 SDK 播放宿主：Windows 可运行 `npm run setup:sdk:win`，macOS 可参考 `scripts/build-sdk-playback-mac.sh`。完整多平台发行与 FFmpeg 对应源码说明见 [docs/RELEASING.md](docs/RELEASING.md)。

---

## 项目结构

```text
hongguo-drama-二创/
├── main.js                 # Electron 主进程入口
├── preload.js              # Electron Preload 安全桥接
├── index.html              # 渲染进程入口 HTML
├── DESIGN.md               # 设计系统参考文档
├── src/
│   ├── App.jsx             # 应用壳层、页面懒加载路由与悬停预热
│   ├── main/               # 主进程拆分模块（context.js / ipc.js / modules/）
│   ├── components/         # React 页面与组件
│   │   ├── discover/       # STUDIO 悬浮胶囊侧栏、集成顶栏与筛选浮层
│   │   ├── studio/         # STUDIO 通用 UI 组件与样式
│   │   ├── feed/           # 推荐流账号、评论与数据模型
│   │   └── __tests__/      # 前端行为与模型单元测试
│   ├── native/             # 原生取源、官方推荐流、关联推荐、PC 评论与账号宿主桥接
│   ├── i18n/               # 多语言支持
│   └── ...                 # 主题、快捷键、本地剧库、画质增强等模块
├── server/                 # 本地/NAS 服务与相关测试
├── scripts/                # 开发启动、构建、FFmpeg/SDK 准备与自动化检查脚本
├── build/                  # 图标、FFmpeg 配置、SDK 产物与构建资源
└── docs/                   # 发行记录与架构说明
```

---

## 上游致谢与许可

本项目遵循 **[GNU General Public License v3.0](LICENSE)** 开源，并保留上游修改与来源声明（详见 [NOTICE](NOTICE)、[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 与 [src/native/licenses/NOTICE.txt](src/native/licenses/NOTICE.txt)）。

感谢以下上游项目与贡献者提供的坚实基础：

- **[jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama)**：早期核心架构与功能灵感来源，历史贡献者记录见 [CONTRIBUTORS.md](CONTRIBUTORS.md)。
- **[zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader)** 与 **[327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)**：早期桌面端上游项目。
- **[woshishiq1/drpys](https://github.com/woshishiq1/drpys)**、**[N3urda/hongguoTV](https://github.com/N3urda/hongguoTV)** 与 **[Hululu007/drpy-node](https://github.com/Hululu007/drpy-node)**：片源算法与接口参考。
- **Android 手机 APK / Android TV 版**：如需移动或电视端，可前往独立维护的 [N3urda/hongguoTV](https://github.com/N3urda/hongguoTV)。

### 使用边界

开源许可仅适用于软件代码本身，不授予任何剧集内容的再分发权。本软件不包含任何剧集媒体文件，作品版权归原平台及创作者所有。请仅处理你有权访问、下载或备份的内容，遵守平台服务条款及相关法律法规；平台接口可能随时调整，不保证所有片源长期可用。

如遇到问题或有改进建议，欢迎前往 [Issues](https://github.com/Lionpeony/hongguoguo/issues) 反馈（提交截图与日志前请移除个人账号、Cookie、代理凭据与本地路径信息）。
