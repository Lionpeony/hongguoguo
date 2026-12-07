# Design System: 红果 · STUDIO（桌面端剧场播放器）

> 提取自 `src/index.css`、`src/components/studio/studio.css`、`src/components/Player.css` 与 `src/components/Player.jsx` 运行时渲染结果。

## 1. Visual Theme & Atmosphere

- **设计主题**：红果 · STUDIO（深炭黑 × 红果绯红 / Obsidian Cinema）
- **核心气质**：无边框沉浸式桌面影院播放器。顶栏与底栏通过自然渐变融入视频画面，剧集信息无实体黑框直接浮于左下角安全区，核心互动与控制按钮采用轻透毛玻璃圆润胶囊（`9999px` 全圆角 / `16px` 弹层），避免方角线框破坏观影沉浸感。

## 2. Color Palette & Roles

### Dark Mode (Primary Player Surface)
| Token / Role | Hex / Value | Usage |
| :--- | :--- | :--- |
| **Canvas / Stage** | `#131313` | 主画布深炭黑底色 |
| **Video Backdrop** | `#000000` / `#0e0e0e` | 视频舞台纯黑衬底与输入底色 |
| **Frosted Sidebar / Pill** | `rgba(22, 22, 22, 0.85)` | 悬浮毛玻璃胶囊控制栏与侧边栏 |
| **Card / Drawer Surface** | `#1c1b1b` | 弹层、选集抽屉与卡片表面 |
| **Inset / Elevated** | `#201f1f` / `#2a2a2a` | 凹槽、悬停态与次级面板 |
| **Primary Accent (Crimson)** | `#e50914` | 核心强调色（立即播放按钮、激活状态、高亮指示） |
| **Accent Hover** | `#ff1e29` | 主按钮悬停态 |
| **Accent Soft** | `rgba(229, 9, 20, 0.16)` | 柔光强调底色 |
| **Primary Text** | `#ffffff` / `#e5e2e1` | 一级标题、时间码、核心图标 |
| **Secondary Text** | `#c8c6c5` / `#a1a1aa` | 次级标签、按钮文字、辅助状态 |
| **Tertiary / Muted** | `#71717a` | 弱化辅助信息与禁用占位 |
| **Hairline Glass Border** | `rgba(255, 255, 255, 0.09)` | 毛玻璃胶囊与浮层的 1px 微弱描边 |

## 3. Typography & Iconography

- **Display & UI Font Stack**: `"Space Grotesk", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`
- **Icons**: Google Material Symbols Outlined（`24px` / `20px` / `18px`，激活态使用 `'FILL' 1`）
- **Numeric Discipline**: 进度条时间码（`00:00 / 00:00`）、倍速（`1.0x`）、集数编号（`EP.03`）使用等宽数字 `tabular-nums`，防止播放时宽度抖动。

## 4. Layout, Spacing & Elevation

- **16:9 影院画布**：`.studio-artboard` 采用 `aspect-ratio: 16 / 9`，全屏沉浸铺满 `100vh`，无传统顶部标题栏占位。
- **三明治毛玻璃控件**：顶栏返回按钮、右上角连播开关与窗口控制、右侧点赞/评论/收藏悬浮胶囊均采用 `backdrop-filter: blur(20px)` + `rgba(255, 255, 255, 0.10)` 1px 描边。
- **挤压式剧场侧栏**：`.studio-theater-dock` 打开选集或评论时从右侧以 `344px` 宽度平滑挤压主视频区（`cubic-bezier(.23, 1, .32, 1)`），不遮挡底栏和右侧操作胶囊。
- **阴影层级**：
  - 浮层胶囊：`0 12px 32px -8px rgba(0, 0, 0, 0.70)`
  - 剧场画布：`0 25px 50px -12px rgba(0, 0, 0, 0.65)`
  - 主操作高亮：`0 4px 16px rgba(229, 9, 20, 0.42)`

## 5. Corner Radius

- **胶囊与圆形图标按钮**：`9999px`（Full Pill）
- **主播放按钮 / 弹层卡片**：`12px` – `16px`
- **基础圆角**：`4px` – `6px`
