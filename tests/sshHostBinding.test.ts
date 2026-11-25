import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Device } from '../src/types/sinan.ts';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-ssh-binding-'));
await import('../server/db.ts');
const migrations = await import('../server/machine/migrations.ts');
const identity = await import('../server/machine/identity.ts');
const fingerprints = await import('../server/machine/fingerprints.ts');
const sshManager = await import('../server/sshManager.ts');

const PUBKEY_TYPE = 'agent_identity_pubkey';
const HOST_KEY_TYPE = 'ssh_host_key';
const NODE_A = `m_${'a'.repeat(32)}`;
const NODE_B = `m_${'b'.repeat(32)}`;
const FP1 = 'a'.repeat(64);
const FP2 = 'b'.repeat(64);
const HOST_1 = 'SHA256:host-key-one';
const HOST_2 = 'SHA256:host-key-two';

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

function makeDb(fixtures: Device[] = []): DatabaseSync {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-ssh-binding-db-'));
  const db = new DatabaseSync(path.join(dir, 'test.db'));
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
  assert.equal(migrations.runMachineMigrations(db).status, 'ok');
  fixtures.forEach((d, i) => {
    db.prepare(
      `INSERT INTO devices (id, data, password_enc, totp_enc, agent_token_hash, is_real, sort_order)
       VALUES (?, ?, '', '', '', 1, ?)`,
    ).run(d.id, JSON.stringify(d), i + 1);
  });
  return db;
}

function boundMachine(db: DatabaseSync, deviceId: string): string {
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get(deviceId) as {
    machine_id: string;
  };
  return row.machine_id;
}

function activeHash(db: DatabaseSync, machineId: string, type: string): string {
  const row = db
    .prepare('SELECT identifier_hash FROM machine_identifiers WHERE machine_id = ? AND identifier_type = ? AND state = ?')
    .get(machineId, type, 'active') as { identifier_hash: string } | undefined;
  return row?.identifier_hash || '';
}

function count(db: DatabaseSync, sql: string, ...args: string[]): number {
  const row = db.prepare(sql).get(...args) as { c: number } | undefined;
  return Number(row?.c || 0);
}

test('agent 公钥轮换：node id 不变则保留 machine_id、进入 needs_review，确认后才覆盖旧公钥', () => {
  const db = makeDb([device('rotate-dev')]);
  const first = identity.ensureAgentIdentity(db, 'rotate-dev', NODE_A, FP1);
  assert.equal(first.status, 'resolved');
  if (first.status !== 'resolved') return;
  const machineId = first.machineId;

  const rotated = identity.ensureAgentIdentity(db, 'rotate-dev', NODE_A, FP2);
  assert.equal(rotated.status, 'needs_review', '轮换必须复核，不能静默接受');
  assert.equal(boundMachine(db, 'rotate-dev'), machineId, 'machine_id 不能变');
  assert.equal(activeHash(db, machineId, PUBKEY_TYPE), identity.hashIdentifier(FP1), '旧公钥保持有效');
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machine_identifiers WHERE identifier_type = ?', PUBKEY_TYPE), 1);
  assert.ok(identity.listIdentityReviews(db).some((r) => r.machineId === machineId && r.type === PUBKEY_TYPE && r.value === FP2));

  const confirmed = identity.confirmIdentityRotation(db, machineId, PUBKEY_TYPE, FP2);
  assert.equal(confirmed.status, 'resolved');
  assert.equal(activeHash(db, machineId, PUBKEY_TYPE), identity.hashIdentifier(FP2));
  assert.equal(boundMachine(db, 'rotate-dev'), machineId);
  assert.equal(identity.listIdentityReviews(db).length, 0);
});

test('SSH host key 变化进入 needs_review，确认前绝不覆盖已绑定指纹', () => {
  const db = makeDb([device('ssh-dev')]);
  const first = fingerprints.ensureSshHostKeyFingerprint(db, 'ssh-dev', HOST_1);
  assert.equal(first.status, 'resolved');
  if (first.status !== 'resolved') return;
  const machineId = first.machineId;

  const changed = fingerprints.ensureSshHostKeyFingerprint(db, 'ssh-dev', HOST_2);
  assert.equal(changed.status, 'needs_review');
  assert.equal(boundMachine(db, 'ssh-dev'), machineId);
  assert.equal(activeHash(db, machineId, HOST_KEY_TYPE), identity.hashIdentifier(HOST_1));

  const confirmed = identity.confirmIdentityRotation(db, machineId, HOST_KEY_TYPE, HOST_2);
  assert.equal(confirmed.status, 'resolved');
  assert.equal(activeHash(db, machineId, HOST_KEY_TYPE), identity.hashIdentifier(HOST_2));
});

test('撤销机器删除记录，重新加入即使参数完全相同也生成新 machine_id', () => {
  const db = makeDb([device('revoke-dev')]);
  const first = identity.ensureAgentIdentity(db, 'revoke-dev', NODE_A, FP1);
  assert.equal(first.status, 'resolved');
  if (first.status !== 'resolved') return;
  const oldMachine = first.machineId;
  const boundSsh = fingerprints.ensureSshHostKeyFingerprint(db, 'revoke-dev', HOST_1);
  assert.equal(boundSsh.status === 'resolved' && boundSsh.machineId, oldMachine);

  assert.equal(identity.revokeMachine(db, oldMachine).ok, true);
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machines WHERE id = ?', oldMachine), 0);
  assert.equal(boundMachine(db, 'revoke-dev'), '');
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machine_identifiers WHERE machine_id = ?', oldMachine), 0);

  const again = identity.ensureAgentIdentity(db, 'revoke-dev', NODE_A, FP1);
  assert.equal(again.status, 'resolved');
  if (again.status !== 'resolved') return;
  assert.notEqual(again.machineId, oldMachine, '撤销后重新加入必须是新设备');
  const sshAgain = fingerprints.ensureSshHostKeyFingerprint(db, 'revoke-dev', HOST_1);
  assert.equal(sshAgain.status === 'resolved' && sshAgain.machineId, again.machineId);
});

test('冲突优先级：device→machine 绑定 > agent_node_id > SSH 强指纹，冲突进入 needs_review', () => {
  const db = makeDb([
    device('priority-dev', { ip: '192.0.2.20' }),
    device('node-owner', { ip: '192.0.2.21' }),
    device('ssh-owner', { ip: '192.0.2.22' }),
  ]);
  const bound = identity.ensureAgentIdentity(db, 'node-owner', NODE_B);
  assert.equal(bound.status, 'resolved');
  if (bound.status !== 'resolved') return;
  const sshOwner = fingerprints.ensureSshHostKeyFingerprint(db, 'ssh-owner', HOST_2);
  assert.equal(sshOwner.status, 'resolved');
  if (sshOwner.status !== 'resolved') return;

  // device 绑定优先：已绑定机器的设备上报别人的 node id，不能被抢走
  const own = identity.ensureAgentIdentity(db, 'priority-dev', NODE_A);
  assert.equal(own.status, 'resolved');
  if (own.status !== 'resolved') return;
  const conflict = identity.ensureAgentIdentity(db, 'priority-dev', NODE_B);
  assert.equal(conflict.status, 'needs_review');
  assert.equal(boundMachine(db, 'priority-dev'), own.machineId);

  const sshConflict = fingerprints.ensureSshHostKeyFingerprint(db, 'priority-dev', HOST_2);
  assert.equal(sshConflict.status, 'needs_review');
  assert.equal(boundMachine(db, 'priority-dev'), own.machineId);

  // 没有 device 绑定时：agent_node_id 的归属压过 SSH 指纹的归属
  const fresh = device('fresh-dev', { ip: '192.0.2.23' });
  db.prepare(
    `INSERT INTO devices (id, data, password_enc, totp_enc, agent_token_hash, is_real, sort_order)
     VALUES (?, ?, '', '', '', 1, 4)`,
  ).run(fresh.id, JSON.stringify(fresh));
  const viaNode = identity.ensureAgentIdentity(db, 'fresh-dev', NODE_A);
  assert.equal(viaNode.status === 'resolved' && viaNode.machineId, own.machineId);
  const viaSsh = fingerprints.ensureSshHostKeyFingerprint(db, 'fresh-dev', HOST_2);
  assert.equal(viaSsh.status, 'needs_review', 'SSH 指纹指向另一台机器，不能静默改绑');
  assert.equal(boundMachine(db, 'fresh-dev'), own.machineId);
});

test('迁移期旧路径：只有 node id 的旧 agent 仍能绑定，公钥补登记不换机器', () => {
  const db = makeDb([device('legacy-dev', { agentConnected: true, agentVer: '1.0.0' })]);
  const legacy = identity.ensureAgentIdentity(db, 'legacy-dev', NODE_A);
  assert.equal(legacy.status, 'resolved');
  if (legacy.status !== 'resolved') return;
  const resolved = identity.resolveDevice(db, 'legacy-dev');
  assert.equal(resolved.status === 'resolved' && resolved.machineId, legacy.machineId);

  const backfill = identity.ensureAgentPublicKey(db, 'legacy-dev', FP1);
  assert.equal(backfill.status === 'resolved' && backfill.machineId, legacy.machineId);
  assert.equal(boundMachine(db, 'legacy-dev'), legacy.status === 'resolved' ? legacy.machineId : '');
  // 相同公钥重复上报幂等
  assert.equal(identity.ensureAgentPublicKey(db, 'legacy-dev', FP1).status, 'resolved');
});

test('SSH hostVerifier 首次记录 host key，后续变化拒绝连接并写入 needs_review', () => {
  const db = makeDb([device('verifier-dev', { ip: '192.0.2.30' })]);
  const bound = identity.ensureAgentIdentity(db, 'verifier-dev', NODE_A);
  assert.equal(bound.status, 'resolved');
  const dev = device('verifier-dev', { ip: '192.0.2.30' });
  if (bound.status !== 'resolved') return;

  assert.equal(sshManager.verifyHostKeyForDevice(dev, HOST_1, '192.0.2.30:22', db), true);
  assert.equal(activeHash(db, bound.machineId, HOST_KEY_TYPE), identity.hashIdentifier(HOST_1));
  assert.equal(sshManager.verifyHostKeyForDevice(dev, HOST_2, '192.0.2.30:22', db), false);
  assert.equal(activeHash(db, bound.machineId, HOST_KEY_TYPE), identity.hashIdentifier(HOST_1));
  assert.ok(identity.listIdentityReviews(db).some((r) => r.type === HOST_KEY_TYPE && r.value === HOST_2));
});
