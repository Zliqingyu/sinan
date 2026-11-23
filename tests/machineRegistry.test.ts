import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Device } from '../src/types/sinan.ts';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-registry-'));
const dbModule = await import('../server/db.ts');
const migrations = await import('../server/machine/migrations.ts');
const identity = await import('../server/machine/identity.ts');
const registry = await import('../server/machine/registry.ts');
const knowledge = await import('../server/machine/knowledge.ts');
const events = await import('../server/machine/events.ts');

function device(id: string): Device {
  return {
    id,
    machineId: '',
    name: id,
    os: 'Linux',
    arch: 'x86_64',
    channel: 'SSH',
    latency: 10,
    status: 'online',
    ip: '192.0.2.60',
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
const dev = device('registry-device');
dbModule.upsertDevice(dev, { isReal: true });
const result = migrations.runMachineMigrations(handle);
assert.equal(result.status, 'ok');
const backfill = identity.backfillUnboundDevices(handle);
assert.ok(backfill.created + backfill.bound >= 1);
const machineId = (
  handle.prepare('SELECT machine_id FROM devices WHERE id = ?').get(dev.id) as {
    machine_id: string;
  }
).machine_id;

test('设备 API/UI 投影使用数据库 machine_id', () => {
  const listed = dbModule.listDevices().find((d) => d.id === dev.id);
  assert.equal(listed?.machineId, machineId);
  assert.equal(dbModule.getDevicePublic(dev.id)?.machineId, machineId);
});

test('机器列表、PATCH 与 dossier 聚合', () => {
  assert.equal(
    registry.updateMachine(handle, machineId, {
      role: 'server',
      tags: ['prod', 'sg'],
      env: 'production',
      policy: { backup: true },
    }),
    true,
  );
  const listed = registry.listMachines(handle).find((m) => m.id === machineId);
  assert.equal(listed?.role, 'server');
  assert.deepEqual(listed?.tags, ['prod', 'sg']);
  assert.equal(listed?.env, 'production');
  assert.equal(listed?.deviceCount, 1);

  const dossier = registry.getMachineDossier(handle, machineId) as Record<string, unknown>;
  assert.equal((dossier.machine as { id: string }).id, machineId);
  assert.ok(Array.isArray(dossier.connections));
  assert.ok(Array.isArray(dossier.facts));
  assert.ok(Array.isArray(dossier.knowledge));
  assert.ok(Array.isArray(dossier.events));
});

test('冲突列表与 keep_separate 置 ambiguous', () => {
  const otherId = `m_${crypto.randomUUID().replace(/-/g, '').slice(0, 32)}`;
  handle
    .prepare(
      `INSERT INTO machines (id,name,role,identity_strength,tags_json,env,policy_json,created_ms,updated_ms)
       VALUES (?, 'other', 'unknown', 'strong', '[]', '', '{}', ?, ?)`,
    )
    .run(otherId, Date.now(), Date.now());
  const ref = {
    type: 'agent_node_id',
    value: 'node-shared-1',
    strength: 'strong' as const,
    source: 'manual' as const,
  };
  assert.equal(identity.registerIdentifier(handle, machineId, ref).ok, true);
  const conflict = identity.registerIdentifier(handle, otherId, ref);
  assert.equal(conflict.ok, false);
  assert.ok(conflict.conflictId);

  const listed = registry.listMachineConflicts(handle).find((c) => c.id === conflict.conflictId);
  assert.ok(listed);
  const dossier = registry.getMachineDossier(handle, machineId) as {
    conflicts: Array<{ id: string }>;
  };
  assert.equal(dossier.conflicts.some((c) => c.id === conflict.conflictId), true);
  assert.ok(registry.getMachineInbox(handle).conflicts >= 1);
  assert.equal(identity.keepSeparate(handle, conflict.conflictId), true);
  const after = registry.getMachineDossier(handle, machineId) as {
    conflicts: Array<{ id: string }>;
  };
  assert.equal(after.conflicts.some((c) => c.id === conflict.conflictId), false);
  assert.equal(identity.keepSeparate(handle, conflict.conflictId), false);
  const state = handle
    .prepare(
      `SELECT state FROM machine_identifiers
       WHERE identifier_type = ? AND identifier_hash = ?`,
    )
    .get(ref.type, identity.hashIdentifier(ref.value)) as { state: string };
  assert.equal(state.state, 'ambiguous');
});

test('purgeMachine 删除知识、事件、身份和设备', () => {
  knowledge.writeKnowledge(handle, machineId, {
    path: 'notes/purge-me.md',
    title: 'Purge me',
    content: 'temporary rented machine note',
    actor: 'user',
  });
  events.recordMachineEvent(handle, {
    deviceId: dev.id,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'will be purged',
  });
  assert.ok(registry.getMachineInbox(handle).pendingKnowledge >= 1);
  const result = registry.purgeMachine(handle, machineId, true);
  assert.equal(
    registry.getMachineInbox(handle).items.some((i) => i.machineId === machineId),
    false,
  );
  assert.equal(result.devices, 1);
  assert.equal(handle.prepare('SELECT id FROM machines WHERE id = ?').get(machineId), undefined);
  assert.equal(handle.prepare('SELECT id FROM devices WHERE id = ?').get(dev.id), undefined);
  const remainingEvents = handle
    .prepare('SELECT COUNT(*) as c FROM machine_events WHERE machine_id = ?')
    .get(machineId) as { c: number };
  assert.equal(Number(remainingEvents.c), 0);
  assert.equal(fs.existsSync(path.join(dbModule.getDataDir(), 'machines', machineId)), false);
});
