#!/usr/bin/env bash
# 在 Linux 服务器上把司南 hub 装成 systemd 用户服务（不需要 root）。
# 用法：在仓库根目录执行 bash scripts/install-hub.sh
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-3000}"
NODE_BIN="$(command -v node || true)"
DATA_DIR="${SINAN_DATA_DIR:-$HOME/sinan-data}"
UNIT_DIR="$HOME/.config/systemd/user"
UNIT="$UNIT_DIR/sinan-hub.service"

if [ -z "$NODE_BIN" ]; then
  echo "找不到 node，需要 Node.js 22+" >&2
  exit 1
fi

if [ ! -d "$REPO/dist" ]; then
  echo "dist/ 不存在，先在仓库里执行：npx bun install --frozen-lockfile && npm run build" >&2
  exit 1
fi

mkdir -p "$UNIT_DIR" "$DATA_DIR"

cat > "$UNIT" <<UNIT_EOF
[Unit]
Description=Sinan hub
After=network-online.target

[Service]
Type=simple
WorkingDirectory="$REPO"
Environment=NODE_ENV=production
Environment=PORT=$PORT
Environment="SINAN_DATA_DIR=$DATA_DIR"
ExecStart="$NODE_BIN" "$REPO/server.ts"
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
UNIT_EOF

systemctl --user daemon-reload
systemctl --user enable --now sinan-hub.service
loginctl enable-linger "$USER" >/dev/null 2>&1 || true

echo
echo "已启动 sinan-hub（端口 $PORT，数据目录 $DATA_DIR）"
systemctl --user --no-pager --lines=0 status sinan-hub.service || true
echo
echo "常用命令： systemctl --user restart sinan-hub   /   journalctl --user -u sinan-hub -f"
