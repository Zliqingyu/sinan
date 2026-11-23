import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Device } from '../src/types/sinan.ts';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-event-hooks-'));
const db = await import('../server/db.ts');
const { LOCAL_HOST_ID, createPendingDeviceAction, resolvePendingDeviceAction } = await import(
  '../server/computerTools.ts'
);
const { backfillUnboundDevices } = await import('../server/machine/identity.ts');
const { listMachineEvents, recordMachineEvent } = await import('../server/machine/events.ts');
const { recordAgentSinanEvent } = await import('../server/machine/agentEvents.ts');

function device(id: string): Device {
  return {
    id,
    machineId: 'm_hook1234',
    name: id,
    os: 'Linux',
    arch: 'x86_64',
    channel: 'SSH',
    latency: 10,
    status: 'online',
    ip: '192.0.2.20',
    lastActive: '刚刚',
    user: 'root',
    port: '22',
    keyId: '',
    workdirs: ['/root'],
    manual: true,
    isReal: true,
    agentConnected: false,
    agentVer: '—',
    uptime: '—',
    diag: '',
    heartbeat: Array(24).fill(0),
    agents: [],
    sec: { extExec: true, roOutside: false, revoked: false },
    endpoints: [],
    files: null,
  };
}

const handle = db.getDbHandle();
const dev = device('hook-device');
db.upsertDevice(dev, { isReal: true });
const backfill = backfillUnboundDevices(handle);
assert.ok(backfill.created + backfill.bound >= 1);
const machineId = (handle.prepare('SELECT machine_id FROM devices WHERE id = ?').get(dev.id) as {
  machine_id: string;
}).machine_id;
assert.match(machineId, /^m_[0-9a-f]{32}$/);

test('审批动作：请求与拒绝事件继承风险，且不含命令文本', async () => {
  const action = createPendingDeviceAction({
    deviceId: dev.id,
    kind: 'command',
    command: 'rm -rf /var/lib/test',
    reason: 'cleanup',
  });
  assert.equal(action.riskLevel, 'high');

  const requested = listMachineEvents(handle, machineId, {
    kind: 'execution.command.requested',
    limit: 5,
  }).events;
  assert.equal(requested.length, 1);
  assert.equal(requested[0].approvalId, action.id);
  assert.equal(requested[0].riskLevel, 'high');
  assert.equal(requested[0].trust, 'verified');
  assert.equal('command' in requested[0].detail, false, '不得记录命令文本');
  assert.doesNotMatch(requested[0].summary, /rm -rf/);

  const approvalRecord = listMachineEvents(handle, machineId, {
    kind: 'approval.requested',
    limit: 5,
  }).events;
  assert.equal(approvalRecord.length, 1, '服务端创建审批记录才产生 approval.requested');
  assert.equal(approvalRecord[0].approvalId, action.id);
  assert.equal(approvalRecord[0].source, 'server');
  assert.equal(approvalRecord[0].trust, 'verified');
  assert.equal(approvalRecord[0].riskLevel, 'high', '审批记录必须继承高风险');

  const resolved = await resolvePendingDeviceAction(action.id, false);
  assert.equal(resolved.status, 'rejected');
  const completed = listMachineEvents(handle, machineId, {
    kind: 'execution.command.completed',
    limit: 5,
  }).events;
  assert.equal(completed.length, 1);
  assert.equal(completed[0].executionResult, 'denied');
  assert.equal(completed[0].approvedBy, 'user');
  assert.equal(completed[0].approvalId, action.id);

  const answered = listMachineEvents(handle, machineId, {
    kind: 'approval.answered',
    limit: 5,
  }).events;
  assert.equal(answered.length, 1, '用户处置后必须写 approval.answered');
  assert.equal(answered[0].approvalId, action.id);
  assert.equal(answered[0].approvedBy, 'user');
  assert.equal(answered[0].riskLevel, 'high');
  assert.equal(answered[0].detail.approve, false);
});

test('Agent sinan:event 映射：tool/approval/session，去重且忽略 chunk', () => {
  const before = listMachineEvents(handle, machineId, { limit: 200 }).events.length;
  const formalApprovalsBefore = listMachineEvents(handle, machineId, {
    kind: 'approval.requested',
    limit: 50,
  }).events.length;
  const msg = {
    id: 'evt-agent-1',
    kind: 'tool_start',
    toolId: 'tool-1',
    name: 'shell',
    wait: true,
  };
  recordAgentSinanEvent(handle, {
    deviceId: dev.id,
    sessionId: 'ses-1',
    agentTag: 'claude',
    msg,
  });
  recordAgentSinanEvent(handle, {
    deviceId: dev.id,
    sessionId: 'ses-1',
    agentTag: 'claude',
    msg,
  });

  const all = listMachineEvents(handle, machineId, { limit: 200 }).events;
  const started = all.filter((e) => e.kind === 'agent.tool.started');
  const proposed = all.filter((e) => e.kind === 'approval.proposed');
  const formalAfter = all.filter((e) => e.kind === 'approval.requested').length;
  assert.equal(started.length, 1, '同一 agent 事件 id 只落一条');
  assert.equal(proposed.length, 1);
  assert.equal(formalAfter, formalApprovalsBefore, 'Agent wait 不产生正式 approval.requested');
  assert.equal(started[0].trust, 'reported');
  assert.equal(started[0].riskLevel, 'low');
  assert.equal(started[0].source, 'agent');
  assert.equal(proposed[0].approvalId, null, 'proposed 只是 Agent 提出的审批需求');

  recordAgentSinanEvent(handle, {
    deviceId: dev.id,
    sessionId: 'ses-1',
    agentTag: 'claude',
    msg: { id: 'evt-agent-2', kind: 'tool_update', toolId: 'tool-1', name: 'shell', state: 'running' },
  });
  const afterRunning = listMachineEvents(handle, machineId, { kind: 'agent.tool.finished', limit: 5 }).events;
  assert.equal(afterRunning.length, 0, 'running 状态不落终态事件');

  recordAgentSinanEvent(handle, {
    deviceId: dev.id,
    sessionId: 'ses-1',
    agentTag: 'claude',
    msg: { id: 'evt-agent-3', kind: 'tool_update', toolId: 'tool-1', name: 'shell', state: 'done', ms: '1.2s' },
  });
  recordAgentSinanEvent(handle, {
    deviceId: dev.id,
    sessionId: 'ses-1',
    agentTag: 'claude',
    msg: { id: 'evt-agent-4', kind: 'agent_chunk', text: 'secret output' },
  });
  recordAgentSinanEvent(handle, {
    deviceId: dev.id,
    sessionId: 'ses-1',
    agentTag: 'claude',
    msg: { id: 'evt-agent-5', kind: 'sys', stopped: true },
  });
  recordAgentSinanEvent(handle, {
    deviceId: dev.id,
    sessionId: 'ses-1',
    agentTag: 'claude',
    msg: { id: 'evt-agent-6', kind: 'sys', stopped: true },
  });

  const finished = listMachineEvents(handle, machineId, { kind: 'agent.tool.finished', limit: 5 }).events;
  assert.equal(finished.length, 1);
  assert.equal(finished[0].detail.durationMs, 1200);
  const ended = listMachineEvents(handle, machineId, { kind: 'session.ended', limit: 5 }).events;
  assert.equal(ended.length, 1, '同一会话重复 stopped 只保留一条 ended');

  // 同一个 agent 消息 id 出现在不同会话：属于两个合法事件，不能因 dedupe 丢失
  recordAgentSinanEvent(handle, {
    deviceId: dev.id,
    sessionId: 'ses-2',
    agentTag: 'claude',
    msg: { id: 'evt-agent-1', kind: 'tool_start', toolId: 'tool-2', name: 'shell' },
  });
  const startedAll = listMachineEvents(handle, machineId, { kind: 'agent.tool.started', limit: 10 }).events;
  assert.equal(startedAll.length, 2);
  const after = listMachineEvents(handle, machineId, { limit: 200 }).events.length;
  assert.equal(after, before + 5, 'chunk 不产生事件（跨会话同 id 事件仍保留）');
});

test('write_file 审批只产生 execution.file.*，不与直接文件事件重复', async () => {
  const action = createPendingDeviceAction({
    deviceId: dev.id,
    kind: 'write_file',
    path: '/tmp/approval-write.txt',
    content: 'hello',
  });
  const requested = listMachineEvents(handle, machineId, {
    kind: 'execution.file.requested',
    limit: 5,
  }).events;
  assert.equal(requested.length, 1);
  assert.equal(requested[0].approvalId, action.id);
  const resolved = await resolvePendingDeviceAction(action.id, false);
  assert.equal(resolved.status, 'rejected');
  const completed = listMachineEvents(handle, machineId, {
    kind: 'execution.file.completed',
    limit: 5,
  }).events;
  assert.equal(completed.length, 1);
  assert.equal(completed[0].executionResult, 'denied');
  const direct = listMachineEvents(handle, machineId, { limit: 200 }).events;
  assert.equal(direct.filter((e) => e.kind === 'file.written').length, 0);
});

test('machineLayerEnabled=false 时事件写入停止，设备操作不受影响', () => {
  handle
    .prepare("INSERT OR REPLACE INTO kv_store (key, value) VALUES ('machineLayerEnabled', ?)")
    .run(JSON.stringify(false));
  const r = recordMachineEvent(handle, {
    deviceId: dev.id,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'x',
  });
  assert.equal(r.ok, false);
  const upd = db.upsertDevice({ ...dev, name: 'renamed' }, { isReal: true });
  assert.equal(upd.name, 'renamed');
  handle
    .prepare("INSERT OR REPLACE INTO kv_store (key, value) VALUES ('machineLayerEnabled', ?)")
    .run(JSON.stringify(true));
});

test('同一审批并发 resolve 只执行一次', async () => {
  const action = createPendingDeviceAction({
    deviceId: LOCAL_HOST_ID,
    kind: 'command',
    command: 'echo once',
  });
  const [a, b] = await Promise.all([
    resolvePendingDeviceAction(action.id, true, false),
    resolvePendingDeviceAction(action.id, true, false),
  ]);
  assert.equal(a.id, b.id);
  assert.equal(a.status, 'failed');
  const { getLocalMachineId } = await import('../server/machine/identity.ts');
  const localMachineId = getLocalMachineId(handle);
  assert.ok(localMachineId);
  const completed = listMachineEvents(handle, localMachineId!, {
    kind: 'execution.command.completed',
    limit: 50,
  }).events.filter((e) => e.approvalId === action.id);
  assert.equal(completed.length, 1, '并发 resolve 不能重复执行/重复写 completed');
  const answered = listMachineEvents(handle, localMachineId!, {
    kind: 'approval.answered',
    limit: 50,
  }).events.filter((e) => e.approvalId === action.id);
  assert.equal(answered.length, 1);
});

test('事件表不可用时审批流程仍然可用', async () => {
  handle.exec('DROP TABLE machine_events');
  const action = createPendingDeviceAction({
    deviceId: dev.id,
    kind: 'command',
    command: 'echo ok',
  });
  const resolved = await resolvePendingDeviceAction(action.id, false);
  assert.equal(resolved.status, 'rejected');
});

test('关闭扩展执行时拒绝 Agent 动作', () => {
  const disabled = device('disabled-device');
  disabled.sec = { extExec: false, roOutside: true, revoked: false };
  db.upsertDevice(disabled, { isReal: true });
  assert.throws(
    () =>
      createPendingDeviceAction({
        deviceId: disabled.id,
        kind: 'command',
        command: 'echo hi',
      }),
    /Extended execution is disabled/,
  );
});

test('白名单外只读阻断写文件', () => {
  const guarded = device('guarded-device');
  guarded.sec = { extExec: true, roOutside: true, revoked: false };
  guarded.workdirs = ['/root'];
  db.upsertDevice(guarded, { isReal: true });
  assert.throws(
    () =>
      createPendingDeviceAction({
        deviceId: guarded.id,
        kind: 'write_file',
        path: '/etc/passwd',
        content: 'x',
      }),
    /outside the allowed directories/,
  );
});

test('白名单外只读阻断相对路径逃逸', () => {
  const guarded = device('guarded-relative');
  guarded.sec = { extExec: true, roOutside: true, revoked: false };
  guarded.workdirs = ['/root'];
  db.upsertDevice(guarded, { isReal: true });
  assert.throws(
    () =>
      createPendingDeviceAction({
        deviceId: guarded.id,
        kind: 'write_file',
        path: '../etc/passwd',
        content: 'x',
      }),
    /outside the allowed directories/,
  );
});

test('审批前关闭扩展执行则不执行', async () => {
  const toggled = device('toggle-before-approve');
  toggled.sec = { extExec: true, roOutside: false, revoked: false };
  db.upsertDevice(toggled, { isReal: true });
  const action = createPendingDeviceAction({
    deviceId: toggled.id,
    kind: 'command',
    command: 'echo hi',
  });
  toggled.sec = { extExec: false, roOutside: true, revoked: false };
  db.upsertDevice(toggled, { isReal: true });
  const resolved = await resolvePendingDeviceAction(action.id, true);
  assert.equal(resolved.status, 'failed');
  assert.match(resolved.output || '', /Extended execution is disabled/);
});

test('白名单外只读阻断带 .. 的绝对路径', () => {
  const guarded = device('guarded-absolute-parent');
  guarded.sec = { extExec: true, roOutside: true, revoked: false };
  guarded.workdirs = ['/root'];
  db.upsertDevice(guarded, { isReal: true });
  assert.throws(
    () =>
      createPendingDeviceAction({
        deviceId: guarded.id,
        kind: 'write_file',
        path: '/root/../etc/passwd',
        content: 'x',
      }),
    /outside the allowed directories/,
  );
});

test('没有绝对工作目录时白名单外只读拒绝绝对写入', () => {
  const guarded = device('guarded-home-only');
  guarded.sec = { extExec: true, roOutside: true, revoked: false };
  guarded.workdirs = ['~'];
  db.upsertDevice(guarded, { isReal: true });
  assert.throws(
    () =>
      createPendingDeviceAction({
        deviceId: guarded.id,
        kind: 'write_file',
        path: '/tmp/escape.txt',
        content: 'x',
      }),
    /outside the allowed directories/,
  );
});
