#!/usr/bin/env bash
# Recompute SHA256SUMS across every asset in a release directory and sign it
# with the Sinan release GPG key.
#
# Usage:
#   SINAN_GPG_KEY=<fingerprint> \
#   SINAN_GPG_PASSPHRASE_FILE=~/.sinan-signing/gpg-passphrase.txt \
#   GNUPGHOME=~/.sinan-signing/gnupg \
#   bash scripts/finalize-release.sh release
#
# The directory must already contain the final assets. Existing SHA256SUMS and
# SHA256SUMS.asc are replaced.
set -euo pipefail

DIR="${1:-release}"
cd "$DIR"

if [ -z "${SINAN_GPG_KEY:-}" ]; then
  echo "SINAN_GPG_KEY is required (release key fingerprint)" >&2
  exit 1
fi

mapfile -t files < <(
  find . -maxdepth 1 -type f \
    ! -name 'SHA256SUMS' ! -name 'SHA256SUMS.asc' \
    -printf '%P\n' | LC_ALL=C sort
)

if [ "${#files[@]}" -eq 0 ]; then
  echo "no release assets found in $DIR" >&2
  exit 1
fi

sha256sum "${files[@]}" > SHA256SUMS

GPG_ARGS=(--batch --yes --local-user "$SINAN_GPG_KEY" --detach-sign --armor)
if [ -n "${SINAN_GPG_PASSPHRASE_FILE:-}" ]; then
  GPG_ARGS+=(--pinentry-mode loopback --passphrase-file "$SINAN_GPG_PASSPHRASE_FILE")
fi
gpg "${GPG_ARGS[@]}" --output SHA256SUMS.asc SHA256SUMS

echo "signed SHA256SUMS with $SINAN_GPG_KEY"
echo "assets: ${#files[@]}"
cat SHA256SUMS
