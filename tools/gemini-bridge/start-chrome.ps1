# 启动带远程调试端口 (9222) 的独立 Chrome 会话，用于复用 Gemini 登录态
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$profileDir = Join-Path $env:USERPROFILE "gemini-chrome-profile"

if (-not (Test-Path $chrome)) {
  Write-Error "未找到 Chrome: $chrome"
  exit 1
}

Start-Process -FilePath $chrome -ArgumentList @(
  "--remote-debugging-port=9222",
  "--user-data-dir=`"$profileDir`"",
  "https://gemini.google.com/app"
)
Write-Host "已启动调试版 Chrome，请确认已登录 Gemini 账号后再运行 npm start。"
