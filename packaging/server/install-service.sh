#!/usr/bin/env bash
# 在 Linux 上装成 systemd 用户服务，不需要 root。
# 用法：./install-service.sh [--uninstall]
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-3000}"
DATA_DIR="${SINAN_DATA_DIR:-$HOME/sinan-data}"
NODE_BIN="$(command -v node || true)"
UNIT_DIR="$HOME/.config/systemd/user"
UNIT="$UNIT_DIR/sinan-hub.service"

if [ "${1:-}" = "--uninstall" ]; then
  systemctl --user disable --now sinan-hub.service 2>/dev/null || true
  rm -f "$UNIT"
  systemctl --user daemon-reload 2>/dev/null || true
  echo "已移除 sinan-hub 服务；数据仍在 $DATA_DIR"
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

# 生产包用 server.env 存放令牌和状态目录；优先用它，没有时退回 .env。
ENV_FILE="$APP_DIR/server.env"
if [ ! -f "$ENV_FILE" ]; then
  ENV_FILE="$APP_DIR/.env"
fi

# 旧模板留下的空值会把安装默认值冲掉；只取非空值，和 macOS/Windows 脚本一致。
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

mkdir -p "$UNIT_DIR" "$DATA_DIR"

UNIT_CONTENT="[Unit]
Description=Sinan hub
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
# 先加载 env 文件，再用下面解析后的非空值覆盖，避免旧模板的空值冲掉默认目录。
EnvironmentFile=-$ENV_FILE
Environment=NODE_ENV=production
Environment=PORT=$PORT
Environment=SINAN_VERSION=$VERSION
Environment=\"SINAN_DATA_DIR=$DATA_DIR\"
ExecStart=\"$NODE_BIN\" \"$APP_DIR/server.cjs\"
Restart=always
RestartSec=3

[Install]
WantedBy=default.target"

if [ "${SINAN_INSTALL_DRY_RUN:-}" = "1" ]; then
  echo "$UNIT_CONTENT"
  exit 0
fi

printf '%s\n' "$UNIT_CONTENT" > "$UNIT"
systemctl --user daemon-reload
systemctl --user enable --now sinan-hub.service
loginctl enable-linger "$USER" >/dev/null 2>&1 || true

echo
echo "已启动 sinan-hub（端口 $PORT，数据目录 $DATA_DIR）"
systemctl --user --no-pager --lines=0 status sinan-hub.service || true
echo
echo "常用命令： systemctl --user restart sinan-hub   /   journalctl --user -u sinan-hub -f"
