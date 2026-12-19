# Tauri 2 重构进度总结（2026-12-20 更新）

## 一、总体结论

当前项目采用 **“Tauri 2 Rust 宿主窗口 + Node.js Sidecar 复用现有 `main.js`”** 的渐进式兼容方案（Windows 优先）。

- **当前所处阶段**：**P0 + P1 主体已全部落地并通过本地编译与自检**（待桌面 WebView2 可见窗口端到端人工验收）。
- **核心收益**：在不改动渲染层（继续使用 `window.electronAPI`）和 `main.js` 业务逻辑的前提下，打通了 213 个 IPC 桥接、`hongguo-stream://` / `hongguo-local://` 流媒体代理、全屏、窗口透明度、原生对话框、系统托盘、系统通知、Windows 全局快捷键、DPAPI 安全存储、副窗口/悬浮窗映射以及收紧后的 CSP。
- **下一步重点**：可见 WebView2 窗口端到端验收（播放/拖进度/全屏/弹窗/托盘/快捷键/悬浮窗/DPAPI 重启持久化），随后准备独立 NSIS 发行包（便携 `node.exe` / `ffmpeg`），再进入 P2 去 Node 瘦身阶段。

---

## 二、当前架构

```mermaid
flowchart LR
  UI["前端 React (dist-react)"] -->|"window.electronAPI.*"| Bridge["bridge.js (自动生成, 213 方法)"]
  Bridge -->|"window.__TAURI__.core.invoke('hg_invoke')"| Rust["Tauri 2 Rust 宿主 (src-tauri/src/main.rs)"]
  Bridge -->|"t.event.listen(channel)"| Rust
  Rust <-->|"stdin/stdout JSON 行协议"| Sidecar["Node Sidecar (sidecar/index.cjs)"]
  Sidecar -->|"拦截 require('electron')"| Shim["Electron 兼容层 (sidecar/shim.cjs)"]
  Shim --> Main["现有 Electron 主进程 (main.js + src/)"]
  Main -.->|"winop 消息"| Rust
  Main -.->|"event 消息"| Rust
```

- **协议分离**：`sidecar/index.cjs` 将 `process.stdout.write` 重定向到 `stderr`，确保 `stdout` 只输出 JSON 协议行（`ready` / `id+ok+result` / `winop` / `event`）。
- **生命周期绑定**：主窗口 `CloseRequested` 会先阻止默认关闭并转发给 JS 侧 `window-control("close")`，保留 `before-quit` 清理链；Sidecar 退出时宿主 `app.exit(0)`，宿主退出时 `shutdown()` kill 子进程。

---

## 三、涉及文件清单

| 路径 | 状态 | 职责 |
| --- | --- | --- |
| `src-tauri/Cargo.toml` | 已更新 | Tauri 2 Crate 配置（`hongguo-drama` 8.5.0，启用 `tray-icon` 与 `custom-protocol`，release 开启 LTO/strip/`opt-level = "s"`） |
| `src-tauri/tauri.conf.json` | 已更新 | 复用 `../dist-react` 与 `localhost:5173`，`withGlobalTauri: true`，已收紧 CSP，已配置 `bundle.resources`（`sidecar/`、`main.js`、`preload.js`、`package.json`、`src/`、`source-packs/`、`announcements/`），Windows NSIS `installMode: currentUser` |
| `src-tauri/capabilities/default.json` | 已有 | 主窗口默认权限 `core:default` |
| `src-tauri/src/main.rs` | 已更新 | 启动 Node Sidecar、全量 `winop`（含 `setFullScreen` / `setOpacity` / `createWindow`）、`hongguo-stream`/`hongguo-local` 协议代理、PowerShell 对话框与系统通知、Tauri 原生托盘、Win32 `RegisterHotKey` 全局快捷键线程 |
| `src-tauri/sidecar/index.cjs` | 已更新 | 重定向 `stdout`→`stderr`，启动回环媒体代理，路由 `hostResId` / `hotkey` / `hotkeyFailed` 与 IPC 请求 |
| `src-tauri/sidecar/shim.cjs` | 已更新 | Electron API 兼容层：回环流媒体代理、反向 RPC、DPAPI `safeStorage`、跨平台 `shell`、`Notification`、`globalShortcut`、多窗口 label 映射 |
| `src-tauri/sidecar/selftest.cjs` | 已更新 | 隔离 `HG_USER_DATA` 自检 `ready`、`mediaPort`/`mediaToken`、`get-app-info`、`get-settings`、403/404 代理转发、DPAPI 往返、通知/快捷键与多窗口协议 |
| `scripts/gen-tauri-bridge.cjs` | 已有 | 从 `src/native/ipc-contract.js` 单源生成 `src-tauri/bridge/bridge.js` |
| `src-tauri/bridge/bridge.js` | 生成 | 注入脚本，暴露与 `preload.js` 同形的 `window.electronAPI` |
| `src-tauri/icons/**` | 已有 | 全套桌面 / iOS / Android 图标资源 |
| `package.json` | 已更新 | 提供 `gen:tauri-bridge`、`tauri:selftest`、`tauri:check`、`tauri:dev`、`tauri:build` 脚本 |

---

## 四、功能完成度矩阵

| 模块 | 状态 | 代码依据与说明 |
| --- | :---: | --- |
| **前端 IPC 契约桥接** | ✅ 已完成 | `bridge.js` 与 `src/native/ipc-contract.js` 完全同步，覆盖 **213** 个方法：`182` `invoke`、`30` `event`、`1` `send`（`setFloatingPlayerAspectRatio`）；支持 `files-option` 与 `aspect-ratio` 两种参数整形 |
| **Sidecar 进程与通信** | ✅ 已完成 | `main.rs` 支持拉起 Node、传 `HG_DISPLAY_SIZE`、`CREATE_NO_WINDOW` 隐藏控制台、超时/崩溃清理、`stderr` 日志转发 |
| **基础窗口操作** | ✅ 已完成 | `apply_winop` 已实现：`minimize` / `maximize` / `unmaximize` / `restore` / `show` / `hide` / `focus` / `close` / `setTitle` / `setAlwaysOnTop` / `setIgnoreMouseEvents` / `setBounds` |
| **app / ipcMain / screen / powerSaveBlocker** | ✅ 已实现 | `shim.cjs` 完整提供基础路径表（支持 `HG_USER_DATA` 隔离）、主屏逻辑分辨率与防休眠计数 |
| **shell（打开路径/外链/定位文件）** | ✅ 已实现 | Windows 使用 `explorer.exe` / `rundll32.exe`；macOS 使用 `open`，Linux 使用 `xdg-open` |
| **窗口透明度 / 全屏** | ✅ 已实现 | `setFullScreen` 走 Tauri `window.set_fullscreen`；Windows `setOpacity` 走 Win32 `SetLayeredWindowAttributes` |
| **原生对话框 `dialog`** | 🟡 仅 Windows | 通过 `hostReqId` (`dialog:open`/`save`/`message`) 调起 PowerShell WinForms 原生对话框 |
| **系统托盘 / 菜单 `Tray` / `Menu`** | ✅ 已实现 | Rust 侧已注册 Tauri `TrayIconBuilder`（`显示主窗口` / `退出` + 左键恢复聚焦） |
| **系统通知 `Notification`** | 🟡 仅 Windows | Windows `isSupported()` 返回 `true`，通过 `notify:show` 优先调起 WinRT Toast，失败回退 `NotifyIcon` 气泡 |
| **全局快捷键 `globalShortcut`** | 🟡 仅 Windows | Rust 侧启动零新依赖 Win32 `RegisterHotKey` 消息线程，支持 `register` / `unregister` / `unregisterAll` 与失败回滚 |
| **系统安全存储 `safeStorage`** | 🟡 仅 Windows | Windows 通过 PowerShell DPAPI (`ProtectedData`) 同步加解密（`stdin`/`stdout` Base64，异常静默不崩溃） |
| **自定义协议 `protocol.handle`** | ✅ 已实现 | `hongguo-stream` / `hongguo-local` 经 Rust `register_asynchronous_uri_scheme_protocol` + `HTTP/1.0` 转发至回环受控代理 |
| **多窗口 / 悬浮窗** | ✅ 已实现 | 主窗口固定 `main`，副窗口/悬浮窗分配 `win-N`，支持 `createWindow` 与按 `window` label 分发 `winop` / `emit_to` |
| **网页抓取 `executeJavaScript`** | ⚠️ 空桩 | 恒返回 `undefined`（依赖隐藏网页的备用路径不可用） |
| **Tauri 打包分发** | 🟡 资源已配置 | `bundle.resources` 已列全源码与 sidecar；仍需随独立 NSIS 包附带便携 `node.exe` / `ffmpeg` |
| **CSP 安全策略** | ✅ 已收紧 | 已限制 `default-src`、`img-src`、`media-src`（含 `hongguo-stream:`/`hongguo-local:`）、`connect-src`、`script-src`（含 `wasm-unsafe-eval`） |

---

## 五、验证状态

- **已实测通过**
  - `npm run tauri:selftest`：`PASS sidecar selftest`（覆盖 `ready`、`mediaPort`/`mediaToken`、`get-app-info`、`get-settings`、`get-source-health`、`get-watch-history`、`get-series-list`、`get-account-status`、`get-download-tasks`、`get-merge-tasks`、`get-window-opacity`、`get-boss-key-state`、403 鉴权拒绝、404 转发、查询参数直连模式、`hongguo-local://` `Range: bytes=2-5` 206 字节流式读取与 CORS/Accept-Ranges 头、DPAPI 往返、`Notification.isSupported()`、`globalShortcut` 注册/派发/失败回滚、多窗口 `createWindow` 与 `show: false` 隐藏窗口拦截）。
  - `npm run lint`：`check-code-hygiene: 229 source files + 5 JSON files passed`。
  - `npm run build:react`：构建通过。
  - `cargo build --offline --manifest-path src-tauri/Cargo.toml ...`：编译通过，0 error / 0 warning。
- **已修复的实测问题（2026-12-20）**
  - 搜索连刷 `搜索返回异常数据`：`index.cjs` 标记 `HG_TAURI_SIDECAR=1`，`main.js` 在 sidecar 环境下跳过隐藏窗口签名脚本并回退 `axios` 直连。
  - `show: false` 后台隐藏窗口误建副窗口：`shim.cjs` 仅对 `show !== false` 的副窗口发送 `createWindow`，`main.rs` 透传 `.visible(visible)`。
  - 推荐流卡在「正在解析片源」：回环流媒体代理支持 `?token=...&url=...` 直连 Range 流式转发，`index.cjs` 对播放相关通道重写 `hongguo-stream://` / `hongguo-local://` URL，`index.html` 与 `tauri.conf.json` CSP 放行 `http://127.0.0.1:*` 及 `http://hongguo-*.localhost`。
  - 账号页旧版 Electron OSCrypt 密文提示不友好：`src/native/account-session.js` 将解密失败转为中文提示。
  - 左侧导航栏样式不一致：`DiscoverRail.jsx` 与 `workbench.css` 统一为与推荐流像素级对齐的三段悬浮胶囊框并取消 `zoom: .8`。
- **未验证（待桌面可见窗口人工验收）**
  - 可见 WebView2 窗口下的真实视频出画起播（H.264 / HEVC / Wasm）、进度拖动 seek、全屏、透明度、系统通知、老板键快捷键、悬浮窗、DPAPI 重启持久化。
  - 独立 NSIS 发行包尚未随附便携 `node.exe` / `ffmpeg` 并跑通 `tauri:build`。

---

## 六、后续推进建议（优先级排序）

### P0（让 Tauri 版真正能看剧、能选目录、能打包）
1. **接通自定义流媒体协议**：在 Rust 侧注册 `register_asynchronous_uri_scheme_protocol`（或在本地回环端口起受控 HTTP 代理转发 Range 请求），让 `hongguo-stream://` 与本地播放/缓存/软解在 WebView2 下完整跑通。
2. **补齐关键原生能力**：通过 Tauri 插件或命令接入 `dialog`（选择下载目录）、`setOpacity`、`setFullScreen`。
3. **补齐打包配置**：在 `tauri.conf.json` 配置 `bundle.resources`（包含 `sidecar/`、`main.js`、`src/main/`、`src/native/`、运行时依赖与受控 Node 二进制），并在 `package.json` 增加 `tauri:dev` / `tauri:build` 脚本。
4. **实测编译与首屏播放**：完成 `cargo build`、拉起 WebView2 主窗口并实测推荐流在线播放（H.264 / HEVC / Wasm 软解）与切集。

### P1（补齐桌面体验与安全存储）
5. 接入 **DPAPI / Keyring 安全存储**（恢复账号登录态与代理密码持久化）。
6. 接入 **Tauri Tray / 全局快捷键（`global-shortcut`）/ 系统通知（`notification`）**。
7. 支持 **独立小窗 / 悬浮窗**（对齐 `primary` 之外的第二个窗口映射）。
8. 收紧 `tauri.conf.json` 的 **CSP** 策略，并补齐 macOS / Linux 的 `shell` 实现（`open` / `xdg-open`）。

### P2（中长期真正去 Node / 彻底瘦身）
9. 逐步将高频热路径（配置读写、媒体探测、HTTP 下载、签名与评论读取）迁入 Rust，最终移除 Node Sidecar，实现真正 10–20 MB 级的原生轻量客户端。
