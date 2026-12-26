# Sinan (司南)

English | [简体中文](README.md)

<p align="center">
  <img src="public/icons/icon-512.png" width="128" alt="Sinan icon" />
</p>

**A control deck on your phone, an execution endpoint on your computer.**

The chat window stays in your hand; commands, files and agents stay on your own machine. Keys and conversation data are stored locally, and models use your own API key (BYOK).

> **Public beta.** The core hub, web UI, Linux server, SSH fallback and local CLI-agent invocation have basic verification. Windows/macOS installers, the Android APK, real-device pairing, Tailscale, port forwarding, MCP/Skills and long-running sessions still need more testing. Testers are welcome, but please read the security boundary first.

## What it is not

- Not a cloud SaaS: there is no central server storing your conversations
- Not a remote desktop: it sends commands, files and agent events, not a full screen stream
- Not chat-only: it can run commands, read/write files, and invoke local CLI agents such as Claude Code and pi on machines you authorize

## Architecture

```text
Phone / browser / desktop client
        │  HTTP / WebSocket
        ▼
   Sinan Hub (local SQLite, auth, devices and agent sessions)
        │
        ├── SSH direct ──────────────► target computer
        ├── stdio agent (temporary) ─► CLI sessions on target
        └── persistent agent (outbound) ► target computer
```

One hub can manage multiple computers. A device is a connection; a machine is an identity. Weak identifiers are never merged automatically.

## Status

| Feature | Status |
|---|---|
| Linux hub / web UI | ✅ Verified |
| SSH direct / `~/.ssh/config` auto-import | ✅ Verified |
| Local Claude Code / pi invocation | ✅ Verified |
| Linux server build | ✅ Verified |
| Automated tests | ✅ 235 passed |
| Windows / macOS installers | ⚠️ Built, not fully verified on real devices |
| Android APK / phone pairing | ⚠️ Not fully verified on real devices |
| Persistent agent / remote files / terminal | ⚠️ Partially verified |
| Tailscale / port forwarding / MCP / Skills | ⚠️ Needs more testing |
| Long-running sessions / reconnect / concurrency | ⚠️ Needs testing |

**The reference path is Linux server + browser.** Other platforms are welcome for testing, but should not be treated as a finished product.

## Install

Download the appropriate package from [GitHub Releases](https://github.com/Zliqingyu/sinan/releases).

| Platform | Entry point |
|---|---|
| Headless server | Linux / macOS `.deb` / `.pkg` installers, Windows `.exe` installer, or archives |
| Windows / macOS / Linux desktop | `.exe` / `.dmg` / `.AppImage` from Releases |
| Android | APK from Releases |
| iOS | Open the hub URL in Safari → Add to Home Screen (PWA) |
| Any browser | Open the hub URL directly |

Windows and macOS installers are not platform-signed yet; the system may warn about an unknown developer. The Android APK is signed with the Sinan release key. Verify `SHA256SUMS` after downloading.

The server requires **Node.js 22+**. Installers do not bundle a Node runtime.

Opening the hub locally (desktop app or on the server itself) logs in automatically; no API token is needed. Phones and other computers also log in automatically over Tailscale. For LAN or public access, enter the single **pairing code** shown at the top of the Devices page. The same pairing code also connects another Sinan to this computer and can be copied or reset there.

## Signing and verification

- The Android APK is signed with the Sinan release key (RSA 4096 / SHA-256), not a debug key.
- Every release includes `SHA256SUMS` and a detached `SHA256SUMS.asc` signature covering all assets.
- Windows `.exe` and macOS `.pkg` / `.dmg` are not platform-code-signed yet; they are covered by the checksums above.

GPG fingerprint:

```text
09E6 D65A 1D1E AAA7 8889  225E 4E25 FF4E FDC5 B03D
```

Public key: [docs/signing-key.asc](docs/signing-key.asc)

```bash
gpg --import docs/signing-key.asc
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum -c SHA256SUMS
```

## Three ways to connect

1. **SSH direct**: A can SSH to B; B appears in the device list. Terminal, files and commands use SSH.
2. **Attach**: connect B's CLI session to Chat through a stdio agent. B opens no port and installs no service.
3. **Persistent agent**: B dials out to A, suitable for machines without inbound access. Enter the password set on B the first time; it is reused after that.

All three share the same `machine_id` authorization. A device is a connection; a machine is an identity. Weak identifiers are never merged automatically. See [docs/REMOTE.md](docs/REMOTE.md).

## What it can do

- **Chat + remote control from your phone**: switch on "allow execution" when needed; commands and agents run on that machine.
- **Multiple computers**: use `device_id = "*"` to run on all online computers.
- **Machine dossier**: identity, connections, Facts, machine knowledge and Events on the Machine page. Knowledge is Markdown + FTS5, not RAG.
- **Files and terminal**: list directories, read/write, upload/download, change permissions; multi-tab terminal with a mobile shortcut bar.
- **Long-term memory / dream**: today's memory, long-term rooms and dream distillation on one page.
- **MCP / Skills**: manage stdio and HTTP/SSE MCP servers, scan Claude Code / Codex / Gemini CLI configs, and import Skills from repositories, Markdown or JSON.
- **Port forwarding / jump host**: local, remote and SOCKS5 through a paired computer.
- **BYOK**: fill in Base URL + API Key. For private endpoints such as Ollama, set `SINAN_ALLOW_PRIVATE_PROVIDERS=1`.
- **Resume after disconnect**: reconnect with a `runId` and continue receiving output.

## Security boundary

Sinan can execute commands and read/write files on target machines. **Do not treat it as a service that can be exposed to the public internet without protection.**

- A public deployment should use HTTPS / a reverse proxy and rotate the pairing code on the Devices page; do not expose the hub directly to the public internet without TLS
- Loopback and Tailscale auto-login is on by default; LAN and public sources are never trusted automatically and must log in with the pairing code
- Do not disable the Host allowlist and expose port 3000 directly
- The data directory contains the database, keys, vault key and signing key; treat backups as sensitive
- Remote execution and writes outside the working directory are controlled by agent permissions; run target machines with least privilege
- For vulnerabilities or security issues, contact the maintainer privately. Do not paste keys, tokens or internal addresses into a public issue

More: [docs/SERVER.md](docs/SERVER.md), [docs/AGENT.md](docs/AGENT.md), [docs/MACHINES.md](docs/MACHINES.md).

## Local development

Node.js 22+ is required.

```bash
npm install
npm run dev        # http://localhost:3000
```

Build:

```bash
npm run build                  # web frontend
node scripts/build-desktop.mjs # desktop hub bundle
npm run build:server           # server package / installer assets
npx cap sync android && cd android && ./gradlew assembleDebug
```

Android builds need `~/.android/debug.keystore`; CI generates one automatically. If missing locally, create it with `keytool -genkeypair`; never commit it.

Tests:

```bash
npm run lint
npm test
```

## Testers welcome

This is a public beta; many real-device flows have not been fully verified. Please report:

- Your OS / install method / reproduction steps
- Relevant logs (remove tokens, keys and internal addresses first)
- Which features work and which do not
- Security and privacy issues through a private channel

Please prioritize the Linux server + browser reference path. Windows, macOS, Android, Tailscale and persistent-agent testers are also welcome.

## License

[MIT](LICENSE)
