# 红果短剧桌面端 · 代码分析报告

- 日期：2026-12-12
- 范围：`D:\AI\hongguoguo` 当前工作区，不含 `node_modules` 与第三方依赖内部实现
- 结论摘要：功能与韧性设计成熟（多源回退、IPC 边界、原子持久化、69 个测试文件），主要成本集中在**过度集中**——`main.js` 单体、两个超大组件、手工双写 IPC、持久化分裂。

## 一、目录结构与模块划分

技术栈：Electron 44 + React 19 + Vite。主进程 / preload 为 CommonJS，渲染层为 ESM。

| 文件 | 行数 | 角色 |
| --- | ---: | --- |
| `main.js` | 6307 | 主进程入口：窗口、IPC、播放会话、下载队列、合并/转码、账号宿主、更新 |
| `src/components/Player.jsx` | 3121 | 播放页：在线/本地播放、预取、兼容转码、评论、下载、收藏、全屏/小窗 |
| `src/components/RecommendFeed.jsx` | 2924 | 推荐流：信息流、沉浸播放、剧场侧栏、弹幕/评论入口 |
| `src/native/hongguo.js` | 1712 | 业务取源：播放地址、选集、搜索、评论、缓存 |
| `src/native/app-source.js` | 1074 | 签名 App API、设备身份、Spade/V8 探测、账号与元数据请求 |
| `src/store.js` | 457 | 主进程 JSON 持久化（原子写、容量上限、safeStorage） |
| `preload.js` | 318 | `contextBridge` 暴露约 123 个方法 |

目录职责：

- **根目录**：`main.js`、`preload.js`、`index.html`（CSP）、`package.json`、`scripts/`（`test.cjs`、`check-code-hygiene.cjs`、发行脚本）、`docs/`。
- **`src/main/`**：`ipc.js` 统一装配点，`context.js` 依赖注入骨架，`modules/` 仅抽出 4 个功能模块：`announcements`、`app-info`、`settings`、`source-pack`。
- **`src/native/`**：取源（`hongguo`、`app-source`、`sdk-playback`、`openhongguo-source`、`source-order`、`source-policy`、`playback-v5`、`playback-signature`）、账号（`account-session`、`account-host`）、追剧历史（`watch-history`、`history-service`）、安全（`ipc-boundary`、`renderer-security`）等。
- **`src/components/`**：页面组件、播放器、推荐流；`feed/` 子目录放评论与纯数据模型（`feedModel.mjs`、`feedCache.mjs`）；`videojs/` 放 Video.js 10 适配。
- **`src/`**：`i18n/`（中文为 key + `en.json` + `templates.json`）、`lib/`、`localLibrary.js`、`searchHistory.js`、`theme.js`、`shortcuts.js`。
- **测试**：`src/native/*.test.cjs`、`src/components/__tests__/*.mjs`、`check-ui-state.cjs`，共 69 个 `node:test` 文件，由 `scripts/test.cjs` 汇总。

## 二、核心模块职责与关键调用关系

### 2.1 启动与 IPC 边界

`main.js:5992 createWindow` 创建 hardened 窗口（`contextIsolation`、`sandbox`、`nodeIntegration: false`），加载前经 `renderer-security` 校验入口 URL。所有 IPC 通过 `createIpcBoundary` 包装：可信 sender 校验 → 参数清洗（`sanitizeIpcValue`）→ 更新/退出守卫 → pending 操作计数。渲染层由 `preload.js` 的 `contextBridge` 暴露约 123 个方法。

现状：123 个通道中只有公告、应用信息、设置读写、片源包等少量模块从 `main.js` 迁出（`src/main/ipc.js` 仅注册这 4 个），播放、下载、合并、转码、账号等核心 handler 仍全部堆在 `main.js`。

### 2.2 路由与页面生命周期

`App.jsx:26` 用 `MENU` 数组描述 9 个页面；`navigate` 自行维护当前页、目标页、转场与移动端历史；页面用 `lazy` 分包；`App.jsx:583` 把**所有访问过的页面保持挂载**，仅用 `hidden` 隐藏。

### 2.3 播放与取源主链（最关键）

```
Player.startOnlinePlay / RecommendFeed.prepare
  → window.electronAPI.prepareOnlinePlay
  → main.js:4030 prepare-online-play
      → withMediaRecovery (main.js:3433，3 轮重试、轮换源顺序、30s 查找预算)
          → hongguo.fetchPlayUrlSingle (缓存键含 quality / allowLowerQuality / source order)
              → hongguo.fetchPlayUrlFresh
                  → 按 source-order: openhongguo → sdk → app → web
                      · openhongguo-source：公开入口
                      · sdk-playback：外部 helper 进程，最多 3 并发、批量 8
                      · app-source：签名 App API + 旧 model 回退
                      · web：仅在 auto 或 allowLowerQuality 时参与
  → onlineSessions / onlineCache
  → 自定义协议 hongguo-stream://（支持 Range）
  → <video>
```

选集链：`get-series-episodes` → `hongguo.fetchEpisodeList` → openhongguo → App detail → 官网公开 → 旧 detail API。
进度链：渲染层节流（3 秒阈值、15 秒间隔、暂停/离开/visibility 强制）→ `save-playback-position`（`main.js:3242`）→ 独立 playback JSON。

### 2.4 下载链

`hongguo-download-batch` → 内存 `downloadQueue` + 持久 `downloadTasks` → `main.js:598 pumpQueue`（并发上限、`savePath` 去重、同剧集号排序、冷却）→ `main.js:637 runTask` → `executeDownload` → 失败分类与退避（源 3/8/15 分钟，传输 10/30/60 秒，拒绝 15 秒–10 分钟）→ 流式下载 → CENC 解密 worker → bytevc2 → HLS 预处理 → ffmpeg/ffprobe 校验 → NAS 导出/合并。状态经 `download-queue-changed` 回推渲染层。

### 2.5 账号、持久化、推荐流

- **账号**：`account-session.js` 负责签名账号 API；Windows 下由独立 `--account-host` 子进程承担会话，行长 JSON 通信，管道不传 cookie。
- **持久化**：`store.js` 原子写主 JSON + 独立 playback JSON，代理密码经 `safeStorage` 加密，主/播放上限 32MB/16MB；渲染层另有 24 个文件、107 处 `localStorage`（收藏、点赞、推荐偏好、播放偏好、搜索历史、主题、快捷键等）。
- **推荐流**：`feedModel.mjs` 纯函数做归一化、去重、季系列合并与排序；`feedCache.mjs` 会话级 24 条缓存；`FeedComments.jsx` 共用评论/弹幕 UI。

### 2.6 安全与测试

`contextIsolation + sandbox + CSP`，媒体仅走自定义协议/本地协议，导航与 `window.open` 被拦截，IPC 有 sender 校验。测试以 native 纯函数、模型、平台配置和 UI 状态检查为主；GUI 与发行脚本在 `scripts/test.cjs` 中跳过。

## 三、设计问题与风险

| 级别 | 问题 | 影响 |
| --- | --- | --- |
| P0 | `main.js` 6307 行单体，承载 8 类以上职责 | 无法单测、冲突高发、启动/退出/更新状态互相牵连 |
| P0 | IPC 契约手工双写（preload 123 方法 vs main handler） | 改名/加参靠运行时暴露，权限面大 |
| P0 | `Player` / `RecommendFeed` 上帝组件 | 任一改动回归面巨大，核心逻辑无法组件级测试 |
| P0 | 取源层全局可变状态 | 隐式时序耦合、测试需手工重置、多窗口下不确定 |
| P1 | 画质策略不一致 | 推荐流会降级用户明确选择的清晰度，播放页不会 |
| P1 | 持久化分裂（主 store + playback + 107 处 localStorage） | 无单一真源、跨窗口不同步、清理边界不清 |
| P1 | 错误处理与可观测性弱 | 大量静默降级，线上问题难定位 |
| P1 | 测试结构偏科 | 无 React 组件测试、无 IPC 契约测试、无 CI E2E |
| P2 | visited 页面常驻挂载 | 定时器/轮询若未随 hidden 暂停，内存与后台开销累积 |
| P2 | 命名与设计令牌双轨 | `MENU` 仍是“推荐/剧场播放”，v4 已用“首页”；样式散落 CSS |
| P2 | 下载队列状态机复杂 | `queue`/`tasks`/retry timer/持久状态需手工保持不变量 |
| P2 | 依赖与语言边界 | `npm audit` 17 个开发链告警；CJS/ESM 混用、无类型契约 |

关键细节：

1. **画质不一致有明确代码证据**：`Player.jsx:1342` 为 `allowLowerQuality: onlineQuality === 'auto'`，而 `RecommendFeed.jsx:637/669/710` 三处恒为 `true`。用户在推荐流选 1080P 仍可能拿到低清晰度完整源；同时该标志进入缓存键，产生重复缓存条目。
2. **`RecommendFeed.prepare` 三分支**（快速缓存集、回退首集、正常选集）各自构造近乎相同的对象并调用 `prepareOnlinePlay`，任何字段调整要改三处。
3. **取源全局状态**：`app-source.js` 的 `playbackQueue`、`playbackReadyAt`、`playbackRejection`、`preferredPlaybackRoute`，`source-order.js` 的模块级顺序，`main.js` 的 `hongguoDownloadReadyAt`、`sourceRejectionStreak`，以及 `onlineSessions/onlineCache`，都是进程内隐式共享。
4. **持久化分裂**：`src/localLibrary.js` 用 `localStorage` 存收藏/点赞，主进程 `store.js` 存设置/任务/追剧，`watch-history` 又由 playback 派生；同一用户状态跨三层，没有版本化迁移与统一导出。
5. **安全面**：CSP 的 `style-src 'unsafe-inline'`、`script-src blob: 'wasm-unsafe-eval'`、`img-src https: http:` 较宽（WASM 解码与远程封面有实际需要，但应收窄到必要域）；外部 SDK helper 是可执行文件，属于供应链/本地替换信任边界，应校验完整性。
6. **i18n**：缺失 key 时静默回退中文，开发期不会报警，英文界面可能长期带中文而无人发现。

## 四、可执行改进建议

### P0（1–2 周，行为不变的结构性收敛）

1. **建立 IPC 单一契约**
   - 新增 `src/main/channels.js`：每个通道声明 `{ name, schema, handler }`。
   - `main.js` 注册与 `preload.js` 生成都从该表派生（preload 可用构建脚本生成，避免手写）。
   - 增加契约测试：遍历表，断言 main 有 handler、preload 有同名方法、参数 schema 可校验。
   - 先做只读校验（log-only），再逐通道启用，避免一次性破坏 123 个通道。

2. **抽出播放会话模块**
   - 新建 `src/main/modules/playback-session.js`，迁移 `prepare/promote/release-online-play`、`onlineSessions`、`onlineCache`、`withMediaRecovery`。
   - 通过 `src/main/context.js` 注入 `hongguo`、`store`、`sendToRenderer`、`getMainWindow`，避免循环 require。
   - 分三步：先搬纯函数与缓存 → 再搬会话表 → 最后搬 handler；每步跑全量测试。目标 `main.js` 降到 4000 行以内。

3. **统一画质策略**
   - 新增 `resolveQualityPolicy({ mode, userQuality })`，`Player` 与 `RecommendFeed` 共用。
   - 规则建议：`auto` 允许降级；用户显式选定的清晰度默认不降级，仅在“无完整源”时给一次显式提示后回退。
   - 补矩阵测试：`auto/1080p × 推荐流/播放页 × 有/无完整源`。

4. **封装取源运行时**
   - 把 `app-source` 的队列/冷却/偏好路由、`source-order` 顺序封装为 `createSourceRuntime()` 实例，由 `context` 注入；测试中每次新建，消除手工重置。
   - `hongguoDownloadReadyAt` 与下载退避合并进同一运行时，避免两套冷却。

### P1（1–2 月，可维护性与质量）

5. **拆 `Player` 与 `RecommendFeed`**
   - `Player` → `useOnlinePlayback`（取源/预取/恢复）、`useLocalPlayback`、`usePlaybackProgress`、`usePlayerChrome`；先抽 hooks，不动 JSX 结构。
   - `RecommendFeed.prepare` → `useFeedPrepare`，用一个构造函数替代三分支。
   - 每抽一个 hook 补一组行为测试（node:test + 轻量 React 渲染）。

6. **收敛渲染层持久化**
   - 新建 `src/lib/preferences.js`：版本化 key、统一读写、失败上报、跨窗口 `storage` 事件同步。
   - 把 107 处 `localStorage` 分批迁移（先收藏/点赞/播放偏好，再搜索/主题/快捷键）。
   - 明确定义“设备级偏好（localStorage）”与“内容级数据（主 store）”的边界，并提供导出/清除入口。

7. **错误与可观测性**
   - 统一 logger（级别、通道、去敏），关键失败路径接入现有 `telemetry.mjs`。
   - i18n 开发模式缺 key 时 `console.warn` 并在测试中失败。
   - 为取源失败保留结构化 `sources[]` 摘要到日志，避免只留一句 `SOURCE_UNAVAILABLE`。

8. **测试补齐**
   - 引入 Vitest + Testing Library，先覆盖 `feedModel`、`useFeedPrepare`、进度持久化、画质策略。
   - 加 Electron smoke（Playwright）：启动 → 打开详情 → 播放 → 切集 → 退出；在 CI 用假源或录制响应，避免依赖真实网络。

### P2（持续）

9. **设计令牌集中**：新增 `src/styles/tokens.css`（色/间距/字号/z-index），用 stylelint 禁止组件内裸 hex；`MENU` 文案与 v4 对齐（首页/剧场）。
10. **SDK helper 完整性校验**：启动时校验哈希/签名，失败自动降级到 app/web，避免被替换的 helper 直接执行。
11. **页面生命周期**：`visited` 页面在 `hidden` 时暂停轮询、定时器与视频预取；用 Performance 面板实测常驻页面的内存与 CPU。
12. **依赖治理**：按 `AGENTS.md` 流程先跑非 `--force` 的 `npm audit fix`，再单独评估 electron-builder/Vite 升级；每次升级单独构建四平台验收。

## 五、总体评价

- **优点**：取源多级回退与重试设计完整；IPC 有统一安全边界；持久化原子写与容量保护到位；测试数量可观；v4 视觉规范已文档化。
- **核心矛盾**：可靠性靠“集中控制”实现，但集中过头后，修改成本与回归风险反过来侵蚀可靠性。
- **建议顺序**：先做 4 个 P0（IPC 契约、播放会话抽离、画质统一、取源运行时），它们都是行为保持的“接缝”，完成后 P1 的拆分与测试才有落点。
