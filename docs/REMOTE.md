# 把另一台电脑接进来

三种情况，选一种即可。界面上只有「接入」一个按钮，说明都放这里。

## 1. A 上点「接入」（A 用 SSH 主动装）

前提：A 能 SSH 到 B（`~/.ssh/config`、Tailscale 或手动加过主机），B 上有 Node.js 18+。

在 A 的设备页打开 B → 点「接入」。A 会：

1. 用现有的 SSH 密钥登录 B；
2. 先让 B 试连 A 的地址；能直连就直接连，**B 上不开任何端口**；
3. 直连不了（两边都在 NAT 后面）才建一条只监听 B 的 `127.0.0.1` 的临时转发端口，不是对外开放的端口；
4. 把司南的接入端写到 B 的 `~/.sinan-agent/agent.mjs`；
5. 装成开机自启：Linux 用 systemd 用户服务，macOS 用 LaunchAgent，Windows 用登录计划任务；没有对应机制就退到后台进程；
6. 用一次性配对码让 B 连回来。

整个过程是固定脚本，不调用任何模型，不消耗 token。装完后 B 会出现在 A 的设备列表里，和本机安装的一样，Chat、远程智能体、文件、终端都能用。

**B 上留下了什么**

- `~/.sinan-agent/agent.mjs`
- Linux：`~/.config/systemd/user/sinan-agent-remote.service`
- macOS：`~/Library/LaunchAgents/app.sinan.agent-remote.plist`
- Windows：`SinanAgentRemote` 计划任务 + `%USERPROFILE%\.sinan-agent\agent-remote.cmd`

不用了可以手动删：

```bash
# Linux
systemctl --user disable --now sinan-agent-remote
rm -f ~/.config/systemd/user/sinan-agent-remote.service
rm -rf ~/.sinan-agent
```

```powershell
# Windows
schtasks /Delete /TN SinanAgentRemote /F
Remove-Item -Recurse -Force "$env:USERPROFILE\.sinan-agent"
```

```bash
# macOS
launchctl unload ~/Library/LaunchAgents/app.sinan.agent-remote.plist
rm -f ~/Library/LaunchAgents/app.sinan.agent-remote.plist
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
- 反向隧道依赖 SSH 允许 TCP 转发（默认允许）。关掉了就退回情况 2：让 B 自己连 A。
- 隧道端口只绑在 B 的 `127.0.0.1`，随机挑选，连接断开就释放；B 不监听任何对外端口。
- 只有 SSH 的设备，终端走 SSH；接入后的设备，优先 SSH，SSH 不通时走司南自己的终端通道。

## 安全

- 接入端主动往外连，B 不需要开放端口；传输是 X25519 + AES-GCM 加密。
- A 不保存 B 上 Claude Code 的登录凭据，只调用 B 本地的 CLI。
- 每个设备一个令牌，可在 A 上吊销；删除设备会同时关掉隧道。
