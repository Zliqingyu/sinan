# 统一口令配对 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** B 设置配对口令，A 输入口令完成一次认证并签发 device token；SSH 直连、SSH 接入、常驻 agent/chat 三种接法共用同一设备授权，B 全程不监听端口。

**Architecture:** 口令只在首次配对时用 scrypt 哈希验证；B 通过现有 WSS 主动发 `pair_request`，A 展示待批准请求，用户输入口令后 A 发 token。内部 Ed25519 身份密钥只用于机器身份绑定，不再是用户-facing 凭据。

**Tech Stack:** Node 22 原生 TypeScript 类型剥离、`node:test`、`node:crypto.scrypt`、现有 Express/WSS、React 前端。

**Spec:** `docs/superpowers/specs/2026-11-25-controlled-side-pairing-design.md`

## Global Constraints

- B 不监听端口；不改防火墙；连接方向 B → A hub。
- `scrypt` 参数固定 N=16384, r=8, p=1, keylen=32；salt 16 字节 hex；文件权限 600。
- 口令明文不落盘、不进日志、不进 URL；只存 salt + hash。
- 猜错 5 次作废旧配对申请并冷却 5 分钟。
- 旧配对码路径保留一个版本；旧 device token 继续有效。
- 三条接法必须引用同一 `machine_id`，不重复建设备。

## Review Focus

- 口令哈希比对必须恒定时间；错误口令不能泄露 hash 差异；Task 1。
- 配对申请未批准前不得签发 token；Task 2。
- 限次/冷却必须生效；Task 2。
- 删除 Tailscale 临时监听后不得残留监听路径；Task 3。
- 三接法同一机器不得产生重复设备；Task 4。

---

### Task 1: B 侧口令存储与验证

**Files:**
- Create: `server/pairingPassword.ts`
- Create: `tests/pairingPassword.test.ts`

**Interfaces:**
- Produces:
  - `setPairingPassword(configDir: string, password: string): { salt: string; hash: string }`
  - `readPairingPassword(configDir: string): { salt: string; hash: string } | null`
  - `verifyPairingPassword(hash: string, salt: string, input: string): boolean`

- [ ] **Step 1: Write the failing test**

断言：设置后文件 600；再次读取返回相同 salt/hash；正确口令验证 true，错误口令 false；清空口令可删除文件。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/pairingPassword.test.ts`

- [ ] **Step 3: Implement module**

用 `crypto.scryptSync` 固定参数，`crypto.timingSafeEqual` 比对；口令长度 4–32 字符。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/pairingPassword.test.ts`

- [ ] **Step 5: Commit**

```bash
git add server/pairingPassword.ts tests/pairingPassword.test.ts
git commit -m "feat: store and verify pairing password on controlled machine"
```

---

### Task 2: 主动外连配对申请与口令审批

**Files:**
- Modify: `server/agentScript.ts`（`pair_request` 消息）
- Modify: `server/agentHub.ts`（pending 申请、口令验证、签发 token）
- Create: `tests/passwordPairing.test.ts`

**Interfaces:**
- Consumes: Task 1 `verifyPairingPassword`。
- Produces: `POST /api/pairing/v2/approve`（A 输入口令审批）；WSS 消息 `pair_request` / `pair_pending` / `paired`。

- [ ] **Step 1: Write the failing test**

断言：未审批时 `pair_request` 不发 token；输入正确口令后收到 `paired` + device token；错误口令 5 次后 pending 作废；token 可 `hello` 重连。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/passwordPairing.test.ts`

- [ ] **Step 3: Implement handshake**

在 agent 的 `pair` 消息里带 salt/hash；A 侧把请求写入 pending KV；审批接口用恒定时间比对，成功后走现有 `createDeviceToken`/`upsertDevice`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/passwordPairing.test.ts`

- [ ] **Step 5: Commit**

```bash
git add server/agentScript.ts server/agentHub.ts tests/passwordPairing.test.ts
git commit -m "feat: pair by password over outbound agent connection"
```

---

### Task 3: UI、删除临时监听、文档

**Files:**
- Modify: `src/views/SettingsTab.tsx`（B 设置口令）
- Modify: `src/views/DevicesTab.tsx`（A 待批准列表 + 口令输入）
- Modify: `server.ts`（删除 `agentPairListener` 相关代理端点）
- Delete: `server/agentPairListener.ts`、`tests/tailscalePairing.test.ts`
- Modify: `docs/REMOTE.md`

**Interfaces:**
- Consumes: Task 1、2。
- Produces: 用户可在 B 设置口令、在 A 审批；无端口监听。

- [ ] **Step 1: Write/Update tests**

删除旧监听测试；新增 UI 交互测试（通过 API 层断言 pending 列表与审批）。

- [ ] **Step 2: Run tests to verify red**

Run: `node --test tests/passwordPairing.test.ts`

- [ ] **Step 3: Implement UI and remove listener**

B 设置页显示口令设置；A 设备页显示待批准请求和口令输入框；删除 `agentPairListener.ts` 及其端点。

- [ ] **Step 4: Run tests to verify green and lint**

Run: `node --test tests/passwordPairing.test.ts && npm run lint`

- [ ] **Step 5: Playwright visual check**

新配对 UI 截图，零控制台错误。

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: unified password pairing UI and docs"
```

---

### Task 4: 三种接法共用设备授权

**Files:**
- Modify: `server/machine/identity.ts`
- Create: `tests/unifiedAuthorization.test.ts`

**Interfaces:**
- Consumes: Task 2 token/machine binding。
- Produces: SSH 直连、SSH stdio agent、常驻 agent 解析到同一 `machine_id`。

- [ ] **Step 1: Write the failing test**

断言：同一 device 的 SSH host key 与 agent token 解析到同一 machine；重复接入不新建设备。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unifiedAuthorization.test.ts`

- [ ] **Step 3: Implement**

在 `resolveDevice` 路径里优先使用已配对 device→machine 绑定；SSH/agent 强标识只做校验不新建。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unifiedAuthorization.test.ts`

- [ ] **Step 5: Commit**

```bash
git add server/machine/identity.ts tests/unifiedAuthorization.test.ts
git commit -m "feat: share one machine authorization across all transports"
```

---

### Task 5: 迁移、全量门禁与验收

**Files:**
- Modify: `docs/PARITY-0.7.0.md`
- Create: `tests/passwordPairingMigration.test.ts`

**Interfaces:**
- Consumes: 以上全部。
- Produces: 旧设备 token 可用；旧配对码保留；文档记录新流程与真机缺口。

- [ ] **Step 1: Write migration test**

断言旧 device token 可 hello；旧配对码路径仍返回设备。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/passwordPairingMigration.test.ts`

- [ ] **Step 3: Implement migration**

旧 token/配对码路径打 deprecated 日志但不拒绝；补登记口令哈希不要求重新配对。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/passwordPairingMigration.test.ts`

- [ ] **Step 5: Full gate**

Run: `npm run lint && npm test`

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "docs: unified password pairing and migration"
```
