@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title 红果短剧 - 启动脚本
cd /d "%~dp0"

rem 自动补充常见的 Node.js / Rust PATH
if exist "C:\Program Files\nodejs\npm.cmd" set "PATH=C:\Program Files\nodejs;%PATH%"
if exist "D:\Program Files\nodejs\npm.cmd" set "PATH=D:\Program Files\nodejs;%PATH%"
if exist "%USERPROFILE%\.cargo\bin\cargo.exe" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

set "EXE=src-tauri\target\release\hongguo-drama.exe"
set "FAST_EXE=src-tauri\target\fast-release\hongguo-drama.exe"
set "MODE=%~1"

if /i "%MODE%"=="dev" goto start_dev
if /i "%MODE%"=="fast" goto start_fast
if /i "%MODE%"=="release" goto start_release

rem 无参数：在 fast-release 与 release 中自动选择最新构建的 exe 启动，避免误启旧包
set "PICKED="
if exist "%FAST_EXE%" if exist "%EXE%" (
  for /f "usebackq delims=" %%I in (powershell -NoProfile -Command "if ((Get-Item '%EXE%').LastWriteTime -ge (Get-Item '%FAST_EXE%').LastWriteTime) { '%EXE%' } else { '%FAST_EXE%' }") do set "PICKED=%%I"
) else if exist "%EXE%" (
  set "PICKED=%EXE%"
) else if exist "%FAST_EXE%" (
  set "PICKED=%FAST_EXE%"
)
if defined PICKED (
  echo [启动] 正在启动最新构建版本：!PICKED!
  start "" "!PICKED!"
  exit /b 0
)

echo [提示] 未找到发布版程序（%FAST_EXE% 或 %EXE%）
set /p "ASK=是否改为启动开发模式（npm run tauri:dev）？[Y/n]: "
if /i "!ASK!"=="n" (
  echo 请先双击「构建.bat」完成构建后再启动。
  pause
  exit /b 0
)
goto start_dev

:start_fast
if not exist "%FAST_EXE%" (
  echo [错误] 未找到快速发布版程序：%FAST_EXE%
  echo 请先运行「构建.bat」选择 [5] 或执行「构建.bat fast」。
  pause
  exit /b 1
)
echo [启动] 正在启动快速发布版红果短剧...
start "" "%FAST_EXE%"
exit /b 0

:start_release
if not exist "%EXE%" (
  echo [错误] 未找到发布版程序：%EXE%
  echo 请先运行「构建.bat」或「构建.bat full」完成构建。
  pause
  exit /b 1
)
echo [启动] 正在启动发布版红果短剧...
start "" "%EXE%"
exit /b 0

:start_dev
where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 npm，请先安装 Node.js 或将其加入系统 PATH。
  pause
  exit /b 1
)
where cargo >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 cargo，请先安装 Rust 工具链。
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo [准备] 检测到缺少 node_modules，正在安装依赖...
  call npm install
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)
echo ============================================
echo   红果短剧 - 开发模式（Vite + Tauri 2）
echo ============================================
call npm run tauri:dev
if errorlevel 1 (
  echo.
  echo [失败] 开发模式异常退出。
  pause
  exit /b 1
)
exit /b 0
