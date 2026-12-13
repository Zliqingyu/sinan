# Security Policy

Sinan can execute commands, read and write files, and hold SSH credentials.
Treat the hub as an administration surface, not as a public website.

## Reporting a vulnerability

Please report security and privacy issues privately to the maintainer.
Do not open a public issue containing:

- API tokens, SSH private keys, passwords or vault keys
- internal IP addresses, hostnames or Tailscale identifiers
- a working exploit against a deployed instance

Include the version, platform, reproduction steps and a minimal log excerpt
with secrets removed.

## Public deployment baseline

- Set `SINAN_API_TOKEN` before exposing the hub outside localhost
- Terminate HTTPS at a reverse proxy; do not expose plain HTTP to the internet
- Without an API token, auto-login is restricted to loopback and Tailscale sources; do not rely on it for LAN or public exposure
- The device code and verification code are admin-equivalent connection credentials. Refresh the verification code if it may have leaked; existing sessions remain valid until they expire (12 hours)
- Keep the Host allowlist enabled; do not disable it to make a proxy work
- Run the hub and target agents with least privilege
- Treat `SINAN_DATA_DIR` as sensitive: it contains SQLite, vault keys and signing keys
- Keep backups encrypted and access-controlled

## Release signing

- The Android APK is signed with the Sinan release key (RSA 4096, SHA-256).
  The private key is kept in the CI secret store and an offline backup; it is
  never committed to the repository.
- Every release asset is listed in `SHA256SUMS`, and `SHA256SUMS` is signed with
  the Sinan release GPG key.

GPG key fingerprint:

```text
09E6 D65A 1D1E AAA7 8889  225E 4E25 FF4E FDC5 B03D
```

Public key: [`docs/signing-key.asc`](docs/signing-key.asc)

Verify a release:

```bash
gpg --import docs/signing-key.asc
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum -c SHA256SUMS
```

Windows `.exe` and macOS `.pkg` / `.dmg` packages are currently unsigned at the
platform level; they are covered by the signed checksums above. If Windows and
macOS code-signing certificates are configured as repository secrets, CI signs
those packages automatically.

## Supported versions

Security fixes target the latest published beta. Older beta builds may not receive fixes.
