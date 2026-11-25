# 统一口令配对：一次认证，三种接法共用

日期：2026-11-25
状态：已按 维护者 澄清重写，待实现
取代：本文件早期版本（B 生成身份密钥 + Tailscale 临时监听 + 双向配对串）

## 意图与原因

维护者 的原始需求是：**被控端 B 设置一个口令，控制端 A 输入这个口令完成认证；认证一次后，SSH 直连、SSH 接入（remote agent）、chat 远程控制三种方法都能用**。之前的实现把「B 生成密钥、A 验签」当成了用户-facing 的认证方式，方向理解错了；那把密钥只能留作内部机器身份，不再作为用户口令的替代品。

参考 GitHub 上同类项目（T3 Code、Orca、remote_pi、pocket-agents）的共同做法：**口令只用于首次配对，成功后换发长期 device token；口令可轮换、设备可撤销、猜错限次**。本设计据此收敛。

## 目标

- B 上设置/生成一个配对口令（6 位 PIN 或用户自定义，建议 4–32 位），B 只保存 salt + scrypt 哈希，不保存明文。
- A 添加设备时输入 B 的地址和口令；口令验证通过后 A 签发长期 device token，B 保存后永久在线。
- 三种接法共用同一设备授权：① 只 SSH；② A 点「接入」走 SSH stdio agent；③ B 主动外连的常驻 agent（chat / 远程智能体走这里）。
- B 全程**不监听端口**，不需要改防火墙；连接方向始终 B → A 的 hub（LAN / Tailscale / 公网地址均可）。
- 口令猜错 5 次，当前配对请求作废并冷却；口令可改、设备可在任一侧撤销。

## 非目标

- 不做「B 生成私钥交给 A 用于 SSH 登录」——SSH 登录仍用控制端 A 的 SSH 密钥/凭据，但设备是否允许被控制由统一配对授权决定。
- 不做 Tailscale 临时监听端点；不依赖端口放行。
- 不把静态口令当每次连接的凭据；长期凭据是 device token。
- 不实现中继服务；若两端完全无网络路径，任何方案都不成立。

## 约束

- 现有 `device token` / `machine_id` / `keepSeparate` / 撤销语义继续保留，不推倒重来。
- B 的 Ed25519 `identity.json` 保留为内部机器身份（防冒牌/防机器合并），但用户不接触它。
- 口令验证用 `scrypt` + 随机 salt；A 只拿到 salt 和哈希，口令明文不落盘、不进日志、不写 URL。
- 配对申请走现有 WSS 的 `pair` 握手扩展字段，不新增协议端口。
- SSH 两种接法仍用 A 现有 SSH 密钥登录 B；Sinan 层统一用配对后的 `machine_id` 判定是否允许控制。

## 方案比较

1. **T3/Orca：被控端生成一次性配对码/链接，控制端录入**——成熟、无端口；但用户要的是「B 上设置口令、A 输入」的口令模型，不是随机短码。
2. **remote_pi：一次性 QR + Ed25519**——安全，但 QR/密钥对不是用户要的口令体验。
3. **pocket-agents：URL token + 可选 6 位 PIN，猜错限次**——最接近；采用其「口令只用于首次配对 + 限次 + token 长期有效」语义，改为 B 设置口令、A 输入口令、B 主动外连申请。

选择方案 3 的语义，落在 Sinan 现有 WSS/token 体系上。

## 已决定的做法

### 1. B 侧口令设置

- B 的本地设置页 / CLI 提供：设置或轮换配对口令、显示当前口令状态（不显示哈希）。
- 存储：`~/.sinan-agent/pairing.json`（或 `SINAN_AGENT_CONFIG_DIR` 指定目录），含 `salt`（随机 16 字节 hex）与 `hash`（scrypt(password, salt) 的 hex），文件权限 600。
- 口令变更只影响后续配对；已签发的 device token 仍然有效，直到显式撤销设备。

### 2. 主动外连配对申请

- B 的 agent 连接 A 的 hub WSS `/ws/agent`，发送 `pair_request`：`{ deviceName, hostname, os, arch, agentNodeId, identityFingerprint, salt, hash, nonce }`。
- A 收到后生成 pending 配对记录（含随机 challenge id），设备页显示「待批准：B 的名称 / 指纹 / 申请时间」。
- 用户在 A 的设备页输入 B 上设置的口令；A 用申请里的 salt 计算 scrypt 并比对哈希；5 次错误后删除该 pending 记录并冷却 5 分钟。
- 验证通过：A 走现有 `issuePairingCode` / `createDeviceToken` 逻辑签发 device token，回复 `paired`；B 保存到 `config.json`，之后用 `hello` 重连。
- B 不需要监听任何端口；A 的 hub 仍只监听原有 3000/8420 端口。

### 3. 三种接法共用授权

- 配对成功后，A 侧只有一条设备记录和一个 `machine_id`；SSH host key 指纹与 agent 身份指纹都绑定到这条记录。
- ① 只 SSH：A 用现有 SSH 密钥登录 B；设备页只允许已配对设备执行。
- ② A 点「接入」：A 通过 SSH 在 B 上跑 `agent.mjs --stdio`；沿用同一设备身份与授权。
- ③ 常驻 agent：B 用 device token 主动连回；chat / 远程智能体在此通道上工作。
- 任一接法接入同一台机器时，不再生成新的设备记录；冲突一律 `needs_review`。

### 4. 撤销与轮换

- A 侧撤销/删除设备：删除机器记录、token、身份绑定；重新加入必须重新输入 B 当前口令，按新设备处理。
- B 侧重置 agent/断开 hub：清除本地 token，但保留口令；重新连会走配对申请。
- B 侧改口令：不影响已有 token；希望立即失效时同时撤销设备。

## 留给实现者

- salt/hash 文件格式与 scrypt 参数（N=16384, r=8, p=1, keylen=32）。
- `pair_request` 消息字段与 A 侧 pending 记录存储（KV）、错误计数/冷却。
- A 设备页「待批准」列表与口令输入框；B 设置页口令设置 UI/CLI。
- 测试：口令验证成功/失败/限次、主动外连配对全流程、三种接法引用同一设备、轮换与撤销。
- 文档：`docs/REMOTE.md` 改为统一口令流程；`docs/PARITY-0.7.0.md` 记录真机验收缺口。
