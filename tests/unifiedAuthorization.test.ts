import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Device } from '../src/types/sinan.ts';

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

function makeDb(fixtures: Array<{ device: Device; tokenHash?: string }> = []): TestDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-unified-auth-'));
  const file = path.join(dir, 'test.db');
  const db = new DatabaseSync(file);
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
  fixtures.forEach((fixture, i) => {
    db.prepare(
      `INSERT INTO devices (id, data, password_enc, totp_enc, agent_token_hash, is_real, sort_order)
       VALUES (?, ?, '', '', ?, 1, ?)`,
    ).run(fixture.device.id, JSON.stringify(fixture.device), fixture.tokenHash || '', i + 1);
  });
  return { db, file };
}

function count(db: DatabaseSync, sql: string, ...args: string[]): number {
  const row = db.prepare(sql).get(...args) as { c: number } | undefined;
  return Number(row?.c || 0);
}

function boundMachine(db: DatabaseSync, deviceId: string): string {
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get(deviceId) as {
    machine_id: string;
  };
  return String(row?.machine_id || '');
}

const NODE_A = `m_${'a'.repeat(32)}`;
const NODE_B = `m_${'b'.repeat(32)}`;
const PUB_A = 'a'.repeat(64);
const HOST_A = 'SHA256:host-key-a';
const HOST_B = 'SHA256:host-key-b';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-unified-auth-data-'));
const migrations = await import('../server/machine/migrations.ts');
const identity = await import('../server/machine/identity.ts');

function pairedSetup(): { db: DatabaseSync; machineId: string; machines: number } {
  const { db } = makeDb([
    {
      device: device('agent-outbound', {
        name: 'box-a',
        remoteHostname: 'box-a',
        channel: 'Relay',
        agentConnected: true,
        ip: 'wss-tunnel',
      }),
      tokenHash: 'hash-outbound-a',
    },
    { device: device('ssh-direct', { name: 'box-a', remoteHostname: 'box-a' }) },
    {
      device: device('ssh-stdio', {
        name: 'box-a',
        remoteHostname: 'box-a',
        stdioAgent: true,
        agentConnected: true,
        ip: '127.0.0.1',
      }),
    },
  ]);
  assert.equal(migrations.runMachineMigrations(db).status, 'ok');
  const paired = identity.ensureAgentIdentity(db, 'agent-outbound', NODE_A, PUB_A);
  assert.equal(paired.status, 'resolved');
  if (paired.status !== 'resolved') throw new Error('paired agent did not resolve');
  return {
    db,
    machineId: paired.machineId,
    machines: count(db, 'SELECT COUNT(*) as c FROM machines'),
  };
}

test('SSH 直连、SSH stdio agent 与外连 agent 共用已配对设备的同一 machine_id，不新建机器', () => {
  const { db, machineId, machines } = pairedSetup();

  const sshDirect = identity.ensureSshHostKeyFingerprint(db, 'ssh-direct', HOST_A);
  assert.equal(sshDirect.status, 'resolved');
  assert.equal(sshDirect.status === 'resolved' && sshDirect.machineId, machineId);
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machines'), machines, 'SSH 不能新建第二台机器');

  const stdio = identity.resolveDevice(db, 'ssh-stdio');
  assert.equal(stdio.status, 'resolved');
  assert.equal(stdio.status === 'resolved' && stdio.machineId, machineId);

  const outbound = identity.resolveDevice(db, 'agent-outbound');
  assert.equal(outbound.status, 'resolved');
  assert.equal(outbound.status === 'resolved' && outbound.machineId, machineId);

  for (const id of ['ssh-direct', 'ssh-stdio', 'agent-outbound']) {
    assert.equal(boundMachine(db, id), machineId, id);
  }
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machines'), machines);
});

test('同一设备重复接入不新增设备或机器记录，也不重复登记同一强标识', () => {
  const { db, machineId, machines } = pairedSetup();
  const devicesBefore = count(db, 'SELECT COUNT(*) as c FROM devices');

  for (let i = 0; i < 3; i += 1) {
    assert.equal(identity.ensureSshHostKeyFingerprint(db, 'ssh-direct', HOST_A).status, 'resolved');
    assert.equal(identity.resolveDevice(db, 'ssh-stdio').status, 'resolved');
    assert.equal(identity.ensureAgentIdentity(db, 'agent-outbound', NODE_A, PUB_A).status, 'resolved');
  }

  assert.equal(count(db, 'SELECT COUNT(*) as c FROM devices'), devicesBefore, '重复接入不能新建设备');
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machines'), machines, '重复接入不能新建机器');
  assert.equal(boundMachine(db, 'ssh-direct'), machineId);
  assert.equal(boundMachine(db, 'ssh-stdio'), machineId);
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machine_identifiers WHERE identifier_hash = ?', identity.hashIdentifier(HOST_A)), 1);
});

test('强标识属于另一台已配对机器时进入 needs_review，不改绑也不新建机器', () => {
  const { db, machineId, machines } = pairedSetup();
  const NODE_C = `m_${'c'.repeat(32)}`;
  const PUB_C = 'c'.repeat(64);
  for (const fixture of [
    {
      device: device('agent-other', {
        name: 'box-b',
        remoteHostname: 'box-b',
        channel: 'Relay',
        agentConnected: true,
      }),
      tokenHash: 'hash-outbound-b',
    },
    { device: device('ssh-other', { name: 'box-b', remoteHostname: 'box-b' }) },
  ]) {
    db.prepare(
      `INSERT INTO devices (id, data, password_enc, totp_enc, agent_token_hash, is_real, sort_order)
       VALUES (?, ?, '', '', ?, 1, ?)`,
    ).run(fixture.device.id, JSON.stringify(fixture.device), fixture.tokenHash || '', 10);
  }
  const otherAgent = identity.ensureAgentIdentity(db, 'agent-other', NODE_C, PUB_C);
  assert.equal(otherAgent.status, 'resolved');
  if (otherAgent.status !== 'resolved') return;
  const otherMachine = otherAgent.machineId;
  assert.notEqual(otherMachine, machineId);
  assert.equal(identity.ensureSshHostKeyFingerprint(db, 'ssh-other', HOST_B).status, 'resolved');
  const machinesAfterOther = count(db, 'SELECT COUNT(*) as c FROM machines');

  const conflict = identity.ensureSshHostKeyFingerprint(db, 'ssh-direct', HOST_B);
  assert.equal(conflict.status, 'needs_review');
  assert.equal(boundMachine(db, 'ssh-direct'), machineId, '冲突不能改绑已配对机器');
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machines'), machinesAfterOther, '冲突路径不能新建机器');
  assert.equal(count(db, 'SELECT COUNT(*) as c FROM machines'), machines + 1);
});
