import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

test('机器层迁移失败时 upsertDevice 仍走旧 schema，设备读写/更新/token 正常', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-migrate-fallback-'));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbFile = path.join(dataDir, 'sinan.db');
  const seed = new DatabaseSync(dbFile);
  seed.exec(`
    CREATE TABLE devices (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      password_enc TEXT NOT NULL DEFAULT '',
      totp_enc TEXT NOT NULL DEFAULT '',
      agent_token_hash TEXT NOT NULL DEFAULT '',
      is_real INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    -- 故意制造一个不完整的 machines 表，让机器层迁移在回填阶段失败并整体回滚
    CREATE TABLE machines (id TEXT PRIMARY KEY);
  `);
  seed.close();

  const serverRoot = path.resolve(import.meta.dirname, '..');
  const dbUrl = pathToFileURL(path.join(serverRoot, 'server', 'db.ts')).href;
  const migUrl = pathToFileURL(path.join(serverRoot, 'server', 'machine', 'migrations.ts')).href;
  const script = `
    const db = await import(${JSON.stringify(dbUrl)});
    const mig = await import(${JSON.stringify(migUrl)});
    const device = {
      id: 'manual-fallback', machineId: 'm_deadbeef', name: 'fallback',
      os: 'Linux', arch: 'x86_64', channel: 'SSH', latency: 10, status: 'online',
      ip: '192.0.2.9', lastActive: '刚刚', user: 'root', port: '22', keyId: '',
      workdirs: ['/root'], manual: true, isReal: true, agentConnected: false,
      agentVer: '—', uptime: '—', diag: '', heartbeat: Array(24).fill(0),
      agents: [], sec: { extExec: false, roOutside: true, revoked: false },
      endpoints: [], files: null
    };
    db.upsertDevice(device, { password: 'pw1', agentTokenHash: 'tok1', isReal: true });
    db.upsertDevice({ ...device, name: 'renamed', status: 'offline' }, { password: 'pw2' });
    const rec = db.getDeviceInternal('manual-fallback');
    const handle = db.getDbHandle();
    const cols = handle.prepare('PRAGMA table_info(devices)').all().map((c) => c.name);
    const token = handle.prepare('SELECT agent_token_hash FROM devices WHERE id = ?').get('manual-fallback').agent_token_hash;
    console.log(JSON.stringify({
      init: mig.getMachineInitStatus().status,
      hasMachineColumn: cols.includes('machine_id'),
      password: rec && rec.password,
      name: rec && rec.device.name,
      token,
      isReal: rec && rec.isReal
    }));
  `;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: serverRoot,
    env: { ...process.env, SINAN_DATA_DIR: dataDir, HOME: dir },
    encoding: 'utf8',
    timeout: 30000,
  });
  const result = JSON.parse(out.trim().split('\n').pop() || '{}') as {
    init: string;
    hasMachineColumn: boolean;
    password: string;
    name: string;
    token: string;
    isReal: boolean;
  };
  assert.equal(result.init, 'failed');
  assert.equal(result.hasMachineColumn, false, '迁移失败后不应留下 machine_id 列');
  assert.equal(result.password, 'pw2');
  assert.equal(result.name, 'renamed');
  assert.equal(result.token, 'tok1', '未传新 token 时保留旧 token');
  assert.equal(result.isReal, true);
});
