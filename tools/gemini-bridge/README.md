# Gemini 本地单站点桥接器（支持 MCP + HTTP + CLI）

极简、单机、纯文本的 Gemini 网页端本地桥接工具（复用本地已登录的 Chrome 会话）。

## 前置准备

1. 启动带远程调试端口 (9222) 的独立 Chrome 会话：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\start-chrome.ps1
   ```
2. 首次在弹出的 Chrome 窗口中手动登录 `https://gemini.google.com/`（Cookie 持久保存在 `%USERPROFILE%\gemini-chrome-profile`）。

---

## 方式一：作为 MCP Server 使用（推荐接入 Antigravity / Claude Code 等）

MCP 入口文件：`gemini-mcp.mjs`（标准 stdio 传输），提供 2 个工具：
- `gemini_web_health`：检查本地 Chrome CDP 调试端口与落盘目录状态
- `gemini_web_task`：派发纯文本任务（`draft` / `research` / `analysis`）并落盘返回

客户端 `mcp_config.json` 配置示例：
```json
{
  "mcpServers": {
    "gemini-local-bridge": {
      "command": "node",
      "args": [
        "f:\\AI\\红果电脑端\\hongguo-drama-二创\\tools\\gemini-bridge\\gemini-mcp.mjs"
      ]
    }
  }
}
```

---

## 方式二：作为本地 HTTP 服务或 CLI 使用

### 启动 HTTP 服务
```powershell
npm start
# 默认监听 http://127.0.0.1:3899
```

### HTTP 接口调用
```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:3899/run" -Method POST -ContentType "application/json; charset=utf-8" -Body '{"type":"draft","prompt":"起草一份本地桥接器使用说明"}'
```

### CLI 单次调用
```powershell
node gemini-bridge.mjs --type analysis --prompt "分析以下日志的异常原因：..."
```

## 结果落盘

- 成功：`./gemini-bridge-data/results/YYYY-MM-DD/<taskId>.md`
- 失败/超时：`./gemini-bridge-data/results/YYYY-MM-DD/<taskId>.err.json`
