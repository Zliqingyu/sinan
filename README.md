# 司南 Sinan

<p align="center">
  <img src="public/icons/icon-512.png" width="128" alt="司南图标" />
</p>

**手机上的遥控台，电脑上的执行端。**

聊天窗口握在你手里，命令、文件、智能体都留在你自己的电脑上。密钥和会话数据本地保存，模型用你自己的 key（BYOK）。

## 定位

| | 司南 | ChatGPT / DeepSeek App | 远程桌面 | 只用 Claude Code |
|---|---|---|---|---|
| 跑在哪 | 你的电脑 | 厂商云端 | 你的电脑（传画面） | 你的电脑（终端） |
| 手机上用 | ✅ 聊天 + 执行 + 文件 | ✅ 只能聊天 | ✅ 但要托一个桌面 | ❌ 得开终端 |
| 碰你的文件/命令 | ✅ 授权后直接跑 | ❌ | ✅ 等于整台机器 | ✅ |
| 多台电脑 | ✅ 同时操作 | ❌ | 一台一个窗口 | 一台一个终端 |
| 模型 | 自己的 key，随便换 | 厂商定 | 无关 | 自己的 key |
| 数据落在哪 | 本地 SQLite | 厂商服务器 | 你的电脑 | 本地 |

一句话：**不是云上再放一个聊天框，是手机上的遥控台 + 电脑上的执行端。**

## 图标

当前图标是星图 / 曲线节点设计（母版 `desktop/icon-master.png`，4096×4096）。它已用于源码 `public/icons/` 和 GitHub Release 上的**服务端安装包**；桌面端 / 移动端安装包会在下一次全平台构建时同步。

## 安装

| 平台 | 入口 |
|---|---|
| Windows / macOS / Linux 桌面版 | GitHub Release 的 `.exe` / `.dmg` / `.AppImage`（由 `build-apps` 构建） |
| **服务器版（无界面）** | GitHub Release `v0.7.0-beta.8` 的 `.exe` 安装向导 / `.pkg` / `.deb` |
| Android | Release 里的 APK；首次打开填电脑地址（局域网 IP / Tailscale 名字 / 隧道地址都行） |
| iOS | Safari 打开 → 添加到主屏幕（PWA） |
| 任何浏览器 | 直接打开电脑上 hub 的地址 |

服务端需要 **Node.js 22+**；安装包不内置 Node。服务器版的三个安装版：

- `sinan-server-0.7.0-beta.8-windows-x64-setup.exe`（Inno Setup，自动注册 SinanHub 计划任务）
- `sinan-server-0.7.0-beta.8-macos.pkg`
- `sinan-server-0.7.0-beta.8-linux-amd64.deb`

## 三种接法（统一口令授权）

1. **SSH 直连**：A 能 SSH 到 B，B 直接出现在设备列表，终端 / 文件 / 命令都走 SSH。
2. **点「接入」**：把 B 的 CLI 会话通过 stdio agent 接到 Chat；B 不开端口、不装服务。
3. **常驻 agent**：B 主动外连 A，适合没有入站条件的机器；首次控制时输入 B 上设置的口令，记住后复用。

三者共用同一套 `machine_id` 授权；设备是连接、机器是身份，弱标识不会自动合并。详见 [docs/REMOTE.md](docs/REMOTE.md)。

## 能干什么

- **手机聊天 + 遥控**：需要动电脑时切「允许执行」，命令和 agent 直接在那台机器上跑。
- **多台电脑**：`device_id` 填 `*` 就是所有在线电脑同时执行。
- **机器档案**：Machine 标签页看身份、连接、Facts、机器知识、Events；知识是 Markdown + FTS5，不做 RAG。
- **文件与终端**：列目录、读写、上传下载、改权限；终端多标签，带手机快捷键条。
- **长期记忆 / 梦境**：今日记忆、长期房间、dream 蒸馏在同一页。
- **MCP / Skills**：图形化管理 stdio 与 HTTP/SSE MCP，扫描 Claude Code / Codex / Gemini CLI 等配置；Skills 可从仓库 / Markdown / JSON 导入。
- **端口转发 / 跳板机**：本地、远端、SOCKS5，经已配对电脑出去。
- **BYOK**：填 Base URL + API Key 即可；内网端点（Ollama 等）加 `SINAN_ALLOW_PRIVATE_PROVIDERS=1`。
- **断线续传**：网络闪断后用 `runId` 自动续上输出。

## 安全边界

- 本机设备由服务端拒绝手机直接控制 hub 所在电脑。
- `extExec` / `roOutside` 控制 Agent 的远程执行与工作目录外写入。
- 可设 `SINAN_API_TOKEN` 强制鉴权；不要关掉 Host 白名单把 3000 直接暴露公网。
- 数据目录含数据库、密钥、vault key / signing key，备份时按敏感文件处理。

## 本地跑 / 打包

需要 Node.js 22+。

```bash
npx bun install --frozen-lockfile
npm run dev        # http://localhost:3000
```

```bash
npm run build                  # 前端
node scripts/build-desktop.mjs # 桌面 hub 单文件
npm run build:server           # 服务器包 / 安装器素材
npx cap sync android && cd android && ./gradlew assembleDebug
```

详细运维说明见 [docs/SERVER.md](docs/SERVER.md)、[docs/AGENT.md](docs/AGENT.md)、[docs/MACHINES.md](docs/MACHINES.md)。
