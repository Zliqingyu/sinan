#!/bin/bash
# macOS 双击启动。需要 Node.js 22+。
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "司南服务器版需要 Node.js 22 或更新版本：https://nodejs.org/"
  read -r -p "按回车关闭…" _
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "司南服务器版需要 Node.js 22 或更新版本（当前 $(node -v)）。"
  read -r -p "按回车关闭…" _
  exit 1
fi

export NODE_ENV="${NODE_ENV:-production}"
export SINAN_VERSION="${SINAN_VERSION:-$(cat VERSION 2>/dev/null || echo 0.0.0)}"
exec node server.cjs
