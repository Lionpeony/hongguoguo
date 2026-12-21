@echo off
rem Dev mode: locate Node.js automatically so npm works even before PATH refresh.
title Hongguo Drama - Dev Mode
cd /d "%~dp0"

set "NODE_DIR="
if exist "C:\Program Files\nodejs\npm.cmd" set "NODE_DIR=C:\Program Files\nodejs"
if not defined NODE_DIR if exist "D:\Program Files\nodejs\npm.cmd" set "NODE_DIR=D:\Program Files\nodejs"
if defined NODE_DIR set "PATH=%NODE_DIR%;%PATH%"

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js / npm was not found.
  echo Install Node.js or add its folder to PATH, then retry.
  pause
  exit /b 1
)

echo ============================================
echo  Hongguo Drama - Dev Mode
echo  React dev server + Tauri window
echo ============================================
echo.

if not exist node_modules (
  echo First run: installing dependencies...
  call npm install
  if errorlevel 1 (
    echo Dependency install failed. Check the network and retry.
    pause
    exit /b 1
  )
)

call npm run tauri:dev
if errorlevel 1 pause
