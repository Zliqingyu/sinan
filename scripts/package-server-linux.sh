#!/usr/bin/env bash
# Build an installable .deb for the headless Sinan server on Linux.
# Requires a staging/ directory prepared by CI (server.cjs + dist + scripts).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
VER="${1:-$(node -p "require('./package.json').version")}"
PKGVER="${VER#v}"
rm -rf debroot
mkdir -p debroot/DEBIAN debroot/opt/sinan debroot/usr/local/bin
cp -a staging/. debroot/opt/sinan/
cat > debroot/DEBIAN/control <<EOF
Package: sinan-server
Version: $PKGVER
Section: utils
Priority: optional
Architecture: amd64
Depends: nodejs (>= 22)
Maintainer: Sinan contributors <zliqingyu@users.noreply.github.com>
Description: Sinan headless hub server
 Node.js 22+ is required. Files install to /opt/sinan.
EOF
cat > debroot/usr/local/bin/sinan-server <<'EOF'
#!/bin/sh
exec /opt/sinan/start.sh "$@"
EOF
chmod +x debroot/usr/local/bin/sinan-server debroot/opt/sinan/start.sh debroot/opt/sinan/install-service.sh 2>/dev/null || true
dpkg-deb --root-owner-group --build debroot "sinan-server-${VER}-linux-amd64.deb"
echo "built sinan-server-${VER}-linux-amd64.deb"
