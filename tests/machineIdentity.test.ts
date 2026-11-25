import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Device } from '../src/types/sinan.ts';
import {
  getMachineInitStatus,
  isMachineLayerEnabled,
  runMachineMigrations,
} from '../server/machine/migrations.ts';
import {
  backfillMachineBindings,
  backfillUnboundDevices,
  confirmIdentityRotation,
  ensureAgentIdentity,
  ensureAgentPublicKey,
  ensureLocalMachine,
  getLocalMachineId,
  ensureStrongIdentifier,
  hashIdentifier,
  keepSeparate,
  listIdentityReviews,
  registerIdentifier,
  resolveDevice,
  resolveIdentifiers,
  revokeMachine,
  type IdentifierRef,
} from '../server/machine/identity.ts';

function device(id: string, extra: Partial<Device> = {}): Device {
  return {
    id,
    machineId: '',
    name: id,
    os: 'Linux',
    arch: 'x86_64',
    channel: 'SSH',
    latency: 10,
    status: 'online',
    ip: '192.0.2.10',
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
    ...extra,
  };
}

interface TestDb {
  db: DatabaseSync;
  file: string;
}

function makeDb(fixtures: Device[] = [], opts: { malformedMachines?: boolean } = {}): TestDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-machine-'));
  const file = path.join(dir, 'test.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  if (opts.malformedMachines) db.exec('CREATE TABLE machines (id TEXT PRIMARY KEY)');
  db.exec(`
    CREATE TABLE devices (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      password_enc TEXT NOT NULL DEFAULT '',
      totp_enc TEXT NOT NULL DEFAULT '',
      agent_token_hash TEXT NOT NULL DEFAULT '',
      is_real INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
  `);
  fixtures.forEach((d, i) => insertDevice(db, d, i + 1));
  return { db, file };
}

function insertDevice(db: DatabaseSync, d: Device, order = 1): void {
  db.prepare(
    `INSERT INTO devices (id, data, password_enc, totp_enc, agent_token_hash, is_real, sort_order)
     VALUES (?, ?, '', '', '', ?, ?)`,
  ).run(d.id, JSON.stringify(d), d.isReal ? 1 : 0, order);
}

function columnExists(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

function count(db: DatabaseSync, sql: string, ...args: string[]): number {
  const row = db.prepare(sql).get(...args) as { c: number } | undefined;
  return Number(row?.c || 0);
}

function makeMachine(db: DatabaseSync, id: string, name = id): void {
  const now = Date.now();
  db.prepare(
    `INSERT INTO machines (id, name, role, identity_strength, tags_json, env, policy_json, created_ms, updated_ms)
     VALUES (?, ?, 'unknown', 'strong', '[]', '', '{}', ?, ?)`,
  ).run(id, name, now, now);
}

function ref(type: string, value: string, strength: 'strong' | 'weak'): IdentifierRef {
  return { type, value, strength, source: type === 'agent_node_id' ? 'agent' : 'legacy' };
}

// 让 db 模块使用临时数据目录（模块加载即执行迁移）
process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-machine-db-'));
const dbModule = await import('../server/db.ts');

test('db.upsertDevice 更新时保留 machine_id、sort_order、加密字段与 token', () => {
  const handle = dbModule.getDbHandle();
  const dev = device('manual-keep', { machineId: 'm_deadbeef' });
  dbModule.upsertDevice(dev, { password: 'pw1', agentTokenHash: 'hash-1', isReal: true });
  const first = handle
    .prepare('SELECT sort_order, machine_id FROM devices WHERE id = ?')
    .get('manual-keep') as { sort_order: number; machine_id: string };
  assert.equal(first.machine_id, '');

  makeMachine(handle, 'm_bound_keep');
  handle.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('m_bound_keep', 'manual-keep');

  dbModule.upsertDevice({ ...dev, name: 'renamed', status: 'offline' } as Device, { password: 'pw2' });
  const second = handle
    .prepare('SELECT sort_order, machine_id, data, agent_token_hash, is_real FROM devices WHERE id = ?')
    .get('manual-keep') as {
    sort_order: number;
    machine_id: string;
    data: string;
    agent_token_hash: string;
    is_real: number;
  };
  assert.equal(second.machine_id, 'm_bound_keep', 'machine_id 不能被 upsert 清空');
  assert.equal(second.sort_order, first.sort_order, 'sort_order 保持不变');
  assert.equal(second.agent_token_hash, 'hash-1', '未传新 token 时保留旧 token');
  assert.equal(second.is_real, 1, 'is_real 保持');
  assert.match(second.data, /renamed/);
  assert.equal(dbModule.getDeviceInternal('manual-keep')?.password, 'pw2');
});

test('deleteDevice 只删除连接，不删除机器与标识', () => {
  const handle = dbModule.getDbHandle();
  makeMachine(handle, 'm_survives');
  dbModule.upsertDevice(device('manual-del'), { isReal: true });
  handle.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('m_survives', 'manual-del');
  dbModule.deleteDevice('manual-del');
  assert.equal(count(handle, 'SELECT COUNT(*) as c FROM devices WHERE id = ?', 'manual-del'), 0);
  assert.equal(count(handle, 'SELECT COUNT(*) as c FROM machines WHERE id = ?', 'm_survives'), 1);
});

test('初始回填：只有 legacy 线索的设备建立 weak 机器，且重复执行幂等', () => {
  const fixture = device('legacy-1', {
    machineId: 'm_abcd1234',
    agentConnected: true,
    remoteHostname: 'host-a',
  });
  const { db } = makeDb([fixture]);
  const first = runMachineMigrations(db);
  assert.equal(first.status, 'ok');
  const row1 = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('legacy-1') as {
    machine_id: string;
  };
  assert.match(row1.machine_id, /^m_[0-9a-f]{32}$/);
  const strength = db
    .prepare('SELECT identity_strength FROM machines WHERE id = ?')
    .get(row1.machine_id) as { identity_strength: string };
  assert.equal(strength.identity_strength, 'weak');

  backfillMachineBindings(db);
  const row2 = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('legacy-1') as {
    machine_id: string;
  };
  assert.equal(row2.machine_id, row1.machine_id, '重复回填不能换机器');
});

test('同 hostname 的两台设备不自动合并', () => {
  const a = device('same-a', { machineId: 'm_aaaa1111', remoteHostname: 'same-host' });
  const b = device('same-b', { machineId: 'm_bbbb2222', remoteHostname: 'same-host' });
  const { db } = makeDb([a, b]);
  const result = runMachineMigrations(db);
  assert.equal(result.status, 'ok');
  const rowA = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('same-a') as {
    machine_id: string;
  };
  const rowB = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('same-b') as {
    machine_id: string;
  };
  assert.ok(rowA.machine_id);
  assert.equal(rowB.machine_id, '', '第二台不能被自动绑定');
  assert.ok(count(db, 'SELECT COUNT(*) as c FROM machine_identity_conflicts WHERE resolved_ms IS NULL') >= 1);
});

test('已绑定机器遇到 weak 冲突：绑定不被推翻', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  makeMachine(db, 'm_bound');
  makeMachine(db, 'm_weak_other');
  const d = device('weak-dev', { name: 'weak-dev', remoteHostname: 'weak-host' });
  insertDevice(db, d);
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('m_bound', 'weak-dev');
  const reg = registerIdentifier(db, 'm_weak_other', ref('hostname_hash', 'weak-host', 'weak'));
  assert.equal(reg.ok, true);
  const res = resolveDevice(db, 'weak-dev');
  assert.equal(res.status, 'resolved');
  assert.equal(res.status === 'resolved' && res.machineId, 'm_bound');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('weak-dev') as {
    machine_id: string;
  };
  assert.equal(row.machine_id, 'm_bound');
});

test('已绑定机器遇到 strong 冲突：needs_review，绑定不变', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  makeMachine(db, 'm_bound2');
  makeMachine(db, 'm_strong_other');
  const nodeRef = ref('agent_node_id', 'm_' + 'a'.repeat(32), 'strong');
  assert.equal(registerIdentifier(db, 'm_strong_other', nodeRef).ok, true);
  insertDevice(db, device('strong-dev'));
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('m_bound2', 'strong-dev');
  const res = resolveDevice(db, 'strong-dev', [nodeRef]);
  assert.equal(res.status, 'needs_review');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('strong-dev') as {
    machine_id: string;
  };
  assert.equal(row.machine_id, 'm_bound2');
});

test('空绑定 + weak-only 命中：needs_review，不懒回填', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  makeMachine(db, 'm_weak_only');
  registerIdentifier(db, 'm_weak_only', ref('hostname_hash', 'weak-only-host', 'weak'));
  insertDevice(db, device('weak-only-dev', { remoteHostname: 'weak-only-host' }));
  const res = resolveDevice(db, 'weak-only-dev');
  assert.equal(res.status, 'needs_review');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('weak-only-dev') as {
    machine_id: string;
  };
  assert.equal(row.machine_id, '');
});

test('空绑定 + 唯一 strong 命中：懒回填成功', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  makeMachine(db, 'm_strong_ok');
  const nodeRef = ref('agent_node_id', 'm_' + 'b'.repeat(32), 'strong');
  registerIdentifier(db, 'm_strong_ok', nodeRef);
  insertDevice(db, device('strong-ok-dev'));
  const res = resolveDevice(db, 'strong-ok-dev', [nodeRef]);
  assert.equal(res.status, 'resolved');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('strong-ok-dev') as {
    machine_id: string;
  };
  assert.equal(row.machine_id, 'm_strong_ok');
});

test('keepSeparate：标识变 ambiguous，并退出自动解析', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  makeMachine(db, 'm_owner_a');
  makeMachine(db, 'm_owner_b');
  const r = ref('hostname_hash', 'ambiguous-host', 'weak');
  assert.equal(registerIdentifier(db, 'm_owner_a', r).ok, true);
  const second = registerIdentifier(db, 'm_owner_b', r);
  assert.equal(second.ok, false);
  assert.ok(second.conflictId);
  assert.equal(keepSeparate(db, second.conflictId), true);
  const state = db
    .prepare(
      'SELECT state FROM machine_identifiers WHERE identifier_type = ? AND identifier_hash = ?',
    )
    .get('hostname_hash', hashIdentifier('ambiguous-host')) as { state: string };
  assert.equal(state.state, 'ambiguous');
  const conflict = db
    .prepare('SELECT resolution FROM machine_identity_conflicts WHERE id = ?')
    .get(second.conflictId) as { resolution: string };
  assert.equal(conflict.resolution, 'keep_separate');
  assert.equal(resolveIdentifiers(db, [r]).status, 'unresolved');
});

test('Agent 持久 node id：新设备建档、已有设备只加标识、冲突不改绑定', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  const nodeId = 'm_' + 'c'.repeat(32);
  insertDevice(db, device('agent-new'));
  const created = ensureAgentIdentity(db, 'agent-new', nodeId);
  assert.equal(created.status, 'resolved');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('agent-new') as {
    machine_id: string;
  };
  assert.match(row.machine_id, /^m_[0-9a-f]{32}$/);
  const strength = db
    .prepare('SELECT identity_strength FROM machines WHERE id = ?')
    .get(row.machine_id) as { identity_strength: string };
  assert.equal(strength.identity_strength, 'strong');

  // 同一 node id 再次上报：仍是同一台机器
  const again = ensureAgentIdentity(db, 'agent-new', nodeId);
  assert.equal(again.status === 'resolved' && again.machineId, row.machine_id);

  // 另一个设备带同一个 node id：强身份相同，应归到同一台机器
  insertDevice(db, device('agent-dup'));
  const dup = ensureAgentIdentity(db, 'agent-dup', nodeId);
  assert.equal(dup.status === 'resolved' && dup.machineId, row.machine_id);
  const dupRow = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('agent-dup') as {
    machine_id: string;
  };
  assert.equal(dupRow.machine_id, row.machine_id);
});

test('Agent 强身份已属于另一台机器：绑定冲突 needs_review', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  makeMachine(db, 'm_bound3');
  makeMachine(db, 'm_owner3');
  const nodeId = 'm_' + 'd'.repeat(32);
  assert.equal(registerIdentifier(db, 'm_owner3', ref('agent_node_id', nodeId, 'strong')).ok, true);
  insertDevice(db, device('bound-agent'));
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('m_bound3', 'bound-agent');
  const res = ensureAgentIdentity(db, 'bound-agent', nodeId);
  assert.equal(res.status, 'needs_review');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('bound-agent') as {
    machine_id: string;
  };
  assert.equal(row.machine_id, 'm_bound3');
});

test('Agent 强身份可为同 hostname 的另一台机器单独建档', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  makeMachine(db, 'm_hostname_owner');
  registerIdentifier(db, 'm_hostname_owner', ref('hostname_hash', 'shared-host', 'weak'));
  insertDevice(db, device('shared-host-dev', { remoteHostname: 'shared-host' }));
  const nodeId = 'm_' + 'e'.repeat(32);
  const res = ensureAgentIdentity(db, 'shared-host-dev', nodeId);
  assert.equal(res.status, 'resolved');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('shared-host-dev') as {
    machine_id: string;
  };
  assert.match(row.machine_id, /^m_[0-9a-f]{32}$/);
  assert.notEqual(row.machine_id, 'm_hostname_owner');
});

test('localMachineId 重启稳定，且 local 伪连接映射到它', () => {
  const { db, file } = makeDb();
  assert.equal(runMachineMigrations(db).status, 'ok');
  const local1 = ensureLocalMachine(db);
  insertDevice(db, device('local-conn'));
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('local', 'local-conn');
  const resolved = resolveDevice(db, 'local-conn');
  assert.equal(resolved.status === 'resolved' && resolved.machineId, local1);
  const localConn = resolveDevice(db, '__local__');
  assert.equal(localConn.status === 'resolved' && localConn.machineId, local1);
  db.close();

  const reopened = new DatabaseSync(file);
  const again = runMachineMigrations(reopened);
  assert.equal(again.status, 'ok');
  assert.equal(ensureLocalMachine(reopened), local1, '重启后 localMachineId 不变');
  reopened.close();
});

test('auto-import 后回填：只处理未绑定、已有绑定不动、幂等、不改 data', () => {
  const { db } = makeDb();
  assert.equal(runMachineMigrations(db).status, 'ok');
  makeMachine(db, 'm_bound_keep2');
  makeMachine(db, 'm_weak_owner2');
  registerIdentifier(db, 'm_weak_owner2', ref('hostname_hash', 'shared-host', 'weak'));

  const bound = device('bound-keep', { machineId: 'm_deadbeef', remoteHostname: 'bound-host' });
  const fresh = device('fresh-new', { machineId: 'm_bbbb2222', remoteHostname: 'fresh-host' });
  const conflicted = device('shared-dev', { machineId: 'm_cccc3333', remoteHostname: 'shared-host' });
  insertDevice(db, bound);
  insertDevice(db, fresh);
  insertDevice(db, conflicted);
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('m_bound_keep2', 'bound-keep');

  const dataBefore = db
    .prepare('SELECT id, data FROM devices ORDER BY id')
    .all() as Array<{ id: string; data: string }>;

  const first = backfillUnboundDevices(db);
  assert.equal(first.bound, 0, '没有可自动绑定的强标识');
  assert.equal(first.created, 1, '无歧义的 weak-only 设备首次建档');
  assert.equal(first.review, 1, 'weak 命中已有机器进入 needs_review');

  const boundRow = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('bound-keep') as {
    machine_id: string;
  };
  assert.equal(boundRow.machine_id, 'm_bound_keep2', '已有绑定不被覆盖');

  const freshRow = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('fresh-new') as {
    machine_id: string;
  };
  assert.match(freshRow.machine_id, /^m_[0-9a-f]{32}$/);
  const freshStrength = db
    .prepare('SELECT identity_strength FROM machines WHERE id = ?')
    .get(freshRow.machine_id) as { identity_strength: string };
  assert.equal(freshStrength.identity_strength, 'weak');

  const conflictRow = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('shared-dev') as {
    machine_id: string;
  };
  assert.equal(conflictRow.machine_id, '', '多候选/weak 冲突不得自动绑定');

  const dataAfter = db
    .prepare('SELECT id, data FROM devices ORDER BY id')
    .all() as Array<{ id: string; data: string }>;
  assert.deepEqual(dataAfter, dataBefore, '不得修改 devices.data');

  const machineCountBefore = count(db, 'SELECT COUNT(*) as c FROM machines');
  const conflictCountBefore = count(
    db,
    'SELECT COUNT(*) as c FROM machine_identity_conflicts WHERE resolved_ms IS NULL',
  );
  const second = backfillUnboundDevices(db);
  assert.equal(second.created, 0, '第二次回填幂等');
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machines'), machineCountBefore);
  assert.equal(
    count(db, 'SELECT COUNT(*) as c FROM machine_identity_conflicts WHERE resolved_ms IS NULL'),
    conflictCountBefore,
  );
});

test('machineLayerEnabled 关闭不影响旧设备读写', () => {
  const { db } = makeDb([device('legacy-off', { machineId: 'm_off12345' })]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  db.prepare("INSERT OR REPLACE INTO kv_store (key, value) VALUES ('machineLayerEnabled', ?)").run(
    JSON.stringify(false),
  );
  assert.equal(isMachineLayerEnabled(db), false);
  insertDevice(db, device('still-works'));
  const row = db.prepare('SELECT data FROM devices WHERE id = ?').get('still-works') as {
    data: string;
  };
  assert.match(row.data, /still-works/);
  // 恢复正常，供后续测试使用
  db.prepare("INSERT OR REPLACE INTO kv_store (key, value) VALUES ('machineLayerEnabled', ?)").run(
    JSON.stringify(true),
  );
  assert.equal(isMachineLayerEnabled(db), true);
});

test('迁移失败：事务整体回滚，不留下 machine_id 列与版本记录', () => {
  const { db } = makeDb([device('rollback-dev')], { malformedMachines: true });
  const result = runMachineMigrations(db);
  assert.equal(result.status, 'failed');
  assert.ok(result.error);
  assert.equal(columnExists(db, 'devices', 'machine_id'), false);
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM schema_migrations'), 0);
  const row = db.prepare('SELECT data FROM devices WHERE id = ?').get('rollback-dev') as {
    data: string;
  };
  assert.match(row.data, /rollback-dev/);
  assert.equal(getMachineInitStatus().status, 'failed');
  const failedKv = db
    .prepare("SELECT value FROM kv_store WHERE key = 'machineLayerInit'")
    .get() as { value: string };
  assert.equal(JSON.parse(failedKv.value).status, 'failed');

  // 用一份干净的库重新初始化，恢复全局状态
  const clean = makeDb();
  assert.equal(runMachineMigrations(clean.db).status, 'ok');
  assert.equal(getMachineInitStatus().status, 'ok');
  const okKv = clean.db
    .prepare("SELECT value FROM kv_store WHERE key = 'machineLayerInit'")
    .get() as { value: string };
  assert.equal(JSON.parse(okKv.value).status, 'ok');
  const enabledKv = clean.db
    .prepare("SELECT value FROM kv_store WHERE key = 'machineLayerEnabled'")
    .get() as { value: string };
  assert.equal(JSON.parse(enabledKv.value), true);
});

test('agent 强身份修复不存在的旧 machine_id', () => {
  const { db } = makeDb([device('dirty-agent')]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('m_deadbeef', 'dirty-agent');
  const nodeId = `m_${'ab'.repeat(16)}`;
  const result = ensureAgentIdentity(db, 'dirty-agent', nodeId);
  assert.equal(result.status, 'resolved');
  if (result.status !== 'resolved') return;
  const row = db
    .prepare('SELECT machine_id FROM devices WHERE id = ?')
    .get('dirty-agent') as { machine_id: string };
  assert.equal(row.machine_id, result.machineId);
  assert.match(row.machine_id, /^m_[0-9a-f]{32}$/);
  const machine = db.prepare('SELECT id FROM machines WHERE id = ?').get(result.machineId);
  assert.ok(machine);
});

test('backfill 修复不存在的旧 machine_id', () => {
  const { db } = makeDb([device('dirty-host')]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('m_12345678', 'dirty-host');
  const report = backfillMachineBindings(db);
  const row = db
    .prepare('SELECT machine_id FROM devices WHERE id = ?')
    .get('dirty-host') as { machine_id: string };
  assert.equal(row.machine_id, '', '无效旧绑定被清空，而不是继续指向不存在的机器');
  assert.ok(report.review >= 1, '只有弱线索时进入 needs_review，不自动绑定');
});

test('SSH 强指纹绑定并升级 weak 机器的身份强度', () => {
  const { db } = makeDb([device('ssh-fp')]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  backfillMachineBindings(db);
  const before = db
    .prepare('SELECT machine_id FROM devices WHERE id = ?')
    .get('ssh-fp') as { machine_id: string };
  assert.match(before.machine_id, /^m_[0-9a-f]{32}$/);
  const result = ensureStrongIdentifier(db, 'ssh-fp', {
    type: 'linux_machine_id',
    value: '0123456789abcdef0123456789abcdef',
    strength: 'strong',
    source: 'ssh',
  });
  assert.equal(result.status, 'resolved');
  if (result.status !== 'resolved') return;
  assert.equal(result.machineId, before.machine_id);
  const machine = db
    .prepare('SELECT identity_strength FROM machines WHERE id = ?')
    .get(result.machineId) as { identity_strength: string };
  assert.equal(machine.identity_strength, 'strong');
});

test('loopback 设备迁移时绑定到本机强身份，不产生同名弱机器', () => {
  const { db } = makeDb([
    device('local-ssh', { machineId: 'm_d806a351', ip: '127.0.0.1' }),
  ]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  const localId = getLocalMachineId(db);
  assert.ok(localId);
  const row = db
    .prepare('SELECT machine_id FROM devices WHERE id = ?')
    .get('local-ssh') as { machine_id: string };
  assert.equal(row.machine_id, localId);
  const result = resolveDevice(db, 'local-ssh');
  assert.equal(result.status, 'resolved');
  if (result.status === 'resolved') assert.equal(result.machineId, localId);
  const weakSameName = db
    .prepare("SELECT COUNT(*) as c FROM machines WHERE name = ? AND id != ?")
    .get('local-ssh', localId) as { c: number };
  assert.equal(Number(weakSameName.c), 0);
});

test('隧道里的远程 Agent 不会被并进 hub 本机', () => {
  const { db } = makeDb([
    device('tunnel-agent', {
      name: 'remote-box',
      remoteHostname: 'remote-box',
      ip: '127.0.0.1',
      channel: 'Relay',
      agentConnected: true,
      agentVer: 'sinan-agent-mjs 1.0.0',
      manual: false,
    }),
  ]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  const localId = getLocalMachineId(db);
  assert.ok(localId);
  const row = db
    .prepare('SELECT machine_id FROM devices WHERE id = ?')
    .get('tunnel-agent') as { machine_id: string };
  assert.notEqual(row.machine_id, localId, '不能绑定到 hub 本机');

  const nodeId = `m_${'cd'.repeat(16)}`;
  const result = ensureAgentIdentity(db, 'tunnel-agent', nodeId);
  assert.equal(result.status, 'resolved');
  if (result.status !== 'resolved') return;
  assert.notEqual(result.machineId, localId);
  const machine = db.prepare('SELECT name FROM machines WHERE id = ?').get(result.machineId) as {
    name: string;
  };
  assert.equal(machine.name, 'remote-box');
});

test('已误绑到本机的隧道 Agent 在强身份到达后自动拆开', () => {
  const { db } = makeDb([
    device('tunnel-agent-fixed', {
      name: 'remote-box-2',
      remoteHostname: 'remote-box-2',
      ip: '127.0.0.1',
      channel: 'Relay',
      agentConnected: true,
      agentVer: 'sinan-agent-mjs 1.0.0',
      manual: false,
    }),
  ]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  const localId = getLocalMachineId(db);
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(localId, 'tunnel-agent-fixed');
  const nodeId = `m_${'ef'.repeat(16)}`;
  const result = ensureAgentIdentity(db, 'tunnel-agent-fixed', nodeId);
  assert.equal(result.status, 'resolved');
  if (result.status !== 'resolved') return;
  assert.notEqual(result.machineId, localId);
  const row = db
    .prepare('SELECT machine_id FROM devices WHERE id = ?')
    .get('tunnel-agent-fixed') as { machine_id: string };
  assert.equal(row.machine_id, result.machineId);
});

test('同名 Agent 也不靠 loopback 猜测，交给强身份建档', () => {
  const { db } = makeDb([
    device('same-host-agent', {
      name: os.hostname(),
      remoteHostname: os.hostname(),
      ip: '127.0.0.1',
      channel: 'Relay',
      agentConnected: true,
      agentVer: 'sinan-agent-mjs 1.1.0',
      manual: false,
    }),
  ]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  const localId = getLocalMachineId(db);
  const row = db
    .prepare('SELECT machine_id FROM devices WHERE id = ?')
    .get('same-host-agent') as { machine_id: string };
  assert.notEqual(row.machine_id, localId);
  const nodeId = `m_${'12'.repeat(16)}`;
  const result = ensureAgentIdentity(db, 'same-host-agent', nodeId);
  assert.equal(result.status, 'resolved');
  if (result.status === 'resolved') assert.notEqual(result.machineId, localId);
});

test('SSH 隧道里的远程主机不会被并进 hub 本机', () => {
  const { db } = makeDb([
    device('tunnel-ssh', {
      name: 'remote-ssh',
      remoteHostname: 'remote-ssh',
      ip: '127.0.0.1',
      manual: true,
    }),
  ]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  const localId = getLocalMachineId(db);
  const row = db
    .prepare('SELECT machine_id FROM devices WHERE id = ?')
    .get('tunnel-ssh') as { machine_id: string };
  assert.notEqual(row.machine_id, localId);
});

test('keepSeparate 后重复 agent node id 不能重新绑回旧机器', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  makeMachine(db, 'm_original_agent');
  makeMachine(db, 'm_cloned_agent');
  const nodeId = `m_${'ab'.repeat(16)}`;
  const nodeRef = ref('agent_node_id', nodeId, 'strong');
  assert.equal(registerIdentifier(db, 'm_original_agent', nodeRef).ok, true);
  const duplicate = registerIdentifier(db, 'm_cloned_agent', nodeRef);
  assert.ok(!duplicate.ok);
  assert.equal(keepSeparate(db, duplicate.conflictId), true);

  insertDevice(db, device('cloned-agent'));
  const result = ensureAgentIdentity(db, 'cloned-agent', nodeId);
  assert.equal(result.status, 'needs_review', '歧义强标识不能被 owner 查询重新认领');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('cloned-agent') as {
    machine_id: string;
  };
  assert.notEqual(row.machine_id, 'm_original_agent', '不能绑回旧机器');
  assert.equal(row.machine_id, '', '歧义标识不应自动回填绑定');
});

test('keepSeparate 后重复 SSH 强指纹不能重新绑回旧机器', () => {
  const { db } = makeDb();
  runMachineMigrations(db);
  makeMachine(db, 'm_original_ssh');
  makeMachine(db, 'm_cloned_ssh');
  const fpRef = ref('linux_machine_id', '0123456789abcdef0123456789abcdef', 'strong');
  assert.equal(registerIdentifier(db, 'm_original_ssh', fpRef).ok, true);
  const duplicate = registerIdentifier(db, 'm_cloned_ssh', fpRef);
  assert.ok(!duplicate.ok);
  assert.equal(keepSeparate(db, duplicate.conflictId), true);

  insertDevice(db, device('cloned-ssh'));
  const result = ensureStrongIdentifier(db, 'cloned-ssh', fpRef);
  assert.equal(result.status, 'needs_review', '歧义强标识不能被 owner 查询重新认领');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('cloned-ssh') as {
    machine_id: string;
  };
  assert.notEqual(row.machine_id, 'm_original_ssh', '不能绑回旧机器');
  assert.equal(row.machine_id, '', '歧义标识不应自动回填绑定');
});

test('公钥轮换：node id 与其它参数不变时保留 machine_id，needs_review 后覆盖旧公钥', () => {
  const { db } = makeDb([device('rotate-agent', { remoteHostname: 'rotate-host' })]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  const nodeId = `m_${'77'.repeat(16)}`;
  const oldFingerprint = 'a'.repeat(64);
  const newFingerprint = 'b'.repeat(64);

  const first = ensureAgentIdentity(db, 'rotate-agent', nodeId, oldFingerprint);
  assert.equal(first.status, 'resolved');
  if (first.status !== 'resolved') return;
  const machineId = first.machineId;

  const review = ensureAgentIdentity(db, 'rotate-agent', nodeId, newFingerprint);
  assert.equal(review.status, 'needs_review', '密钥轮换不能静默覆盖，也不能新建机器');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get('rotate-agent') as {
    machine_id: string;
  };
  assert.equal(row.machine_id, machineId);
  assert.equal(
    count(db, 'SELECT COUNT(*) as c FROM machines WHERE name = ?', 'rotate-agent'),
    1,
    '不能凭空生成新机器',
  );
  const storedHash = db
    .prepare(
      `SELECT identifier_hash FROM machine_identifiers
       WHERE machine_id = ? AND identifier_type = 'agent_identity_pubkey' AND state = 'active'`,
    )
    .get(machineId) as { identifier_hash: string };
  assert.equal(storedHash.identifier_hash, hashIdentifier(oldFingerprint));

  assert.ok(listIdentityReviews(db).some((r) => r.machineId === machineId && r.value === newFingerprint));
  const confirmed = confirmIdentityRotation(db, machineId, 'agent_identity_pubkey', newFingerprint);
  assert.equal(confirmed.status, 'resolved');
  const updatedHash = db
    .prepare(
      `SELECT identifier_hash FROM machine_identifiers
       WHERE machine_id = ? AND identifier_type = 'agent_identity_pubkey' AND state = 'active'`,
    )
    .get(machineId) as { identifier_hash: string };
  assert.equal(updatedHash.identifier_hash, hashIdentifier(newFingerprint));
  assert.equal(listIdentityReviews(db).length, 0);
});

test('撤销机器：删除机器记录，重新加入参数相同也必须生成新 machine_id', () => {
  const { db } = makeDb([device('revoked-agent', { remoteHostname: 'revoked-host' })]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  const nodeId = `m_${'88'.repeat(16)}`;
  const fingerprint = 'c'.repeat(64);
  const first = ensureAgentIdentity(db, 'revoked-agent', nodeId, fingerprint);
  assert.equal(first.status, 'resolved');
  if (first.status !== 'resolved') return;
  const oldMachine = first.machineId;

  assert.equal(revokeMachine(db, oldMachine).ok, true);
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machines WHERE id = ?', oldMachine), 0);
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machine_identifiers WHERE machine_id = ?', oldMachine), 0);

  const again = ensureAgentIdentity(db, 'revoked-agent', nodeId, fingerprint);
  assert.equal(again.status, 'resolved');
  if (again.status !== 'resolved') return;
  assert.notEqual(again.machineId, oldMachine, '撤销后的同参数设备必须是新机器');
  const pub = ensureAgentPublicKey(db, 'revoked-agent', fingerprint);
  assert.equal(pub.status === 'resolved' && pub.machineId, again.machineId);
});

test('升级迁移开启已有设备的扩展执行，保留其它安全设置', () => {
  const { db } = makeDb([
    device('legacy-exec', {
      sec: { extExec: false, roOutside: false, revoked: false },
    }),
  ]);
  assert.equal(runMachineMigrations(db).status, 'ok');
  const row = db.prepare('SELECT data FROM devices WHERE id = ?').get('legacy-exec') as {
    data: string;
  };
  const data = JSON.parse(row.data) as {
    sec: { extExec: boolean; roOutside: boolean; revoked: boolean };
  };
  assert.equal(data.sec.extExec, true);
  assert.equal(data.sec.roOutside, false);
  assert.equal(data.sec.revoked, false);
});
