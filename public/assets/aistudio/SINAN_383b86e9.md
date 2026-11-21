# 司南 Sinan · 总方案

> 一份文件读完整个项目。日期 2026-11-19 · 发起 维护者 · 整理 小灰
> 原来的 6 份规格/计划已并入本文，原文归档在 `docs/archive/`（只作历史，不再是真源）。
> 环境与命令见 `docs/dev-environment.md`；给 agent 的规矩见 `AGENTS.md`。

---

## 0. 一页纸

**是什么**：通用自托管的多设备 agent 管理面板。**Termius 的形态 + Orca 的芯**——
像 Termius 那样"一台机器一行、点开就能操作"，像 Orca 那样"每台机器上装了哪些 agent、
有哪些会话、点开续一句"。

**谁用**：一个人，多台电脑（Windows / Linux / VPS）+ 一部手机。单用户，不做多租户。

**怎么连**：每台机器装一个 Go 探针（一行命令），出站连 hub；客户端（手机 App / 电脑软件 /
浏览器）走四层地址择优——局域网 → 公网 → 虚拟内网 → 自建中继。**hub 装在哪都行**，
公网 VPS 只是其中一种。

**现在到哪**：方案定稿，**零产品代码**。下一步 M0（环境与骨架），然后 M1 看见第一台设备上线。

**五条不可违背**：

1. 安装 = 下载 + 一行命令，多一步就算失败；
2. 探针只出站，本地零监听；永不跳过 TLS 校验；
3. 文件操作双端校验白名单，执行一律 argv 直 exec（不经 shell）；
4. 默认路径不依赖任何第三方云；数据只落在自己的机器上；
5. 复杂 = 没人用。每个新功能先过"躺床上单手能用吗"。

---

## 1. 为什么做

### 1.1 意图

维护者 的机器分散在 Windows（workstation-a / workstation-b）、云上（SG / JP / HK），人却只有一双手。
他想要的是**一个入口**：在床上用手机看一眼哪台机器上的 agent 卡住了、续一句话、
把一个文件从 A 搬到 B，而不用背着电脑到处跑。

### 1.2 为什么自研

同类件各缺一块：Happy 只管会话、MeshCentral 只管运维、File Browser 只管文件、
Omnara 走第三方云、Termius 只管终端。**同时覆盖"文件 + agent 清单 + 会话内省 + 多机互控 +
自托管"的产品不存在**，而它们的协议许可都宽松（MIT/Apache-2.0），允许参考设计与 UI。

### 1.3 历史教训（来自 2026-11-15/16 的 Orca × Tailscale 复盘）

- 手机直连 SG 的非标端口 SSH 不稳定（Termius 超时）→ **依赖"手机直连内网端口"的方案天然脆弱**；
- 公网 HTTPS 从国内长期可达 → **这是已验证的手机通路**；
- 出站长连接已稳定运行数月（飞书桥）→ **这是已验证的机器↔hub 通路**；
- 手机聊天入口已定飞书，本项目**不复活**手机端聊天终端，只做面板。

---

## 2. 目标 / 非目标 / 反目标

### 2.1 目标（v1 必须有）

1. **安装极简**：新机器 = 下载 + 一行命令（带配对码）即接入并自启；不装 Tailscale 也能用；
2. **一个入口**：设备注册表、实时状态、移动优先的面板、认证；
3. **每台机器的能力**：文件浏览/上传/下载/删除/建目录（白名单根）、agent 清单探测
   （适配器机制，不是写死名单）、会话列表与转写查看、受控执行、无头续聊；
   **hub 本机自动成为一号设备**（`transport=local`，无需探针，能力一致）；
4. **三种入口平权**：手机 App、电脑软件、浏览器打开面板 = 同一个完整控制台
   （App 为主，Web 兜底）；
5. **全程审计**：谁的哪台机器、什么时候、执行了什么；
6. **独立模式（BYOK）**：hub 不可达时，客户端直连自己的 LLM key，对话级任务照常完成；
7. **不假设自己在哪**：hub 可以装在公网 VPS、家里的 NAS、一台笔记本上；连不上时给诊断；
8. **多节点并存**：手机可同时连 B/C/D/E，也可只连 A 而 A 纳管 B/C；设备列表按机器身份去重。

### 2.2 非目标（v1 不做）

- Web 终端（xterm.js 里的真 tty）——v2；
- 远程桌面 / 屏幕查看 / WebRTC；
- codex/gemini 等第三方 agent 的**会话内容解析**（v1 只探测"装没装"；解析只做 Claude Code 与 pi）；
- 多用户 / 多租户；
- 自建全局网格 / P2P 打洞（那是 Tailscale 的活）；
- 全盘文件访问（白名单根目录制）；
- 独立模式的工具执行与双向同步（v2）；
- **iOS 客户端**（要 macOS + Xcode + 99 美元/年；触发条件=有 Mac 或有外人要用）；
- **公共中继托管**（只给自建 relay）。

### 2.3 反目标（做出来也算失败）

- 安装步骤超过"下载 + 一行命令"；
- **默认路径依赖第三方云**（第三方只能是用户自选的通道，且必须能一键关掉）；
- 面板绑 `0.0.0.0` 却无认证；
- 探针膨胀成第二个重型系统。行数（目标 <1500 / 上限 1800）是**监控指标，不是死线**：
  第一原则是逻辑内聚、依赖最少、**边界检查一个都不能省**——宁可多 200 行错误处理，
  不可为凑数字砍掉诊断。

---

## 3. 架构：节点模型与拓扑

### 3.1 一句话

> **每台装了司南的机器都是一个节点。节点的两个角色（hub / probe）各自可以开关；
> 谁是"服务器"由网络环境决定，不由产品决定。**

| 概念 | 定义 |
|---|---|
| **Node 节点** | 任何装了司南的机器。身份 = 自签 CA 指纹（`node_id`）+ 机器持久 UUID（`machine_id`）+ 管理员密码 + 机器名 |
| **hub 角色** | 提供面板入口、纳管其它节点、写审计（默认开） |
| **probe 角色** | 允许被操作：文件 / agents / 会话 / 执行（默认开） |
| **local 设备** | 每个节点自带的一号设备，进程内直调，不依赖网络 |
| **Endpoint** | 客户端连某个**节点入口**的一组地址 + CA 指纹 + 凭据引用（入口 = 该节点开着的 hub 角色，不是探针通道） |

推论：**不需要先选一台"服务器"**；一台机器可以同时是入口与被管对象；"服务器"只是
聚合模式下"谁常开、谁能被连"的选择结果。

### 3.2 四种拓扑

| # | 拓扑 | 前提 | 客户端怎么连 | 典型场景 |
|---|---|---|---|---|
| T1 | 单节点 | 只有一台机器 | 直连它 | 只用自己的笔记本 |
| T2 | N 个直连 | B/C/D/E 各自可被连 | endpoint 数组，并行连 | 全在 Tailscale 里；或都有公网 |
| T3 | 聚合 | B/C 只能出站，A 可被连 | 只连 A，B/C 是 A 的探针设备 | 家里 NAT 的机器挂到常开 NAS |
| T4 | 中继 | 全都不能被外部连 | 双方出站到自建 `sinan-relay` 会合 | 三台都在 NAT 后、没有 mesh |

T2 与 T3 可混用。同一台设备同时从两条路可见时，按 `machine_id` 去重、**只显示一次**。

### 3.3 一屏架构

```
   客户端（一套 Preact UI，三个壳）
   手机 App(Android/鸿蒙4.3) · 电脑软件(Win/mac) · 浏览器(兜底)
        │  HTTPS/WSS，四层地址择优：LAN → 公网 → tailnet → relay
        ▼
   节点 A（家里 NAS / 云 VPS / 任意常开机器）
     hub 角色：UI + REST + /ws + 审计 + SQLite
     probe 角色：本机 = 一号设备（transport=local）
        ▲ 出站 WSS
        ├── workstation-a (Win)   ├── workstation-b (Win)   └── JP/HK (Linux)
        探针 = Go 单二进制，能力：fs / agents / sessions / exec
```

### 3.4 三层职责

| 层 | 技术 | 职责 | 不许做的事 |
|---|---|---|---|
| **hub** | Python + FastAPI + SQLite(aiosqlite, WAL) | 认证、路由、jsonl 解析、路径与命令白名单判定、审计、事件广播 | 不在路由层写 SQL；不把安全判定散落多处 |
| **探针** | Go 单静态二进制（仅 `gorilla/websocket`） | 出站拨号、心跳、执行 hub 下发的通用指令 | **不出现任何 agent 名字**；不信任 hub（二次校验白名单）；不本地监听 |
| **客户端** | Vite + Preact + htm（Tauri 2 壳） | 设备列表、文件、会话、任务、地址簿、独立模式 | 不跳过 TLS；key/token 不进 WebView 存储 |

**为什么智能全在 hub**：接一个新 agent = hub 面板加一条适配器定义，探针零改动零发版；
探针越哑，安装包越小、越不容易坏。

### 3.5 路由模型：谁能跟谁说话（消除"直连还是中转"的歧义）

**一条铁律：客户端只跟"节点入口"（hub 角色）说 REST/WSS，永远不跟探针通道说话。**

| 谁 ↔ 谁 | 协议 | 说明 |
|---|---|---|
| 客户端 ↔ 节点入口 | HTTPS REST + `/ws` | 两个方向都只有这一条；地址簿里的地址都是入口地址 |
| hub ↔ 本机 probe | 进程内直调 | `transport=local` 的一号设备 |
| hub ↔ 远端 probe | `/ws/probe`（WSS） | 探针出站连上来，hub 用它下发 `fs.*` / `exec.*` / `sessions.*` |
| 客户端 ↔ probe | **没有这条路** | 客户端不执行 `fs.list` 这类 RPC，也不持有设备令牌 |

于是 T2（多节点直连）和 T3（聚合）之间的区别只是**客户端连了几个入口**，不是换了协议：

- **T2 直连**：每个节点都开着 hub 角色 → 客户端并行连 B、C、D 的入口，各自走完整 REST/WSS。
  每个入口暴露的是**同一套完整接口**（同一个 hub 代码），不存在"部分接口"的节点。
- **T3 聚合**：B/C 关掉 hub 角色（或没有可被连的地址）→ 它们只跑 probe，出站连 A 的
  `/ws/probe`；客户端只连 A 的入口，由 A 代为下发。对客户端来说，B/C 只是 A 名下的设备行。
- **混用**：客户端连 A（管 B/C）+ 直连 D。同一台机器两边都出现时按 `machine_id` 去重。

**hub 角色关闭 = 完全没有入口**：该节点不监听、不提供 REST/WSS，只能作为别人的探针设备
（这正是"家里那台不想暴露任何端口"的配置）。想让客户端直连它，就必须打开 hub 角色并给它
一个可达地址；否则只能走聚合（T3）或中继（T4）。

**为什么不做"客户端直连 probe 的轻量协议"**：那会变成第二套 API、第二套鉴权、第二套权限模型，
且探针要额外背上"给客户端认证"的责任——与"探针越哑越好"直接冲突。

---

## 4. 可达性：四条腿与引导

### 4.1 物理事实

手机在 4G、电脑在家里 NAT 后、家里没有公网入口、也没装 VPN——**这时候任何软件都连不上它**。
Orca 用 Relay 绕，Tailscale 用虚拟内网绕，Cloudflare 用 Tunnel 绕，本质都是"多给一条路"。

所以产品的承诺不是"自动打通"，而是：**给你四条路，让你用你能用的那一条；连不上时告诉你下一步做什么。**

### 4.2 四层

| 层 | 名称 | 需要什么 | 成本 | 说明 |
|---|---|---|---|---|
| ① | **LAN** | 同一网段 | 0 | 首选，最快 |
| ② | **公网直连** | 有公网 IP 且端口放行；或 IPv6 入站放行 | 0（常只差一次防火墙放行） | 国内最被低估的一层 |
| ③ | **虚拟内网** | Tailscale / ZeroTier | 0 元，装一次 | 最稳，"装一次就再也不用想" |
| ④ | **中继** | 一台有公网的小机器跑 `sinan-relay` | 一台小 VPS 或已有机器 | 兜底 |

排序原则：**先零成本、再低配置**。客户端并行探测所有已知地址，谁先握手成功用谁。

### 4.3 判据不是 ping

ICMP 通 ≠ 能连（大量机器与运营商默认禁 ping），端口通 ≠ 能连（证书可能不匹配）。
**唯一判据：TLS 握手成功 + 认证成功。** doctor 也按这个口径输出，不显示 ping 结果。

### 4.4 连不上时（fail → guide）

doctor 五段式，每段一句话 + 一个动作：

| 段 | 检查 | 失败时说的话 |
|---|---|---|
| DNS | 名字能否解析 | "这个名字在当前网络解析不出来——是不是只有 tailnet 里有？" |
| TCP | 端口能否建连 | "端口没通：可能没开端口转发，或被运营商挡了" |
| TLS | 握手是否成功 | "证书对不上——是不是换了 CA？重新下载证书" |
| 证书 | 指纹与配对时是否一致 | "这台机器的证书变了，先确认是不是你本人换的" |
| 认证 | 密码/令牌是否有效 | "密码不对，或被吊销了" |

三条引导路径：同网段连不上 → 扫码配对；有公网但入站不通 → 开端口转发或改用 IPv6；
完全没入口 → **二选一**：装 Tailscale（三步，附下载）或插一台中继（`docker run` 一行）。

文案三段式：**发生了什么 / 为什么 / 下一步**。不说"抱歉给您带来不便"。

### 4.5 客户端地址簿（endpoint）

```json
{
  "id": "ep_workstation-b",
  "label": "workstation-b",
  "addresses": [
    "https://192.168.1.20:8444",
    "https://[2408:8207:1234::20]:8444",
    "https://workstation-b.tailnet.ts.net:8444"
  ],
  "ca_fingerprint": "a3f2…9c",
  "credential_ref": "keychain:sinan/ep_workstation-b",
  "preferred": "auto",
  "last_ok": "2026-11-19T02:10:00+08:00"
}
```

**择优**：每 30s 或网络变化时并行 TLS 探测（500ms 首包 / 2s 总超时）→ 首个成功者生效 →
已连路径不因更快的出现而迁移（防抖）→ 连续 3 次失败才切换 → 全失败则该节点离线，
不影响其它节点。语义与探针的 `hub_urls` 完全一致（数组序 + 退避 + 全失败才离线）。

注意：`addresses` 全是**节点入口地址**（该节点开着 hub 角色的那个端口）。地址簿里不会出现
"探针通道"地址——探针通道只由探针自己持有（§3.5）。

**去重**：同一 `machine_id` 只显示一行，徽章显示当前最优通道
（`local / LAN / 公网 / tailnet / relay`）。**绝不按地址去重**。

### 4.6 配对载荷（二维码 = 引导，不是密钥）

```json
{"v":1,"node":"workstation-b","code":"7F3K-9QD2","fp":"a3f2…9c",
 "addresses":["https://192.168.1.20:8444","https://[2408:…]:8444",
              "https://workstation-b.tailnet.ts.net:8444"],
 "exp":1763500800}
```

扫一次码 → 逐址尝试 → 第一个握手成功的完成配对 → 码作废 → 凭据进系统钥匙串。
无摄像头时可复制文本版。**码只承载引导信息，永远不承载长期密钥。**

### 4.7 中继（`sinan-relay`）

```
节点   ──WSS(relay_token + node_id)────► relay
客户端 ──WSS(relay_token + want_node)──► relay
relay：按 node_id 配对两条连接，双向转发字节（不终止 TLS、不解析、不落盘）
```

| 项 | 约定 |
|---|---|
| 鉴权 | `relay_token`（面板生成，可撤销） |
| 可见性 | 只见字节长度与时间戳，**内容不可见** |
| 明确不做 | 公共托管、内容缓存、TLS 终止、限速计费 |

信任边界写进 README：**relay 运营者能看到"谁在何时连了谁"，看不到内容。** 自建时运营者就是你自己。

---

## 5. 协议

### 5.1 选型（以及为什么不用别的）

| 链路 | 协议 | 一句话理由 |
|---|---|---|
| 客户端 ↔ hub | **HTTPS/1.1 REST + WSS 事件流** | 客户端无关；国内长期可达的唯一通路 |
| 探针 ↔ hub | **WSS 长连接（TLS ≥1.2，优先 1.3）** | 单端口复用、穿透性好、只加一个第三方包 |
| 节点 ↔ relay ↔ 客户端 | WSS 密文转发 | relay 不知道内容 |
| hub 内部 | 进程内函数调用 | 不引入消息队列 |

| 不选 | 为什么 |
|---|---|
| gRPC | protobuf 工具链 + 浏览器还要 grpc-web；探针依赖从 1 个变 4 个 |
| MQTT | 必须多跑一个 broker，单进程"下载即用"破功 |
| QUIC/HTTP3 | UDP 443 国内常被 QoS 或企业网封；Go 要加 quic-go |
| SSH 隧道 | 要求机器开 sshd 或配密钥，把"一行命令"变成"一次运维" |
| 长轮询 | 延迟高、开销大、流式体验差 |

**WSS 不是"HTTP 请求"**，而是跑在 TLS 上的双向帧通道；`/api/*` 与 `/ws/probe` 共用 8444，
防火墙只需放行一个口。

### 5.2 信封与握手

```
信封: {"v":1,"type":"<名>","id":"<uuid>","payload":{...}}
     探针对每个请求回 {"v":1,"type":"result","id":"<req_id>","payload":{"ok":true,"data":…}}
                                         或 {"ok":false,"error":{"code","message"}}
```

```
探针→hub  hello      {device_token | pairing_code, machine_id, hostname, os, arch,
                       probe_version, capabilities:["fs","exec","sessions"]}
hub→探针  hello_ack  {device_id, node_id, min_probe_version, heartbeat_s:15,
                       capabilities, adapters:[…]}
探针→hub  heartbeat  {uptime_s}          每 15s；30s 无心跳判半开
```

- **`machine_id`**：探针首次运行生成的持久 UUID（= "这台机器"），客户端靠它去重；
- **`node_id`** = 本节点自签 CA 的 SHA256 指纹前 16 位（证书即身份）；
- **`capabilities`**：能力广告，客户端据此隐藏入口，而不是靠版本号猜；
- **版本不匹配就明确阻断**（`upgrade_required` 并断开），好过"连上了但一半功能失灵"；
- **单设备单连接**：同一 `device_id` 的第二次 hello 踢掉旧连接——令牌被复制会立刻暴露。

### 5.2.1 帧的三种形态（一次请求只回一条 result）

| 形态 | 长什么样 | 规则 |
|---|---|---|
| **请求** | `{v:1, type:"fs.list", id:"r-101", payload:{…}}` | 一个 `id` 只属于一次请求 |
| **响应** | `{v:1, type:"result", id:"r-101", payload:{ok, data}}` | **同一个 `id` 只允许回一条**，且必须是最后一条 |
| **事件** | `{v:1, type:"resume.chunk", id:"t_77", payload:{…}}` | `id` = **task_id**，不是请求 id；可多条，直到 `resume.exit` |

**为什么要把响应和事件分开**：如果一条流式请求用同一个 `id` 反复回 `result`，接收方就无法
判断"这条是分片还是结束"，超时计时器也不知道何时该停。所以：

- **短任务**（`fs.*`、`agents.list`、`sessions.*`、只读 `exec.run`）→ 标准请求/响应，一进一出；
- **长任务**（续聊）→ `resume.start` 只负责**开工**（回一条 result 带 `task_id`），
  之后所有输出走**事件帧**（`id`=task_id），客户端通过 `/ws` 或 REST 补拉消费。

### 5.3 请求消息（hub → 探针）

| type | payload | 探针行为 |
|---|---|---|
| `fs.list` | `{path}` | 目录列表（白名单校验后） |
| `fs.read` | `{path, offset, length}` | 读块，`data_b64`（64KB/块） |
| `fs.write` | `{path, data_b64, overwrite}` | 写块（追加语义由 hub 串接保证） |
| `fs.mkdir` / `fs.rm` | `{path}` / `{path, recursive}` | 建目录 / 删除 |
| `agents.list` | `{}` | 按 hello_ack 下发的适配器表逐个探测（3s 超时/个） |
| `sessions.enumerate` | `{adapter_id}` | 按该适配器 `session_glob` 枚举文件 |
| `sessions.read` | `{path, byte_offset, length}` | 读会话文件块（64KB/块）；**只认字节偏移**，不认行号 |
| `exec.run` | `{argv, cwd, timeout_sec}` | argv 数组直接 exec（不经 shell），输出截尾 64KB，超时硬杀；**同步返回**，不流式 |
| `resume.start` | `{argv, cwd, timeout_sec}` | 起一个长任务：立即回 `{task_id}`；输出用事件帧 `resume.chunk`，结束 `resume.exit` |
| `resume.cancel` | `{task_id}` | `SIGTERM` → 5s 未退出则 `SIGKILL`（Windows: `TerminateProcess`）；回 `{cancelled:bool}` |
| `ping` | `{}` | 立即回 result（延迟测量） |

### 5.4 可靠性契约（可直接当验收标准）

| 项 | 定值 |
|---|---|
| TLS 地板 | ≥1.2，优先 1.3；禁 SSLv3/TLS1.0/1.1、RC4/3DES/空套件；0-RTT 只允许只读 |
| 身份 | 令牌 `dtok_` + 32 字节随机，库内只存 sha256；**单设备单活动连接** |
| 断线判定 | ①正常关闭/连接重置：服务端立即感知（秒级）②静默丢包（切基站/电梯）：最多等 30s 心跳超时。UI 只在收到服务端事件后才变灰，**不承诺"断网 3 秒必灰"** |
| 半开兜底 | 客户端侧监听网络状态变化（Wi-Fi↔4G、VPN 开关）→ 立即主动探测一次，不等心跳 |
| 重连退避 | 1→2→4→8→16→32→60s 封顶，无限重试（探针）；客户端连续 3 次失败才换地址 |
| RPC 超时 | 30s（`PROBE_TIMEOUT` 504） |
| 在途请求 | **v1 不自动重试**；断线即判失败，UI 提示"重来一次" |
| 长任务终止 | `POST /api/tasks/{id}/cancel` → `resume.cancel`；`SIGTERM` 5s 未退 → `SIGKILL`；审计记 `cancelled` |
| 长任务补拉 | 客户端重连后 `GET /api/tasks/{id}/output?offset=` 拉已产生的输出，**不重发请求** |
| 写幂等 | 上传 = `upload_id + chunk_index + offset`，重传落同一偏移；`exec` 可安全重跑 |
| 输出上限 | `exec` 64KB / `resume` 1MB，超限截尾并置 `truncated`（截尾即背压） |
| 传输内存 | hub 单传输缓冲 ≤256KB、并发 ≤8；512MB 文件不进内存（§5.7） |
| 帧上限 | WS 单帧 ≤256KB，超限直接关连接 |
| 浏览器背压 | `/ws` 每连接待发队列有上限，超限断开；重连后先 REST 拉全量 |
| 反代 | nginx 必须 `proxy_read_timeout > 60s`，否则空闲断连 |
| 审计 | 每次执行必有一行，成功失败都写 |

**为什么不做自动重试**：重试会把"写了一半"变成"写了两遍"，而用户只会看到"文件坏了"。
可靠性靠**快速失败 + 有界资源 + 明确语义**，不靠重试堆出来的假稳定。

### 5.5 四条业务语义

- **执行**（`POST /exec`）：同步返回 `{task_id, exit_code, output, truncated}`；白名单全是只读查询，
  秒级返回。同时落 `tasks` + `exec_audit` 各一行。
- **续聊**（`POST /resume`）：`resume.start` 只回 `{task_id}`；输出走**事件帧**：
  `resume.chunk {task_id, chunk}`（512ms 一批）→ `resume.exit {task_id, exit_code, cancelled}`。
  全程 upsert `tasks` 并把输出追加到 `data/tasks/<task_id>.log`（补拉的数据源）。
- **任务查询与补拉**：`GET /api/tasks/{id}` 拿状态与 `exit_code`；
  `GET /api/tasks/{id}/output?offset=<byte>` 拿已产生的输出（增量）。客户端断线重连、
  切后台回来、换设备看同一个任务，都走这一条——**事件只是通知，日志才是事实**。
- **取消**：`POST /api/tasks/{id}/cancel` → hub 下发 `resume.cancel` → 探针 `SIGTERM`（5s 后
  `SIGKILL`）→ 任务 `status=cancelled`，审计落 `cancelled`。用户关页面**不会**自动取消
  （agent 可能在写文件，静默杀掉比让它跑完更危险），必须显式点取消。
- **离线**：快速失败 + 明确提示，**不排队**（数小时后突袭执行的命令是审计与安全双输）。

### 5.6 hub → 客户端事件（`/ws`，单向推送）

| type | payload | 触发时机 |
|---|---|---|
| `device.online` | `{device_id, hostname, hub_addr_used}` | 探针 hello 完成 |
| `device.offline` | `{device_id, reason: disconnect\|heartbeat_timeout\|revoked\|superseded}` | 断开/超时/吊销/被新连接顶替 |
| `resume.chunk` | `{task_id, chunk}` | 续聊输出分块（512ms 批量） |
| `resume.done` | `{task_id, exit_code, cancelled}` | 长任务收尾（含取消） |
| `audit.append` | 审计行全文 | 每次审计落库同时广播 |
| `pairing.used` | `{device_id}` | 配对码被消费（添加设备页据此跳转） |

事件**只让页面变活**；状态以 REST 为准——重连后先拉全量，再续订增量。

### 5.7 文件传输：流式转发与内存上限

原则：**hub 是管道，不是仓库**——任何时刻内存里最多只有"一个块窗口"的文件数据，
512MB 的文件也不允许把 hub 打爆。

| 方向 | 机制 |
|---|---|
| 下载（探针 → 客户端） | hub 对探针连续发 `fs.read`（64KB/块），边收边写 HTTP `StreamingResponse`；HTTP 消费慢就暂停要下一块（背压）。**绝不整文件缓冲** |
| 上传（客户端 → 探针） | multipart 边收边落 `data/tmp/<upload_id>`（**落盘 spool，不进内存**）→ 收完按 64KB/块 `fs.write` 下发（`upload_id + chunk_index + offset` 幂等，重传落同一偏移）→ 探针确认后 hub 删 tmp |

| 上限 | 定值 |
|---|---|
| 单文件 | 512MB，按 `Content-Length` **预检**，超了直接 413（不收流） |
| hub 单传输缓冲 | ≤256KB（一个块窗口 + 写出缓冲） |
| 并发传输 | 每设备 ≤2、全 hub ≤8，超了 429 `TRANSFER_BUSY`（UI 提示"稍后再试"） |
| tmp 生命周期 | 任务结束即删；hub 启动时清空残留 |

`tasks` 里的 `file_transfer` 只记事实（路径、大小、方向、结果、耗时），**不存内容**——
审计能回答"谁传了什么"，不复制数据。

**命名对应关系（实现时最容易混的地方）**：

- 探针 → hub 的收尾帧叫 **`resume.exit`**（§5.2.1 / 附录 A）；
- hub **落库之后**才向客户端广播 **`resume.done`**——客户端永远看不到 `resume.exit`；
- `resume.chunk` 在两段**同名**（hub 原样转发，改个批处理节奏而已）；
- 取消路径：`resume.exit {cancelled:true}` → hub 落 `tasks(cancelled)` + 审计 → 客户端收到
  `resume.done {cancelled:true}`。

---

## 6. Hub API

认证：`/api/setup`、`/api/login`、`/ca.crt`、`/install.sh`、`/dl/*` 之外全部需要凭据。
**两种等价凭据**：浏览器用 `HttpOnly; SameSite=Strict; Secure` cookie；App 用
`Authorization: Bearer <token>`。二者是同一个不透明会话 id（`/api/login` 既 `Set-Cookie`
也在响应体返回 `{token, expires_at}`），服务端只存 sha256。App 端只进系统钥匙串。

统一错误体：`{"error":{"code":"…","message":"<中文>"}}`。

| 方法 | 路径 | 请求 → 响应 |
|---|---|---|
| POST | `/api/setup` | `{password}` → 204（已设置=409） |
| POST | `/api/login` | `{password}` → `{token, expires_at}` + Set-Cookie |
| POST | `/api/logout` | 吊销会话 id → 204 |
| GET | `/api/me` | `{username, setup_done}` |
| GET | `/api/node` | `{node_id, machine_id, hostname, roles, ca_fingerprint, addresses[], version}` |
| PUT | `/api/node/roles` | `{hub?, probe?}` → 200 |
| GET | `/api/devices` | 设备数组（含 `machine_id` / `transport` / `online` / `last_seen_ip`） |
| GET | `/api/devices/{id}/uptime` | `?hours=24` → 30 分钟一槽的在线史（最多 7 天） |
| PATCH | `/api/devices/{id}` | `{hostname?, roots?}` |
| POST | `/api/devices/{id}/revoke` | 吊销设备令牌（立即断开、无法重连） |
| DELETE | `/api/devices/{id}` | 删除记录与缓存 |
| POST | `/api/pairing-codes` | → `{code, expires_in, command_win, command_linux, ca_url, ca_fingerprint, addresses[], payload_qr}` |
| GET | `/api/devices/{id}/files` | `?path=` → `{root_id, path, entries[]}` |
| GET | `/api/devices/{id}/file/download` | `?path=` → 流式响应（hub 分块转发，不整文件缓冲，§5.7） |
| POST | `/api/devices/{id}/files/upload` | multipart(path,file)，边收边落 `data/tmp/` 再分块下发 → 200（512MB 封顶，Content-Length 预检，§5.7） |
| POST | `/api/devices/{id}/files/mkdir` / `/rm` | `{path[,recursive]}` |
| GET/POST/PUT/DELETE | `/api/adapters[/{id}]` | 适配器注册表 CRUD（builtin 仅可改 enabled） |
| GET | `/api/devices/{id}/agents` | `[{adapter_id,label,version,path,detected}]` |
| GET | `/api/devices/{id}/sessions` | `?adapter=` → 会话列表 |
| GET | `/api/devices/{id}/session` | `?adapter&path&offset=<行号>` → 转写分页 + `skipped_bad_lines`（分页单位是**行**；hub 内部换算成字节偏移，见 §5.3） |
| POST | `/api/devices/{id}/resume` | `{kind, session_id, message}` → `{task_id}`，输出走 `/ws` |
| POST | `/api/devices/{id}/exec` | `{cmd, cwd?}` → `{task_id, exit_code, output, truncated}` |
| PUT | `/api/devices/{id}/settings` | `{roots?, extended_exec?, hostname?}` |
| GET | `/api/audit` / `/api/tasks` | 审计流 / 任务流水 |
| GET | `/api/tasks/{id}` | 任务状态：`{id, kind, status, exit_code, cancelled, created_at, finished_at}` |
| GET | `/api/tasks/{id}/output` | `?offset=<byte>` → `{chunk, next_offset, eof}`（断线/切后台后补拉） |
| POST | `/api/tasks/{id}/cancel` | → 202；下发 `resume.cancel`；已结束则 409 |
| PUT | `/api/hub/password` | `{old,new}` |
| GET | `/ca.crt` `/install.sh` `/dl/*` | 公开：CA 证书、安装脚本、探针二进制 |
| GET | `/dl/app/latest.json` | 客户端更新清单（版本 + 产物 + 签名） |

错误码：`ALREADY_SETUP 409`、`BAD_PASSWORD/AUTH_REQUIRED 401`、`FORBIDDEN_PATH 403`、
`EXEC_DENIED 403`、`EXEC_NOT_ALLOWED 403`、`DEVICE_OFFLINE 503`、`PROBE_TIMEOUT 504`、
`PAIRING_INVALID/PAIRING_EXPIRED 410`、`TOO_LARGE 413`、`TRANSFER_BUSY 429`、`NO_RELEASE 404`。

---

## 7. 数据库（SQLite，WAL，单连接）

```sql
CREATE TABLE admin (
  id INTEGER PRIMARY KEY CHECK (id=1),
  password_hash TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE devices (
  id TEXT PRIMARY KEY,              -- uuid4：注册关系 id
  machine_id TEXT,                  -- 机器持久 UUID（跨 endpoint 去重依据）
  device_token_hash TEXT NOT NULL,  -- sha256(token)
  hostname TEXT NOT NULL,
  os TEXT NOT NULL,                 -- windows | linux | darwin
  arch TEXT NOT NULL,               -- amd64 | arm64
  transport TEXT NOT NULL DEFAULT 'probe',  -- probe | local
  probe_version TEXT,
  roots_json TEXT NOT NULL,         -- [{"id":"home","label":"家目录","path":"~"}]
  extended_exec INTEGER NOT NULL DEFAULT 0,
  online INTEGER NOT NULL DEFAULT 0,
  hub_addr_used TEXT,               -- 本次实际拨通的地址（诊断）
  last_seen_ip TEXT,                -- 上次来源 IP（人工核对用，不参与鉴权）
  last_seen TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_devices_machine ON devices(machine_id);
CREATE TABLE device_uptime (        -- S2 心跳条：30 分钟/槽，保留 7 天
  device_id TEXT NOT NULL, slot_start TEXT NOT NULL, online INTEGER NOT NULL,
  PRIMARY KEY (device_id, slot_start)
);
CREATE TABLE pairing_codes (
  code_hash TEXT PRIMARY KEY, created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,        -- 5 分钟
  used_at TEXT,                    -- 一次性
  device_id TEXT,                  -- 用掉它注册出来的设备（排查"这个码连了哪台机"）
  machine_id TEXT,
  used_ip TEXT
);
CREATE TABLE session_cache (        -- 解析缓存，mtime 变即失效
  device_id TEXT NOT NULL, kind TEXT NOT NULL,   -- kind = 适配器 id
  path TEXT NOT NULL, mtime TEXT NOT NULL,
  summary_json TEXT NOT NULL,       -- 含 行号→字节偏移 索引，供分页 seek
  updated_at TEXT NOT NULL,
  PRIMARY KEY (device_id, kind, path)
);
CREATE TABLE exec_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL, kind TEXT NOT NULL,    -- exec | resume
  detail_json TEXT NOT NULL,                      -- 请求原文
  source TEXT NOT NULL,                           -- ui | via:<node_id>
  status TEXT NOT NULL,                           -- 一次执行 = 一行：请求判定（allowed|denied_whitelist
                                                  -- |denied_extended|denied_offline）→ 终态
                                                  -- （done|timeout|error|cancelled）
  exit_code INTEGER, output_path TEXT,
  started_at TEXT NOT NULL, finished_at TEXT
);
CREATE TABLE adapters (            -- 适配器注册表：内置种子 + 用户自定义同构
  id TEXT PRIMARY KEY, definition_json TEXT NOT NULL,
  builtin INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  kind TEXT NOT NULL,               -- exec | resume | file_transfer
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,             -- running|done|failed|cancelled（无 pending：
                                    -- 下发前校验失败/设备离线 → 直接 failed，不留中间态）
  result_json TEXT,                 -- {exit_code, output(≤64KB 截尾), truncated, cancelled}
  output_path TEXT,                 -- data/tasks/<id>.log 全量输出（补拉用）
  created_at TEXT NOT NULL, finished_at TEXT
);
```

迁移：`PRAGMA user_version` 单调递增 + 顺序迁移函数，只增不删列。
`data/` = 全部状态：`tls/`（CA 与 leaf）、`sinan.db`、`audit/`（exec 长输出）、
`tasks/`（续聊全量输出，补拉用）、`tmp/`（上传中转，启动清空）、`dl/`（分发与更新产物）。

---

## 8. 安全模型

| 边界 | 凭证 | 威胁与对策 |
|---|---|---|
| 客户端 ↔ hub | 管理密码 → 不透明会话 id（cookie 或 Bearer，30 天） | 弱口令：setup 强制 ≥8 位；TLS ≥1.2；cookie SameSite=Strict；App 令牌进钥匙串 |
| 探针 ↔ hub | 设备令牌（sha256 落库）+ CA pin | 配对码 5 分钟一次性；单设备单连接；面板可一键吊销 |
| 客户端 ↔ 节点 | endpoint 凭据 + `ca_fingerprint` | 指纹变化必须人工确认（防中间人、防误连同名机器） |
| hub ↔ 文件 | 白名单根**双端**校验 | 路径穿越 / 软链逃逸双端独立测试；探针不信任 hub |
| hub ↔ 执行 | 命令白名单 + argv 直 exec | 无 shell；白名单外 403 + 审计；扩展执行默认关、逐机开 |
| relay | `relay_token` + `node_id` | 只转发密文、不落盘；运营者只见元数据 |
| hub 被攻破 | — | 爆炸半径 = 面板数据 + 受管机的白名单能力；缓解：单端口、审计全量、探针可随时卸载 |

### 8.1 两类执行的风险等级不同（不要混为一谈）

| | 受控 `exec` | agent 续聊 `resume` |
|---|---|---|
| 实际能力 | 只读查询（ls/cat/df…），argv 白名单 | **一个能改文件、能跑命令的完整 agent 进程** |
| 风险等级 | 低 | **高**（等于把 shell 给了 agent） |
| 开关 | 默认开（只读集） | `extended_exec`，**默认关、逐机开** |
| 审计 | argv 全量 + exit_code | argv 全量 + 完整输出落 `data/tasks/<id>.log` |

续聊不是"只读查询"——`claude -p --resume ... "把测试补上"` 这句话会真的改文件。所以：

- **默认关**，开启时必须给出一次明确确认文案（"这台机器上的 agent 可以修改文件并执行命令"）；
- 审计**记录完整 argv**（含 prompt），但 UI 默认折叠 prompt 正文，导出时可选剔除
  （prompt 里可能有隐私内容，但审计不能因此缺字段）；
- 取消是显式动作，关页面不自动杀（见 §5.5）。

### 8.2 路径归一化（跨平台必踩）

| 平台 | 必须处理 |
|---|---|
| Windows | 盘符大小写不敏感（`C:` ≡ `c:`）；`\\?\` 长路径前缀剥离后再比；`/` 与 `\` 混用；**junction / reparse point 必须解析到真实路径**再判是否在白名单内；UNC 路径单独处理 |
| Linux/macOS | `..` 折叠、符号链接逐段解析、`/proc/self/root` 这类魔法路径、硬链接 |

统一做法：**resolve 成绝对真实路径 → 逐段比较**（不是字符串前缀匹配——`/home/u-evil`
不能因为以 `/home/u` 开头就通过）。同一套用例在 hub 与探针各跑一遍，双端结果必须一致。

**证书**：内置自签 CA（RSA 4096，10 年）+ leaf；`data/tls/` 存在即复用，**重启/升级不得换证书**
（轮换是显式动作）。`ca_path` 为空 = 用**系统根证书链**（自有域名/Let's Encrypt 场景），
**仍然校验，永不跳过**。代码里不允许出现 `InsecureSkipVerify` 或等价开关。

已知取舍（明写）：JP 这类"他人可 root"的机器上，探针令牌对 root 不设防——是否接入由部署者判断。

### 8.3 BYOK 与"不依赖第三方"并不矛盾

- **默认路径**（集群模式）= 自己的 hub、自己的机器，不经过任何第三方云；
- **BYOK 独立模式**是用户**主动**填自己的 key、直连**自己选的**供应商，我们不经手、不代理、
  不落库。不填 key，就一个外部请求都不会发；
- 所以"数据只落在自己的机器上"指的是：**我们不做数据的中转站**，不是"禁止你用自己的 API"。

Key 存储红线：BYOK key 与 device token 同等对待——**只进系统安全存储**
（Windows Credential Manager / Android Keystore / iOS Keychain / macOS Keychain），
不进普通配置文件、不进日志、不进 WebView 的 localStorage。Web 兜底形态没有钥匙串，
只能用 IndexedDB + 严格 CSP，并在界面明示"浏览器模式的安全性低于 App"。

---

## 9. 客户端与发布

### 9.1 一份 UI，三个壳

| 产物 | 目标 | 构建机 | 备注 |
|---|---|---|---|
| `Sinan_x.y.z_x64.msi` / `-setup.exe` | Windows 10/11 | Windows | Tauri 2；Win10 需 WebView2（安装器内嵌） |
| `sinan_x.y.z_arm64.apk` | Android / HarmonyOS 4.x | Windows + Android SDK | 侧载；debug keystore 自用 |
| `Sinan_x.y.z_*.dmg` | macOS | macOS | v2 排期（无 Mac） |
| `*.AppImage` / `.deb` | Linux 桌面 | Linux/WSL | 优先级最低（hub 本身就在 Linux 上跑） |
| Web（hub `/`） | 所有人 | — | 兜底入口 |

**鸿蒙**：目标机 HarmonyOS 4.3.0.208 兼容 AOSP，apk 可直接侧载；**升级到 NEXT（5.x）后 apk 装不上**，
届时需要 ArkTS 独立工程（v2 触发条件：他本人升级，或要给 NEXT 用户用）。

**Tauri 的本质要说清**：内核仍是系统 WebView，"无浏览器"指用户看不见（无地址栏、无证书警告），
不是真原生渲染。要真原生 = 四套工程，一个人养不起。

### 9.2 更新（hub 自托管，不依赖 GitHub）

```
客户端启动 → GET <首选地址>/dl/app/latest.json
  {version, notes, platforms:{"windows-x86_64":{url, signature}, …}}
  → 版本更高 → 下载 → 校验签名（公钥编进客户端）→ 安装
```

产物放 `data/dl/app/`；无 release 返回 404（客户端静默跳过）；v1 整包更新，不做差量。

### 9.3 WebView 壳的真实限制

| 限制 | 应对 |
|---|---|
| 大列表掉帧 | 会话列表分页 200 行 + 虚拟滚动 |
| 手势非原生 | 返回手势/下拉刷新自己写，够用即可 |
| 无 GMS 推送 | v1 用 App 内红点；要推送接 HMS |
| Win10 需 WebView2 | 安装器内嵌 bootstrapper |
| 每次发版多架构 | 桌面 2 + 安卓 2 ABI，有 CI 就不痛 |

### 9.4 客户端网络栈（自签证书为什么不卡 WebView）

**所有请求走 Rust 侧 HTTP 客户端，不走 WebView 的 `fetch`。** UI 只负责渲染，网络由壳负责：

1. Rust 侧构建 TLS 配置：`RootCAs` = 该 endpoint 的 CA（或系统根）+ 强制 `ServerName`；
2. 握手成功后再比一次 `ca_fingerprint`（**证书钉扎**），不一致直接拒绝并要求人工确认；
3. 请求完成后再把结果交给 WebView。

好处：**用户永远不会看到证书警告**，因为在 WebView 看来根本没有发生跨域网络请求。
代价：Web 兜底形态没有这一层，只能靠浏览器信任系统 CA（这也是"App 为主"的一个实际理由）。

**必须在 M1/M7b 早期验证的两件事**（否则 M7 会返工）：
① Android WebView 对自签 CA 的默认行为（部分 ROM 会拦 `https://192.168.x.x`）；
② Tauri 的 Rust 侧 TLS 是否允许注入自定义 `RootCAs`（不同插件版本行为不同）。
验证方式：M1 结束前用一台真机跑一次"自签 CA + 局域网 IP"的登录。

---

## 10. 安装与部署

### 10.1 接入一台机器（硬指标：一行命令）

```powershell
# Windows
.\sinan-probe.exe install -hub https://<hub>:8444 -code 7F3K-9QD2 -fp a3f2…9c
```
```bash
# Linux
curl -k https://<hub>:8444/install.sh | bash -s -- -c 7F3K-9QD2 -fp a3f2…9c
```

`-fp` 是 CA 的 SHA256 指纹，**从面板或配对二维码里抄**，不接受"脚本自己算一个给自己用"。

**关于 `curl -k` 的诚实说明**：第一次信任建立之前 TLS 无法验证，这是 TOFU 的固有缺口——
`-k` 阶段拿到的东西理论上可被中间人替换。所以引导流程必须做到：

1. 脚本对**每一个产物**（`ca.crt`、探针二进制）先比对 `-fp` 与校验和，不符立刻退出，
   **绝不"继续安装但只警告"**；
2. 面板同时给两条路：「复制命令」与「先下载脚本、看完再跑」——后者适合在不可信网络里首装；
3. 不可信网络（咖啡馆/公共 Wi-Fi）首装时，面板建议先连一次 Tailscale，或换到家里网络；
4. 装完之后所有连接都强制校验 CA，`-k` 只存在于这一条引导命令里，产品代码中不存在。

**用自有域名 + Let's Encrypt 的部署不需要 `-k`，也不需要 `-fp`**（走系统根证书链即可）。
配对码 5 分钟一次性；面板旁边就是可复制的现成命令（已带 `-fp`）。

### 10.2 hub 的两种部署

- **Docker（推荐）**：`docker compose up -d`，卷挂 `./data`，镜像多 arch；
- **裸机 venv**：`pip install . && sinan-hub`（systemd unit 模板随仓库）。

反代可选（自有域名场景，README 给 nginx/caddy 示例）；**产品不依赖反代**。
反代时必须调大 `proxy_read_timeout`（>60s），否则 WSS 空闲会被掐断。

### 10.3 探针自启

- Linux：systemd unit（`Restart=always`，`NoNewPrivileges`，`PrivateTmp`）；
- Windows：`schtasks /SC ONLOGON /RL LIMITED`（用户级随登录启动）。
  **已知限制**：无人值守重启后，机器会一直离线，直到有人登录桌面。要"重启后免登录可用"
  只能装成 Windows 服务（需要管理员权限），与"不提权"冲突，v1 不做——需要的人自己选，
  §14 已列为风险。

### 10.4 升级

hub 换镜像/拉代码重启（启动时自动迁移）；探针升级 = 重跑安装命令覆盖二进制（自更新 v2）。

---

## 11. UI

### 11.1 风格：机房灯下的冷静控制台

深夜机房里唯一亮着的那块面板——冷静、诚实、密度适中、绝不表演。

1. **信息密度诚实**：状态不藏（离线就写离线，最后在线时间给出）；
2. **触控优先**：可点目标 ≥44px，高频操作放在拇指可达区；
3. **单栏流**：所有屏幕单栏；桌面拉宽只放宽容器，不换骨架（一套 DOM）；
4. **暗色优先，跟随系统**；
5. **等宽=机器的话，无衬线=人的话**：路径/命令/版本/日志一律等宽。

```css
:root {
  --bg:#0f1115; --bg-elev:#171a21; --bg-input:#1d212b;
  --text:#e6e9ef; --text-muted:#8b93a1; --line:#262b36;
  --accent:#e8a33d;        /* 罗盘琥珀：主操作/焦点/当前 Tab */
  --accent-dim:#a97a2e; --link:#7aa2f7;
  --ok:#3fb950; --offline:#6e7681; --running:#a371f7; --warn:#d29922; --err:#f85149;
  --radius-card:10px; --radius-ctl:6px; --space:4px; --tap:44px;
}
@media (prefers-color-scheme: light) { /* 同构映射，明度反转 */ }
```

颜色只走 `ui/src/tokens.css` 的变量，**禁止写死十六进制**。动效全产品只允许两处：
流式打字机光标、配对等待脉冲。

### 11.2 屏幕清单

| # | 屏幕 | 关键元素 |
|---|---|---|
| S1 | 登录 / 首启设密 | 密码框；`setup_done=false` 自动切"设置密码 + 确认（≥8 位）" |
| S2 | 设备列表（首页） | 状态点 + 主机名 + OS + **通道徽章 + 延迟** + **24h 心跳条**；"＋ 添加设备"；搜索 |
| S3 | 添加设备 | 配对码 + 二维码 + Win/Linux 两条命令（各带复制）+ CA 下载与指纹 + "等待接入…" |
| S4 | 设备详情 | 四 Tab：文件 / Agents / 会话 / 设置；离线时四 Tab 仍可进，内容区统一提示 |
| S5 | 文件 Tab | 根切换 chips、面包屑、列表（名/大小/时间）、⋮ 菜单（下载/删除/复制路径）、上传/新建夹 |
| S6 | Agents Tab | 适配器卡片（label/版本/路径/检测状态）+「新会话」+ 适配器管理入口 |
| S7 | 会话 Tab + 转写 | 过滤 chips、会话行（项目/预览/相对时间/条数）、气泡 + 工具调用折叠行、底部续聊输入 |
| S8 | 设备设置 | 改名、白名单根增删、扩展执行开关、通道/版本、吊销（二次确认）、卸载指引 |
| S9 | 全局页 | 任务流水（设备/类型/状态/耗时）+ 审计实时流 + 顶部"整体 4/5 在线" |
| S10 | 底部导航 | 设备 / 聊天 / 全局 / ⚙ |
| S11 | 独立模式聊天 | 与 S7 同构；模式徽章（集群/独立）；无工具入口 |
| S12 | 独立模式设置 | 供应商、API key（明示"只保存在本机"）、模型、提示词模板、token 估算 |
| S13 | 连接与节点 | endpoint 地址簿：测试 / 改地址 / 删除 / 看诊断；同机多路只一行，徽章显示最优通道 |

每屏三态齐全：加载骨架、空态（引导 + 按钮）、错误态（toast + 重试）。
UI 文案中文三段式（发生了什么 / 为什么 / 下一步）。

### 11.3 抄与不抄

**抄**：Termius 的"设备行即入口"与等宽语义；Orca 的会话生命周期徽章与配对 QR；
Uptime Kuma 的心跳条；Tailscale 的相对时间与"本机"标记；GitHub Actions 的流式自动滚动
（上滚即暂停 + "跳到底部"）；Vercel 的任务行样式；ChatGPT 的气泡长按复制。

**不抄**：Termius 的 Vault/账号体系与 Freemium 门禁；Orca 的 Electron 壳；
Muse 的主动打扰（拉模式是产品性格）；MeshCentral 的远程桌面；Open WebUI 的功能蔓延
（社区骂臃肿是活教材）；LobeChat 的皮肤商店。

---

## 12. 里程碑

| 里程碑 | 内容 | 验收（看得见的东西） |
|---|---|---|
| **M0** | 仓库骨架、`make env-check`、决策记录、环境文档 | 新机器照文档从零到全绿，不用问人 |
| **M1** | hub 骨架 + 首启 TLS + 认证 + 设备注册 + 配对 + RPC + Go 探针（拨号/重连/心跳）+ UI 骨架 | 手机登录，看到一台真探针上线/离线实时变化；**顺带验证自签 CA 在真机 WebView/壳内的行为**（§9.4，别拖到 M7） |
| **M2** | 路径守卫（双端）+ 文件协议与 REST + 文件 Tab | 手机上浏览真机家目录、下载一个文件、上传一张图 |
| **M3** | 适配器注册表 + CC 会话解析 + pi/+自定义 + 会话 Tab 与续聊 | 看到 CC 会话列表 → 点开转写 → 对 pi 会话续一句并看到流式回复 |
| **M4** | 执行引擎（白名单/审计/离线快速失败）+ 无头续聊执行器 + 全局页 + 设备设置 | 发一条续聊 → 全局页看到完成 → 审计流有记录；关开关后 403 |
| **M5** | 交叉编译 + install.sh + 下载端点 + README 与真机清单 | ①SG 起 hub ②workstation-b 一行命令接入 ③文件/会话/续聊全通 |
| **M6** | BYOK 供应商适配 + 独立模式聊天 + 离线壳 | 飞行模式打开客户端 → 填自己的 key → 流式对话 → 恢复网络回集群模式 |
| **M7a** | Tauri 壳 + Bearer 认证 + 自托管更新 + Windows 产物 | 装 `.msi`，登录、看设备、下载文件；改版本号提示更新 |
| **M7b** | Android apk（鸿蒙 4.3 侧载） | 手机上装 apk，同一账号同一套界面 |
| **M8** | 节点自述与配对载荷、endpoint 地址簿与去重、双侧 doctor、聚合模式审计、自建 relay | 四层各自的真机检查点（见 §13） |
| v2 | iOS、mDNS、Web 终端、SSH 直连设备、跨节点联邦视图、探针自更新 | — |

**工作方式**：TDD（先红后绿）、一个任务一个 commit、提交信息英文祈使句无署名、
探针每个任务收尾贴一次行数、**未经 维护者 确认不 push**。

---

## 13. 验收清单

### 13.1 功能（每个里程碑的真机检查点）

- [ ] 手机扫码 ≤10s 进面板，设备行徽章显示 `LAN`；
- [ ] 正常断开（拔网线/关进程）该行秒级变灰；弱网静默丢包最多 30s（心跳超时）变灰；
      恢复后自动回绿；
- [ ] 浏览家目录 → 下载文件 → 上传图片 → 看不到白名单外的路径；
- [ ] 上传一个 >100MB 的文件全程流畅，且 hub 进程内存平稳（峰值 <150MB，§5.7）；
- [ ] CC 会话点开有转写与工具折叠行；续聊输出流式到达；
- [ ] 白名单外命令 403 且审计有行；离线设备点任何操作立刻 503；
- [ ] 吊销设备后探针无法重连，面板显示"等待接入"。

### 13.2 可达性（M8）

| # | 场景 | 判据 |
|---|---|---|
| R1 | 手机与节点同 Wi-Fi | 扫码 ≤10s 进面板，徽章 `LAN` |
| R2 | 手机切 4G 且无 Tailscale | 出现引导文案，不出现"连接失败" |
| R3 | 家里笔记本挂到 NAS（T3） | 断网后手机看到离线，恢复后自动回 |
| R4 | 两台走 Tailscale（T2） | 并行连两台，任务流水合并 |
| R5 | 插一台自建 relay（T4） | 手机能操作 NAT 后的机器 |
| R6 | 证书轮换 | 客户端提示指纹变化，人工确认后才继续 |
| R7 | 同一机器 LAN + tailnet 同时可见 | 列表只出现一次，徽章切换路径 |

### 13.3 反向检查（出现即失败）

- [ ] 任何地方出现"跳过 TLS 校验"的开关；
- [ ] 探针代码里出现 agent 名字（`grep -ri "claude\|codex\|gemini" probe/` 只允许测试 fixture）；
- [ ] 路由层直接写 SQL；
- [ ] UI 里写死十六进制颜色；
- [ ] 任何代码路径把整个文件读进内存再转发（§5.7 红线：只允许块窗口）；
- [ ] 设备离线时请求挂起（而不是 503）。

---

## 14. 风险与明确不做

| 风险 | 影响 | 现在怎么处理 |
|---|---|---|
| **鸿蒙升到 NEXT** | apk 装不上 | 记在案；触发时做 ArkTS 独立工程（单列预算） |
| **无 Mac** | iOS 完全做不了 | v2，触发条件=有 Mac 或要给外人用 |
| **四层可达 = 四套排障** | "连不上"会淹没人 | doctor 两侧都做，先于功能；UI 只显示"哪层断了 + 下一步" |
| **IPv6 放行门槛** | 多数家庭卡在光猫防火墙 | 文档给截图级指引；不作为默认推荐 |
| **Relay 要有人运维** | 只能自建 | 不运营公共中继；`docker run` 一行 |
| **WebView 壳不是原生** | 手势/动画不如 Termius | 接受；大列表做虚拟滚动 |
| **探针行数跑偏** | 为凑数字砍掉边界检查/诊断 | 第一原则 = 内聚 + 完整错误处理；行数是监控指标（超 1800 先讨论），commit 里必须贴数字 |
| **弱网静默丢包** | "UI 还显示在线，点下去才超时" | 不承诺秒级变灰；客户端监听网络变化主动探测；心跳 30s 兜底 |
| **Windows 无人值守重启** | 重启后没人登录 → 探针不跑 → 一直离线 | 已知限制，§10.3 明写；需要免登录可用的场景自己选装成服务（要提权） |
| **JP 类机器他人可 root** | 令牌对该机 root 不设防 | 文档明写；是否接入由部署者判断 |

**明确不做**：多用户、Web 终端（v1）、远程桌面、账号体系、功能商店、主动推送打扰、
公共中继、hub 侧 LLM 代理（避免变成开放代理池）。

---

## 附录 A · 报文示例

**首次配对**

```json
c→s {"v":1,"type":"hello","id":"c-0a01","payload":{"pairing_code":"7F3K-9QD2","machine_id":"m_3c1f8a","hostname":"workstation-b","os":"windows","arch":"amd64","probe_version":"0.1.0","capabilities":["fs","exec","sessions"]}}
s→c {"v":1,"type":"hello_ack","id":"c-0a01","payload":{"device_id":"d_8f2c","node_id":"a3f2…9c","device_token":"dtok_9f3a…","heartbeat_s":15,"min_probe_version":"0.1.0","capabilities":["fs","exec","sessions"],"adapters":[{"id":"claude-code","detect_bin":"claude","version_args":["--version"],"session_glob":"~/.claude/projects/**/*.jsonl","session_format":"cc-jsonl"}]}}
c→s {"v":1,"type":"heartbeat","id":"c-0a02","payload":{"uptime_s":0,"hub_addr_used":"wss://192.168.1.20:8444/ws/probe"}}
```

配对码错误：不发 `hello_ack`，改发 `{"type":"error","id":"c-0a01","payload":{"code":"PAIRING_INVALID","message":"配对码无效或已使用"}}` 并断开。

**目录列表**

```json
s→c {"v":1,"type":"fs.list","id":"r-101","payload":{"path":"C:/Users/kos/Documents"}}
c→s {"v":1,"type":"result","id":"r-101","payload":{"ok":true,"data":{"entries":[{"name":"paper","is_dir":true},{"name":"fig9.png","is_dir":false,"size":491520,"mtime":"2026-11-13T20:04:11+08:00"}]}}}
```

路径被拒：`{"ok":false,"error":{"code":"FORBIDDEN_PATH","message":"路径不在白名单根目录内"}}`。

**续聊（长任务：start 一次 + 事件帧 + exit）**

```
UI:  POST /api/devices/d_8f2c/resume {"kind":"claude-code","session_id":"a91f","message":"把测试补上"}
hub: exec_audit(allowed, started) → tasks(running) → /ws 事件随分块陆续到达
hub→probe {"v":1,"type":"resume.start","id":"r-201","payload":{"argv":["claude","-p","--resume","a91f","把测试补上"],"cwd":"C:/Users/kos/proj/sinan","timeout_sec":600}}
probe→hub {"v":1,"type":"result","id":"r-201","payload":{"ok":true,"data":{"task_id":"t_77"}}}     ← 唯一一条 result
probe→hub {"v":1,"type":"resume.chunk","id":"t_77","payload":{"chunk":"好的，我先看 "}}            ← 512ms 一批，可多条
probe→hub {"v":1,"type":"resume.chunk","id":"t_77","payload":{"chunk":"现有测试…"}}                （hub 把 chunk 以同名事件转发到 /ws，此处略）
probe→hub {"v":1,"type":"resume.exit","id":"t_77","payload":{"exit_code":0}}
hub: tasks(done, output→data/tasks/t_77.log) → /ws {"type":"resume.done","payload":{"task_id":"t_77","exit_code":0}} → exec_audit(done)
```

客户端中途断开再回来：`GET /api/tasks/t_77` 看状态，`GET /api/tasks/t_77/output?offset=<已收字节>` 补拉，
**不重发请求**。用户点取消：`POST /api/tasks/t_77/cancel` → `resume.cancel` → 探针 SIGTERM
（5s 后 SIGKILL）→ `resume.exit {cancelled:true}` → tasks(cancelled) + 审计 `cancelled`。

**离线快速失败**

```
POST /api/devices/d_workstation-a/exec {"cmd":"df -h"}
→ 503 {"error":{"code":"DEVICE_OFFLINE","message":"设备 workstation-a 离线，命令未执行"}}
→ exec_audit(denied_offline) → tasks(failed) → /ws audit.append
```

---

## 附录 B · 决策记录

| # | 结论 | 一句话理由 |
|---|---|---|
| D2 | CA 重启复用，轮换是显式动作 | 证书是集群身份，不是进程副产品 |
| D3 | `exec` 同步返回四个字段 | 只读查询秒级；为它订阅 WS 是多余复杂度 |
| D4 | 数据库驱动 `aiosqlite`（单连接 + WAL） | 避免每个调用点包 `to_thread` 的隐形阻塞 |
| D5 | 协议消息去重，适配器表是 agent 语义唯一真源 | 探针里出现 agent 名字，"零改动接入"就破了一半 |
| D6 | 补 `devices.transport` 与 `device_uptime` | UI 已画出的心跳条必须有数据来源 |
| D7 | 探针行数目标 <1500 / 上限 1800 / 单文件 ≤400 | 行数是监控指标不是死线；第一原则是内聚与完整边界检查，超预算先删功能不删诊断 |
| D8 | 真源顺序：技术方案 > 计划 > UI 风格 | 没有顺序的多真源 = 没有真源（现由本文取代） |
| D9 | 客户端 = App 优先（Tauri 2 三端），Web 兜底 | 用户看不见浏览器，内核仍是同一套 UI |
| D10 | 目标机 HarmonyOS 4.3；NEXT 需 ArkTS（v2） | 不为不确定的未来先写一套 UI |
| D11 | 更新源由 hub 自托管 | 私有部署也要能升级，且不依赖第三方 |
| D12 | 节点模型：hub 是角色不是机器 | 家用 PC / NAS / VPS 在拓扑上是同一种东西 |
| D13 | 可达性四层 + 引导优先；判据 = TLS 握手 | 物理上连不上时，产品只能指路，不能变魔术；LAN 腿回归 |
| D14 | 中继只自建，不托管 | 公共中继要运维、要背隐私责任 |
| D15 | 配对载荷带多地址 + CA 指纹（不带密钥） | 让用户手填 IP 最劝退；密钥不该躺在相册里 |
| D16 | 客户端持 endpoint 数组；按 `machine_id` 去重 | 按地址去重会把一台机器画成两台 |
| D17 | 传输定案 HTTPS/WSS，拒 gRPC/MQTT/QUIC/SSH | 一条已验证的路 + 单端口 + 一个依赖 |
| D18 | 可靠性契约：TLS ≥1.2、单设备单连接、不自动重试、有界缓冲 | 可靠靠快速失败，不靠重试堆假稳定 |

被取代的决策不占正文版面：**D1**（删 LAN 腿，被 D13 取代）、**D8**（多真源顺序，由本文单真源取代）。
完整原文与推理见 `docs/archive/decisions.md`。新增决策直接往这张表追加并顺延编号。

---

## 修订记录

- 2026-11-18 初版设计、技术方案、UI 线框与风格、MVP 计划（5 份）。
- 2026-11-19 规格拍平：删重复、补 DDL、定行数预算、加决策记录（6 份）。
- 2026-11-19 形态与可达性修订：客户端 App 化、节点模型、四层可达性、可靠性契约（7 份）。
- 2026-11-19 **合并为本文**：一份读完；原文移入 `docs/archive/`，只作历史。
