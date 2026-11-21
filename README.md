<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/08df6184-5ff3-4e27-b048-4d9c21109ef5

## 一行把这台机器接进来

```bash
curl -fsSL "<HUB>/api/agent/install.sh?code=<CODE>" | bash
```

Windows：`irm "<HUB>/api/agent/install.ps1?code=<CODE>" | iex`

配对码在控制台「设备 → 添加设备」生成，一次性。用 Claude Code 的话，仓库自带 skill（`.claude/skills/sinan-agent/`），直接说「把这台机器接到司南」即可。

实测数据（冷启动 / 空闲内存 / 首字延迟）见 [docs/benchmark.md](docs/benchmark.md)，可用 `node scripts/bench.mjs` 复现。

## Agent OS memory (built in)

Sinan ships the Living Agent OS memory contract natively — no Python, no MCP sidecar:

- `server/livingMemory.ts`: wake / recall / read / note / propose / dream, rollover, safe path handling
- Model tools in companion mode: `memory_recall`, `memory_read_lines`, `memory_note_today`, `memory_propose`, `agent_time`, `agent_context`, `agent_git_status`
- Memory home defaults to `data/living-agent`; set `SINAN_AGENT_HOME=/path/to/Agent-OS` to point it at an existing repo (`Brain/`, `MemoryPack/`)
- Durable memory still needs the user's confirmation (proposal card), same as the MCP original
- **Semantic search (optional)**: set an embeddings provider + model in the memory sheet, then rebuild the index. Unset or failing, recall falls back to keyword search.
- **Chat control mode**: 允许执行（直接在已连接电脑上跑命令/agent）/ 只读 / 关闭；能连上就代表已授权，不需要额外密码或逐条确认
- **Git sync (optional, off by default)**: enable it and give a remote/branch; memory writes are committed and pushed in the background.

## Install as an app (PWA)

The web UI ships a manifest and service worker, so it can be installed like a native app:

- **Android/Chrome**: open the site → menu → 安装应用 / Add to Home screen
- **iOS/Safari**: Share → 添加到主屏幕
- It opens standalone (no browser chrome); API and WebSocket traffic always bypass the cache.
- For a packaged build (Capacitor/Tauri) later, the same UI can be wrapped; the PWA is the zero-build first step.

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`
