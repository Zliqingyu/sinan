#!/usr/bin/env bash
# 在 macOS 上装成 LaunchAgent（登录后自动启动，不需要 root）。
# 用法：./install-service-macos.sh [--uninstall]
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-3000}"
DATA_DIR="${SINAN_DATA_DIR:-$HOME/sinan-data}"
NODE_BIN="$(command -v node || true)"
LABEL="app.sinan.hub"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/sinan-hub.log"
DOMAIN="gui/$(id -u)"

if [ "${1:-}" = "--uninstall" ]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "已移除 sinan-hub LaunchAgent；数据仍在 $DATA_DIR"
  exit 0
fi

if [ -z "$NODE_BIN" ]; then
  echo "找不到 node，需要 Node.js 22+" >&2
  exit 1
fi

NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "需要 Node.js 22+（当前 $("$NODE_BIN" -v)）" >&2
  exit 1
fi

VERSION="$(cat "$APP_DIR/VERSION" 2>/dev/null || echo 0.0.0)"

# LaunchAgent 不会读 env 文件，由安装脚本解析；优先 server.env，只取这两个键，空值忽略。
ENV_FILE="$APP_DIR/server.env"
if [ ! -f "$ENV_FILE" ]; then
  ENV_FILE="$APP_DIR/.env"
fi
if [ -f "$ENV_FILE" ]; then
  while IFS='=' read -r key value || [ -n "${key:-}" ]; do
    case "$key" in ''|\#*) continue ;; esac
    key="$(printf '%s' "$key" | tr -d '[:space:]')"
    value="$(printf '%s' "${value:-}" | sed 's/^"//; s/"$//')"
    case "$key" in
      PORT) [ -n "$value" ] && PORT="$value" ;;
      SINAN_DATA_DIR) [ -n "$value" ] && DATA_DIR="$value" ;;
    esac
  done < "$ENV_FILE"
fi

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs" "$DATA_DIR"

xml_escape() {
  printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'
}

PLIST_CONTENT="<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">
<plist version=\"1.0\">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml_escape "$NODE_BIN")</string>
    <string>$(xml_escape "$APP_DIR/server.cjs")</string>
  </array>
  <key>WorkingDirectory</key><string>$(xml_escape "$APP_DIR")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key><string>production</string>
    <key>PORT</key><string>$PORT</string>
    <key>SINAN_VERSION</key><string>$VERSION</string>
    <key>SINAN_DATA_DIR</key><string>$(xml_escape "$DATA_DIR")</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$(xml_escape "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml_escape "$LOG")</string>
</dict>
</plist>"

if [ "${SINAN_INSTALL_DRY_RUN:-}" = "1" ]; then
  echo "$PLIST_CONTENT"
  exit 0
fi

printf '%s\n' "$PLIST_CONTENT" > "$PLIST"
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootstrap "$DOMAIN" "$PLIST"
launchctl enable "$DOMAIN/$LABEL"
launchctl kickstart -k "$DOMAIN/$LABEL"

echo
echo "已启动 sinan-hub（端口 $PORT，数据目录 $DATA_DIR）"
echo "日志： tail -f \"$LOG\""
echo "停止： launchctl bootout $DOMAIN/$LABEL"
