import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-kh-'));
process.env.SINAN_DATA_DIR = dataDir;

const { Server } = ssh2 as unknown as { Server: typeof import('ssh2').Server };
const { upsertDevice, getKv } = await import('../server/db.ts');
const { sshExecCommand } = await import('../server/sshManager.ts');

function hostKey(): string {
  return crypto
    .generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs1', format: 'pem' })
    .toString();
}

function startSshd(key: string, port = 0): Promise<{ server: InstanceType<typeof Server>; port: number }> {
  const server = new Server({ hostKeys: [key] }, (client) => {
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.password === 'test') ctx.accept();
      else ctx.reject();
    });
    client.on('session', (accept) => {
      const session = accept();
      session.on('exec', (acceptExec: () => import('ssh2').ServerChannel) => {
        const stream = acceptExec();
        stream.write('ok\n');
        stream.exit(0);
        stream.end();
      });
    });
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, port: (server.address() as net.AddressInfo).port });
    });
  });
}

function close(server: InstanceType<typeof Server>): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

test('主机指纹变了以后拒绝连接，并保留原指纹', async () => {
  const first = await startSshd(hostKey());
  upsertDevice(
    {
      id: 'kh-test',
      name: 'kh-test',
      ip: '127.0.0.1',
      port: first.port,
      user: 'tester',
      os: 'linux',
      protocol: 'SSH',
      authType: 'password',
      tags: [],
    } as never,
    { password: 'test', isReal: true },
  );

  const out = await sshExecCommand('kh-test', 'echo ok');
  assert.match(out.output, /ok/);

  const known = getKv<{ addr: string; fp: string }[]>('knownHosts') || [];
  assert.equal(known.length, 1);
  const storedFp = known[0].fp;

  await close(first.server);

  // 同一端口换一把主机密钥：模拟中间人或机器重装
  const second = await startSshd(hostKey(), first.port);
  await assert.rejects(() => sshExecCommand('kh-test', 'echo ok'), /verification|denied|Host/i);

  const after = getKv<{ addr: string; fp: string }[]>('knownHosts') || [];
  assert.equal(after[0].fp, storedFp, '不匹配时不能覆盖已保存的指纹');

  const audits = getKv<{ act: string }[]>('audits') || [];
  assert.ok(audits.some((a) => a.act.includes('指纹不匹配')), '要留下审计记录');

  await close(second.server);
});
