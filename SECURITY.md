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
- Never enable `SINAN_ALLOW_AUTO_AUTH=1` on a public instance
- Keep the Host allowlist enabled; do not disable it to make a proxy work
- Run the hub and target agents with least privilege
- Treat `SINAN_DATA_DIR` as sensitive: it contains SQLite, vault keys and signing keys
- Keep backups encrypted and access-controlled

## Supported versions

Security fixes target the latest published beta. Older beta builds may not receive fixes.
