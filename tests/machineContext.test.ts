import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Device } from '../src/types/sinan.ts';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-context-'));
const dbModule = await import('../server/db.ts');
const migrations = await import('../server/machine/migrations.ts');
const knowledge = await import('../server/machine/knowledge.ts');
const facts = await import('../server/machine/facts/index.ts');
const context = await import('../server/machine/context.ts');
const { buildToolSpecs } = await import('../server/toolSpecs.ts');
const { executeChatTool } = await import('../server/chatTools.ts');

function device(id: string): Device {
  return {
    id,
    machineId: 'm_context1234',
    name: id,
    os: 'Linux',
    arch: 'x86_64',
    channel: 'SSH',
    latency: 10,
    status: 'online',
    ip: '192.0.2.50',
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
    sec: { extExec: false, roOutside: true, revoked: false },
    endpoints: [],
    files: null,
  };
}

const handle = dbModule.getDbHandle();
const dev = device('context-device');
dbModule.upsertDevice(dev, { isReal: true });
const result = migrations.runMachineMigrations(handle);
assert.equal(result.status, 'ok');
const { backfillUnboundDevices } = await import('../server/machine/identity.ts');
assert.ok(backfillUnboundDevices(handle).created >= 1);
const machineId = (
  handle.prepare('SELECT machine_id FROM devices WHERE id = ?').get(dev.id) as {
    machine_id: string;
  }
).machine_id;

const sink = { write: () => undefined };

test('Brief 注入 observed facts 与 approved knowledge，排除 proposed', async () => {
  await facts.collectSection(
    handle,
    machineId,
    'system',
    {
      async run(command) {
        if (command === 'uname -srm') return { status: 'ok', stdout: 'Linux 5.15.0 x86_64' };
        if (command === 'cat /etc/os-release') return { status: 'ok', stdout: 'ID=ubuntu\n' };
        return { status: 'unsupported', stdout: '' };
      },
    },
  );
  const approved = knowledge.writeKnowledge(handle, machineId, {
    path: 'runbooks/deploy.md',
    title: '部署方式',
    content: 'Docker Compose，配置在 /srv/app',
    actor: 'user',
  });
  knowledge.approveKnowledge(handle, machineId, approved.path, 'owner');
  knowledge.writeKnowledge(handle, machineId, {
    path: 'notes/unconfirmed.md',
    title: '未确认推测',
    content: '日志增长可能是磁盘不足',
    actor: 'agent',
  });

  const brief = context.buildMachineBrief(handle, machineId, 'deploy Docker', 'zh');
  assert.match(brief, /\[observed\] system/);
  assert.match(brief, /\[known\].*部署方式/);
  assert.match(brief, /\[inferred\]/);
  assert.doesNotMatch(brief, /未确认推测/);
});

test('visibleKnowledge 只返回 approved；未验证的 dangerous 不返回', () => {
  const proposed = knowledge.writeKnowledge(handle, machineId, {
    path: 'notes/danger.md',
    title: '危险提案',
    content: 'rm -rf /tmp/x',
    actor: 'agent',
    risk: 'dangerous',
  });
  const docs = context.visibleKnowledge(handle, machineId, '危险');
  assert.equal(docs.some((d) => d.path === proposed.path), false);

  const approved = knowledge.writeKnowledge(handle, machineId, {
    path: 'runbooks/danger.md',
    title: '危险步骤',
    content: '先备份再删除',
    actor: 'user',
    risk: 'dangerous',
  });
  knowledge.approveKnowledge(handle, machineId, approved.path, 'owner');
  const after = context.visibleKnowledge(handle, machineId, '危险');
  assert.equal(after.some((d) => d.path === approved.path), true);
});

test('绑定机器时才暴露 machine_* 工具', () => {
  const on = buildToolSpecs({
    companionMode: false,
    webSearch: false,
    allowComputer: true,
    mcp: false,
    machine: true,
  }).map((s) => s.name);
  const off = buildToolSpecs({
    companionMode: false,
    webSearch: false,
    allowComputer: true,
    mcp: false,
    machine: false,
  }).map((s) => s.name);
  for (const name of [
    'machine_get',
    'machine_facts',
    'machine_knowledge_search',
    'machine_note_propose',
  ]) {
    assert.equal(on.includes(name), true, name);
    assert.equal(off.includes(name), false, name);
  }
});

test('machine_note_propose 走真实工具链，强制 agent/proposed', async () => {
  const collectedTools: unknown[] = [];
  const raw = await executeChatTool(
    'machine_note_propose',
    {
      path: 'notes/tool-proposal.md',
      title: '工具提案',
      content: '磁盘可能需要清理',
      risk: 'dangerous',
    },
    undefined,
    'zh',
    sink as never,
    [],
    collectedTools as never,
    [],
    [],
    {} as never,
    'test-model',
    'pc',
    machineId,
  );
  const parsed = JSON.parse(raw) as { status: string; origin: string; risk: string };
  assert.equal(parsed.status, 'proposed');
  assert.equal(parsed.origin, 'agent');
  assert.equal(parsed.risk, 'dangerous');
  const doc = knowledge.readKnowledge(handle, machineId, 'notes/tool-proposal.md');
  assert.equal(doc.status, 'proposed');
  assert.equal(doc.origin, 'agent');
});

test('绑定机器后 computer_* 不能操作另一台机器', async () => {
  const other = { ...device('other-device'), name: 'other-device', ip: '192.0.2.51' };
  dbModule.upsertDevice(other, { isReal: true });
  const { backfillUnboundDevices } = await import('../server/machine/identity.ts');
  backfillUnboundDevices(handle);
  const otherMachine = (
    handle.prepare('SELECT machine_id FROM devices WHERE id = ?').get(other.id) as {
      machine_id: string;
    }
  ).machine_id;
  assert.notEqual(otherMachine, machineId);

  const raw = await executeChatTool(
    'computer_run_command',
    { device_id: other.id, command: 'true', reason: 'test' },
    undefined,
    'zh',
    sink as never,
    [],
    [],
    [],
    [],
    {} as never,
    'test-model',
    'pc',
    machineId,
  );
  assert.match(raw, /device_outside_bound_machine/);

  const list = JSON.parse(
    await executeChatTool(
      'computer_list_devices',
      {},
      undefined,
      'zh',
      sink as never,
      [],
      [],
      [],
      [],
      {} as never,
      'test-model',
      'pc',
      machineId,
    ),
  ) as { devices: Array<{ id: string }> };
  assert.equal(list.devices.some((d) => d.id === other.id), false);
});

test('未绑定机器时 machine_* 工具拒绝执行', async () => {
  const raw = await executeChatTool(
    'machine_get',
    {},
    undefined,
    'zh',
    sink as never,
    [],
    [],
    [],
    [],
    {} as never,
    'test-model',
    'pc',
  );
  assert.match(raw, /machine_not_bound/);
});
