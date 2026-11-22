# 司南 Sinan

手机上的 Claude/DeepSeek 式聊天窗口，连着你自己电脑上的 agent 和会话：聊天、下命令、看结果、管记忆，都在一个 App 里。

## 结构（先看这个）

```
┌────────────┐        HTTPS / WebSocket        ┌──────────────────────────┐
│ 手机 App    │ ──────────────────────────────▶ │ 电脑上的 hub (server.ts)  │
│ 桌面 App    │ ◀────────────────────────────── │ SQLite + agent 通道       │
└────────────┘                                 └────────────┬─────────────┘
                                                            │ 出站 WSS
                                                  ┌─────────▼──────────┐
                                                  │ 电脑上的 agent      │
                                                  │ claude / codex / pi │
                                                  └────────────────────┘
```

- **hub** 跑在电脑上，所有数据、密钥、会话都在那台电脑的本地 SQLite 里。
- **手机 App / 桌面 App** 只是客户端。第一次启动填一次电脑地址：局域网 IP、Tailscale 名字、隧道地址都行——**不需要域名**。
- 桌面版自带 hub（双击即用，数据放系统用户目录）；手机版连桌面版那台电脑。

## 安装

| 平台 | 方式 | 说明 |
|---|---|---|
| Windows / macOS / Linux | `desktop/` 打出的安装包（NSIS / dmg / AppImage） | 自带 hub，装完直接用 |
| Android | `android/` 打出的 APK | 首次启动填电脑地址 |
| iOS | Safari → 添加到主屏幕（PWA） | 上架需要 Mac + 开发者账号 |
| 任何浏览器 | 直接开电脑上的 hub 地址 | 同源，无需填地址 |

安装包由 CI 打：`.github/workflows/build-apps.yml`（`workflow_dispatch` 手动触发，或打 `v*` tag）。产物在 Actions 的 artifacts 里。

在本机手动打：

```bash
npm run build                 # 前端
node scripts/build-desktop.mjs # 把 hub 打成单文件 desktop/build/server.cjs
cd desktop && npm install && npx electron-builder   # 需要 Electron 环境

npm run build && npx cap sync android               # 安卓工程
cd android && ./gradlew assembleDebug              # 需要 JDK 21 + Android SDK
```

`capacitor.config.ts` 里 `androidScheme: 'https'`，hub 已放行 `https://localhost`、`capacitor://localhost`、`tauri://localhost` 这些 App 源（`server.ts` 的 CORS 中间件），因此打包后的客户端能直接请求电脑上的 hub。局域网用 `http://`，所以安卓 manifest 开了 `usesCleartextTraffic`。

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

## 不用安装包的用法（PWA）

- **Android/Chrome**：打开 hub 地址 → 菜单 → 安装应用
- **iOS/Safari**：分享 → 添加到主屏幕
- 独立窗口打开，API 和 WebSocket 永远绕过缓存。

## Run Locally

**Prerequisites:** Node.js 22+

1. `npm install`（仓库用 bun 锁文件：`npx bun install --frozen-lockfile`）
2. `npm run dev` → http://localhost:3000
3. 打开后在「设置 → API 与模型」里填自己的 API key（也支持本地 Ollama / 兼容端点）
