@echo off
chcp 65001 >nul
title Cornerstone3D 医学影像阅片器 - 一键启动

cd /d "%~dp0"

echo ========================================================
echo   Cornerstone3D v5 医学影像阅片器（2D + 3D + MPR）
echo ========================================================
echo.

:: 1. 检查 Node.js
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [错误] 未检测到 Node.js！
    echo 请先安装 Node.js (推荐 v20 / v22 LTS): https://nodejs.org/
    echo 安装完成后重新双击本文件即可。
    echo.
    pause
    exit /b 1
)

for /f "delims=" %%v in ('node -v') do set NODE_VER=%%v
echo [OK] 检测到 Node.js %NODE_VER%

:: 2. 检查 pnpm（若未安装则自动通过 npm 安装）
where pnpm >nul 2>nul
if %errorlevel% neq 0 (
    echo [提示] 未检测到 pnpm，正在自动为您全局安装 pnpm（使用 npmmirror 镜像）...
    call npm install -g pnpm --registry=https://registry.npmmirror.com
    if %errorlevel% neq 0 (
        echo [错误] pnpm 安装失败，请检查网络连接后重试。
        pause
        exit /b 1
    )
)

for /f "delims=" %%p in ('pnpm -v') do set PNPM_VER=%%p
echo [OK] 检测到 pnpm v%PNPM_VER%

:: 3. 首次运行自动安装依赖
if not exist "node_modules" (
    echo.
    echo [首次启动] 正在通过 pnpm 安装项目依赖，请稍候...
    call pnpm install
    if %errorlevel% neq 0 (
        echo [错误] 依赖安装失败，请检查网络或代理后重试。
        pause
        exit /b 1
    )
)

:: 4. 后台延迟 3 秒自动打开默认浏览器，前台启动 Vite 开发服务
echo.
echo [启动中] 正在启动本地服务 (http://localhost:5173) ...
echo [提示] 浏览器将在 3 秒后自动打开；关闭本窗口即可停止服务。
echo.
start "" /b cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:5173"

call pnpm dev
if %errorlevel% neq 0 (
    echo.
    echo [错误] 服务异常退出，请查看上方日志。
    pause
)
