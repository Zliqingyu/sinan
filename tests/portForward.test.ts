import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

// 独立数据目录：不碰仓库里的 data/
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-pf-'));
process.env.SINAN_DATA_DIR = dataDir;

const { Server } = ssh2 as unknown as { Server: typeof import('ssh2').Server };
const { upsertDevice } = await import('../server/db.ts');
const { startForward, stopForward, listForwards } = await import('../server/portForward.ts');

const hostKey = crypto
  .generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs1', format: 'pem' })
  .toString();

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

test('本地端口转发经 SSH 到达目标', async () => {
  // 目标：回显服务器
  const echo = net.createServer((s) => s.pipe(s));
  const echoPort = await listen(echo);

  // 一个最小 SSH 服务端，接受密码并转发 direct-tcpip
  const sshd = new Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.password === 'test') ctx.accept();
      else ctx.reject();
    });
    client.on('tcpip', (accept, _reject, info) => {
      const upstream = net.connect(info.destPort, info.destIP);
      const channel = accept();
      channel.pipe(upstream).pipe(channel);
      channel.on('close', () => upstream.destroy());
      upstream.on('error', () => channel.destroy());
    });
  });
  const sshPort = await listen(sshd);

  upsertDevice(
    {
      id: 'pf-test',
      name: 'pf-test',
      ip: '127.0.0.1',
      port: sshPort,
      user: 'tester',
      os: 'linux',
      protocol: 'SSH',
      authType: 'password',
      tags: [],
    } as never,
    { password: 'test', isReal: true },
  );

  const localPort = await freePort();
  const rule = {
    kind: 'Local' as const,
    name: 'echo',
    map: `127.0.0.1:${localPort} → 127.0.0.1:${echoPort}`,
    via: 'pf-test',
    bindHost: '127.0.0.1',
    bindPort: String(localPort),
    destHost: '127.0.0.1',
    destPort: String(echoPort),
    viaDeviceId: 'pf-test',
  };

  let created = 0;
  const status = await startForward('pf-test', rule, () => {
    created += 1;
  });
  assert.equal(status.listening, `127.0.0.1:${localPort}`);
  assert.equal(listForwards().length, 1);
  assert.equal(created, 1, '首次 start 才触发 created 回调');

  const again = await startForward('pf-test', rule, () => {
    created += 1;
  });
  assert.equal(again.listening, `127.0.0.1:${localPort}`);
  assert.equal(created, 1, '重复 start 已存在规则不重复触发 created 回调');

  const reply = await new Promise<string>((resolve, reject) => {
    const sock = net.connect(localPort, '127.0.0.1');
    sock.setTimeout(5000, () => reject(new Error('timeout')));
    sock.on('connect', () => sock.write('ping'));
    sock.on('data', (chunk) => {
      resolve(chunk.toString());
      sock.destroy();
    });
    sock.on('error', reject);
  });
  assert.equal(reply, 'ping');

  stopForward('pf-test', rule);
  sshd.close();
  echo.close();
});

test('SOCKS5 模式按请求的目标转发', async () => {
  const echo = net.createServer((s) => s.pipe(s));
  const echoPort = await listen(echo);

  const sshd = new Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.password === 'test') ctx.accept();
      else ctx.reject();
    });
    client.on('tcpip', (accept, _reject, info) => {
      const upstream = net.connect(info.destPort, info.destIP);
      const channel = accept();
      channel.pipe(upstream).pipe(channel);
      channel.on('close', () => upstream.destroy());
    });
  });
  const sshPort = await listen(sshd);

  upsertDevice(
    {
      id: 'pf-socks',
      name: 'pf-socks',
      ip: '127.0.0.1',
      port: sshPort,
      user: 'tester',
      os: 'linux',
      protocol: 'SSH',
      authType: 'password',
      tags: [],
    } as never,
    { password: 'test', isReal: true },
  );

  const localPort = await freePort();
  const rule = {
    kind: 'Dynamic' as const,
    name: 'socks',
    map: `127.0.0.1:${localPort} (SOCKS5)`,
    via: 'pf-socks',
    bindHost: '127.0.0.1',
    bindPort: String(localPort),
    viaDeviceId: 'pf-socks',
  };

  await startForward('pf-socks', rule);
  const reply = await new Promise<string>((resolve, reject) => {
    const sock = net.connect(localPort, '127.0.0.1');
    sock.setTimeout(5000, () => reject(new Error('timeout')));
    sock.on('connect', () => sock.write(Buffer.from([0x05, 0x01, 0x00])));
    let stage = 0;
    sock.on('data', (chunk) => {
      if (stage === 0) {
        // 握手回复 [5,0]，接着发 CONNECT
        sock.write(
          Buffer.from([0x05, 0x01, 0x00, 0x01, 127, 0, 0, 1, (echoPort >> 8) & 0xff, echoPort & 0xff]),
        );
        stage = 1;
      } else if (stage === 1 && chunk.length >= 10) {
        sock.write('hello-socks');
        stage = 2;
      } else if (stage === 2) {
        resolve(chunk.toString());
        sock.destroy();
      }
    });
    sock.on('error', reject);
  });
  assert.equal(reply, 'hello-socks');

  stopForward('pf-socks', rule);
  sshd.close();
  echo.close();
});
