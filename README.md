<p align="center">
  <img src="desktop-flutter/assets/app_icon.ico" alt="红果映图标" width="96" height="96">
</p>

<h1 align="center">红果映</h1>

<p align="center">
  简洁、流畅的 Windows 桌面端短剧播放器<br>
  基于 <strong>Flutter (Desktop Windows x64) + media_kit / libmpv</strong> 界面层与 <strong>Rust</strong> 本地核心服务构建
</p>

<p align="center">
  <img alt="Flutter Desktop" src="https://img.shields.io/badge/UI-Flutter_Desktop-02569B?style=flat-square">
  <img alt="libmpv" src="https://img.shields.io/badge/Player-media__kit_%2F_libmpv-2D2D34?style=flat-square">
  <img alt="Rust Core" src="https://img.shields.io/badge/Core-Rust-1A1814?style=flat-square">
  <img alt="平台 Windows x64" src="https://img.shields.io/badge/Platform-Windows_x64-55746b?style=flat-square">
  <a href="LICENSE"><img alt="GPL-3.0 许可证" src="https://img.shields.io/badge/License-GPL--3.0-555555?style=flat-square"></a>
</p>

<p align="center">
  <a href="#界面预览">界面预览</a> ·
  <a href="#主要功能">主要功能</a> ·
  <a href="#快捷键">快捷键</a> ·
  <a href="#架构简介">架构简介</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#项目结构">项目结构</a> ·
  <a href="#许可与致谢">许可与致谢</a>
</p>

---

## 界面预览

| 推荐流 | 沉浸播放页 |
| :---: | :---: |
| ![推荐流](docs/screenshots/feed.jpg) | ![沉浸播放页](docs/screenshots/player.jpg) |

| 漫游翻卡 | 片库 |
| :---: | :---: |
| ![漫游翻卡](docs/screenshots/roam.jpg) | ![片库](docs/screenshots/library.jpg) |

---

## 主要功能

### 发现与浏览
- **推荐流**：支持「推荐 / 真人剧 / 漫剧」切换，双槽 `libmpv` 预加载下一条，滚轮或方向键切剧；未锁剧时单条播完自动循环，开启锁剧连播后自动续播下一集并同步集号与进度。
- **漫游翻卡**：叠卡舞台支持鼠标拖拽、滚轮及方向键翻阅，支持分类筛选与「换一批」。
- **片库**：体裁与题材多维筛选、触底自动加载下一页、随机抽剧及海报视图密度切换。
- **榜单与新剧**：实时热播榜单（三强领奖台 + 列表），新剧页支持触底加载；已上线剧可一键追剧或快捷播放，待上线剧支持预约。
- **搜索**：顶栏统一搜索入口（`Ctrl+K`），支持持久化搜索历史、热门榜单推荐、结果分类筛选与触底翻页。

### 沉浸播放
- **原生播放引擎**：基于 `media_kit` / `libmpv`，支持 `auto-safe` 硬件解码与强制软解切换、自动续播与断点记忆；推荐流视频层去除了重暗遮罩，字幕与画面通透清晰。
- **整剧完结自动连播**：最后一集播完后零倒计时直跳下一部（优先级：`同系列下一季（支持中文数字季号识别）→ 同题材/同类型热剧 → 推荐流兜底`），末集最后 15 秒静默预热切剧秒开，顶部显示 4 秒可撤回提示（支持一键返回上一部最后一集）。
- **完整播控**：默认有声开播并记忆音量与静音状态；支持 0.5×–3.0× 倍速、长按画面 / 长按 `→` 临时 `2.0×` 加速、清晰度切换、自动连播、跳过片头 / 片尾、定时关闭（播完本集或倒计时），播放中静止 `2` 秒自动隐藏控制栏。
- **摸鱼小窗与隐身模式**：
  - 置顶小窗自动锁定当前视频真实宽高比（竖屏缩放保持竖屏、横屏缩放保持横屏），隐藏左栏与右侧互动轨，提供极简 4 键底栏与右上角 5 键胶囊（隐身 / 退出小窗 / 置顶 / 最小化 / 关闭）；支持按住画面任意处拖动、滚轮切集、静止 2 秒或鼠标移出即隐藏全部控制栏；退出小窗精准还原原窗口位置与最大化状态。
  - 小窗内支持 Win32 原生**隐身模式**（重启默认关闭）：鼠标移出窗口 `150ms` 后自动隐形、穿透点击、去阴影、隐藏 Alt+Tab / 任务栏缩略图并暂停播放；移回原区域不抢焦点自动显形并续播。
- **弹幕与评论**：高帧率弹幕层支持不透明度、显示区域、字号、速度、密度与粗细设置；推荐流与播放页共用悬浮磨砂评论抽屉，推荐流支持双击画面点赞飘红心。
- **选集与详情**：播放页右侧悬浮选集抽屉支持分组、正倒序、集号直达与多季切换；剧集详情页提供经典版与画廊版两种布局（偏好持久化），并保留顶栏拖拽与 `Esc` 返回。

### 个人库与账号
- **收藏与历史分离**：左栏独立拆分「收藏」（我的收藏、新剧预约、多季合并）与「历史」（全部 / 未看完 / 已看完与续播）。
- **账号同步**：支持红果账号扫码登录，全站追剧收藏统一回写云端，登录凭据使用 Windows DPAPI 加密存储。

### 桌面体验
- **深浅色主题与精简设置**：全局支持深炭黑与浅色护眼模式一键切换；设置页整合为 `外观与显示 / 播放与控制 / 数据与存储 / 系统与关于` 4 个真实菜单，底部汇总已修改项并支持一键恢复默认。
- **系统托盘、全局老板键与单实例**：点击关闭按钮或按**自定义全局老板键**（默认 `Alt+B`，基于 Win32 `RegisterHotKey`，失焦/隐藏在托盘时再按一次即可唤回）可一键隐藏并暂停、保存进度；左键恢复窗口，右键弹出原生圆角控制卡片；内置 Windows 单实例保护。
- **系统媒体控制**：集成 Windows SMTC，支持系统媒体键播放/暂停/切集与静音。

---

## 快捷键

### 全局导航
| 按键 | 功能 |
|---|---|
| `Ctrl+K` | 聚焦顶部搜索框 |
| `Ctrl+1` ~ `Ctrl+5` | 推荐 / 漫游 / 片库 / 榜单 / 新剧 |
| `Ctrl+6` / `Ctrl+7` | 我的收藏 / 观看历史 |
| `Ctrl+,` | 打开设置 |
| `Alt+B` | 隐藏窗口到系统托盘 |

### 播放控制
| 按键 | 功能 |
|---|---|
| `空格` | 播放 / 暂停 |
| `长按画面` / `长按 →` | 临时 `2.0×` 倍速播放，松开恢复原倍速 |
| `←` / `→` | 后退 / 前进 5 秒（带提示） |
| `J` / `L` | 大步后退 / 前进 15 秒（带提示） |
| `0` | 回到 `00:00` 重播本集 |
| `↑` / `↓` | 上一集 / 下一集 |
| `[` / `]` | 减慢 / 加快倍速（`0.5×`–`3.0×`） |
| `鼠标滚轮` | 默认切换上下集；`Alt + 滚轮` 临时调节音量（小窗内默认切集） |
| `P` | 一键切换置顶小窗（画中画） |
| `Ctrl+T` | 切换窗口置顶 |
| `M` | 静音 / 取消静音 |
| `D` | 开启 / 关闭弹幕 |
| `C` | 打开 / 关闭评论抽屉 |
| `E` | 打开 / 关闭选集抽屉 |
| `F` / `F11` | 切换全屏 |
| `Esc` | 关闭当前浮层、退出全屏或返回上一页 |

---

## 架构简介

```text
desktop-flutter (Flutter Windows x64 + media_kit / libmpv)
   │  本地回环 HTTP + 会话 Token
   ▼
hongguo-drama.exe --core-server (src-tauri / Rust)
   ├── 推荐流 / 片库 / 榜单 / 搜索 / 剧集详情 / 评论 / 弹幕接口
   ├── 播放地址解析与 CENC-AES-CTR 本地流式解密代理
   ├── 账号扫码登录、DPAPI 凭据加密与云端同步
   └── 本机偏好存储（prefs.json）
```

---

## 快速开始

### 环境要求
- Windows 10 / 11 (x64)
- Flutter SDK（支持 Windows 桌面开发）与 Visual Studio C++ 构建工具
- Rust 稳定版工具链（如需自行编译核心服务 `hongguo-drama.exe`）

### 构建 Flutter 桌面端

```powershell
cd desktop-flutter
flutter pub get
flutter analyze --no-fatal-infos
flutter test
flutter build windows --release
```

构建产物位于：`desktop-flutter\build\windows\x64\runner\Release\hongguo_flutter.exe`。

### 构建 Rust 核心服务（可选）

```powershell
cd src-tauri
cargo check
cargo build --release
```

---

## 项目结构

```text
.
├── desktop-flutter/          # Flutter Windows 桌面客户端
│   ├── assets/               # 应用图标资源
│   ├── lib/
│   │   ├── main.dart         # 应用壳层、托盘、快捷键与懒挂载导航
│   │   ├── core_client.dart  # 本地核心 HTTP 客户端
│   │   ├── local_store.dart  # 本地收藏/历史/预约持久化与云端回调
│   │   ├── pages/            # 推荐流、漫游、片库、榜单、新剧、收藏/历史、搜索、详情、播放、账号、设置
│   │   ├── theme/            # 深浅色主题配色
│   │   └── widgets/          # 顶栏、侧栏、评论抽屉、楼中楼、弹幕、播放器浮层与骨架屏
│   └── windows/runner/       # 单实例互斥锁与原生 Win32/GDI+ 托盘弹窗
├── src-tauri/                # Rust 核心服务与本地媒体代理
└── docs/screenshots/         # README 展示截图
```

---

## 许可与致谢

本项目基于 **[GNU General Public License v3.0](LICENSE)** 开源。

感谢以下开源项目在早期架构与接口研究上的贡献：
- [jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama)
- [zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader)
- [327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)
- [woshishiq1/drpys](https://github.com/woshishiq1/drpys)、[N3urda/hongguoTV](https://github.com/N3urda/hongguoTV)、[Hululu007/drpy-node](https://github.com/Hululu007/drpy-node)

> 界面交互参考了常见卡片叠放与桌面媒体播放器设计思路，所有界面代码、样式与动效均为本项目独立实现；本项目为非官方开源客户端，与官方平台无隶属关系。

### 使用说明

开源许可仅适用于代码本身，不包含任何剧集媒体内容。相关作品版权归原平台及创作者所有，请仅在合规范围内使用。反馈问题前请移除日志或截图中的账号、Cookie、Token 及个人本地路径信息。
