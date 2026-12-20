# Tauri 2 纯 Rust 重构总结（2026-12-21 更新）

## 一、总体结论

项目已从“Tauri 2 Rust 宿主 + Node.js Sidecar 复用 `main.js`”的过渡方案，完成为 **纯 Rust Tauri 2 桌面宿主**（Windows 优先）：

- **Node sidecar 已移除**：删除 `src-tauri/sidecar/`（`index.cjs` / `shim.cjs` / `selftest.cjs`），`main.rs` 不再拉起任何 Node 子进程；`package.json` 移除 `tauri:selftest`，`tauri.conf.json` 的 `bundle.resources` 只保留 `source-packs/` 与 `announcements/`。
- **Python 账号宿主已移除**：删除 `src-tauri/src/account_host.rs`，旧版 `account-host-*` 与 `publish-social` / `delete-social-comment` / `delete-social-comment-status` 通道全部由 Rust 直接实现（基于 `AccountService` / `AccountHttpClient`），不再依赖 `scripts/sdk-playback/vendor/phone_account`。
- **渲染层零改造**：前端继续通过 `window.electronAPI` 调用；`src-tauri/bridge/bridge.js` 由 `scripts/gen-tauri-bridge.cjs` 从 `src/native/ipc-contract.js` 单源生成，**213 个方法**（`182` invoke、`30` event、`1` send，去重后 211 个通道）全部映射到 Rust 原生命令；任何缺失映射显式返回 `TAURI_NATIVE_CHANNEL_MISSING`，不再回退 sidecar。
- **编译与测试状态**：`cargo check` 0 error / 0 warning；`cargo build` 通过；`cargo test` 51 项单元测试全部通过；`npm run lint`、`node scripts/check-render-smoke.cjs`、`npx vite build` 通过。
- **提交状态**：全部重构改动已提交到本地 git（`main` 分支，尚未推送到远端）。
- **尚未验证**：可见 WebView2 窗口的真实端到端验收（在线播放、拖进度、全屏、下载解密、账号扫码/短信、文字导出等）与独立 NSIS 安装包 `tauri:build`；按项目规则，本轮未运行全量 `npm test`。

---

## 二、当前架构

```mermaid
flowchart LR
  UI["前端 React (dist-react)"] -->|"window.electronAPI.*"| Bridge["bridge.js (自动生成, 213 方法)"]
  Bridge -->|"window.__TAURI__.core.invoke('hg_native_*')"| Rust["Tauri 2 Rust 宿主 (src-tauri/src/main.rs)"]
  Bridge -->|"t.event.listen(channel)"| Rust
  Rust --> Core["commands/core.rs · runtime.rs · hotkeys.rs"]
  Rust --> Media["commands/media.rs · media_proxy.rs · hongguo/mp4_decrypt.rs"]
  Rust --> Hongguo["hongguo/* 内容服务 (catalog/search/feed/details/comments/danmaku/playback/account)"]
  Rust --> Downloads["downloads.rs · text_export.rs · commands/status.rs (合并/转码/NAS/清理)"]
  Rust --> Prefs["commands/prefs.rs · store.rs · source_pack.rs · announcements.rs · dpapi.rs"]
```

- **桥接生成**：`npm run gen:tauri-bridge` 依据 `src/native/ipc-contract.js` 生成 `src-tauri/bridge/bridge.js`；非事件方法取参数名映射到命令参数，事件方法走 `window.__TAURI__.event.listen(channel, …)`。
- **媒体链路**：Rust 回环代理 `media_proxy.rs`（`127.0.0.1:0` + 会话 token）提供 `hongguo-stream://` 等价能力；`prepare-online-play` 解析播放模型后按片源优先级尝试直连 / CENC 加密流式解密（`MediaTarget::EncryptedRemote`）/ 整段下载解密缓存（`online-cache`）。
- **生命周期**：主窗口 `CloseRequested` 由 `runtime::handle_close_requested` 处理最小化到托盘或退出；`RunEvent::Exit` 清理快捷键、托盘等运行时状态。
- **安全**：`tauri.conf.json` 收紧 CSP（允许 `hongguo-stream:` / `hongguo-local:` / `http://127.0.0.1:*` 及 `http://hongguo-*.localhost` 媒体与连接）；`capabilities/default.json` 仅授予主窗口 `core:default`。

---

## 三、文件清单

| 路径 | 状态 | 职责 |
| --- | --- | --- |
| `src-tauri/src/main.rs` | 已更新 | 纯 Rust 入口：注册 189 个 `#[tauri::command]`（181 个桥接唯一通道 + 8 个内部命令），托管 `NativeState` / `PlaybackState` / `MediaState` / `HongguoState` / `AccountState` / `DownloadsState`，创建无边框主窗口并注入 `bridge.js` |
| `src-tauri/src/runtime.rs` | 新增 | 托盘、老板键/防偷窥模式、鼠标穿透、关闭/退出、快捷键分发、开机后台任务（公告、源包检查）与时间/UUID 工具 |
| `src-tauri/src/hotkeys.rs` | 新增 | Win32 `RegisterHotKey` 全局快捷键线程、窗口透明度、鼠标穿透与显示器工作区辅助 |
| `src-tauri/src/downloads.rs` | 新增 | 纯 Rust 下载引擎：任务持久化（`data.tasks.json`）、并发队列、流式下载/续传/重试、CENC 加密分集下载后解密、任务事件、磁盘扫描与目录清理 |
| `src-tauri/src/text_export.rs` | 新增 | 纯 Rust 后台文字导出：弹幕 / 评论 / 剧评 JSON 同目录原子写入、部分结果重试与跳过规则、任务快照校验、`text-export-done` 事件统计 |
| `src-tauri/src/source_pack.rs` | 新增 | 动态取源策略包：Ed25519 签名校验、主备公钥、镜像回退、回滚与启用开关 |
| `src-tauri/src/media_proxy.rs` | 已更新 | 回环媒体代理：本地文件 Range、远端直连转发、**CENC 加密远端流式 Range 解密**（无 Range 200 / 401/403/416 处理 / HEAD） |
| `src-tauri/src/hongguo/mp4_decrypt.rs` | 新增 | 纯 Rust CENC-AES-CTR MP4 解密：moov 重建（`encv`→`avc1/avc3/hvc1/hev1`、`enca`→`mp4a`、剔除 `sinf/senc/saio/saiz`、修正 `stco`）、整文件解密与流式区间解密 |
| `src-tauri/src/hongguo/*` | 新增/更新 | 签名、设备与风控请求、目录、搜索、推荐流、公开详情、评论、弹幕、在线播放解析、账号客户端（登录/收藏/历史/互动/消息/创作者/社交发布与删除）全部纯 Rust 实现 |
| `src-tauri/src/commands/account.rs` | 已更新 | 账号与社交命令；旧版 `account-host-*` 契约（扫码/短信/验证/退出/状态）与 `publish-social` / `delete-social-comment*` 全部 Rust 直连，保留 `accepted/rejected/unknown` 回执与幂等行为 |
| `src-tauri/src/commands/status.rs` | 已更新 | 应用更新占位（二创版本不连上游源）、诊断包、片源健康、合并/转码/NAS、下载批量与续集、`hongguo-download-batch` 入队并触发后台文字导出（`text-export-done`）、在线播放释放取消 |
| `src-tauri/src/commands/hongguo.rs` | 已更新 | 内容命令与 `hg_native_prepare_online_play`（候选清晰度/编码回退、在线缓存、流式解密探测、`prefetch`、取消映射、进度事件 `online-play-progress`） |
| `src-tauri/src/commands/core.rs` / `prefs.rs` / `library.rs` / `announcements.rs` / `ffmpeg.rs` / `media.rs` | 已更新 | 窗口、设置、播放进度与缓存、公告、FFmpeg 状态、媒体代理状态等原生命令 |
| `src-tauri/src/dpapi.rs` / `store.rs` / `paths.rs` / `downloader.rs` | 新增/更新 | Windows DPAPI 加密读写、JSON 持久化、`HG_USER_DATA` 路径解析、兼容转码/下载辅助 |
| `src-tauri/src/account_host.rs` | 已删除 | 旧 Python 账号宿主桥接（由 `commands/account.rs` 纯 Rust 实现取代） |
| `src-tauri/sidecar/*` | 已删除 | Node sidecar 与 Electron 兼容 shim（`index.cjs` / `shim.cjs` / `selftest.cjs`） |
| `src-tauri/tauri.conf.json` | 已更新 | `bundle.resources` 仅保留 `../source-packs/**/*` 与 `../announcements/**/*`；`targets: ["nsis"]`、`installMode: "currentUser"` |
| `scripts/gen-tauri-bridge.cjs` / `src-tauri/bridge/bridge.js` | 已更新 | 纯原生桥接生成，无 sidecar 回退分支 |
| `package.json` | 已更新 | 移除 `tauri:selftest`；保留 `gen:tauri-bridge` / `tauri:check` / `tauri:dev` / `tauri:build` |

---

## 四、功能完成度矩阵

| 模块 | 状态 | 说明 |
| --- | :---: | --- |
| **前端 IPC 桥接** | ✅ 已完成 | `bridge.js` 213 个方法全部有 Rust 映射；`npm run lint` 校验 213 方法 / 180 个 invoke 通道 / 180 个 handler 契约 |
| **持久化与设置** | ✅ 已完成 | `store.rs` + `prefs.rs`：设置、播放进度、自定义源、片源顺序、口味偏好、界面语言、代理、窗口缩放、老板键/穿透键等；Windows 敏感字段走 DPAPI |
| **窗口与桌面特性** | ✅ 已完成 | 无边框窗口、最小化/最大化/全屏/透明度、置顶、竖屏适配、疑似穿模鼠标穿透、老板键（隐藏/暂停媒体/恢复）、托盘菜单与关闭拦截、防休眠、单实例多窗口基础（主窗口 `main`） |
| **原生对话框 / 通知** | 🟡 仅 Windows 实测路径 | 通过 `handle_host_request` 调 PowerShell WinForms 对话框与 WinRT Toast（macOS/Linux 分支尚未验证） |
| **全局快捷键** | 🟡 仅 Windows | `hotkeys.rs` 使用 Win32 `RegisterHotKey` 消息线程，支持回调分发与注销回滚 |
| **媒体代理** | ✅ 已完成 | 本地文件 Range/HEAD/416；远端 URL Range 转发；加密远端流式解密与 CORS 头 |
| **在线播放** | ✅ 已完成 | 按 `openhongguo → SDK → App 动态策略 → 官网公开` 候选解析；H.264/HEVC 偏好与清晰度回退；加密分集流式解密失败回退整段下载解密缓存；`prefetch` 跳过整段回退；取消请求联动释放 |
| **下载引擎** | ✅ 已完成 | 多候选（各变体）依次尝试、加密分集下载后 CENC 解密、断点续传/重试/暂停全部/恢复/删除文件、批量与续集入队、NAS 导出、进度/完成/失败/停止事件 |
| **文字导出** | ✅ 已完成 | `hongguo-download-batch` 识别 `export: {danmaku, comments, reviews}`，后台导出 `.danmaku.json` / `.comments.json` / `{剧名}.reviews.json`，成功/失败/跳过/不可用/部分统计经 `text-export-done` 回报 |
| **内容服务** | ✅ 已完成 | 分类目录、官网/App 搜索、推荐流、新剧、全网搜索解析、公开详情（含剧评）、弹幕、评论、片源健康、首页热榜 |
| **账号与社交** | ✅ 已完成 | Web 登录、扫码登录/轮询/确认、短信登录/验证码/MFA 续验、退出、收藏/历史/点赞/预约/消息/创作者/进度上传；`publish-social` 与评论删除含幂等与不确定回执 |
| **动态取源（source pack）** | ✅ 已完成 | Ed25519 签名 JSON 校验、主备密钥、镜像回退、启用开关、手动检查与回滚、`source-pack-status` 事件 |
| **合并 / 转码 / 兼容缓存** | ✅ 已完成 | 合并任务与进度/完成/失败事件、取消、兼容转码进度事件、缓存统计与清理 |
| **应用更新** | 🟡 有意停用 | 二创版本不连接上游发行源：`get-app-update-state` 返回 `supported: false`；`check-app-update` 返回 `enabled: false`；`onAppUpdateState` 事件暂不推送 |
| **公告** | 🟡 二创配置 | 默认不连接上游公告源；保留本地公告偏好与读取接口 |
| **截图 / 诊断包** | ✅ 已完成 | 截图保存、诊断包导出（渲染层事件与运行信息） |
| **NSIS 打包** | 🟡 未实测 | `tauri.conf.json` 仅打包 `source-packs`/`announcements`；未运行 `tauri:build`，未验证安装/卸载与运行依赖 |

---

## 五、本轮修复与新增要点（2026-12-20 ～ 12-21）

1. **CENC 解密全链路**：新增 `hongguo/mp4_decrypt.rs`（AES-128-ECB 计数器密钥流、moov 重建、`stco` 偏移修正、整文件与流式解密）；下载引擎对带 `contentKey` 的分集自动解密；媒体代理新增 `EncryptedRemote` 流式 Range 解密。
2. **在线播放加密回退**：`hg_native_prepare_online_play` 探测流式解密，失败（非 `prefetch`）时回退整段下载解密到 `online-cache` 并本地代理播放；进度经 `online-play-progress` 上报；`release-online-play` 取消进行中的请求。
3. **纯 Rust 账号宿主与社交接口**：`commands/account.rs` 补齐旧版 `account-host-*`（状态/扫码/短信/续验/退出）与 `publish-social` / `delete-social-comment` / `delete-social-comment-status`；评论/弹幕/回复/剧评/剧评回复的发文载荷与 `accepted/rejected/unknown` 回执、请求幂等与删除日志对齐原 Python 行为。
4. **文字导出补齐**：新增 `text_export.rs` 并接入 `hongguo-download-batch`；修复该命令此前把 `export` 对象当布尔值解析、未发送 `text-export-done` 的缺口。
5. **移除 Node/Python 依赖**：删除 sidecar、`account_host.rs` 与打包资源中的 JS 源码；`bridge.js` 不再回退 sidecar。
6. **单元测试修复**：修复 Unicode 字节切片风险（`redact_cookie_assignments` / `strip_urls`）、会话过期判定漏掉“会话已过期”、`xor_encode("24")` 断言错误；新增剧评/删除回执与文字导出文档测试。

---

## 六、验证记录

| 命令 | 结果 |
| --- | --- |
| `cargo check --offline --manifest-path src-tauri/Cargo.toml`（rsproxy 离线配置） | ✅ 通过，0 error / 0 warning |
| `cargo test --offline ...`（同上配置） | ✅ **51 passed / 0 failed**（含 `mp4_decrypt` 3 项、`account_client` 回执与载荷、`text_export` 3 项、签名黄金向量、DPAPI 等） |
| `cargo build --offline ...` | ✅ 通过（debug 可执行文件） |
| `npm run lint` | ✅ `check-code-hygiene: 229 source files + 5 JSON files passed`；IPC 契约 213 方法 / 180 invoke / 180 handler 通过 |
| `node scripts/gen-tauri-bridge.cjs` | ✅ 重新生成，213 methods，无 sidecar 回退 |
| `node scripts/check-render-smoke.cjs` | ✅ 13 个页面渲染冒烟通过 |
| `npx vite build` | ✅ 构建通过（4.80s） |
| 事件通道审计（bridge 事件 vs Rust `emit`） | `text-export-done` 已补齐；仅 `app-update-state` 因二创停用更新源而不推送（前端仅订阅/读取静态状态，无运行期故障） |
| 全量 `npm test` / `scripts/test.cjs` | ⏭️ 按用户要求不运行（耗时过长） |
| 可见 WebView2 窗口端到端播放/下载/账号验收 | ⏭️ 未执行（需人工或后续按发行门禁实测） |
| `npm run tauri:build`（NSIS 安装包） | ⏭️ 未执行 |

---

## 七、后续建议

1. **按发行门禁做桌面端人工验收**：普通启动 Tauri 版（不依赖测试参数），用真实红果短剧素材静音验证在线播放、切集、拖进度、全屏、老板键/穿透、下载（含加密分集解密与文字导出）、账号扫码/短信与重启持久化。
2. **打包验证**：运行 `npm run tauri:build` 生成 NSIS 安装包，核对 `source-packs`/`announcements` 资源、WebView2 运行依赖与卸载清理。
3. **跨平台**：当前对话框/通知/快捷键/DPAPI 为 Windows 路径；若扩展到 macOS/Linux，需要对应原生实现与验证。
4. **有意停用项**：应用更新与上游公告源保持二创配置；如需接入自有发布源，再按 6 小时间隔检查与 `app-update-state` 推送补齐。
5. **Electron 遗留**：根目录 Electron 入口、`main.js`、`src/native/*` 与 `scripts/` 仍保留给现有 Electron 发行与测试；Tauri crate 与打包资源不再引用它们（`scripts/sdk-playback/vendor/phone_account` 亦不被 Tauri 引用）。
