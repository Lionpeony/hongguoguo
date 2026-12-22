@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title 红果短剧 - 构建脚本
cd /d "%~dp0"

rem 自动补充常见的 Node.js / Rust PATH
if exist "C:\Program Files\nodejs\npm.cmd" set "PATH=C:\Program Files\nodejs;%PATH%"
if exist "D:\Program Files\nodejs\npm.cmd" set "PATH=D:\Program Files\nodejs;%PATH%"
if exist "%USERPROFILE%\.cargo\bin\cargo.exe" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 npm，请先安装 Node.js 或将其加入系统 PATH。
  pause
  exit /b 1
)

set "MODE=%~1"
if /i "%MODE%"=="" (
  echo ============================================
  echo   红果短剧 - 构建菜单
  echo ============================================
  echo   [1] 完整发布构建（lint + 前端 + Rust release exe）
  echo   [2] 打包安装包（npm run tauri:build）
  echo   [3] 仅构建前端（npm run build:react）
  echo   [4] 构建并分析前端包体（dist-react\stats.html）
  echo   [5] 快速发布构建（fast-release：关 LTO + 增量编译，日常推荐）
  echo ============================================
  set /p "CHOICE=请选择 [1-5]（直接回车默认 5）: "
  if "!CHOICE!"=="" set "CHOICE=5"
  if "!CHOICE!"=="1" set "MODE=full"
  if "!CHOICE!"=="2" set "MODE=installer"
  if "!CHOICE!"=="3" set "MODE=frontend"
  if "!CHOICE!"=="4" set "MODE=analyze"
  if "!CHOICE!"=="5" set "MODE=fast"
)

if /i "%MODE%"=="frontend" goto build_frontend
if /i "%MODE%"=="analyze" goto build_analyze
if /i "%MODE%"=="installer" goto build_installer
if /i "%MODE%"=="fast" goto build_fast
if /i "%MODE%"=="full" goto build_full

echo [错误] 未知参数：%MODE%（可选：fast / full / installer / frontend / analyze）
pause
exit /b 1

:ensure_deps
if not exist "node_modules" (
  echo [1/4] 检测到缺少 node_modules，正在安装依赖...
  call npm install
  if errorlevel 1 exit /b 1
)
exit /b 0

:build_frontend
call :ensure_deps || goto fail
echo [构建] 正在构建前端 dist-react...
call npm run build:react || goto fail
echo [完成] 前端构建成功：dist-react\
goto done

:build_analyze
call :ensure_deps || goto fail
echo [构建] 正在构建并生成包体分析报告...
call npm run analyze:react || goto fail
echo [完成] 报告已生成：dist-react\stats.html
goto done

:build_installer
call :ensure_deps || goto fail
where cargo >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 cargo，请先安装 Rust 工具链。
  goto fail
)
echo [构建] 正在运行代码卫生检查...
call node scripts\check-code-hygiene.cjs || goto fail
echo [构建] 正在执行 Tauri 2 打包（可能耗时数分钟）...
call npm run tauri:build || goto fail
echo [完成] 安装包位于：src-tauri\target\release\bundle\
goto done

:build_fast
call :ensure_deps || goto fail
where cargo >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 cargo，请先安装 Rust 工具链。
  goto fail
)
echo [1/3] 正在运行代码卫生检查...
call node scripts\check-code-hygiene.cjs || goto fail
echo [2/3] 正在构建前端 dist-react...
call npm run build:react || goto fail
echo [3/3] 正在编译 Rust fast-release 可执行文件（关闭 LTO + 增量编译）...
call cargo build --profile fast-release --manifest-path src-tauri\Cargo.toml || goto fail
echo.
if exist "src-tauri\target\fast-release\hongguo-drama.exe" (
  for %%F in ("src-tauri\target\fast-release\hongguo-drama.exe") do (
    echo [完成] 快速发布版构建成功：%%~fF（%%~zF 字节）
  )
) else (
  echo [完成] 构建命令已结束。
)
goto done

:build_full
call :ensure_deps || goto fail
where cargo >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 cargo，请先安装 Rust 工具链。
  goto fail
)
echo [1/3] 正在运行代码卫生检查...
call node scripts\check-code-hygiene.cjs || goto fail
echo [2/3] 正在构建前端 dist-react...
call npm run build:react || goto fail
echo [3/3] 正在编译 Rust Release 可执行文件（可能耗时数分钟）...
call cargo build --release --manifest-path src-tauri\Cargo.toml || goto fail
echo.
if exist "src-tauri\target\release\hongguo-drama.exe" (
  for %%F in ("src-tauri\target\release\hongguo-drama.exe") do (
    echo [完成] 发布版构建成功：%%~fF（%%~zF 字节）
  )
) else (
  echo [完成] 构建命令已结束。
)
goto done

:done
echo.
if "%~1"=="" pause
exit /b 0

:fail
echo.
echo [失败] 构建过程中出现错误，请查看上方日志。
if "%~1"=="" pause
exit /b 1
