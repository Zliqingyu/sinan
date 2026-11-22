# 把另一台电脑接进来

三种情况，选一种即可。界面上只有「接入」一个按钮，说明都放这里。

## 1. A 上点「接入」（A 用 SSH 主动装）

前提：A 能 SSH 到 B（`~/.ssh/config`、Tailscale 或手动加过主机）。B 上没有 Node 也可以：A 会自动下载官方便携版到 B 的 `~/.sinan-agent/node`，不装系统包、不改 PATH、不需要 root；已有的系统 Node 会优先复用。B 连不上 nodejs.org 时，改用 B 自己的「接入远程智能体」（用桌面版自带运行时）。

在 A 的设备页打开 B → 点「接入」。A 会先用 B 试连 A 的地址（你打开 A 用的地址、局域网 IP、Tailscale IP）：

- **B 能连到 A**：让 B 主动连 A，装成开机服务（Linux systemd / macOS LaunchAgent / Windows 计划任务）。B 上不开任何端口。
- **B 连不到 A**（两边都在 NAT 后面）：不装服务、不开端口。A 以后通过 SSH 在 B 上直接运行 `node ~/.sinan-agent/agent.mjs --stdio`，消息走 SSH 的 stdin/stdout。B 上只留一个 `agent.mjs`。

点「接入」的前提本来就是 A 能 SSH 到 B，所以 A→B 这条一定存在，不会出现两边都不通。B→A 只是可选的更快路径。

两种情况都不需要 B 对外开放端口，也不需要域名。整个过程是固定脚本，不调用模型，不消耗 token。接入后 Chat、远程智能体、文件、终端都能用。

**B 上留下了什么**

- 第一种：`~/.sinan-agent/agent.mjs` + systemd / LaunchAgent / 计划任务
- 第二种：只有 `~/.sinan-agent/agent.mjs`（没有服务、没有监听端口）

卸载：

```bash
# Linux（第一种）
systemctl --user disable --now sinan-agent-remote
rm -f ~/.config/systemd/user/sinan-agent-remote.service
rm -rf ~/.sinan-agent
```

```powershell
# Windows（第一种）
schtasks /Delete /TN SinanAgentRemote /F
Remove-Item -Recurse -Force "$env:USERPROFILE\.sinan-agent"
```

```bash
# macOS（第一种）
launchctl unload ~/Library/LaunchAgents/app.sinan.agent-remote.plist
rm -f ~/Library/LaunchAgents/app.sinan.agent-remote.plist
rm -rf ~/.sinan-agent
```

```bash
# 第二种：直接删掉即可（A 下次连接会失败，设备显示离线）
rm -rf ~/.sinan-agent
```

## 2. B 自己接入（B 装了司南，A 连不到 B）

在 B 的设置 → 接入远程智能体，填 A 的地址和配对码。B 会主动连到 A，不需要 B 开放端口，也不要求 A 能 SSH 到 B。

会装成开机自启（同上），重启后不用再填。

## 3. 只 SSH，不接入

A 能 SSH 到 B 时，B 会自动出现在设备列表（来自 `~/.ssh/config` 或 Tailscale 扫描），可以：

- 用 SSH 终端、执行命令、浏览文件、端口转发；
- 看到 B 上装了哪些智能体（Claude Code / Codex / Gemini / OpenCode / pi…）；
- 点「安装」在 B 上装缺的智能体（官方命令，需确认）。

但不能把 B 的 Claude Code 当作远程会话续接——那需要 B 上接入司南。点一次「接入」即可补齐。

## 边界

- B 没有 Node.js 时，「接入」会直接报错并提示先装 Node。
- Windows 的「接入」是尽力而为（计划任务），没有在真机验证过；Linux 已验证，macOS 逻辑同 Linux 但未实测。
- A 通过 SSH 直接跑 agent 时，SSH 断开会话就断；A 会自动重连，B 上不需要做任何事。
- 第二种模式 B 不装服务、不开端口，只依赖 A 能 SSH 进来。
- 只有 SSH 的设备，终端走 SSH；接入后的设备，优先 SSH，SSH 不通时走司南自己的终端通道。

## 安全

- 接入端主动往外连，B 不需要开放端口；传输是 X25519 + AES-GCM 加密。
- A 不保存 B 上 Claude Code 的登录凭据，只调用 B 本地的 CLI。
- 每个设备一个令牌，可在 A 上吊销；删除设备会同时关掉隧道。
