---
name: sinan-agent
description: Install and connect the Sinan agent on this machine so the Sinan console can list files, run user-approved commands, and open a terminal here. Use when the user says "connect this machine to Sinan", "install the sinan agent", "把这台机器接到司南", or wants to control this computer from the Sinan hub.
---

# Sinan agent — one-line install

Sinan's hub serves a zero-dependency Node agent (`agent.mjs`). Installing it is one command. The agent opens an **outbound** WebSocket to the hub, so no inbound port, VPN, or router change is needed.

## What you need

- The hub URL (for example `http://192.168.1.10:3000` on a LAN, or `https://sinan.example.com`)
- A pairing code from the Sinan console: **设备 → 添加设备**. Codes are short-lived and single-use.

## Install

macOS / Linux:

```bash
curl -fsSL "<HUB>/api/agent/install.sh?code=<CODE>" | bash
```

Windows (PowerShell):

```powershell
irm "<HUB>/api/agent/install.ps1?code=<CODE>" | iex
```

Requirement: Node.js 18+. The agent runs in the foreground; for a persistent connection, run it under systemd / launchd / Task Scheduler.

## Verify

1. The console's device list shows this machine as online.
2. Run a **read-only** probe first (list files, read a file). File writes and shell commands always require an explicit approval card in the console.

## Safety

- Never paste the pairing code into a public place; treat it like a one-time password.
- Restrict what the machine can reach: the agent runs with your user's permissions.
- Revoke the device in the console when you no longer need it.
