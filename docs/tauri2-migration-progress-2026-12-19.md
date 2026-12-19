# Tauri 2 重构进度总结（2026-12-19）

## 一、总体结论

当前项目已启动 **Tauri 2 迁移第一阶段**，采用 **“Tauri 2 Rust 宿主窗口 + Node.js Sidecar 复用现有 `main.js`”** 的渐进式兼容方案（Windows 优先）。

- **当前所处阶段**：**骨架与 IPC 桥接打通（MVP 可自检）**，所有 Tauri 相关文件目前均为工作区未提交文件（`?? src-tauri/`、`?? scripts/gen-tauri-bridge.cjs`）。
- **核心收益**：在不改动渲染层（继续使用 `window.electronAPI`）和 `main.js` 业务逻辑的前提下，建立了 Tauri 2 窗口壳、全量 213 个 IPC 方法桥接和 Node Sidecar 通信协议。
- **距离正式替代 Electron 的核心差距**：Rust 侧仅接入了基础窗口操作（未接透明度/全屏/原生对话框/托盘/全局快捷键/通知/DPAPI 安全存储）；**`hongguo-stream://` 本地流媒体协议尚未在 Tauri 侧实现**；打包资源配置尚未包含 `sidecar/` 与独立 Node 运行时。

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
| `src-tauri/Cargo.toml` | 新增 | Tauri 2 Crate 配置（`hongguo-drama` 8.5.0，`custom-protocol` 默认开启，release 开启 LTO/strip/`opt-level = "s"`） |
| `src-tauri/tauri.conf.json` | 新增 | 复用 `../dist-react` 与 `localhost:5173`，`withGlobalTauri: true`，`csp: null`，Windows NSIS 目标（`installMode: currentUser`） |
| `src-tauri/capabilities/default.json` | 新增 | 主窗口默认权限 `core:default` |
| `src-tauri/src/main.rs`（319 行） | 新增 | 启动 Node Sidecar、维护请求-响应表（`READY_TIMEOUT` 30s / `CALL_TIMEOUT` 600s）、实现 `hg_invoke` 与 `hg_window_control`、执行基础 `winop` |
| `src-tauri/sidecar/index.cjs`（82 行） | 新增 | 重定向 `stdout`→`stderr`，通过 `Module._load` 拦截 `electron` 后加载根 `main.js`，分发请求与 `dispatchSend` |
| `src-tauri/sidecar/shim.cjs`（448 行） | 新增 | 实现 `main.js` 所需的 Electron API 兼容层（部分为真实实现，部分为降级桩） |
| `src-tauri/sidecar/selftest.cjs`（85 行） | 新增 | 使用隔离 `HG_USER_DATA` 自检 `ready`、`get-app-info`、`get-settings` 往返 |
| `scripts/gen-tauri-bridge.cjs`（55 行） | 新增 | 从 `src/native/ipc-contract.js` 单源生成 `src-tauri/bridge/bridge.js` |
| `src-tauri/bridge/bridge.js`（33 行） | 生成 | 注入脚本，暴露与 `preload.js` 同形的 `window.electronAPI` |
| `src-tauri/icons/**` | 新增 | 全套桌面 / iOS / Android 图标资源 |
| `package.json` | 修改 | 新增 `"gen:tauri-bridge": "node scripts/gen-tauri-bridge.cjs"`（未引入 `@tauri-apps/cli` 依赖与 `tauri:dev` / `tauri:build` 脚本） |

---

## 四、功能完成度矩阵

| 模块 | 状态 | 代码依据与说明 |
| --- | :---: | --- |
| **前端 IPC 契约桥接** | ✅ 已完成 | `bridge.js` 与 `src/native/ipc-contract.js` 完全同步，覆盖 **213** 个方法：`182` `invoke`、`30` `event`、`1` `send`（`setFloatingPlayerAspectRatio`）；支持 `files-option` 与 `aspect-ratio` 两种参数整形 |
| **Sidecar 进程与通信** | ✅ 已完成 | `main.rs` 支持拉起 Node、传 `HG_DISPLAY_SIZE`、`CREATE_NO_WINDOW` 隐藏控制台、超时/崩溃清理、`stderr` 日志转发 |
| **基础窗口操作** | ✅ 已完成 | `apply_winop` 已实现：`minimize` / `maximize` / `unmaximize` / `restore` / `show` / `hide` / `focus` / `close` / `setTitle` / `setAlwaysOnTop` / `setIgnoreMouseEvents` / `setBounds` |
| **app / ipcMain / screen / powerSaveBlocker** | ✅ 已实现 | `shim.cjs` 完整提供基础路径表（支持 `HG_USER_DATA` 隔离）、主屏逻辑分辨率与防休眠计数 |
| **shell（打开路径/外链/定位文件）** | 🟡 仅 Windows | `shim.cjs` 已用 `explorer.exe` / `rundll32.exe` 实现 Windows 端；macOS / Linux 返回“当前平台不支持” |
| **窗口透明度 / 全屏** | ⚠️ 桩/忽略 | `shim.cjs` 发出了 `setOpacity` / `setFullScreen` 的 `winop`，但 `main.rs` `apply_winop` 落入 `_ => {}` 忽略 |
| **原生对话框 `dialog`** | ⚠️ 降级桩 | `showOpenDialog` / `showSaveDialog` 恒返回取消，`showMessageBox` 恒返回 `0`（影响“选择下载文件夹”等功能） |
| **系统托盘 / 菜单 `Tray` / `Menu`** | ⚠️ 空桩 | 类存在且不报错，但未接 Tauri Tray / Menu |
| **系统通知 `Notification`** | ⚠️ 降级桩 | `isSupported()` 恒返回 `false` |
| **全局快捷键 `globalShortcut`** | ⚠️ 降级桩 | `register()` 恒返回 `false`（老板键/鼠标穿透快捷键暂不可用） |
| **系统安全存储 `safeStorage`** | ⚠️ 降级桩 | `isEncryptionAvailable()` 恒返回 `false`，代理密码与账号登录态无法加密落盘 |
| **自定义协议 `protocol.handle`** | ❌ 未透出 | `shim.cjs` 仅把 `handler` 存进 `protocolHandlers` Map，**未接入 Tauri 自定义协议**（影响 `hongguo-stream://` 本地/加密/缓存流媒体播放） |
| **多窗口 / 悬浮窗** | ❌ 未实现 | `main.rs` 与 `shim.cjs` 仅把第一个窗口（`primary`）映射到真实 `main` 窗口 |
| **网页抓取 `executeJavaScript`** | ⚠️ 空桩 | 恒返回 `undefined`（依赖隐藏网页的备用路径不可用） |
| **Tauri 打包分发** | ❌ 未就绪 | `tauri.conf.json` 尚未配置 `bundle.resources`（`sidecar/`、`main.js`、`src/`、`node_modules/` 及内置 `node.exe` / `ffmpeg`）；开发期默认调用系统 `node` |
| **CSP 安全策略** | ⚠️ 待收紧 | `tauri.conf.json` 当前为 `"csp": null` |

---

## 五、验证状态

- **已实测通过**
  - `bridge.js` 与 `scripts/gen-tauri-bridge.cjs` 一致性核对：`true`（213 个方法：`182 invoke` / `30 event` / `1 send`）。
  - `node src-tauri/sidecar/selftest.cjs`：`PASS sidecar selftest`（`ready`、`get-app-info` 版本匹配 `8.5.0`、`get-settings` 返回正常）。
- **未验证**
  - 未在当前环境执行 `cargo check` / `cargo build` / `tauri dev` / `tauri build`（尚未验证 Rust 编译与真实 WebView2 窗口拉起）。
  - 未验证在线播放、下载、合并、登录等端到端功能在 Tauri WebView2 下的实际表现。
  - `package.json` 尚未接入 Tauri CLI 脚本与构建流水线。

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
