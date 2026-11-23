# 把另一台电脑接进来

三种情况，选一种即可。界面上只有「接入」一个按钮，说明都放这里。

## 1. A 上点「接入」（A 用 SSH 主动装）

前提：A 能 SSH 到 B（`~/.ssh/config`、Tailscale 或手动加过主机）。

在 A 的设备页打开 B → 点「接入」。A 会通过 SSH 在 B 上直接运行 `node ~/.sinan-agent/agent.mjs --stdio`，消息走 SSH 的 stdin/stdout：

- B 不需要知道 A 的 IP 或端口
- B 不装常驻服务、不开任何端口
- B 上没有 Node 时，A 会自动下载官方便携版到 B 的 `~/.sinan-agent/node`，不动系统环境
- A 断开 SSH 会话就断开，A 会自动重连

全过程是固定脚本，不调用模型，不消耗 token。B 上只留一个 `~/.sinan-agent/agent.mjs`（以及可选的便携 Node）。

卸载：`rm -rf ~/.sinan-agent`，A 那边会显示离线。

## 2. A 用 B 的码接入（A 拿 B 的码，不需要 SSH）

B 打开「设备 → 添加设备」，页面上有这台电脑的地址和配对码。A 在「添加设备」里填 B 的地址和码，点连接：

- A 的 hub 调 B 的 `/api/invite/redeem`，B 主动连到 A；
- 只要 A 能访问 B 的 HTTP 地址（局域网或 Tailscale），不需要 A 能 SSH 到 B；
- B 会装成开机自启，重启后不用再填。

B 仍然可以被拒绝：配对码一次性或限时，A 不知道码就进不来。

## 2b. 反向：B 自己接入 A 的 hub

如果 B 能访问 A、A 访问不到 B，也可以在 B 的「设置 → 本机接入另一台（反向）」填 A 的地址和配对码。B 会主动连到 A，不需要 B 开放端口。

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
