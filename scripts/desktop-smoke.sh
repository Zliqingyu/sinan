#!/usr/bin/env bash
# Linux CI 冒烟：启动 AppImage 里的 Electron 壳，确认内置 hub 能响应。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="$(find "$ROOT/desktop/release" -maxdepth 1 -name '*.AppImage' | head -1)"
DATA="$(mktemp -d)"
LOG="$DATA/app.log"

if [ -z "$APP" ]; then
  echo "FAIL: 找不到 AppImage" >&2
  exit 1
fi

cleanup() {
  if [ -n "${LAUNCHER_PID:-}" ]; then
    kill "$LAUNCHER_PID" 2>/dev/null || true
  fi
  pkill -f "$APP" 2>/dev/null || true
  rm -rf "$DATA"
}
trap cleanup EXIT

chmod +x "$APP"
xvfb-run -a -s '-screen 0 1280x900x24' \
  "$APP" --appimage-extract-and-run --no-sandbox --disable-gpu \
  --user-data-dir="$DATA/userdata" >"$LOG" 2>&1 &
LAUNCHER_PID=$!

PORT=""
for _ in $(seq 1 60); do
  for candidate in 8420 8421 8422 3000 3001; do
    if curl -fsS -m 1 "http://127.0.0.1:$candidate/api/health" >/dev/null 2>&1; then
      PORT="$candidate"
      break 2
    fi
  done
  sleep 1
done

if [ -z "$PORT" ]; then
  echo "FAIL: Electron 壳没有拉起 hub" >&2
  tail -80 "$LOG" >&2 || true
  exit 1
fi

echo "OK: Electron 壳已启动，hub 在 $PORT"
curl -fsS "http://127.0.0.1:$PORT/api/health"
echo
