# 机器中心架构（Machine-Centric Architecture）

> 状态：定稿 · 2026-11-23

## 1. 产品定义

**Sinan 是以机器为中心的个人计算管理平台。**

> Every machine has an identity, a memory, and an execution boundary.

每台机器有自己的身份、记忆和执行边界。Agent 不是独立聊天窗口，而是这台机器的执行者。

三层能力：

1. **Machine Registry** — 身份、连接入口、策略。
2. **Machine Intelligence** — 事实（Facts）、知识（Knowledge）、历史（Events）。
3. **Execution & Governance** — SSH、Agent、审批、审计。

真正要积累的资产不是连接数或会话数，而是每台机器长期、可信、可追溯的上下文。

## 2. 架构约束

1. **Machine 是身份，Connection 是入口。** 一台机器可有多条连接（SSH/公网/Tailscale/本机节点），全部指向同一个稳定 `machine_id`。Connection ID 永远不能当 Machine ID。
2. **`machine_id` 一旦创建永不改变。** 发现更可靠的系统指纹时，只新增标识（identifier），不替换身份。
3. **hostname 只是弱身份线索，不能单独作为机器身份。**
4. **Knowledge 唯一真相源是 Markdown。** SQLite FTS 只是可重建索引。
5. **Facts / Knowledge / Events 严格分离。**
6. **Agent 只能提议知识，不能写 approved。** 服务端强制，不能只靠前端隐藏按钮。
7. **记录事件，不监视用户。** 不保存终端完整输出/屏幕内容。
8. **不自动合并连接。** 歧义由用户确认；v1 只支持保持分开（keep_separate），不做合并/拆分。

## 3. 身份模型

### 3.1 表

```sql
CREATE TABLE IF NOT EXISTS machines (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'unknown',
  identity_strength TEXT NOT NULL DEFAULT 'unknown', -- strong | weak | unknown
  tags_json TEXT NOT NULL DEFAULT '[]',
  env TEXT NOT NULL DEFAULT '',
  policy_json TEXT NOT NULL DEFAULT '{}',
  created_ms INTEGER NOT NULL,
  updated_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS machine_identifiers (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  identifier_type TEXT NOT NULL,
  identifier_hash TEXT NOT NULL,        -- 新标识统一 SHA-256；旧 SHA-1 仅兼容历史
  strength TEXT NOT NULL,               -- strong | weak
  state TEXT NOT NULL DEFAULT 'active', -- active | ambiguous（用户确认存在歧义后排除自动解析）
  source TEXT NOT NULL,
  verified_ms INTEGER,
  created_ms INTEGER NOT NULL,
  UNIQUE(identifier_type, identifier_hash)
);
CREATE INDEX IF NOT EXISTS idx_machine_identifiers_machine ON machine_identifiers(machine_id);

CREATE TABLE IF NOT EXISTS machine_identity_conflicts (
  id TEXT PRIMARY KEY,
  identifier_type TEXT NOT NULL,
  identifier_hash TEXT NOT NULL,
  candidate_machine_ids_json TEXT NOT NULL,
  detected_ms INTEGER NOT NULL,
  resolved_ms INTEGER,
  resolution TEXT                       -- keep_separate | dismissed（v1 不产生 merge）
);

ALTER TABLE devices ADD COLUMN machine_id TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_devices_machine ON devices(machine_id);
```

标识类型与强度：

| 类型 | 强度 | 说明 |
|---|---|---|
| `linux_machine_id` / `darwin_platform_uuid` / `windows_smbios_uuid` | strong | 系统指纹，可用于自动绑定 |
| `agent_node_id` | strong | Agent 持久化 id |
| `legacy_hostname_sha1` | weak | 仅用于旧数据兼容 |
| `hostname_hash` | weak | 只作线索 |
| `ssh_host_key` | weak | 服务器重装/Host Key 轮换会变，不能单独作为身份 |
| `tailscale_node_id` | weak | 重新注册会变，不能单独作为身份 |

新写入的标识一律 **SHA-256**；旧 SHA-1 只保留在 `legacy_hostname_sha1` 里做迁移匹配。

外键：现有库未开启 `PRAGMA foreign_keys`，新表不依赖 FK 级联，完整性由服务层保证。

### 3.2 解析与冲突

```ts
type ResolveResult =
  | { status: 'resolved'; machineId: string }
  | { status: 'unresolved' }
  | { status: 'needs_review'; candidates: string[]; identifiers: IdentifierRef[] };

resolve(identifiers: IdentifierRef[]): ResolveResult
resolveDevice(deviceId: string): ResolveResult
```

规则：

1. 查出**所有**候选 `machine_id`，不是命中第一个就返回。
2. 出现**多个不同** machine_id → `needs_review`，写 `machine_identity_conflicts`，**不选任何一个**。
3. 只有 strong 标识命中唯一机器 → `resolved`。
4. 只有 weak 标识命中 → `needs_review`（除非该 device 已有用户确认过的绑定）。
5. 都没有 → `unresolved`；回填阶段可新建机器，运行时只提示。
6. `''` 永远不是合法 machine_id，所有业务读取必须经过 resolve。
7. **唯一性冲突必须被捕获，不能吞掉**：插入标识触发 `UNIQUE(identifier_type, identifier_hash)` 时，先查出已有归属，再写 `machine_identity_conflicts`，不静默失败、不覆盖。
8. 用户确认 `keep_separate` 后，该标识标记为 `state='ambiguous'`，**排除在自动解析之外**；不能把同一个 strong 标识强行绑定给两台机器。

### 3.3 身份生成与回填

| 来源 | 规则 |
|---|---|
| Agent | `~/.sinan-agent/machine-id` 持久化（临时文件 + fsync + 原子 link 发布）；文件缺失才创建，损坏/不可读/写入不可验证时退回 legacy hostname 身份并明确告警，不覆盖原文件；**legacy fallback 不上报 `agentNodeId`，不登记为 strong 身份** |
| 本机节点 | `kv_store.localMachineId`，首次生成后持久 |
| SSH / 手动 | 本版会尝试读取 Linux `/etc/machine-id` 作强指纹；macOS IOPlatformUUID、Windows SMBIOS UUID 仍留作后续任务 |
| 旧数据 | 启动回填，幂等，不覆盖旧字段 |

回填在事务中执行：收集候选标识 → 用上面的 `resolve` 规则判定 → `resolved` 才写回 `devices.machine_id`，`unresolved` 才新建机器，`needs_review` 只记录冲突、不绑定。新建机器优先用 strong 标识；只有 weak 标识时机器标记 `identity_strength=weak`，等用户确认。

**auto-import 后的补跑**：启动时或手动触发 auto-import 完成后，对 `machine_id` 为空的设备再执行一次“仅未绑定”的回填（幂等）：

- 已有绑定一律不覆盖；
- 唯一 strong 标识允许绑定；
- 无歧义的 weak-only 设备按首次建档规则建立 `weak` 机器；
- 多候选或冲突进入 `needs_review`；
- 不修改 `devices.data`；不改变普通 `resolveDevice` 的 weak-only 规则。

### 3.4 身份冲突处理（v1 不合并/拆分）

v1 **不提供** `mergeMachines` / `splitMachine`，也不预留实现代码。`machine_id` 一旦创建就不合并、不拆分；同一物理机被识别成两台机器时，产品选择“保持分开”，而不是自动改写历史。

`keep_separate` 不是“什么都不做”：它把引起歧义的标识置为 `ambiguous`，记录原因和时间，并在机器详情/冲突列表中提示“该机器有一条身份标识存在歧义”。若未来确实需要合并，必须另立迁移、备份、人工确认和审计，不能作为普通 API 偷偷做。

## 4. Facts

```sql
CREATE TABLE IF NOT EXISTS machine_facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  machine_id TEXT NOT NULL,
  section TEXT NOT NULL,                 -- system | storage | network | services | containers | gpu
  observed_ms INTEGER NOT NULL,
  source TEXT NOT NULL,
  status TEXT NOT NULL,                  -- success | unsupported | unreachable |
                                         -- timeout | permission | parse_error
  expires_ms INTEGER,
  collector_version TEXT,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_facts_machine_section
  ON machine_facts(machine_id, section, observed_ms DESC);
```

- **`stale` 不是采集器写入的状态**，由服务端按 `expires_ms` 动态计算。
- 最新采集失败（如超时）**不会覆盖**之前的有效事实。
- 接口返回两个对象：

```json
{
  "latest_valid": { "status": "success", "observed_ms": 0, "expires_ms": 0,
                    "stale": false, "data": {} },
  "latest_attempt": { "status": "timeout", "observed_ms": 0 }
}
```

- 采集器插件化：`system / storage / network / services / containers / gpu`，按平台注册。
- 平台分支：Linux 用 coreutils/systemctl/ip；macOS 用 `sw_vers`/`ifconfig`/`launchctl`/`system_profiler`；Windows 用 PowerShell `Get-CimInstance`/`Get-NetIPAddress`/`Get-Service`。SSH 设备未标明系统时会先探测 `uname -s`，失败再试 PowerShell/cmd。
- 只跑固定只读白名单命令，不拼接用户输入，超时 5s。
- 调度每 6 小时；手动采集不受调度限制。
- 保留最近 20 份；每份 `expires_ms` 默认 +6h。
- 一次采集按 section 独立记录，某个 section 失败不影响其他 section。

## 5. Knowledge

```
data/machines/<machine_id>/
  README.md
  runbooks/deploy.md
  runbooks/troubleshooting.md
  notes/index.md
```

```markdown
---
title: 部署方式
origin: user            # user | observed | agent | imported
status: approved        # proposed | approved | archived
risk: normal            # normal | dangerous
verified: 2026-11-23
verified_by: nathaniel
---
Docker Compose，配置在 /srv/app
```

安全规则：

- `machine_id` 必须已存在；路径只接受安全相对路径，拒绝绝对路径、`..`、空段、控制字符。
- 对父目录做 realpath 校验，禁止符号链接逃逸。
- 写入使用临时文件 + 原子 rename。
- frontmatter 服务端解析校验；不信任客户端提交的 `status=approved`。
- Agent 工具强制 `origin=agent, status=proposed`；approved 只能由用户 API 产生。
- `risk=dangerous` 必须 approved + verified 才生效。

索引：

```sql
CREATE TABLE IF NOT EXISTS machine_knowledge_index (
  machine_id TEXT NOT NULL,
  path TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  origin TEXT NOT NULL,
  status TEXT NOT NULL,
  risk TEXT NOT NULL,
  verified_ms INTEGER,
  verified_by TEXT,
  content_hash TEXT NOT NULL,
  updated_ms INTEGER NOT NULL,
  PRIMARY KEY (machine_id, path)
);
CREATE VIRTUAL TABLE IF NOT EXISTS machine_knowledge_fts USING fts5(
  machine_id UNINDEXED, path UNINDEXED, title, body
);
```

**文件与索引的最终一致性**（两者不共享事务）：

1. 临时文件写入 + 原子 rename 成功 = 知识已持久化，**不因索引失败而回滚文件**。
2. 索引更新失败 → 写入 `machine_knowledge_dirty(machine_id, path, reason, ts_ms)`，标记待同步。
3. 启动扫描、定时重试或手动 rebuild 恢复索引。
4. 文件内容记录 `content_hash`（SHA-256）与 `updated_ms`；索引保存同一 hash，用于校验漂移。

```sql
CREATE TABLE IF NOT EXISTS machine_knowledge_dirty (
  machine_id TEXT NOT NULL,
  path TEXT NOT NULL,
  reason TEXT NOT NULL,
  ts_ms INTEGER NOT NULL,
  PRIMARY KEY (machine_id, path)
);
```

**并发编辑**：更新接口要求携带 `base_hash`；与当前文件 hash 不一致返回 **409 冲突**，不静默覆盖（Agent 提案同样适用）。

**approved 的产生**：普通创建/更新接口**不接受** `status=approved`，一律 `proposed`；只有独立的用户确认接口 `POST /api/machines/:id/knowledge/:path/approve` 能置为 approved，并记录 `verified_by`。Agent、导入文件、普通 POST 都不能直接产生 approved。

90 天未确认只标“待复核”，不自动降级。

## 6. Events

```sql
CREATE TABLE IF NOT EXISTS machine_events (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  origin_machine_id TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '',
  actor_type TEXT NOT NULL,             -- user | agent | system
  actor_id TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,                 -- server | agent | user
  trust TEXT NOT NULL,                  -- verified | reported
  kind TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  risk_level TEXT NOT NULL DEFAULT 'low',
  approval_id TEXT,
  approved_by TEXT,
  execution_result TEXT,                -- success | failed | denied | unknown
  summary TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  correlation_id TEXT NOT NULL DEFAULT '',
  occurred_ms INTEGER NOT NULL,
  recorded_ms INTEGER NOT NULL,
  time_source TEXT NOT NULL DEFAULT 'server',
  dedupe_key TEXT NOT NULL DEFAULT '',
  retention_days INTEGER NOT NULL DEFAULT 90,
  retain_until_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_machine_events_timeline
  ON machine_events(machine_id, occurred_ms DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_machine_events_category
  ON machine_events(machine_id, category, occurred_ms DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_machine_events_dedupe
  ON machine_events(machine_id, dedupe_key) WHERE dedupe_key <> '';
```

- 风险等级由可信执行上下文传入（`PendingDeviceAction` 携带 `riskLevel / approvalId / approvedBy / executionResult`），不从命令字符串猜。
- 被拒绝的危险操作也记录审计（`denied`）。
- 脱敏两道：结构化字段白名单 + 文本正则兜底（password/token/secret/api_key/authorization → `***`）。
- env dump、文件内容、私钥、终端全文永不落库。
- 保留：普通事件 90 天；high/critical 审计 365 天（`retain_until_ms` 可延长，Step 2 暂无 UI/API）；手动清空只删普通事件，high/critical 始终保留，当前没有“包含审计”选项。
- 清理条件**必须用事件时间 + 保留期限**，不能只按写入时间：

```sql
DELETE FROM machine_events
WHERE occurred_ms < :now_ms - retention_days * 86400000
  AND (retain_until_ms IS NULL OR retain_until_ms < :now_ms);
```

- 用户显式延长（`retain_until_ms`）的记录在期限内不删。
- **清理操作自身要留审计**：写一条 `kind='system.events_cleared', actor_type='system', retention_days=365` 的事件，记录清理时间与删除条数。
- Step 2 实现：启动后 5 秒与每 6 小时清理一次；手动清理 `POST /api/machines/:id/events/clear` 需要 `confirm:true`，仅 PC 端；只删普通 Machine Events，high/critical 审计保留至 365 天；不碰旧 audits / connLogs。手动清理同样尊重未到期的 `retain_until_ms`。
- 审批事件语义：`approval.proposed` 只由 Agent 上报（reported）；`approval.requested` 只在服务端真正创建审批记录后写（verified）；`approval.answered` 在用户/策略实际处置后写。`execution.*.requested` 表示执行意图，不等同于审批记录。
- 会话事件：`session.created` 在创建会话时写；`session.started` 只在 `/exec` 成功派发给 Agent 后写，且同一会话只记一次，避免“创建了但没启动”被记成已启动，也避免多轮 prompt 重复记 started。
- Agent 事件限流：每台机器每分钟最多写入 600 条、每天最多 50,000 条 Agent 来源事件，超出部分丢弃并告警；普通服务端事件不受此限制。
- 不记录完整命令文本；只记录操作类型、工具名、风险、审批关系、结果、退出码和耗时。

## 7. 迁移与回滚

```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_ms INTEGER NOT NULL
);
```

- 每个迁移单独记版本，事务执行，幂等。
- 回填只写新列，不覆盖 `devices.data`。
- **Schema Migration 与功能开关分离**：`machineLayerEnabled` 只控制运行时行为，不影响迁移执行。
- **迁移失败时旧功能必须可用**：迁移与回填整体回滚后 `devices.machine_id` 列不存在；`upsertDevice()` 通过显式 schema 能力探测回退到旧版 `INSERT OR REPLACE`，设备配对、重连、更新不受影响。不使用“捕获所有 SQL 异常后重试”的方式掩盖问题。
- **事件迁移独立事务**：`2026-11-machine-03` 在 Step 1 事务提交后单独执行；事件表建表/校验失败只关闭事件层，Step 1 的身份解析与回填保持可用。
- 状态写入与 Schema/回填在同一事务内提交，避免出现“已经提交但状态标 failed”的不一致。

| 操作 | 开关关闭时 |
|---|---|
| Schema Migration | 照常执行 |
| Machine API | 返回未启用；写接口拒绝 |
| Facts 自动采集 | 停止 |
| Events 新写入 | 停止 |
| Knowledge 修改 | 停止（读取可用） |
| 旧 Devices 系统 | 完全正常 |

- **单实例约束**：一个 `SINAN_DATA_DIR` 只允许一个 Hub 进程。启动时获取 `.sinan.lock`（PID + 时间），第二个进程直接拒绝启动；崩溃留下的 stale lock 在确认 PID 不存在后回收。不同 `SINAN_DATA_DIR`（开发/生产）可以并行。
- 物理清理作为以后单独的维护脚本，执行前备份。

迁移清单：

| 版本 | 内容 |
|---|---|
| `2026-11-machine-01` | machines / machine_identifiers / schema_migrations；devices.machine_id 列与索引 |
| `2026-11-machine-02` | 身份回填（幂等，事务） |
| `2026-11-machine-03` | machine_events / 索引 / 事件写入点接入（Step 2 已实现） |
| `2026-11-machine-04` | machine_facts（Step 4 已实现） |
| `2026-11-machine-05` | knowledge index / FTS / dirty（Step 3 已实现） |

## 8. API

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/machines` | 机器列表 |
| GET | `/api/machines/:id/dossier` | 身份 + 连接 + facts + knowledge + events + policy |
| PATCH | `/api/machines/:id` | role / tags / env / policy |
| POST | `/api/machines/:id/collect` | 手动采集 |
| GET | `/api/machines/:id/facts?section=` | 最新有效事实 |
| GET | `/api/machines/:id/events` | 时间线 |
| POST | `/api/machines/:id/events/clear` | 清理 Machine Events（confirm，仅 PC） |
| POST | `/api/machines/:id/purge` | 显式删除机器及知识/Facts/Events/身份（confirm） |
| GET | `/api/machines/:id/knowledge?q=` | 知识检索 |
| GET | `/api/machines/:id/knowledge/content?path=` | 读取知识正文（审核/预览） |
| POST | `/api/machines/:id/knowledge` | 创建/更新（只到 proposed，需 `base_hash`） |
| POST | `/api/machines/:id/knowledge/:path/approve` | 用户确认（唯一能产生 approved 的接口） |
| POST | `/api/machines/:id/knowledge/:path/archive` | 归档知识 |
| DELETE | `/api/machines/:id/knowledge/:path` | 删除知识 |
| POST | `/api/machines/:id/knowledge/rebuild` | 重建索引 |
| GET | `/api/machines/inbox` | 待审核知识 / 冲突汇总 |
| GET | `/api/machines/:id/brief?q=` | Agent 机器上下文预览 |
| GET | `/api/machines/conflicts` | 身份冲突列表 |
| POST | `/api/machines/conflicts/:id/resolve` | 用户确认保持分开（v1 仅 keep_separate） |
| GET | `/api/machines/resolve?deviceId=` | device → machine（含 needs_review） |

旧 `/api/devices/*` 行为不变。

## 9. Agent 融合

三级上下文（预算上限，不是目标）：

1. Core Brief ≤500 token：身份、角色、约束、危险知识标题。
2. Live Facts ≤600 token：与当前问题相关的最新事实。
3. Retrieved Knowledge ≤1000 token：FTS top 3–5 条 approved 知识。

工具：`machine_get` / `machine_facts` / `machine_knowledge_search` / `machine_note_propose`。会话绑定 `machineId` 后默认只允许该机器。

**简报必须区分事实与推断**，Agent 输出也要遵守：

| 标签 | 来源 | 表达 |
|---|---|---|
| `[observed]` | Facts 采集 | “已观测：磁盘使用率 92%（12:30）” |
| `[known]` | approved Knowledge | “历史记录：上次部署因日志文件增长失败” |
| `[inferred]` | Agent 推理 | “推测：日志增长可能是本次磁盘不足的原因” |

- 推断不能写成已确认知识；`machine_note_propose` 提交的推断只能是 `origin=agent, status=proposed`。
- 简报里没有来源的内容一律不注入；过期事实标注采集时间。
- 系统提示中明确要求：不要把推测描述成事实，必须标明依据。

`StandaloneSession` 增加 `machineId?`；`targetDeviceId` 保留用于传输选择。

## 10. 代码结构

```
server/machine/
  migrations.ts
  identity.ts
  registry.ts              # machine list/dossier/PATCH/冲突列表
  facts/
    index.ts               # 快照、保留、调度、transport runner
    collectors.ts          # system/storage/network/services/containers/gpu
  knowledge.ts
  knowledgePaths.ts
  events.ts
  eventTypes.ts
  agentEvents.ts
  redact.ts
  context.ts
  tools.ts
```

改动点：`server/db.ts`、`server.ts`、`server/agentScript.ts`、`server/computerTools.ts`、`src/types/sinan.ts`、`src/views/DevicesTab.tsx`、`server/llmProxy.ts`、`server/chatTools.ts`。

## 11. 实施顺序

| Step | 范围 | 验收 |
|---|---|---|
| 1 | 身份：machines + identifiers + devices.machine_id + 回填 + resolve | 换主机名/IP 不断历史；指纹只加标识；'' 不是机器；迁移幂等 |
| 2 | 事件：表、风险继承、脱敏、接入、清理 | 危险操作 365 天；拒绝也记录；无终端全文 |
| 3 | 知识：Markdown、路径安全、FTS、重建、确认 | `../` 与符号链接被拒；Agent 只能 proposed |
| 4 | 事实：Linux/macOS/Windows 采集器、快照、调度、失败分类、详情页 | 过期状态正确；失败分类可区分 |
| 5 | Agent：绑定、三级 Brief、四工具、知识提案 | 回答引用事实+知识+历史 |

Step 5 最后做：身份、知识、事件不可靠时接入 Agent 只会放大错误。

## 12. 测试清单

- 身份：同 hostname 不同机器不合并；指纹新增不改 id；旧数据升级不断历史；重复回填幂等；**多标识指向不同机器必须 needs_review**；weak-only 不自动绑定；**UNIQUE 冲突被捕获并生成冲突记录**；keep_separate 后标识变 ambiguous 且不再自动解析。
- 迁移：事务失败回滚；开关关闭时不写库。
- 事件：风险来自审批上下文；拒绝危险操作有审计；脱敏覆盖 password/token；**清理按 occurred_ms + retention_days 计算**；`retain_until_ms` 未到期不删；**清理本身写审计事件**。
- 知识：路径穿越、符号链接、绝对路径拒绝；Agent approved 被强制 proposed；FTS 重建一致。
- 事实：失败分类；过期由 expires 计算；**超时不清空 latest_valid**。
- 简报：observed / known / inferred 标签正确；推断不会被当作 approved 知识注入。

## 13. 非目标

- 不做监控系统、CMDB、终端录屏。
- 不提前做 Hub 联邦 / E2E 中继。
- 设备列表暂不改为机器列表。
- v1 不提供合并/拆分 UI，也不提供 merge/split 服务层实现。
- **不做 RAG**：不做 embedding、向量库、PDF/Word 文档切块、通用文档知识库；Knowledge 只做 Markdown + FTS5 关键词索引。
- **不做机器知识专用备份/生命周期/自动清理**：Knowledge 留在 `data/machines/`；删除连接不自动删除知识；需要时手动备份 `data/`。Facts 可重新采集，Events 只在需要审计时备份。

## 14. 决策记录

| 决策 | 结论 |
|---|---|
| machine_id | 创建后永不变；指纹只作 identifier |
| hostname | 弱线索，不单独作身份 |
| Knowledge | Markdown 真相源，FTS5 关键词索引可重建；**不做 RAG / 向量检索 / 文档切块**；不做专用备份/生命周期/自动清理 |
| Facts | SQLite 快照，带 observed/expires，失败分类 |
| Events | 90 天；high/critical 365 天；风险由审批传入 |
| 回滚 | 逻辑开关优先 |
| 知识写入 | 服务端强制 origin/status；Agent 只能 proposed |
| 迁移失败兼容 | schema 能力探测回退旧版 upsert；旧功能不阻塞 |
| Agent 身份文件 | 临时文件 + 原子发布；损坏/不可读显式告警并退回 legacy 身份（不上报 agentNodeId，不算 strong） |
| 合并/拆分 | v1 不做；冲突只 keep_separate，不覆盖历史 |
| 标识冲突 | 捕获 UNIQUE 冲突生成记录；keep_separate 置 ambiguous 并排除自动解析 |
| 事件清理 | 按 occurred_ms + retention_days；尊重 retain_until；清理留审计 |
| Step 2 状态 | Machine Events 已实现：注册表/写入/查询/去重/清理/API；独立迁移事务；不做 UI 与历史回填 |
| Step 3 状态 | Knowledge 已实现：安全路径、原子写、frontmatter、FTS/rebuild/dirty、approve/archive/delete、编辑/新建 UI；Agent 只能 proposed |
| Step 4 状态 | Facts 已实现：6 个采集器，支持 Linux / macOS / Windows；失败分类、latest_valid/latest_attempt、6h 调度、API；按 Agent 优先/SSH 回退执行固定命令 |
| Step 5 状态 | Agent 已接入：StandaloneSession.machineId、三级 Brief、machine_get/facts/knowledge_search/note_propose；未绑定机器不暴露工具，绑定后 computer_* 限制在该机器 |
| UI 状态 | DevicesTab 设备详情 Machine 标签页：连接/事实/知识/事件 + 采集 + 事实历史/完整详情 + 知识搜索/新建/编辑/预览/通过/归档/删除 + 元数据编辑 + Agent Brief 预览 + 索引重建/事件清理/机器 purge + 未绑定手动绑定 + 身份冲突“保持分开”；设备列表有待处理收件箱和本机-only 引导；独立机器列表/合并拆分 UI 仍属 v1 非目标 |
| 多开 | 一个 data 目录一个 Hub 进程；`.sinan.lock` 拒绝第二个进程，不同 data 目录可并行 |
| 简报可信度 | observed / known / inferred 三态标注，推断不得写成事实 |
