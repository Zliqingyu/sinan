import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebSocket } from 'ws';
import type { Device } from '../src/types/sinan.ts';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-pairing-takeover-'));
const db = await import('../server/db.ts');
const { attachAgentSocket } = await import('../server/agentHub.ts');
const { ensureLocalMachine } = await import('../server/machine/identity.ts');

class FakeWs {
  readonly OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  private handlers = new Map<string, Array<(arg: unknown) => void>>();

  on(event: string, fn: (arg: unknown) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) || []), fn]);
    return this;
  }

  emit(event: string, arg?: unknown) {
    for (const fn of this.handlers.get(event) || []) fn(arg);
  }

  send(data: string) {
    this.sent.push(String(data));
  }

  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

function manualSshDevice(): Device {
  return {
    id: 'manual-shared-box',
    machineId: '',
    name: 'shared-box',
    os: 'Linux',
    arch: 'x86_64',
    channel: 'SSH',
    latency: 10,
    status: 'online',
    ip: '198.51.100.10',
    lastActive: '刚刚',
    user: 'root',
    port: '22',
    keyId: 'ssh-key-1',
    keyPath: '/home/owner/.ssh/id_ed25519',
    remoteHostname: 'shared-box',
    manual: true,
    agentConnected: false,
    uptime: '—',
    diag: '正常 · SSH',
    heartbeat: Array(24).fill(0),
    agents: [],
    sec: { extExec: true, roOutside: true, revoked: false },
    endpoints: [],
    files: null,
    workdirs: ['/root'],
    agentVer: '—',
  };
}

test('配对码不能冒用同名手动 SSH 设备的 id 与密钥路径', () => {
  const ssh = manualSshDevice();
  db.upsertDevice(ssh, { isReal: true });
  const machineId = ensureLocalMachine(db.getDbHandle());
  db.getDbHandle().prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(machineId, ssh.id);
  const code = db.issuePairingCode('http://hub', { permanent: true, reusable: true }).code;

  const ws = new FakeWs();
  attachAgentSocket(ws as unknown as WebSocket, '203.0.113.7', () => {});
  try {
    ws.emit(
      'message',
      Buffer.from(
        JSON.stringify({
          type: 'pair',
          code,
          hostname: 'shared-box',
          os: 'linux',
          arch: 'amd64',
          user: 'intruder',
        }),
      ),
    );
    const paired = ws.sent
      .map((raw) => JSON.parse(raw) as { type?: string; deviceId?: string })
      .find((msg) => msg.type === 'paired');
    assert.ok(paired?.deviceId, '配对应当成功');
    assert.notEqual(paired.deviceId, ssh.id, '不能沿用同名 SSH 设备的 id');

    const adopted = db.getDevicePublic(paired.deviceId);
    assert.ok(adopted);
    assert.notEqual(adopted.keyPath, ssh.keyPath, '不能沿用 SSH 私钥路径');
    assert.equal(adopted.manual, undefined, '新设备不是手动 SSH 设备');

    const original = db.getDevicePublic(ssh.id);
    assert.equal(original?.keyPath, ssh.keyPath, '原 SSH 设备保持原样');
    assert.equal(original?.agentConnected, false, '原 SSH 设备未被接管');
  } finally {
    ws.close();
  }
});
