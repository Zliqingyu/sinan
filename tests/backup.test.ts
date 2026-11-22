import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-backup-test-'));
const db = await import('../server/db.ts');

const device = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  machineId: `m_${id}`,
  name,
  os: 'Linux' as const,
  arch: 'x86_64',
  channel: 'SSH' as const,
  latency: 10,
  status: 'online' as const,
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
});

test('backup round-trips devices, keys and snippets', () => {
  db.upsertDevice(device('manual-a', 'a', { password: 'pw', totpSecret: 'JBSWY3DPEHPK3PXP' }), {
    password: 'pw',
    totpSecret: 'JBSWY3DPEHPK3PXP',
  });
  db.addKeychainItem({ name: 'k1', kind: 'key', type: 'Ed25519', fp: 'fp', added: 'now', privateKey: 'PRIVATE' });
  db.setKv('snippets', [{ name: 's', cmd: 'ls' }]);

  const plain = db.exportBackup(false);
  assert.equal(plain.devices[0].password, '');
  assert.equal((plain.keychain[0] as { privateKey?: string }).privateKey, undefined);

  const full = db.exportBackup(true);
  assert.equal(full.devices[0].password, 'pw');
  assert.equal((full.keychain[0] as { privateKey?: string }).privateKey, 'PRIVATE');

  db.deleteDevice('manual-a');
  db.importBackup(full);
  const restored = db.getDeviceInternal('manual-a');
  assert.equal(restored?.password, 'pw');
  assert.equal(restored?.totpSecret, 'JBSWY3DPEHPK3PXP');
});

test('import does not overwrite hub-created agent devices', () => {
  db.upsertDevice(device('agent-x', 'agent-x', { manual: undefined, agentConnected: true }));
  db.importBackup({
    sinan: 1,
    devices: [device('agent-x', 'evil')],
    keychain: [],
    providers: [],
  });
  const after = db.getDevicePublic('agent-x');
  assert.equal(after?.name, 'agent-x');
  assert.equal(after?.agentConnected, true);
});
