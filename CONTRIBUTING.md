# 贡献指南（Contributing）

欢迎向本项目提交 Issue 与 Pull Request！为保证代码质量与许可合规，请在参与前阅读以下规范：

## 开发环境准备

1. **Node.js `>= 22.12`**（推荐 22 LTS）与 npm（与 [package.json](package.json) `engines` 保持一致）。
2. 安装依赖：
   ```bash
   npm install
   ```
3. 启动开发模式：
   - 首次执行 `npm run dev` 或 `npm run build:react` 时，会通过 `scripts/setup-software-player.cjs` 从 `raw.githubusercontent.com` 拉取并校验 `@libmedia/avplayer` 的 Wasm 解码资源到 `public/software/`。
   - 若处于离线环境且本地已有 `public/software/` 缓存，可设置 `SKIP_SOFTWARE_SETUP=1` 跳过联网校验：
   ```bash
   npm run dev
   ```
4. 原生打包说明：干净源码克隆不包含 `build/ffmpeg/` 与 `build/sdk-playback/` 二进制文件，构建桌面安装包前需按 `README.md` 与 `docs/RELEASING.md` 准备对应平台产物。

## 提交前自检

在提交 Pull Request 前，请确保以下检查全部通过：

```bash
npm run lint
npm run build:react
node --test src/components/__tests__/*.mjs src/native/*.test.cjs src/main/modules/*.test.cjs
node src/components/check-ui-state.cjs
node scripts/check-calendar-playback.cjs
```

## 规范要求

- **许可证兼容**：本项目遵循 GNU GPL v3.0；引入第三方依赖或素材时必须更新 `THIRD-PARTY-NOTICES.md`。
- **禁止硬编码**：禁止在代码中提交个人路径、API Key、Cookie、Token 或登录凭据。
- **最小改动**：保持与现有目录结构及代码风格一致，新增或修改核心逻辑时补充对应单元测试。
