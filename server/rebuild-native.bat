@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Rebuild better-sqlite3 (绑定当前 Node)

rem 当切换 Node 版本后出现 ABI 不匹配 / 找不到 bindings 时，双击本脚本。
rem 关键：必须用「要运行服务的那个 Node」重新编译原生模块。

set "NODE_EXE="
for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do (
  if exist "%%D\node.exe" set "NODE_EXE=%%D\node.exe"
)
if not defined NODE_EXE (
  echo [错误] 未找到 WorkBuddy 内置 Node。
  pause
  exit /b 1
)
echo [信息] 当前 Node:
"%NODE_EXE%" --version
echo [信息] ABI:
"%NODE_EXE%" -p "process.versions.modules"

echo [信息] 清理旧的 better-sqlite3 原生二进制...
if exist "node_modules\better-sqlite3\build" rmdir /s /q "node_modules\better-sqlite3\build"

echo [信息] 重新编译 (prebuild 或本地源码编译)...
call npm rebuild better-sqlite3

echo [信息] 验证加载...
"%NODE_EXE%" -e "const D=require('better-sqlite3');const d=new D(':memory:');console.log('OK sqlite',d.prepare('select sqlite_version() v').get().v);d.close();"

echo.
echo 完成后再双击 start.bat 启动服务。
pause
