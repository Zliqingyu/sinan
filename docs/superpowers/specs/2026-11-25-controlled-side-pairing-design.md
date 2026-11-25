# 被控端生成身份 + 一次确认的配对设计

日期：2026-11-25
状态：设计待确认，尚未实现

## 意图与原因

当前配对方向与用户期望相反：A（hub/控制端）在 `server.ts` 生成配对码，`server/agentHub.ts:309` 生成设备 token；B（被控端）在 `src/App.tsx` / agent 的「连接到另一台 Sinan」里填 A 的地址和配对码，token 存在 B 的 `~/.sinan-agent/config.json`。用户希望把信任根放到 B：B 生成自己的身份密钥，A 录入/确认后才能控制 B。

参考 T3 Code 与 Orca 的公开文档后确认：成熟产品也不把 SSH 私钥从被控端交给控制端，而是「被控端生成配对链接/码、控制端录入」「Tailscale 只做网络路径」「SSH 保持标准密钥但绑定到同一设备身份」。本设计据此收敛，取代此前「配对串里带加密私钥」和「SSH 也换成 B 生成私钥」两种设想。

用户已确认：需要一次确认（弹窗确认或输入配对码）才建立信任，不做「同一 tailnet 无条件自动信任」。

## 目标

- 三种接法（只 SSH、A 通过 SSH 接入 stdio agent、B 主动连 A 的配对 agent）共用同一条设备身份记录。
- B 首次运行生成稳定身份密钥对，私钥留在 B；A 只保存 B 的公钥与指纹。
- Tailscale 两端都装时：A 自动发现 B，B 在 tailnet 接口临时开一次性配对端点，弹一次确认后完成绑定并关闭端点，之后自动重连。用户已选择「临时监听」方案。
- 没有 Tailscale 时：B 显示一次性配对串（含公钥、短码、有效期），A 录入；A 返回一条 hub 邀请串给 B，B 填入后建立 agent 通道。
- SSH 两种接法保留 A 现有 SSH 密钥体系，但把 B 的 host key 指纹绑定到同一设备身份，不再对同一台机器重复建立不同身份。
- 现有已配对设备无需重新配对即可继续工作。

## 非目标

- 不把 B 生成的私钥交给 A（不采用方案 B：配对串携带加密私钥）。
- 不实现 B 作为 SSH CA、给 A 签发用户证书（方案 A）；Windows 端没有稳定 sshd，证书续期成本过高。
- 不改动 hub 控制台的独立管理员 token；它是第四把钥匙，管「谁能打开控制台」，与设备身份无关。
- 不承诺所有设备组合零配置；iOS Safari、Windows Facts 采集器仍按现有矩阵验收。

## 约束

- 向后兼容：旧配对码、旧 `~/.sinan-agent/config.json`、旧 `pairing_codes` 表必须继续可用。
- B 可能是无界面服务器；确认机制必须同时支持有 UI 弹窗和 CLI 输入短码。
- Tailscale 只提供端点与发现，不承担授权；`server/discovery.ts:268` 已有 `tailscale status --json` 解析，可复用。
- agent 目前每次连接生成 X25519 临时密钥（`server/agentScript.ts`），没有稳定的设备身份密钥；需要新增持久化身份文件。
- 现有 `machine_identifiers` 已有 strong 标识与 ambiguous 状态；新公钥指纹作为 strong 标识加入，不能绕过 `keepSeparate`。

## 方案比较

1. **B 当 SSH CA（私钥永不离开 B）**：B 生成 CA 与身份密钥，给 A 的登录密钥签短期证书。最符合字面原则，但要在 B 配置 sshd 信任用户 CA、处理续期；Windows 不成立。放弃。
2. **配对串携带加密私钥**：B 生成完整 SSH 密钥对，把私钥加密后随配对串交给 A。生成侧在 B，但私钥最终也在 A 的 Vault；T3/Orca 都不这么做，且削弱「私钥不出设备」。放弃。
3. **被控端身份 + 一次确认，SSH 绑定身份（选用）**：B 生成稳定身份密钥，私钥留 B；配对由 B 发码/链接、A 录入或 Tailscale 发现后在 B 确认；SSH 仍用 A 的密钥登录，但 B 的 host key 指纹写入同一设备身份。与 T3/Orca 形态一致，改动可控，覆盖三种接法。

## 已决定的做法

### 1. B 的身份密钥

- B 首次启动在 `~/.sinan-agent/identity.json` 生成 Ed25519 密钥对，文件权限 600；私钥不出 B。
- 公钥指纹作为 strong 标识写入 A 的 `machine_identifiers`，类型 `agent_identity_pubkey`。
- agent 握手时 B 用该密钥对 challenge 签名；A 验签后才签发/更新 device token。
- 旧设备没有该密钥时，首次重连自动生成并补登记，不要求重新配对。

### 2. Tailscale 路径（两端都装 Tailscale）

- A 通过 `listTailscalePeers()` 发现 B。B 在配对阶段**临时监听一个仅绑定 tailnet 地址的一次性端点**（用户已确认接受短暂开端口），返回 B 的公钥指纹与短码；确认完成、超时或取消后立即关闭监听。
- 该端点只处理配对请求，不提供文件、终端或 agent 通道；短码一次有效，过期时间 10 分钟。
- A 发起配对请求；B 弹一次确认（有 UI）或 CLI 打印短码要求人工确认（无 UI）。确认后 A 写入设备身份，B 收到 A 的 hub 地址与会话令牌并保存，agent 开始主动外连。
- 同一 tailnet 只保证「能发现」，不自动授权。确认一次后设备永久绑定，可在 A 或 B 侧撤销。

### 3. 无 Tailscale 路径（配对串）

- B 在设置页或 `sinan pair` CLI 生成一次性配对串：`sinan-pair://v1?host=<B地址>&pub=<base64公钥>&code=<短码>&exp=<时间戳>`，并用 B 的私钥对串签名。短码 6 位，10 分钟有效，一次性使用。
- A 在「添加设备 → 录入被控端配对串」粘贴；A 验签、检查过期与短码，展示 B 的名称/指纹让使用者核对，然后确认。
- A 装机时生成持久签名密钥对，公钥随 hub 邀请串一起交给 B；B 显示 A 的公钥指纹，由使用者人工核对后确认。B 只信任用户明确录入的 A 公钥，不把 Tailscale 网络身份当授权。
- 确认后 A 生成 hub 邀请串：`sinan-hub://v1?hub=<A地址>&pub=<A公钥>&token=<一次性会话令牌>&exp=<时间戳>`，用 A 的持久签名密钥签名；使用者把邀请串贴回 B 的设置页或 CLI，B 验签并展示指纹让用户核对后保存，再连回 A。
- 若 A 与 B 网络可达，也可走 SSH 直连路径：A 用现有 SSH 密钥登录 B，把邀请串直接写入 B 的 agent 配置，省去手工粘贴。

### 4. SSH 两种接法

- A 继续使用 Vault/`~/.ssh/config` 里的 SSH 密钥登录 B；不改用 B 生成的私钥。
- A 保存 B 的 host key 指纹到设备身份记录；首次连接仍走 TOFU，但之后同一台设备换 IP/换网络不会重复确认。
- 「只 SSH」和「A 点接入跑 stdio agent」都引用同一 `machine_id`，设备页不再出现重复条目。
- 保留 `strictHostKeyChecking` 语义；host key 变化时按现有流程报错，不自动接受。

### 5. 撤销与迁移

- B 侧「断开/移除 hub」清除本地 hub 条目但不销毁身份密钥；A 侧删除设备撤销 token 与公钥绑定。
- **撤销即删除机器**：A 侧撤销/删除设备时删除整条机器记录及其历史归属；重新加入一律按新设备处理，即使 IP、主机名、公钥等参数完全相同。
- **密钥轮换保留旧设备、强制复核**：身份密钥丢失或轮换但 `agent_node_id`、机器名、SSH host key 指纹等其它参数未变时，保留原 `machine_id`；A 侧进入 needs_review，用户确认一次后用新公钥覆盖旧公钥。不凭空生成新机器。
- **只有撤销/删除机器、或 `agent_node_id` 也变了，才算新设备**：重新加入时即使参数与旧设备完全相同，也新建机器记录，不继承历史归属。
- 旧配对码路径保留一个版本并标记 deprecated；旧 device token 继续有效直到过期或撤销。

## 本轮工程判断（实现者可复查，用户未单独拍板）

- 6 位短码必须带外人工比对，不一致则硬失败；A 端展示 B 的名称与指纹供核对。
- 一次性邀请令牌在 B 首次握手时换取长期 device token，消费后失效；只有邀请串有过期时间，device token 沿用现有续期机制。
- SSH host key 指纹作为 strong 标识写入设备身份；host key 变化时进入 needs_review，不静默接受，也不自动成为新设备。
- 纯 SSH 设备也由安装包生成身份密钥（供日后走 agent 路径），但 SSH 登录仍使用 A 现有密钥。
- （已由用户拍板，不再是待办）Tailscale 确认通道采用「B 临时在 tailnet 接口开一次性端口」；用户明确接受短暂监听。

## 留给实现者

- 具体字段与数据库迁移 SQL；保持 `pairing_codes` 旧列不变，新增 `issuer`、`pubkey_fingerprint`。
- `agentScript.ts` 的身份文件读写、challenge 签名协议、invite 串验签。
- 配对 UI：B 设置页显示/确认短码，A 设备页录入配对串；无 UI 环境的 CLI 命令。
- Tailscale 发现端点只在 tailnet 接口监听，避免暴露到 LAN。
- 测试：配对串签名与过期、Tailscale 发现后一次确认、SSH host key 绑定同一设备、旧设备迁移、撤销；以及 Playwright 视觉验收。
- 文档：`docs/REMOTE.md` 改写配对流程，`docs/PARITY-0.7.0.md` 记录新信任模型。
