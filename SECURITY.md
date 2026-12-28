# 安全政策（Security Policy）

## 漏洞上报

如果您在 **红果映（HongguoYing）** 中发现安全漏洞（如路径穿越、命令注入、本地代理 SSRF 绕过、更新校验绕过或凭据泄露等）：

- 请**不要**直接在公开 Issue 中披露未修复的利用细节。
- 请通过 GitHub 仓库主页的 **Security Advisories（Private vulnerability reporting）** 私密提交报告，并附上：
  - 受影响的版本与系统环境
  - 最小复现步骤或 PoC
  - 预期影响范围

## 安全边界说明

- **本地核心通信**：Flutter 客户端与 Rust `hongguo-drama.exe --core-server` 仅绑定 `127.0.0.1` 回环地址，并使用每次启动随机生成的会话 Token 鉴权。
- **凭据存储**：账号登录凭据通过 **Windows DPAPI** 加密保存于本机，不以明文写入日志或配置导出。
- **自动更新校验**：客户端检查 GitHub Releases 更新，并在 Windows 安装包自动安装前执行 **SHA-256** 完整性校验。
- **本地媒体代理**：仅代理当前播放会话的媒体地址，不在日志中输出带签名的完整媒体 URL 或解密密钥。
- **源策略包**：仅接受带有效 **Ed25519 签名** 的策略包，不执行远程未签名脚本。
