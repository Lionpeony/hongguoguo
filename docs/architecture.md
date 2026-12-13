# 红果短剧桌面端 · 架构说明（2026-12-12）

## 1. 运行分层

```
Electron 主进程 (main.js + src/main + src/native)
  ├─ 窗口 / 更新 / 退出清理
  ├─ IPC 契约、安全边界与参数校验
  ├─ 在线播放会话、取源、缓存与自定义媒体协议
  ├─ 下载队列、解密、转码、合并
  └─ JSON 持久化（store.js）

preload.js（由契约生成）
  └─ contextBridge → window.electronAPI

渲染层（React 19 + Vite）
  ├─ App.jsx 页面路由与常驻挂载
  ├─ Player / RecommendFeed
  ├─ 设备级偏好（src/lib/preferences.mjs）
  └─ i18n / 日志 / 设计令牌
```

## 2. IPC 契约（P0）

- 单一真源：`src/native/ipc-contract.js`
  - `METHODS`：170 个方法，覆盖 140 个 invoke 通道、27 个事件、1 个 send 通道。
  - 每条声明 `method / channel / kind / arity`；部分通道带参数类型（`ARG_TYPES`）。
- `preload.js` 由 `scripts/generate-preload.cjs` 生成，不再手写。
- `src/native/ipc-boundary.js` 在注册期校验通道存在，在调用期校验参数个数与已声明的类型。
- 契约检查：`scripts/check-ipc-contract.cjs`
  - preload 必须与契约生成结果逐字一致；
  - 主进程注册的 handler 集合必须与契约通道集合一致；
  - 已接入 `npm test`（脚本前缀 `check-` 自动收集）、`npm run lint` 与 `prebuild:react`。

常用命令：

```powershell
npm run gen:preload
npm run check:ipc
```

## 3. 在线播放与取源

调用链：

```
Player / RecommendFeed
  → prepareOnlinePlay
  → main.js prepare-online-play
  → withMediaRecovery（3 轮、源顺序轮换、30s 查找预算）
  → hongguo.fetchPlayUrlSingle → fetchPlayUrlFresh
  → openhongguo → sdk → app → web
  → online-playback 会话/缓存
  → hongguo-stream://（Range）
```

- `src/main/modules/online-playback.js`：集中管理 `cache / preparing / sessions`、淘汰、取消、磁盘清理、会话创建与状态查询；`main.js` 只保留媒体处理与 handler。
- `src/native/app-source.js`：取源运行态收敛到 `playbackRuntime` 对象，并提供 `resetPlaybackRuntime()` 供测试隔离。
- `src/native/source-order.js`：新增 `createSourceOrderStore()`，默认单例保持兼容，测试可创建独立实例。
- 画质策略：`src/playbackQualityPolicy.mjs`
  - `auto`：允许较低清晰度的完整片源，优先可播；
  - 显式 `720p / 1080p`：不静默降级；
  - 播放页与推荐流共用同一函数。
- 取源缓存键只包含**全局源顺序**；重试轮换是临时策略，不生成第二份缓存，避免旧请求的迟到结果在默认顺序下被再次命中。

## 4. 持久化边界

- **内容级数据**（设置、下载任务、追剧、播放断点）：主进程 `src/store.js`，原子写与容量上限。
- **设备级偏好**（清晰度、画面模式、弹幕、搜索历史、主题、快捷键、收藏/点赞的本地副本）：渲染层 `src/lib/preferences.mjs`
  - `readStringPreference / writeStringPreference`
  - `readJsonPreference / writeJsonPreference`
  - `subscribePreference`（同窗口 + `storage` 跨窗口）
  - `exportPreferences / clearPreferences`
  - 失败统一 `console.warn`，不再静默吞掉。
- `src/localLibrary.js` 仍是收藏/日历的专用仓库，负责结构校验与错误文案；它属于内容级数据，不并入偏好仓库。

## 5. 日志与 i18n

- `src/lib/logger.mjs`：统一前缀与级别，自动脱敏 `token / cookie / password / authorization / secret / signature / phone` 等字段，深度截断。
- `src/i18n/translator.mjs`：新增 `onMissing` 回调；`src/i18n/index.js` 在开发模式对缺失英文 key 只告警一次（最多 200 条），生产环境静默回退。

## 6. 页面生命周期

- `src/pageLifecycle.mjs`：切页时暂停隐藏 `main.main-content` 中仍在播放的 `<video>`，跳过画中画；并写入 `data-active`。
- 组件自身的 `active` 逻辑仍是主路径；该函数是遗漏与第三方组件的兜底。

## 7. 安全

- `contextIsolation + sandbox + nodeIntegration: false`。
- CSP 限制媒体到 `hongguo-stream:` / `hongguo-local:`；导航与 `window.open` 被拦截。
- IPC 可信 sender 校验、参数校验、更新/退出守卫。
- SDK helper：打包环境必须存在同目录 `SHA256SUMS` 且哈希匹配，否则拒绝执行（`SDK_INTEGRITY_FAILED`）；开发环境缺少清单时告警放行。构建脚本已生成清单，打包配置已包含清单文件。

## 8. 测试与验收

```powershell
npm test               # 单元测试 + 平台/契约检查
npm run lint           # 代码卫生 + IPC 契约
npm run smoke:electron # 真实启动 Electron，检查 preload 桥与 React 根节点
```

`smoke:electron` 需要图形会话，不进入 `npm test`；发布前应在本机运行。

## 9. 本轮整改映射

| 建议 | 落地 |
| --- | --- |
| IPC 单一契约 | `ipc-contract.js` + 生成 preload + 运行时校验 + 契约测试 |
| 抽出播放会话 | `online-playback.js` 接管会话/缓存生命周期 |
| 统一画质策略 | `playbackQualityPolicy.mjs`，两处入口共用 |
| 封装取源运行时 | `playbackRuntime` + `createSourceOrderStore` + 重置函数 |
| 拆播放器/推荐流 | `usePlaybackProgress`、`useFeedPrepare` |
| 收敛持久化 | 偏好仓库 + 播放器/推荐流/主题/搜索/快捷键迁移 |
| 日志与 i18n | `logger.mjs` + 缺 key 告警 |
| 补测试 | 契约、画质、偏好、日志、翻译、页面生命周期、在线会话、SDK 完整性 |
| 设计令牌与命名 | `tokens.css` v4 token；导航统一“首页/剧场” |
| SDK 完整性 | SHA256SUMS 校验 + 构建脚本生成 |
| 隐藏页面生命周期 | `pauseHiddenMedia` |
| 依赖与文档 | 非 `--force` 审计修复；本文档 |

## 10. 已知边界

- `main.js` 仍约 6.2k 行，下载/合并/转码尚未模块化；播放会话只抽出了状态与生命周期，媒体处理仍在主文件。
- `Player.jsx` 与 `RecommendFeed.jsx` 仍是大型组件，本轮只抽出进度与取源准备两个 hook。
- 设计令牌是加法层，旧 CSS 仍有裸色值，后续按页面逐步替换。
- `npm audit` 仍有 12 moderate / 2 high，全部位于开发/构建链的 `tar` 传递依赖；`--force` 会改动 electron-builder 依赖树，按项目规则需单独评估。
- 未引入 Playwright；`smoke:electron` 是启动级冒烟，不覆盖真实播放与下载。
