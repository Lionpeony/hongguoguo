# macOS 签名、公证与 JIT Entitlements 指引

> 适用于 `红果短剧 · STUDIO`（Electron 44+）macOS Apple Silicon (`arm64`) 与 Intel (`x64`) 正式发行构建。

## 1. 为何必须配置 JIT Entitlements

Electron 44（V8 CodeRange）在开启 Hardened Runtime 后，若缺少以下权限，普通双击启动会在主进程或 Renderer/GPU Helper 初始化阶段触发 `EXC_BREAKPOINT` 崩溃（参见 `AGENTS.md` 8.2 教训记录）：

- `com.apple.security.cs.allow-jit`
- `com.apple.security.cs.allow-unsigned-executable-memory`
- `com.apple.security.cs.disable-library-validation`（如加载外部或未签名本地动态库时按需保留）

**硬性要求**：必须同时为 **主应用二进制** 以及所有 **Electron Helper（Renderer / GPU / Plugin）** 与内嵌 `hongguo-sdk-playback` / `ffmpeg` 可执行文件签名并附加对应 entitlements。

---

## 2. 本地签名与公证前准备

1. 在本地钥匙串安装有效的 `Developer ID Application` 证书。
2. 准备 Apple ID App-Specific Password（用于 `xcrun notarytool`）。
3. 构建前先准备双架构 FFmpeg 与 SDK 宿主：
   ```sh
   npm run setup:ffmpeg:mac
   ```
4. `package.json` 中 `build.mac` 默认 `identity: "-"` 与 `notarize: false`（供 CI/社区本地自签打包）；正式签名发行时通过环境变量或构建覆盖参数开启真实证书与公证。

---

## 3. 签名、公证与装订校验清单

1. **签名校验**：
   ```sh
   codesign --verify --deep --strict --verbose=2 "dist/mac-arm64/红果短剧.app"
   codesign -d --entitlements :- "dist/mac-arm64/红果短剧.app"
   ```
2. **公证提交与等待**：
   ```sh
   xcrun notarytool submit "dist/hongguo-downloader-8.5-mac-arm64.dmg" \
     --apple-id "<APPLE_ID>" --team-id "<TEAM_ID>" --password "<APP_PASSWORD>" --wait
   ```
3. **装订票据（Staple）**：
   ```sh
   xcrun stapler staple "dist/hongguo-downloader-8.5-mac-arm64.dmg"
   xcrun stapler validate "dist/hongguo-downloader-8.5-mac-arm64.dmg"
   ```
4. **最终可用性硬门禁**：
   - 必须挂载最终 `.dmg` 并将 `.app` 拖入临时/应用目录，通过 **普通双击或 LaunchServices** 启动（不得依赖 `--js-flags`、`--user-data-dir` 等测试参数）。
   - 验证首屏播放、1080P 静音连播、全屏与切集正常，再上传至 GitHub Draft Release（连同更新 ZIP 与 `latest-mac.yml`）。
