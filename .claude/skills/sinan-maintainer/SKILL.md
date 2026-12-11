---
name: sinan-maintainer
description: Maintain Sinan's machine-centric architecture, permissions, and all-platform release pipeline. Use when changing Sinan code, machine identity, Facts/Knowledge/Events, Agent tools, desktop/server packaging, Android builds, or release/CI.
---

# Sinan maintainer

Read first, when relevant:

- `docs/MACHINES.md` — machine layer architecture and non-goals
- `docs/PARITY-0.7.0.md` — platform capability matrix and known gaps
- `docs/RELEASE-0.7.0.md` — release checklist
- `docs/RELEASE-NOTES-0.7.0.md` — user-facing behavior changes

## Commands

```bash
npm run lint          # tsc --noEmit
npm test              # 145+ tests, node:sqlite, Node 22+
npm run build         # Vite frontend
node scripts/build-server.mjs      # server .tar.gz / .zip
node scripts/build-desktop.mjs     # Electron server bundle
bash scripts/server-smoke.sh       # packaged server starts and reports version
bash scripts/desktop-smoke.sh      # Linux AppImage + Electron shell smoke
node scripts/package-release.mjs artifacts  # CI release assembly
```

CI: `.github/workflows/test.yml` runs lint/test/build on push and PR to `main`.
`.github/workflows/build-apps.yml` is manual/tag only and gates artifacts on its `test` job.

## Architecture invariants

- **Machine identity is separate from connections.** A device is a connection; a machine has a stable `machine_id`. Strong identifiers are `local_hub_id`, `linux_machine_id`, `darwin_platform_uuid`, `windows_smbios_uuid`, `agent_node_id`. Weak identifiers never auto-merge machines.
- **No automatic merge/split.** Conflicts require `keepSeparate`.
- **Loopback does not mean local hub.** An Agent or SSH device over a tunnel can have `127.0.0.1`. Only bind loopback to the local machine when there is no Agent evidence and no known different remote hostname.
- **Facts, Knowledge, Events are different things.**
  - Facts: observed snapshots, `latest_valid` vs `latest_attempt`, six sections, 6h scheduler.
  - Knowledge: Markdown source of truth, `proposed/approved/archived`; approval is required before Agent context.
  - Events: append-only machine events with trust (`verified/reported`), risk, redaction, dedupe, retention.
- **Non-goals:** no RAG/embeddings/vector DB, no centralized SaaS, no custom domain/public TLS requirement. Target LAN, Tailscale, SSH tunnels. Phone is a client, not an execution host.
- **Server edition requires Node.js 22+** and does not bundle Node.

## Permissions and security

- `extExec` and `roOutside` are enforced in `createPendingDeviceAction`:
  - remote Agent actions require `extExec`;
  - `roOutside` blocks writes outside absolute `workdirs`, including `..` traversal and unknown absolute workdirs.
- Direct user console actions (terminal, file manager) are user-initiated and are not the Agent approval path.
- Keep Host/DNS-rebinding guard, SSRF checks, single-instance data-directory lock, and 700/600 permissions intact.
- Never kill or restart the Feishu bridge; it hosts the agent. Only the user may restart it manually.

## Release rules

- Desktop and server are two artifacts from the same `server.cjs` + `dist`.
- Android: use the local/default debug keystore or a CI-managed keystore from secrets; never commit a signing key. Bump `versionCode` every build. If the debug signing key changes, warn users about a one-time uninstall.
- macOS desktop builds a universal DMG; Windows is x64 NSIS; Linux is x86_64 AppImage.
- Server archives: Linux/macOS `.tar.gz`, Windows `.zip`, with start/service scripts.
- Every release needs `SHA256SUMS`, `RELEASE.json`, and `verify/` evidence.
- CI artifacts are the source of truth; do not hand-edit release binaries.

## Review checklist

1. Does the change preserve machine isolation on loopback/tunnel/Relay?
2. Are strong identifiers still preferred over weak ones?
3. Are Agent write/exec paths still gated by approval + `extExec` + `roOutside`?
4. Do Facts still avoid fabricating data on unsupported/failed probes?
5. Is Knowledge still Markdown + proposed/approved, never silently approved?
6. Did `npm run lint`, `npm test`, `npm run build` pass?
7. If packaging changed, did server/desktop smoke and release assembly pass?
8. Update `docs/RELEASE-NOTES` when behavior changes for users.
