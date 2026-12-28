# 第三方组件许可说明（Third-Party Notices）

适用项目：**红果映（HongguoYing）** — Flutter Windows 桌面端 + Rust 本地核心服务。
各第三方组件的版权归其各自作者所有，使用均遵循其原始开源许可证。

---

## 一、Flutter 桌面端主要依赖（`desktop-flutter/pubspec.yaml`）

| 组件 | 版本约束 | 许可证 | 项目地址 |
|---|---|---|---|
| Flutter SDK | `>=3.47` (验证 `3.50.4`) | BSD-3-Clause | https://github.com/flutter/flutter |
| `media_kit` | `^1.2.6` | MIT | https://github.com/media-kit/media-kit |
| `media_kit_video` | `^2.0.1` | MIT | https://github.com/media-kit/media-kit |
| `media_kit_libs_windows_video` (`libmpv`) | `^1.0.11` | MIT / GPL-2.0+ (mpv) | https://github.com/media-kit/media-kit |
| `window_manager` | `^0.7.2` | MIT | https://github.com/leanflutter/window_manager |
| `tray_manager` | `^0.5.0` | MIT | https://github.com/leanflutter/tray_manager |
| `smtc_windows` | `^1.1.0` | MIT | https://github.com/whynotmake-it/smtc_windows |
| `flutter_animate` | `^4.5.2` | MIT | https://github.com/gskinner/flutter_animate |
| `lucide_icons_flutter` | `^4.0.5` | ISC | https://github.com/lucide-icons/lucide |
| `shadcn_ui` | `^0.61.2` | MIT | https://github.com/nank1ro/flutter-shadcn-ui |
| `forui` | `^0.28.1` | MIT | https://github.com/forus-labs/forui |
| `figma_squircle` | `^0.6.3` | MIT | https://github.com/aloisdeniel/figma_squircle |
| `skeletonizer` | `^3.0.0` | MIT | https://github.com/Milad-Akarie/skeletonizer |
| `http` | `^1.7.0` | BSD-3-Clause | https://github.com/dart-lang/http |
| `cupertino_icons` | `^1.0.8` | MIT | https://github.com/flutter/packages |

---

## 二、Rust 核心服务主要依赖（`src-tauri/Cargo.toml`）

| 组件 | 版本约束 | 许可证 | 项目地址 |
|---|---|---|---|
| `tokio` | `1` | MIT | https://github.com/tokio-rs/tokio |
| `reqwest` (rustls) | `0.12` | MIT / Apache-2.0 | https://github.com/seanmonstar/reqwest |
| `serde` / `serde_json` | `1` | MIT / Apache-2.0 | https://github.com/serde-rs/serde |
| `ring` | `0.17` | ISC / OpenSSL | https://github.com/briansmith/ring |
| `futures-util` | `0.3` | MIT / Apache-2.0 | https://github.com/rust-lang/futures-rs |
| `base64` | `0.22` | MIT / Apache-2.0 | https://github.com/marshallpierce/rust-base64 |
| `md-5` / `sha2` / `aes` / `cbc` | `0.10` / `0.8` / `0.1` | MIT / Apache-2.0 | https://github.com/RustCrypto |
| `flate2` | `1` | MIT / Apache-2.0 | https://github.com/rust-lang/flate2-rs |
| `tauri` | `2` | MIT / Apache-2.0 | https://github.com/tauri-apps/tauri |
| `tauri-plugin-window-state` | `2` | MIT / Apache-2.0 | https://github.com/tauri-apps/plugins-workspace |
| `tauri-plugin-global-shortcut` | `2` | MIT / Apache-2.0 | https://github.com/tauri-apps/plugins-workspace |

完整传递依赖清单可通过 `flutter pub deps` 与 `cargo metadata`（或 `cargo-deny`）实时导出核验。

---

## 三、早期架构与协议研究参考

本项目在接口协议、签名算法及早期工程骨架上参考了以下开源项目（均按 GPL-3.0 保留归属说明，详见 [NOTICE](NOTICE)）：

- [jackotom/hongguo-drama](https://github.com/jackotom/hongguo-drama)
- [zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader)
- [327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)
- [woshishiq1/drpys](https://github.com/woshishiq1/drpys)
- [N3urda/hongguoTV](https://github.com/N3urda/hongguoTV)
- [Hululu007/drpy-node](https://github.com/Hululu007/drpy-node)

---

## 四、本项目自身

**红果映（HongguoYing）** 整体以 **GNU General Public License v3.0** 开源，详见根目录 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。
开源许可仅适用于源代码本身，不包含任何剧集、封面或音频等媒体内容。
