#!/usr/bin/env bash
# 服务器包冒烟：解压归档，真实启动，确认版本和健康检查。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXPECTED="$(node -p "require('$ROOT/package.json').version")"
ARCHIVE="${1:-$(ls -t "$ROOT"/release/sinan-server-*-linux.tar.gz 2>/dev/null | head -1)}"
PORT="${PORT:-18468}"
TMP="$(mktemp -d)"
LOG="$TMP/server.log"

cleanup() {
  if [ -n "${SERVER_PID:-}" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

if [ -z "$ARCHIVE" ] || [ ! -f "$ARCHIVE" ]; then
  echo "FAIL: 找不到服务器包" >&2
  exit 1
fi

tar -xzf "$ARCHIVE" -C "$TMP"
DIR="$(find "$TMP" -maxdepth 1 -mindepth 1 -type d | head -1)"
if [ -z "$DIR" ]; then
  echo "FAIL: 归档里没有目录" >&2
  exit 1
fi

cd "$DIR"
PORT="$PORT" SINAN_DATA_DIR="$TMP/data" SINAN_DISABLE_AUTO_IMPORT=1 SINAN_ALLOW_AUTO_AUTH=1 \
  ./start.sh >"$LOG" 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 40); do
  if curl -fsS -m 1 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

if ! curl -fsS -m 2 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
  echo "FAIL: 服务器包没有启动" >&2
  tail -80 "$LOG" >&2 || true
  exit 1
fi

TOKEN="$(curl -fsS -X POST "http://127.0.0.1:$PORT/api/auth/auto" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).token||''))")"
ACTUAL="$(curl -fsS "http://127.0.0.1:$PORT/api/bootstrap" -H "Authorization: Bearer $TOKEN" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).version||''))")"

if [ "$ACTUAL" != "$EXPECTED" ]; then
  echo "FAIL: 版本应为 $EXPECTED，实际 $ACTUAL" >&2
  exit 1
fi

echo "OK: server package $ACTUAL starts on $PORT"
