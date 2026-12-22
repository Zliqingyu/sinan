# 司南 0.7.0-beta.19 发布说明

发布日期：2026-12-22
版本：`0.7.0-beta.19`

## beta.19 变更

- 仓库改名为 `Zliqingyu/sinan`，同步更新 README、发布文档与更新检查里的仓库地址
- 桌面版登录自启并静默驻留托盘：关闭窗口只收起界面，hub 和内置 Agent 继续后台运行，重启后自动重连
- 修复 Tailscale 自动发现设备延迟为空时显示 `nullms` 的问题
- 版本号统一为 `0.7.0-beta.19`

# 司南 0.7.0-beta.18 发布说明

发布日期：2026-12-12
版本：`0.7.0-beta.18`

## beta.18 变更

- 修复本机通过局域网 IP 或主机名打开 hub 时被误判为远程、弹出连接页的问题
- 统一文案为「连接 / 免密进入」，明确这不是账号登录，也没有用户名密码
- 版本号统一为 `0.7.0-beta.18`

## beta.17 变更

- 修复连接限速把成功连接也计数的问题：现在只统计失败，连接成功立即清零，正常使用不会被自己的连接次数锁住
- 连接页提示改为「设备页顶部或设置里的识别码/验证码」
- 版本号统一为 `0.7.0-beta.17`

## beta.16 变更

- 未设置 `SINAN_API_TOKEN` 时，本机回环和 Tailscale 默认自动连接；服务器版本机首次打开也能直接进入
- 设备页顶部新增本机识别码 / 验证码卡片，向日葵/ToDesk 式两码连接；设置页仍然保留
- 设备码连接增加限速：同一 IP 连续错误 10 次后锁定 10 分钟
- 版本号统一为 `0.7.0-beta.16`

## beta.15 变更

- 改为向日葵/ToDesk 式连接：hub 显示本机识别码（固定）和验证码（可刷新），控制端输入两码直接连接
- 不再需要设备申请、hub 批准，也不再由 hub 给客户端发码
- 验证码刷新后旧码不能用于新连接；已连接会话最多 12 小时
- 识别码和验证码保存在数据目录 `device-identity.json`（600）
- 版本号统一为 `0.7.0-beta.15`

## beta.12 变更

- 桌面版本机首次启动不再要求输入 hub API token：本机回环自动连接
- 手机/其他电脑通过 Tailscale 访问桌面 hub 也自动连接，不需要 token
- 自动连接只信任本机回环和 Tailscale 来源；局域网、反向代理和公网仍然需要 `SINAN_API_TOKEN`
- 修复安装/测试 dry-run 会在 home 目录创建 `sinan-data`、`Library` 等目录的问题
- 版本号统一为 `0.7.0-beta.12`

## beta.11 变更

- Android 关闭 `allowBackup`，避免 hub 地址和连接 token 等应用数据进入系统/云备份
- Linux server tar 包内文件属主固定为 `root:root`
- deb 包的 Maintainer 改为项目公开邮箱
- 版本号统一为 `0.7.0-beta.11`

## beta.10 变更

- Android APK 改用 release key 签名（RSA 4096 / SHA-256），不再是 debug 签名；从旧版升级需要先卸载重装
- Release 增加 `SHA256SUMS.asc`，用 Sinan release GPG key 对全部发布文件的校验和做分离签名
- Windows 与 macOS 构建接入自动代码签名/公证流程：配置证书 secret 后 CI 自动签名；当前尚未配置证书
- 版本号统一为 `0.7.0-beta.10`

## beta.8 变更

- 新增 Hub 列表：可保存多台电脑的 hub 地址，在任意节点一键切换；会话和文件留在各自机器上，换节点再切回来能接着操作
- 本机和当前 hub 自动加入列表，新地址添加前会先探活
- Windows 桌面版首次启动会用一次系统授权（UAC）给 Sinan 加入站防火墙规则；Windows 服务器版安装脚本会尝试放行 hub 端口，Tailscale/局域网可直接访问

## beta.7 变更

- 手机连接地址不再只显示局域网 IP：Tailscale 地址优先并单独标注，局域网和公网地址分列，点哪条复制哪条
- 配对命令的默认地址也改为 Tailscale 优先，手机/其他电脑外出时可直接使用

## beta.6 变更

- Tailscale 设备不再把本机 Windows 用户名当远程用户名（之前会出现 user@example-host 这种错配），用户名留空，由用户补
- 新的 Tailscale 设备会自动探测常见 SSH 端口（22 / 18402 / 2222），SG 这类非 22 端口不用手填

## beta.5 变更

- Tailscale 与 SSH 拆成两条线：所有 Tailscale 机器（在线、离线）都会出现在设备列表，离线保留并显示最后在线时间，不再要求 SSH 能登录
- Tailscale 状态每 2 分钟同步一次，机器上线/下线自动更新
- SSH 扫描在 Windows 上按 `%USERPROFILE%\.ssh\config` 等位置查找，界面显示实际扫描路径和 hub 所在机器

## beta.4 变更

- 添加设备、连接到另一台 Sinan 等页面去掉解释性长文案，统一为短句和单一动作
- 远程智能体页合并重复的「运行中 / 审计」入口；审计不再跳转设置页，抽屉内直接展开全部
- 服务器版默认内置 Agent（`SINAN_DATA_DIR/agent`），与桌面版能力一致；如需关闭，把 `SINAN_DESKTOP_AGENT_DIR` 设为空字符串
- 设备页、通道页、连接页等说明文字统一缩短

## 这版是什么

司南从「SSH + Agent 控制台」升级为**以机器为中心的个人计算管理平台**。同一份 hub 有三种形态：

- **桌面版**：Windows / macOS / Linux，自带本地 hub 和窗口
- **服务器版**：无界面，跑在常开的电脑或 VPS 上，浏览器和手机连它
- **手机端**：Android APK，连接任意 hub

## 主要能力

### 机器身份

- 稳定的 `machine_id`，同一台机器可以有多条连接（SSH、Agent、隧道）
- 强标识：Linux `machine-id`、macOS 平台 UUID、Windows SMBIOS UUID、Agent 持久节点 ID
- 弱标识只做线索，不自动覆盖强身份
- 身份冲突需要人工选择「保持分开」，不自动合并
- 修复：远程 Agent 经 SSH 隧道连接时，不再被误并入 hub 本机

### Facts

- 六个分区：system / storage / network / services / containers / gpu
- Linux、macOS、Windows 采集器
- `latest_valid` 与 `latest_attempt` 分离；失败不清掉最后一次成功
- 6 小时定时采集，每个分区保留 20 份，过期动态计算

### 机器知识

- Markdown 为唯一真相源，FTS5 检索
- `proposed / approved / archived` 生命周期
- 写入先提案，批准后才进入 Agent 上下文
- 路径安全、原子写入、冲突检测、索引重建

### 事件与审计

- 机器事件注册表、可信来源、风险等级、脱敏
- 去重、保留策略、游标分页、清理保护

### Agent 与安全

- Agent 出站连接，不需要目标机器开放入站端口
- 设备令牌、WSS 会话加密
- 单实例数据目录锁、Host / DNS rebinding 防护、SSRF 校验
- 数据目录 700、数据库 600、密钥原子创建

## 安装

### Android

安装 `sinan-0.7.0-beta.18-android.apk`。首次打开填写 hub 地址：

- 局域网：`http://<电脑 IP>:3000`
- Tailscale：`http://<机器名>:3000`
- SSH 隧道：`http://127.0.0.1:<本地端口>`

### Windows 桌面

运行 `sinan-0.7.0-beta.18-windows-x64-setup.exe`。未签名，SmartScreen 提示时选择「更多信息 → 仍要运行」。

### macOS 桌面

打开 `sinan-0.7.0-beta.18-macos-universal.dmg`，把 Sinan 拖进 Applications。未签名，首次右键「打开」。

### Linux 桌面

```bash
chmod +x sinan-0.7.0-beta.18-linux-x86_64.AppImage
./sinan-0.7.0-beta.18-linux-x86_64.AppImage
```

### 服务器版（Linux / macOS / Windows）

需要 Node.js 22+，不包含 Node 运行时。

```bash
tar -xzf sinan-server-0.7.0-beta.18-linux.tar.gz
cd sinan-server-0.7.0-beta.18
./start.sh
```

Windows 解压 zip 后运行 `start.cmd`。

装成开机服务：

```bash
./install-service.sh               # Linux systemd 用户服务
./install-service-macos.sh         # macOS LaunchAgent
powershell -ExecutionPolicy Bypass -File .\install-service-windows.ps1
```

## 升级注意

- 旧版 Agent（`sinan-agent-mjs 1.0.0`）升级时，重新执行一次接入命令即可**覆盖安装**。不需要重新配对：现有设备令牌、配置和机器身份文件都会保留，安装脚本会重启旧进程使其加载新代码。
- 「扩展执行」现在默认开启，升级时旧设备也会自动迁移为开启，避免 Agent 突然全部被禁用；之后可在设备 → 安全里逐台关闭。「白名单外只读」默认开启，仍会阻断工作目录外的写入。
- Android debug APK 改用固定签名。以后的新 APK 可以直接覆盖安装并保留 WebView 数据和 hub 地址。**从 beta.2 或更早的临时签名版本升级需要先卸载一次**，之后不再需要。
- Windows / macOS / Linux 桌面版重复安装会覆盖程序文件，用户数据目录保留；服务器版覆盖 `server.cjs` 与 `dist/` 即可，`data/` 和 `.env` 不动。
- 旧数据会自动迁移；迁移失败会保留原库并标记失败，不会半迁移。
- 服务器版不再只提供 zip/tar.gz：Windows 提供 `.exe` 安装向导（Inno Setup，自动注册 SinanHub 计划任务），macOS 提供 `.pkg`，Linux 提供 `.deb`。三者都仍需 Node.js 22+，不内置 Node；数据目录与 `.env` 在升级时保留。

## 验证情况

- 自动化测试：146 通过
- `tsc --noEmit` 通过
- CI：Android APK、Android 模拟器 smoke、Windows / macOS / Linux 桌面、服务器包、发布汇总
- Linux 桌面壳在 CI 中实际启动
- SG ↔ HK 跨主机联调：配对、加密会话、命令、文件读写、Facts、Knowledge、Brief、Events
- 服务器包解压即用，完整 E2E 25/25

## 已知限制

- Android 使用本地/CI 管理的 debug 签名；签名密钥不进入公开仓库。正式分发前需要使用私有 release keystore；更换签名会让旧 APK 需要卸载重装
- Windows / macOS 安装包未签名；正式分发前需要代码签名证书
- macOS 通用包、Windows / Linux 只在 CI 构建，没有在真实对应系统上长期运行
- 没有真实手机做 LAN / Tailscale 长稳测试，Android 只做了模拟器启动 smoke
- 服务器版不内置 Node.js
- 同一台机器跑多个 hub 时，内置 Agent 共用 `~/.sinan-agent` 身份，不建议同时接不同 hub
- 自定义域名 / 公网 TLS 不在本版范围；推荐局域网、Tailscale 或 SSH 隧道
- 不做 RAG / 向量库，不做中心化 SaaS，不做机器自动合并或拆分
