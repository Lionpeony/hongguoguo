@echo off
rem Launch packaged Tauri build (npm run tauri:build).
chcp 65001 >nul
cd /d "%~dp0"
if exist "src-tauri\target\release\hongguo-drama.exe" (
  start "" "src-tauri\target\release\hongguo-drama.exe"
  exit /b 0
)
echo 未找到已打包的程序。请先执行 npm run tauri:build，或双击「开发模式.bat」。
pause
