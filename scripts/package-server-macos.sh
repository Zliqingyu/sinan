#!/usr/bin/env bash
# Build an installable .pkg for the headless Sinan server on macOS.
# Requires a staging/ directory prepared by CI (server.cjs + dist + scripts).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
VER="${1:-$(node -p "require('./package.json').version")}"
PKGVER="${VER#v}"
rm -rf pkgroot
mkdir -p "pkgroot/Applications/SinanServer"
cp -a staging/. "pkgroot/Applications/SinanServer/"
pkgbuild \
  --root pkgroot \
  --identifier com.zliqingyu.sinan.server \
  --version "$PKGVER" \
  --install-location / \
  --ownership recommended \
  "sinan-server-${VER}-macos.pkg"
echo "built sinan-server-${VER}-macos.pkg"
