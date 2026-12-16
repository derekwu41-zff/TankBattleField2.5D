@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Tank Battle Field Server

rem 自动定位 WorkBuddy 内置 Node（避免误用系统里 ABI 147 的其它版本）
set "NODE_EXE="
for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do (
  if exist "%%D\node.exe" set "NODE_EXE=%%D\node.exe"
)
if not defined NODE_EXE (
  echo [错误] 未找到 WorkBuddy 内置 Node，请确认 WorkBuddy 已安装。
  pause
  exit /b 1
)
echo [信息] 使用 Node: %NODE_EXE%
"%NODE_EXE%" --version

rem 编译产物缺失时自动编译
if not exist "dist\app.js" (
  echo [信息] 未找到编译产物，先执行编译...
  "%NODE_EXE%" "%USERPROFILE%\.workbuddy\binaries\node\versions\22.23.4-6\node_modules\npm\bin\npm-cli.js" run build 2>nul || npm run build
)

echo [信息] 启动服务，监听 0.0.0.0:8080
"%NODE_EXE%" dist\app.js
pause
