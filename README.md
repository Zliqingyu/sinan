# 司南 Sinan

**在手机上用你自己电脑上的 Claude Code / Codex / Gemini / pi。**

聊天窗口在你手上，执行、文件、终端在那台电脑上。数据、密钥、会话都留在电脑本地，模型用你自己的 key。

<p align="center">
  <img src="docs/screenshots/mobile-connect.png" width="240" alt="手机首次连接" />
  <img src="docs/screenshots/desktop-devices.png" width="520" alt="设备页" />
</p>
<p align="center">
  <img src="docs/screenshots/desktop-chat.png" width="520" alt="新对话" />
  <img src="docs/screenshots/desktop-settings.png" width="520" alt="设置" />
</p>

## 和现成方案比

| | 司南 | ChatGPT / DeepSeek App | 远程桌面（ToDesk、向日葵） | 只用 Claude Code |
|---|---|---|---|---|
| 跑在哪 | 你的电脑 | 厂商云端 | 你的电脑（传画面） | 你的电脑（终端） |
| 手机上能用 | ✅ 聊天 + 执行 + 文件 | ✅ 但只能聊天 | ✅ 但要拖一个桌面 | ❌ 得开终端 |
| 能碰你的文件/命令 | ✅ 授权后直接跑 | ❌ | ✅ 等于整台机器 | ✅ |
| 多台电脑 | ✅ 同时操作 | ❌ | 一台一个窗口 | 一台一个终端 |
| 模型 | 自己的 key，随便换 | 厂商定 | 无关 | 自己的 key |
| 数据落在哪 | 电脑本地 SQLite | 厂商服务器 | 你的电脑 | 电脑本地 |
| 长期记忆 / MCP | ✅ 内置 | 部分 | ❌ | 插件 |

一句话：**不是"云上再放一个聊天框"，是"手机上的遥控台 + 电脑上的执行端"。**

## 装

| 平台 | 怎么装 |
|---|---|
| Windows / macOS / Linux | 下载安装包（`.exe` / `.dmg` / `.AppImage`），自带 hub，装完直接用 |
| Linux / macOS / Windows 服务器（无界面） | 下载 CI 的 `sinan-server` 包，或 `npm run build:server`；详见 [docs/SERVER.md](docs/SERVER.md) |
| Android | 下载 APK，第一次打开填电脑地址（局域网 IP、Tailscale 名字、隧道地址都行，**不需要域名**） |
| iOS | Safari → 添加到主屏幕（PWA） |
| 任何浏览器 | 直接开电脑上的 hub 地址 |

安装包由 CI 打（`.github/workflows/build-apps.yml`，手动触发或打 `v*` tag），产物在 Actions 的 artifacts 里。

三种接法（A 上点「接入」、B 自己接入、只走 SSH）的区别、装了什么、怎么卸载，都在 [docs/REMOTE.md](docs/REMOTE.md)。

### 把一台电脑接进来（一行）

```bash
curl -fsSL "<HUB>/api/agent/install.sh?code=<CODE>" | bash
```

Windows：`irm "<HUB>/api/agent/install.ps1?code=<CODE>" | iex`

配对码在控制台「设备 → 添加设备」生成，有效期可选 30 分钟 / 1 小时 / 1 天 / 7 天 / 30 天 / 自定义，可选单次或多次。同一时间只保留一个有效码。用 Claude Code 的话仓库自带 skill（`.claude/skills/sinan-agent/`），直接说「把这台机器接到司南」即可。

### 一台电脑同时连多个 hub

```bash
node ~/.sinan-agent/agent.mjs   --hub ws://hub-a:3000/ws/agent   --hub ws://hub-b:3000/ws/agent
```

每个 hub 各有一份 device token，存在 `~/.sinan-agent/config.json` 的 `hubs` 数组里。第一次用 `--code` 配对：一次配一个，配对完再带另一个 hub 的码跑一次即可（已有 token 的 hub 会自动复用）。同一个 hub 上重复启动会被拒绝，不会互相顶掉。

### 体检

```bash
node scripts/doctor.mjs --hub http://192.168.1.10:3000
```

逐项检查 hub、数据库、密码、模型 key、在线电脑、记忆目录，未通过时退出码为 1，可以直接放进脚本或让 agent 自己跑。

```
司南 doctor · http://127.0.0.1:3000 · v0.3.2

✓ hub        hub 在跑（端口 3000）
✓ database   SQLite 可读写
✗ auth       还没设置控制台密码
             → 打开界面设置一个，否则同网段任何人都能进
✗ providers  没有可用的模型 API
             → 设置 → API 与模型 里加一个 key
✗ agents     还没有电脑连上来
             → 用配对码在那台电脑上跑一次安装命令
✓ memory     记忆目录可写
```

## 让 Claude Code / Codex 操作司南

hub 设一个 `SINAN_API_TOKEN`，把 MCP 接进 Claude Code / Codex，就能直接说"在办公机上跑 df -h""经它把 5432 转出来"。详见 [docs/AGENT.md](docs/AGENT.md)。

## 能干什么

- **手机聊天 + 遥控**：聊天走手机，需要动电脑时切「允许执行」，命令和 agent 直接在那台机器上跑，结果流式回传。
- **多台电脑一起操作**：`device_id` 填 `*` 就是所有在线电脑同时执行。
- **机器档案**：每台电脑的 Machine 标签页看身份、连接、Facts、机器知识和最近事件；支持手动采集（Linux/macOS/Windows）、知识新建/编辑/审核/归档/删除、机器元数据编辑、索引重建和显式删除机器。机器知识是本地 Markdown + FTS5，不做 RAG。
- **本机也是设备**：电脑端会把自己列进设备（本机 + 主机名），可以直接在本机发起智能体会话、读写文件、跑命令；手机端会被服务端拒绝操作 hub 所在电脑。
- **聊天即 agent**：电脑上装了 Claude Code / pi / Codex 等，Chat 默认直接用本机 Agent，不需要 API key；也可以切回 API 模型。「远程智能体」和「会话」合并成一个工作台，顶部菜单切换。Claude Code / pi 会话结束或 hub 重启后仍可续接（自动记住 session id），CLI 会话列表也可以「在这里续接」。
- **文件与终端**：列目录、读文件、上传下载（带进度条，走 SFTP 流式传输）、重命名、删除、改权限；终端支持多标签，带手机快捷键条。
- **主机自动发现**：hub 启动时（以及每 10 分钟）扫描 `~/.ssh/config` 和 Tailscale 在线设备，用你现有的密钥试登录一次；能登录的就自动出现在设备列表里，不用填表。和已有 agent 的机器按 hostname 去重。设置 → Vault → Hosts 里还可以手动扫局域网（只扫内网网段、只列 22 端口开着的机器）。
- **接入远程智能体**：在设备上点「接入」，A 用 SSH 直接跑 B 上的 agent，B 不需要知道 A 的地址、不开端口、不装服务；对方没有 Node 会自动装便携版到 `~/.sinan-agent/node`。也可以在 A 的「添加设备」里填 B 显示的地址 + 配对码，由 B 主动连回来。同一台机器只有一条设备。详见 [docs/REMOTE.md](docs/REMOTE.md)。
- **看看远程电脑装了什么**：SSH 主机自动读取它装了哪些智能体（CLI）（claude / codex / gemini / opencode / pi…），装了什么、版本、路径都列出来；缺的可以点「安装」，确认后通过 SSH 执行官方安装命令。注意：要把远端 CLI 当会话续接使用，仍需要那台机器上有 sinan-agent。
- **SSH 密钥**：Vault → Keychain 可以直接生成 Ed25519 密钥，公钥一键复制；导入私钥时指纹由 `ssh-keygen` 真算，不再用占位符。
- **Tailscale**：设置 → 通道显示是否安装/已连接，没装给官方下载入口。
- **通知**：设置里开关桌面通知；电脑离线、远程 Agent 等你确认/会话结束、Chat 回复完成时会提醒。
- **备份与恢复**：设置里导出/导入主机、密钥、Known Hosts、Snippets、转发规则、API 配置和 MCP 服务；可选是否带私钥和密码。
- **本地端口**：设置 → 通道可以改桌面版 hub 端口（默认 8420），保存后自动重启 hub。
- **更新检查**：设置里检查 GitHub 最新 release，有新版给下载入口（不做静默安装）。
- **2FA**：主机配置里可以存 TOTP 密钥（加密保存），服务器要验证码时自动生成 6 位码。
- **Agent Forwarding**：主机配置里勾选后，远端可直接用本机 ssh-agent 的密钥（Windows 走 Pageant）。
- **端口转发**：本地监听（`127.0.0.1:8080 → 10.8.0.34:5000`）、远端转发（在那台电脑上开端口）或 SOCKS5，经任意已配对电脑出去。
- **跳板机**：主机配置里选另一台主机做跳板，先连跳板再转发到目标。
- **长期记忆**：内置 Living Agent OS（wake / recall / note / propose / dream），关键词检索，可选 Git 同步。
- **MCP**：图形界面管理本地 stdio 和远程 HTTP / SSE MCP，聊天里直接调工具；支持从 Claude Code / Cursor / Gemini CLI / Codex / Magpie 的配置一键扫描导入，也能粘贴 `mcpServers` JSON、MCP URL 或 Chatbox `chatbox://mcp/install` 链接；手机端只能使用远程 HTTP / SSE，env 和请求头加密存储。
- **Skills**：设置 → 技能，扫描 `~/.claude/skills`、`~/.agents/skills`、`~/.codex/skills` 和 Magpie 技能库；支持 GitHub 仓库 / 单个 SKILL.md、Magpie `library.json`、Markdown / JSON 文本导入，导入前预览；同名文件不覆盖（自动加后缀）。手机端只能把 Skill 导入成对话技能，不写电脑目录。
- **上下文**：按模型真实窗口计算（1M 也照用），pi 式自动压缩，压缩三次后可一键开新会话并带上总结。
- **断线续传**：回答生成和连接解耦。手机切后台、网络闪断、锁屏后回到前台会自动用 `runId` 重连，补上漏掉的内容继续显示；只有点「停止」才会真正中止上游（`GET /api/chat/stream/:runId` + `POST /api/chat/runs/:runId/stop`）。
- **BYOK**：填 Base URL + API Key，点「获取模型」选一个就能用；要用本地 Ollama 这类内网端点，启动时加 `SINAN_ALLOW_PRIVATE_PROVIDERS=1`。

架构：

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

## 本地跑

需要 Node.js 22+。

```bash
npx bun install --frozen-lockfile
npm run dev        # http://localhost:3000
```

第一次打开会让你设控制台密码，然后去「设置 → API 与模型」填自己的 key。

打包：

```bash
npm run build                  # 前端
node scripts/build-desktop.mjs # hub 打成单文件 desktop/build/server.cjs
cd desktop && npm install && npx electron-builder   # 桌面安装包

npm run build:server           # 无界面服务器包 release/*.tar.gz / *.zip

npm run build && npx cap sync android               # 安卓工程
cd android && ./gradlew assembleDebug              # 需要 JDK 21 + Android SDK
```

在 Linux 服务器上用模拟器测 APK 的完整步骤见 [docs/android-testing.md](docs/android-testing.md)；实测数据见 [docs/benchmark.md](docs/benchmark.md)（`node scripts/bench.mjs` 可复现）。
