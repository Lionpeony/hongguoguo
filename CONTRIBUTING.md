# 贡献指南（Contributing）

欢迎向 **红果映（HongguoYing）** 提交 Issue 与 Pull Request！为保证代码质量与许可合规，请在参与前阅读以下规范：

## 开发环境准备

- **Windows 10 / 11 (x64)**
- **Flutter SDK**（桌面 Windows 开发，当前验证版本 `3.50.4`）与 **Visual Studio 2022 C++ 构建工具**
- **Rust 稳定版工具链**（仅在修改 `src-tauri/` 核心服务时需要）

> 提示：若本地仓库路径包含中文，建议为 `desktop-flutter` 创建一个纯英文目录联接（Junction）后再执行 Flutter Windows 构建，以避免 MSBuild / `gen_snapshot` 路径编码问题。

## 常用构建命令

### 1. Flutter 桌面客户端（`desktop-flutter/`）

```powershell
cd desktop-flutter
flutter pub get
flutter build windows --release
```

产物位于：`desktop-flutter/build/windows/x64/runner/Release/hongguo_flutter.exe`。
运行时需确保同目录存在 `hongguo-drama.exe`（Rust `--core-server` 核心服务）。

### 2. Rust 核心服务（`src-tauri/`）

```powershell
cd src-tauri
cargo build --release
```

产物位于：`src-tauri/target/release/hongguo-drama.exe`。

## 提交前自检

在提交 Pull Request 前，请按改动范围运行对应检查：

```powershell
# Flutter 静态分析
cd desktop-flutter
flutter analyze --no-pub

# Rust 单元测试与静态检查
cd src-tauri
cargo test --quiet
cargo clippy --bins
```

涉及窗口、热键、小窗、隐身模式、切季或自动连播等交互改动时，请额外在本地 `hongguo_flutter.exe` 上实测关键路径并在 PR 中说明验证范围。

## 规范要求

- **许可证兼容**：本项目遵循 [GNU GPL v3.0](LICENSE)；引入新依赖或素材时请同步更新 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
- **保持仓库整洁**：不要提交构建产物、临时目录、锁文件无关变动或 IDE 私有配置。
- **禁止硬编码**：严禁在代码、日志、截图或 Issue 中提交个人路径、API Key、Cookie、Token 或登录凭据。
- **最小改动**：遵循现有目录结构与命名风格，避免顺手重写无关模块。
