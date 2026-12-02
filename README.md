<p align="center">
  <img src="build/icon.png" alt="红果短剧桌面版图标" width="112" height="112">
</p>

<h1 align="center">红果短剧 · 桌面端（二创版）</h1>

<p align="center">基于 <strong>Electron + React + Vite</strong> 的短剧发现、推荐流、影院播放、批量下载与合并导出桌面应用。</p>

<p align="center">
  <img alt="当前基线版本 8.5.0" src="https://img.shields.io/badge/version-8.5.0-E11D48?style=flat-square">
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
> 本仓库（[Lionpeony/hongguoguo](https://github.com/Lionpeony/hongguoguo)）基于 [jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama) v8.5 源码进行二次创作与持续重构，遵循 **GPL-3.0** 协议开源。

---

## 二创特性

在继承上游 8.5 四路取源链路（`openhongguo → 签名 App → 官网 → 旧 preload`）、多来源搜索与本地下载合并能力的基础上，本项目重点完成了以下界面与交互重构：

- **Editorial Cinema 视觉体系**：采用玫瑰红主强调色（浅色 Porcelain Daylight `#F7F7F9` / `#E11D48` 与深色 Obsidian Cinema `#0A0A0B` / `#F43F5E`），支持浅色、深色与跟随系统，完整设计规范见 [DESIGN.md](DESIGN.md)。
- **44px 无边框集成标题栏与全局搜索浮层**：顶部唯一全局搜索框支持在任意页面输入剧名、粘贴分享链接或输入剧集 ID，以毛玻璃居中浮层展示搜索与选集结果，按 `Esc` 即可关闭。
- **左侧分组导航**：
  - **发现**：`发现短剧`、`热播刻度`、`推荐流`
  - **我的**：`我的剧库`、`观看记录`、`收藏与上新`、`下载管理`、`红果账号`
  - **设置**：应用偏好、下载、网络代理与快捷键配置
- **发现短剧（Bento 橱窗 + 7 列片库）**：置顶 `AI剧 · 漫剧 · 真人剧` 分段切换与可折叠题材芯片，配合 3:4 原比例主卡与「本页热选」列表，支持列表卡片直达播放。
- **热播刻度（Editorial Rankings）**：整合综合、AI、漫剧、真人四类实时热播榜，单列排版呈现排名、热度、点赞、收藏、评分与剧情简介，点击整行直接播放或选集。
- **推荐流（RecommendFeed）**：沉浸式全屏推荐流，支持「关注 / 漫剧 / 真人剧 / 推荐 / 猜你喜欢」切换、滚轮与方向键切集、真实点赞/评论/收藏计数、评论区与时间轴弹幕阅读，以及「在剧库看全集」跳转。
- **影院播放页重构（Player）**：满窗影院舞台，当前集预加载与悬停分集提前准备，重做片源加载动画；顶部与控制栏随鼠标移入/移出自动显隐，弹幕自动避让边栏与控制条；投屏/下载等扩展工具收进右侧深色抽屉，并支持非阻塞停靠式评论抽屉。
- **红果账号与云端书架**：内置账号宿主桥，支持扫码 / 验证码登录，读取并搜索 App 端观看记录与官方云端收藏夹；支持公开 PC 评论分页读取（单集评论不可用时自动回退整剧剧评）。

---

## 功能概览

| 模块 | 主要能力 |
|---|---|
| **发现与找剧** | 红果、西饭、河马三来源搜索；分类目录、题材筛选、摇一摇/换一批；分享链接与剧集 ID 解析 |
| **推荐流与榜单** | 推荐流分栏刷剧（含不感兴趣过滤、画面比例/清晰度/倍速调节）；四类实时热播排行榜 |
| **影院播放** | 本地优先与在线流式播放、断点续播、自动连播、后续 2 集预缓存、0.25×–4× 倍速（16 档） |
| **画质与窗口** | 兼容转码（H.264 / 可选 GPU 快速编码）、Anime4K / 锐化画质增强、横竖屏布局、置顶、系统画中画与小窗模式 |
| **下载与导出** | 1–10 并发批量下载、自动/1080P/720P 清晰度选择、范围选集（如 `1-30,35`）、智能快速合并与兼容 H.264 合并导出 MP4 |
| **剧库与投屏** | 本机剧库管理、观看记录、新集/疑似续作提醒、看完自动删、DLNA 局域网电视投屏、NAS 整理导出 |
| **评论与账号** | 公开剧评与时间轴弹幕（支持屏蔽词与显示密度调节）；红果账号扫码/验证码登录与云端收藏/历史同步 |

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

| 影院播放页 | 推荐视频流 |
| :---: | :---: |
| ![影院播放页](build/player-final.png) | ![推荐视频流](build/feed-final.png) |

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
> `npm run dev` 会先执行 `predev`（即 `npm run setup:software`）准备软件播放组件，随后并行启动 Vite 前端开发服务与 Electron 主进程。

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
├── main.js                 # Electron 主进程（窗口管理、IPC、下载调度、媒体与代理）
├── preload.js              # Electron Preload 安全桥接
├── index.html              # 渲染进程入口 HTML
├── DESIGN.md               # Editorial Cinema Desktop 设计系统规范
├── src/
│   ├── App.jsx             # 应用壳层、侧边栏分组导航、全局搜索与页面路由
│   ├── components/         # React 页面与组件（Browse/Rankings/RecommendFeed/Player/DownloadManager 等）
│   │   ├── feed/           # 推荐流账号、评论与数据模型
│   │   └── __tests__/      # 前端行为与模型单元测试
│   ├── native/             # 原生取源、目录、公开详情、PC 评论与账号宿主桥接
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

- **[jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama)**：本项目二创的直接基线（v8.5），完整历史贡献者见 [CONTRIBUTORS.md](CONTRIBUTORS.md)。
- **[zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader)** 与 **[327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)**：早期桌面端上游项目。
- **[woshishiq1/drpys](https://github.com/woshishiq1/drpys)**、**[N3urda/hongguoTV](https://github.com/N3urda/hongguoTV)** 与 **[Hululu007/drpy-node](https://github.com/Hululu007/drpy-node)**：片源算法与接口参考。
- **Android 手机 APK / Android TV 版**：如需移动或电视端，可前往独立维护的 [N3urda/hongguoTV](https://github.com/N3urda/hongguoTV)。

### 使用边界

开源许可仅适用于软件代码本身，不授予任何剧集内容的再分发权。本软件不包含任何剧集媒体文件，作品版权归原平台及创作者所有。请仅处理你有权访问、下载或备份的内容，遵守平台服务条款及相关法律法规；平台接口可能随时调整，不保证所有片源长期可用。

如遇到问题或有改进建议，欢迎前往 [Issues](https://github.com/Lionpeony/hongguoguo/issues) 反馈（提交截图与日志前请移除个人账号、Cookie、代理凭据与本地路径信息）。
