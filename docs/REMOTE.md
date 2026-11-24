# 把另一台电脑接进来

两种情况，选一种即可。界面上只有「接入」一个按钮，说明都放这里。

## 1. A 上点「接入」（A 用 SSH 主动装）

前提：A 能 SSH 到 B（`~/.ssh/config`、Tailscale 或手动加过主机）。

在 A 的设备页打开 B → 点「接入」。A 会通过 SSH 在 B 上直接运行 `node ~/.sinan-agent/agent.mjs --stdio`，消息走 SSH 的 stdin/stdout：

- B 不需要知道 A 的 IP 或端口
- B 不装常驻服务、不开任何端口
- B 上没有 Node 时，A 会自动下载官方便携版到 B 的 `~/.sinan-agent/node`，不动系统环境
- A 断开 SSH 会话就断开，A 会自动重连

全过程是固定脚本，不调用模型，不消耗 token。B 上只留一个 `~/.sinan-agent/agent.mjs`（以及可选的便携 Node）。

卸载：`rm -rf ~/.sinan-agent`，A 那边会显示离线。

## 2. 只 SSH，不接入

A 能 SSH 到 B 时，B 会自动出现在设备列表（来自 `~/.ssh/config` 或 Tailscale 扫描），可以：

- 用 SSH 终端、执行命令、浏览文件、端口转发；
- 看到 B 上装了哪些智能体（Claude Code / Codex / Gemini / OpenCode / pi…）；
- 点「安装」在 B 上装缺的智能体（官方命令，需确认）。

但不能把 B 的 Claude Code 当作远程会话续接——那需要 B 上接入司南。点一次「接入」即可补齐。

## 3. SSH 到不了：配对码接入

Windows 默认没开 SSH 时走这条。给 B 装桌面版司南（安装包自带 agent），在 A 上打开 添加设备 → 配对码，选有效期（临时码 / 一日码 / 长期码 / 自定义时间码）。

然后在 B 上：设置 → 连接到另一台 Sinan，填 A 的 hub 地址和这个码。

- 不需要装 SSH、不需要开端口，也不影响 B 本地自己用
- 配对一次后令牌存在 `~/.sinan-agent/config.json`，之后开机自动连回去（B 上打开司南即会拉起 agent）
- 换新版本时重装桌面包即可，配对和机器身份都会保留
- 断开：B 的设置页点「断开」，或在 A 上删除设备

## 边界

- B 没有 Node.js 时，「接入」会直接报错并提示先装 Node。
- Windows 的「接入」是尽力而为（计划任务），没有在真机验证过；Linux 已验证，macOS 逻辑同 Linux 但未实测。
- A 通过 SSH 直接跑 agent 时，SSH 断开会话就断；A 会自动重连，B 上不需要做任何事。
- 只有 SSH 的设备，终端走 SSH；接入后的设备，优先 SSH，SSH 不通时走司南自己的终端通道。

## 安全

- 接入端主动往外连，B 不需要开放端口；传输是 X25519 + AES-GCM 加密。
- A 不保存 B 上 Claude Code 的登录凭据，只调用 B 本地的 CLI。
- 每个设备一个令牌，可在 A 上吊销；删除设备会同时关掉隧道。
