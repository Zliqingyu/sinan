# 被控端身份与一次确认配对 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让被控端 B 生成稳定身份密钥，Tailscale 下临时开一次性端口做一次确认，无 Tailscale 时用双向配对串建立信任，SSH 两种接法绑定同一设备身份。

**Architecture:** B 侧 agent 持有 Ed25519 身份私钥；A 侧 hub 验签并保存 B 的公钥指纹，A 自己生成持久签名密钥用于 hub 邀请串。配对是一次性、带短码人工核对的握手；SSH 仍用 A 的登录密钥，但 host key 指纹写入同一 `machine_id`。

**Tech Stack:** Node 22 原生 TypeScript 类型剥离、`node:test`、`node:crypto`、现有 Express/WSS agent、React 前端、Playwright 视觉验收。

**Spec:** `docs/superpowers/specs/2026-11-25-controlled-side-pairing-design.md`

## Global Constraints

- 用户已选「Tailscale 下 B 临时开一次性端口」，端点只绑 tailnet 地址，确认/超时后立即关闭，不提供文件/终端/agent 通道。
- 用户已选「A 生成持久签名密钥，公钥随邀请串给 B，B 显示指纹人工核对」。
- 用户已选「撤销/删除机器=删除机器记录；再加=新设备；密钥轮换但其它参数不变=保留 machine_id + needs_review 复核」。
- 6 位短码必须带外人工比对，不一致硬失败。
- 旧配对码路径保留一个版本并标记 deprecated；旧 device token 继续有效。
- 所有测试通过 `node --test tests/*.test.ts`（npm test）；新增测试文件用 `.ts` 后缀，server 模块互相 import 必须写显式 `.ts` 扩展名。

## Review Focus

- 配对串过期、短码不匹配、签名无效：必须硬失败，不能降级为接受；Task 2 测试覆盖。
- 身份密钥丢失但 node id 不变：必须保留 machine_id 并进 needs_review，不能静默覆盖或凭空新建；Task 5 覆盖。
- Tailscale 临时端点在非 tailnet 地址上不可达；超时/取消后必须关闭；Task 3 覆盖。
- 旧 device token 与旧配对码在迁移期仍可用；Task 5 覆盖。
- SSH host key 变化必须进 needs_review，不能自动接受；Task 4 覆盖。

---

### Task 1: B 侧稳定身份密钥

**Files:**
- Create: `server/agentIdentity.ts`
- Create: `tests/agentIdentity.test.ts`
- Modify: `server/agentScript.ts`（握手处加入身份公钥与签名）

**Interfaces:**
- Consumes: 无（本任务是后续任务的基础）。
- Produces:
  - `loadOrCreateIdentity(configDir: string): DeviceIdentity`，其中 `DeviceIdentity = { privateKey: string; publicKey: string; fingerprint: string }`
  - `signChallenge(privateKey: string, challenge: string): string`（base64）
  - `verifyChallenge(publicKey: string, challenge: string, signature: string): boolean`

- [ ] **Step 1: Write the failing test**

在 `tests/agentIdentity.test.ts` 写：临时目录第一次调用生成 64 位 hex 指纹、文件权限 600；第二次调用返回相同指纹；篡改 challenge 后 `verifyChallenge` 为 false。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/agentIdentity.test.ts`
Expected: FAIL，`Cannot find module`

- [ ] **Step 3: Implement the module**

用 `node:crypto.generateKeyPairSync('ed25519')`，私钥 PEM 写入 `<configDir>/identity.json`（模式 600），公钥用 SPKI DER base64；fingerprint = SHA256(公钥 DER) 的 hex。只写函数签名，不写多余配置。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/agentIdentity.test.ts`
Expected: PASS

- [ ] **Step 5: Wire the agent handshake**

在 `server/agentScript.ts` 的 `pair`/`hello` 消息中加入 `identityPublicKey`、`identityFingerprint`、`identitySignature`（对 hub challenge 签名）；不删除旧 `agentNodeId`。

- [ ] **Step 6: Commit**

```bash
git add server/agentIdentity.ts tests/agentIdentity.test.ts server/agentScript.ts
git commit -m "feat: give controlled agent a stable identity key"
```

---

### Task 2: A 侧配对串与签名密钥

**Files:**
- Create: `server/pairingV2.ts`
- Create: `tests/pairingV2.test.ts`
- Modify: `server/db.ts`（`pairing_codes` 加 `issuer`、`pubkey_fingerprint` 列，旧列保留）

**Interfaces:**
- Consumes: Task 1 的 `verifyChallenge`。
- Produces:
  - `getOrCreateHubSigningKey(dataDir: string): SigningKey`
  - `parseControlledPairingString(raw: string): ControlledPairing`（含 `host`, `publicKey`, `shortCode`, `expiresAt`, `signature`）
  - `verifyControlledPairing(p: ControlledPairing, now: number): 'ok' | 'expired' | 'bad_signature'`
  - `buildHubInvite(hubUrl: string, token: string, key: SigningKey, expiresAt: number): string`
  - `buildControlledPairingString(host: string, publicKey: string, shortCode: string, expiresAt: number, key: SigningKey): string`（B 侧由本地 hub 接口调用，浏览器不直接使用 node:crypto）

- [ ] **Step 1: Write the failing test**

`tests/pairingV2.test.ts`：构造合法配对串→`ok`；把 `expiresAt` 改成过去→`expired`；把公钥改一个字符→`bad_signature`；短码长度不是 6→拒绝。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/pairingV2.test.ts`
Expected: FAIL，函数未实现

- [ ] **Step 3: Implement pairing string verification**

用 Ed25519 签名串的规范化 JSON（键排序后）而非原始字符串解析；短码用 `crypto.randomInt` 生成 6 位数字。邀请串里带 hub 公钥与指纹，签名由 A 的持久密钥产生。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/pairingV2.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/pairingV2.ts tests/pairingV2.test.ts server/db.ts
git commit -m "feat: add signed pairing strings and hub signing key"
```

---

### Task 3: Tailscale 临时端点与一次确认

**Files:**
- Create: `server/agentPairListener.ts`（`startTailscalePairListener` 实现）
- Modify: `server/discovery.ts`（复用 `listTailscalePeers()`）
- Modify: `server/agentScript.ts`（配对期调用 listener）
- Modify: `src/views/DevicesTab.tsx`（A 端确认弹窗）
- Create: `tests/tailscalePairing.test.ts`

**Interfaces:**
- Consumes: Task 1 身份、Task 2 `verifyControlledPairing`。
- Produces: `startTailscalePairListener(options): Promise<() => void>`；A 端确认 RPC `POST /api/pairing/v2/confirm`。
- 约束：`server/agentScript.ts` 生成的是独立 `agent.mjs` 字符串，不能 import TS 模块；`server/agentPairListener.ts` 是测试目标，生成脚本里需要内联同等逻辑（由 Task 3 实现者自行保持两份一致）。

- [ ] **Step 1: Write the failing test**

断言：端点只监听传入的 tailnet 地址；确认后 `release()` 调用后端口关闭；10 分钟超时自动关闭；非 tailnet 地址绑定被拒绝。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/tailscalePairing.test.ts`

- [ ] **Step 3: Implement listener in `server/agentPairListener.ts`**

仅绑 `100.64.0.0/10` 地址；路由只返回身份公钥/短码并接受一次确认请求；用 Task 2 校验短码。`server/agentScript.ts` 在配对阶段调用它。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/tailscalePairing.test.ts`

- [ ] **Step 5: Add A-side confirmation UI**

在设备页展示 B 的名称、指纹、短码； mismatch 时按钮禁用并提示。

- [ ] **Step 6: Playwright visual check**

用已有 `webapp-testing` 脚本对本机 dev hub 打开设备页，确认弹窗渲染且无控制台错误。

- [ ] **Step 7: Commit**

```bash
git add server/agentPairListener.ts server/discovery.ts server/agentScript.ts src/views/DevicesTab.tsx tests/tailscalePairing.test.ts
git commit -m "feat: one-time Tailscale pairing confirmation"
```

---

### Task 4: 无 Tailscale 双向配对串

**Files:**
- Modify: `src/views/SettingsTab.tsx`（B 端显示配对串、录入邀请串）
- Modify: `src/views/DevicesTab.tsx`（A 端录入 B 配对串）
- Modify: `server.ts`（A 端 `POST /api/pairing/v2/accept`）
- Create: `tests/manualPairing.test.ts`

**Interfaces:**
- Consumes: Task 2 全部函数（含 `buildControlledPairingString`）。
- Produces: B 侧本地 `POST /api/pairing/v2/create` 生成被控端配对串；A 侧 `POST /api/pairing/v2/accept` 返回 `invite` 字符串；B 端保存邀请串后调用 Task 1 身份握手。
- 约束：配对串必须由 B 本地 hub 服务端生成，前端只展示/录入，避免浏览器依赖 `node:crypto`。

- [ ] **Step 1: Write the failing test**

断言：A 接受合法 B 配对串后生成的 invite 可被 B 验签；短码错误时 A 返回 400；过期串返回 400；邀请串里的 token 在首次握手后不可复用。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/manualPairing.test.ts`

- [ ] **Step 3: Implement API and UI**

A 端核对展示的指纹后才确认；B 端显示 A 指纹让用户核对后保存 hub 地址与 token。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/manualPairing.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/views/SettingsTab.tsx src/views/DevicesTab.tsx server.ts tests/manualPairing.test.ts
git commit -m "feat: bidirectional manual pairing without Tailscale"
```

---

### Task 5: SSH host key 绑定与身份迁移

**Files:**
- Modify: `server/machine/identity.ts`
- Modify: `server/machine/fingerprints.ts`
- Modify: `server/sshManager.ts`
- Create: `tests/sshHostBinding.test.ts`
- Modify: `tests/machineIdentity.test.ts`（轮换与撤销规则）

**Interfaces:**
- Consumes: Task 1 `fingerprint`、Task 2 `pubkey_fingerprint` 字段。
- Produces: 同一 `machine_id` 下可同时有 `agent_identity_pubkey` 与 SSH host key 指纹；轮换时 `needs_review`；撤销时删除机器记录。

- [ ] **Step 1: Write the failing test**

断言：同一 device 的 agent 公钥轮换但 node id 不变→保留 machine_id 且产生 needs_review；host key 变化→needs_review；撤销后重新加入→新 machine_id（即使参数相同）。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/sshHostBinding.test.ts tests/machineIdentity.test.ts`

- [ ] **Step 3: Implement binding rules**

在 `resolveDevice`/`ensureAgentIdentity` 路径里把公钥指纹作为 strong 标识；排序优先级：device→machine 绑定 > agent_node_id > SSH 强指纹；冲突一律 needs_review。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/sshHostBinding.test.ts tests/machineIdentity.test.ts`

- [ ] **Step 5: Commit**

```bash
git add server/machine/identity.ts server/machine/fingerprints.ts server/sshManager.ts tests/sshHostBinding.test.ts tests/machineIdentity.test.ts
git commit -m "feat: bind SSH host identity to the same machine"
```

---

### Task 6: 兼容、文档与整体验收

**Files:**
- Modify: `docs/REMOTE.md`
- Modify: `docs/PARITY-0.7.0.md`
- Modify: `src/App.tsx`（旧 token 迁移提示）
- Create: `tests/migrationPairing.test.ts`

**Interfaces:**
- Consumes: 前述全部任务。
- Produces: 旧配对码/device token 可用；文档写明新流程与信任边界。

- [ ] **Step 1: Write the failing test**

断言旧 device token 仍可 hello、旧配对码仍可生成设备；旧设备首次重连自动生成身份密钥并补登记为同机器。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/migrationPairing.test.ts`

- [ ] **Step 3: Implement migration**

旧 token 路径打 deprecated 日志但不拒绝；补登记公钥时按 Task 5 的优先级归属。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/migrationPairing.test.ts`

- [ ] **Step 5: Full gate and visual check**

Run: `npm run lint && npm test`，然后按 webapp-testing 流程对新旧配对 UI 截图，确认零控制台错误。

- [ ] **Step 6: Commit**

```bash
git add docs/REMOTE.md docs/PARITY-0.7.0.md src/App.tsx tests/migrationPairing.test.ts
git commit -m "docs: document new pairing trust model and migration"
```
