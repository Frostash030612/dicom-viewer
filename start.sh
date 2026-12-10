#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

echo "========================================================"
echo "  Cornerstone3D v5 医学影像阅片器（2D + 3D + MPR）"
echo "========================================================"

# 1. 检查 Node.js
if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未检测到 Node.js，请先安装 Node.js (推荐 v20 / v22 LTS): https://nodejs.org/"
  exit 1
fi
echo "[OK] 检测到 Node.js $(node -v)"

# 2. 检查 pnpm
if ! command -v pnpm >/dev/null 2>&1; then
  echo "[提示] 未检测到 pnpm，正在自动全局安装（使用 npmmirror 镜像）..."
  npm install -g pnpm --registry=https://registry.npmmirror.com
fi
echo "[OK] 检测到 pnpm v$(pnpm -v)"

# 3. 首次运行自动安装依赖
if [ ! -d "node_modules" ]; then
  echo "[首次启动] 正在安装依赖..."
  pnpm install
fi

# 4. 延迟 3 秒自动打开浏览器（兼容 macOS / Linux / WSL）
(
  sleep 3
  URL="http://localhost:5173"
  if grep -qi microsoft /proc/version 2>/dev/null && command -v cmd.exe >/dev/null 2>&1; then
    cmd.exe /c start "$URL" >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  fi
) &

echo "[启动中] 访问地址: http://localhost:5173（按 Ctrl+C 停止服务）"
pnpm dev
