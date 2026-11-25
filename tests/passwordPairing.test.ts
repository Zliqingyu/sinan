import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

import { AGENT_MJS_SCRIPT } from '../server/agentScript.ts';
import { setPairingPassword } from '../server/pairingPassword.ts';

const root = path.resolve(import.meta.dirname, '..');

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

type Json = Record<string, any>;

function connectWs(url: string): Promise<{
  ws: WebSocket;
  next(type: string, timeoutMs?: number): Promise<Json>;
  seen(type: string): boolean;
  close(): void;
}> {
  const ws = new WebSocket(url);
  const queue: Json[] = [];
  const waiters: Array<{
    type: string;
    resolve: (msg: Json) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];
  const drain = () => {
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const w = waiters[i];
      const idx = queue.findIndex((m) => m.type === w.type);
      if (idx < 0) continue;
      clearTimeout(w.timer);
      waiters.splice(i, 1);
      w.resolve(queue.splice(idx, 1)[0]);
    }
  };
  ws.on('message', (raw) => {
    try {
      queue.push(JSON.parse(raw.toString('utf8')) as Json);
    } catch {
      return;
    }
    drain();
  });
  return new Promise((resolve, reject) => {
    ws.once('open', () => {
      resolve({
        ws,
        next(type, timeoutMs = 3000) {
          const idx = queue.findIndex((m) => m.type === type);
          if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0]);
          return new Promise<Json>((ok, bad) => {
            const timer = setTimeout(() => {
              const pos = waiters.findIndex((w) => w.timer === timer);
              if (pos >= 0) waiters.splice(pos, 1);
              bad(new Error(`no ${type} message; saw ${queue.map((m) => m.type).join(',')}`));
            }, timeoutMs);
            waiters.push({ type, resolve: ok, reject: bad, timer });
          });
        },
        seen(type) {
          return queue.some((m) => m.type === type);
        },
        close() {
          ws.close();
        },
      });
    });
    ws.once('error', reject);
  });
}

async function withHub(
  run: (hub: {
    base: string;
    headers: Record<string, string>;
    dataDir: string;
    agentDir: string;
    request(path: string, body?: unknown): Promise<{ status: number; body: Json }>;
  }) => Promise<void>,
): Promise<void> {
  const dataDir = tempDir('sinan-password-pairing-data-');
  const agentDir = tempDir('sinan-password-pairing-agent-');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn(process.execPath, [path.join(root, 'server.ts')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      SINAN_DATA_DIR: dataDir,
      SINAN_AGENT_CONFIG_DIR: agentDir,
      SINAN_DIST_DIR: path.join(root, 'dist'),
      SINAN_DISABLE_AUTO_IMPORT: '1',
      SINAN_ALLOW_AUTO_AUTH: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr?.on('data', () => {});
  child.stdout?.on('data', () => {});
  const stop = async () => {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };
  try {
    let ready = false;
    for (let i = 0; i < 200; i += 1) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'hub did not start');
    const auth = (await (await fetch(`${base}/api/auth/auto`, { method: 'POST' })).json()) as {
      token?: string;
    };
    assert.ok(auth.token);
    const headers = { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' };
    await run({
      base,
      headers,
      dataDir,
      agentDir,
      async request(requestPath, body) {
        const res = await fetch(`${base}${requestPath}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
      },
    });
  } finally {
    await stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(agentDir, { recursive: true, force: true });
  }
}

function pairRequestFields(agentDir: string, overrides: Json = {}): Json {
  const { salt, hash } = setPairingPassword(agentDir, 'pair-pass-123');
  const publicKey = crypto.generateKeyPairSync('ed25519').publicKey
    .export({ type: 'spki', format: 'der' })
    .toString('base64');
  const identityFingerprint = crypto.createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex');
  return {
    type: 'pair_request',
    deviceName: 'b-box',
    hostname: 'b-box',
    os: 'linux',
    arch: 'x64',
    user: 'kos',
    agentNodeId: `m_${'a'.repeat(32)}`,
    identityPublicKey: publicKey,
    identityFingerprint,
    identitySignature: 'not-valid-for-identity-binding',
    salt,
    hash,
    nonce: 'nonce-1',
    workdirs: ['~'],
    agents: [],
    agentVer: 'test-agent',
    uptime: '1m',
    ...overrides,
  };
}

function agentUrl(base: string): string {
  return base.replace(/^http/, 'ws') + '/ws/agent';
}

test('Task2: pair_request stays pending until approval and exposes no password hash', async () => {
  await withHub(async (hub) => {
    const client = await connectWs(agentUrl(hub.base));
    try {
      const fields = pairRequestFields(hub.agentDir);
      client.ws.send(JSON.stringify(fields));
      const pending = await client.next('pair_pending');
      assert.ok(pending.requestId, JSON.stringify(pending));

      const listed = await hub.request('/api/pairing/v2/pending');
      assert.equal(listed.status, 200);
      const items = listed.body.pending as Json[];
      assert.equal(items.length, 1);
      assert.equal(items[0].name, 'b-box');
      assert.equal(items[0].fingerprint, fields.identityFingerprint);
      assert.ok(items[0].requestedAt);
      assert.equal(JSON.stringify(items).includes(String(fields.hash)), false);
      assert.equal(JSON.stringify(items).includes(String(fields.salt)), false);
      assert.equal(client.seen('paired'), false);
    } finally {
      client.close();
    }
  });
});

test('Task2: correct password approves the request, issues a device token, and hello reconnects', async () => {
  await withHub(async (hub) => {
    const client = await connectWs(agentUrl(hub.base));
    try {
      const fields = pairRequestFields(hub.agentDir);
      client.ws.send(JSON.stringify(fields));
      const pending = await client.next('pair_pending');

      const approved = await hub.request('/api/pairing/v2/approve', {
        id: pending.requestId,
        password: 'pair-pass-123',
      });
      assert.equal(approved.status, 200, JSON.stringify(approved.body));
      assert.ok(approved.body.deviceId);

      const paired = await client.next('paired');
      assert.match(String(paired.deviceToken), /^sn_dev_[0-9a-f]+$/);
      assert.equal(client.seen('welcome'), false);

      const reconnect = await connectWs(agentUrl(hub.base));
      try {
        reconnect.ws.send(
          JSON.stringify({
            type: 'hello',
            deviceToken: paired.deviceToken,
            workdirs: ['~'],
            agents: [],
          }),
        );
        const welcome = await reconnect.next('welcome');
        assert.equal(welcome.deviceId, paired.deviceId);
      } finally {
        reconnect.close();
      }

      const devices = await hub.request('/api/bootstrap');
      const rows = (devices.body.devices || []) as Json[];
      assert.ok(
        JSON.stringify(rows).includes(String(paired.deviceId)),
        'approved device must be listed',
      );
      const listed = await hub.request('/api/pairing/v2/pending');
      assert.equal((listed.body.pending as Json[]).length, 0);
    } finally {
      client.close();
    }
  });
});

test('Task2: five wrong passwords invalidate the pending request and start a five-minute cooldown', async () => {
  await withHub(async (hub) => {
    const client = await connectWs(agentUrl(hub.base));
    try {
      client.ws.send(JSON.stringify(pairRequestFields(hub.agentDir)));
      const pending = await client.next('pair_pending');
      for (let i = 0; i < 5; i += 1) {
        const wrong = await hub.request('/api/pairing/v2/approve', {
          id: pending.requestId,
          password: `wrong-${i}`,
        });
        // 前四次报剩余次数，第五次直接作废 pending 并进入冷却。
        assert.equal(wrong.status, i < 4 ? 403 : 429, JSON.stringify(wrong.body));
        assert.match(String(wrong.body.error), i < 4 ? /incorrect/i : /cooldown|5 minutes/i);
        if (i < 4) assert.equal(wrong.body.attemptsLeft, 4 - i);
      }
      const limited = await hub.request('/api/pairing/v2/approve', {
        id: pending.requestId,
        password: 'pair-pass-123',
      });
      assert.equal(limited.status, 429, JSON.stringify(limited.body));
      assert.match(String(limited.body.error), /cooldown|5 minutes/i);

      const listed = await hub.request('/api/pairing/v2/pending');
      assert.equal((listed.body.pending as Json[]).length, 0);
      assert.equal(client.seen('paired'), false);

      const again = await connectWs(agentUrl(hub.base));
      try {
        again.ws.send(JSON.stringify(pairRequestFields(hub.agentDir)));
        const rejected = await again.next('error');
        assert.match(String(rejected.message), /cooldown|5 minutes/i);
        const after = await hub.request('/api/pairing/v2/pending');
        assert.equal((after.body.pending as Json[]).length, 0);
      } finally {
        again.close();
      }
    } finally {
      client.close();
    }
  });
});

test('Task2: legacy pairing code path still issues a device token', async () => {
  await withHub(async (hub) => {
    const code = await hub.request('/api/pairing/refresh', { ttlMinutes: 10 });
    const client = await connectWs(agentUrl(hub.base));
    try {
      client.ws.send(
        JSON.stringify({
          type: 'pair',
          code: code.body.code,
          hostname: 'legacy-box',
          os: 'linux',
          arch: 'x64',
          workdirs: ['~'],
          agents: [],
        }),
      );
      const paired = await client.next('paired');
      assert.ok(paired.deviceToken);
      assert.equal(paired.deviceId, 'legacy-box-' + String(paired.deviceId).split('-').pop());
    } finally {
      client.close();
    }
  });
});

test('Task2: generated agent requests pairing over outbound WSS and never opens a listener', async () => {
  const { WebSocketServer } = await import('ws');
  const dir = tempDir('sinan-agent-outbound-');
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as { port: number }).port;
  const hub = `ws://127.0.0.1:${port}/ws/agent`;
  const saved = setPairingPassword(dir, 'agent-side-pass');
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({ hubs: [{ hub, deviceId: '', deviceToken: '' }] }),
    { mode: 0o600 },
  );
  const agentFile = path.join(dir, 'agent.mjs');
  fs.writeFileSync(agentFile, AGENT_MJS_SCRIPT);

  const seen: Json[] = [];
  server.on('connection', (socket) => {
    socket.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as Json;
      seen.push(msg);
      if (msg.type === 'pair_request') {
        socket.send(
          JSON.stringify({
            type: 'paired',
            deviceId: 'dev-from-password',
            deviceToken: 'DEVICE-TOKEN-FROM-A-1234',
          }),
        );
      }
    });
  });

  const child = spawn(process.execPath, [agentFile], {
    cwd: dir,
    env: { ...process.env, HOME: dir, SINAN_AGENT_CONFIG_DIR: dir, SINAN_HUB: hub },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (c) => { output += c.toString('utf8'); });
  child.stderr.on('data', (c) => { output += c.toString('utf8'); });
  try {
    const start = Date.now();
    while (!seen.some((m) => m.type === 'hello') && Date.now() - start < 8000) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const request = seen.find((m) => m.type === 'pair_request');
    assert.ok(request, `agent never sent pair_request: ${output}`);
    assert.equal(request.deviceName, os.hostname());
    assert.equal(request.hostname, os.hostname());
    assert.equal(request.os, process.platform);
    assert.equal(request.arch, process.arch);
    assert.match(String(request.agentNodeId || ''), /^m_[0-9a-f]{32}$/);
    assert.match(String(request.identityFingerprint || ''), /^[0-9a-f]{64}$/);
    assert.equal(request.salt, saved.salt);
    assert.equal(request.hash, saved.hash);
    assert.ok(request.nonce);

    assert.ok(seen.some((m) => m.type === 'hello'), `agent never reconnected with hello: ${output}`);
    const hello = seen.find((m) => m.type === 'hello')!;
    assert.equal(hello.deviceToken, 'DEVICE-TOKEN-FROM-A-1234');
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')) as {
      hubs: Array<{ deviceToken: string; deviceId: string }>;
    };
    assert.equal(cfg.hubs[0].deviceToken, 'DEVICE-TOKEN-FROM-A-1234');
    assert.equal(cfg.hubs[0].deviceId, 'dev-from-password');

    for (const banned of [
      'pair-listen',
      'pairingInfo',
      'createServer',
      '.listen(',
      '/api/pairing/v2/confirm',
      '100.64',
    ]) {
      assert.equal(AGENT_MJS_SCRIPT.includes(banned), false, `generated agent still contains ${banned}`);
    }
  } finally {
    child.kill('SIGKILL');
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Task3: controlled-side API sets, reports and clears the pairing password without exposing the hash', async () => {
  await withHub(async (hub) => {
    const before = await hub.request('/api/pairing/password');
    assert.equal(before.status, 200);
    assert.deepEqual(before.body, { configured: false });

    const set = await hub.request('/api/pairing/password', { password: 'local-pass-123' });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual(set.body, { configured: true });
    const file = path.join(hub.agentDir, 'pairing.json');
    const raw = fs.readFileSync(file, 'utf8');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(raw.includes('local-pass-123'), false);
    const stored = JSON.parse(raw) as { salt: string; hash: string };

    const after = await hub.request('/api/pairing/password');
    assert.deepEqual(after.body, { configured: true });
    assert.equal(JSON.stringify(after.body).includes(stored.hash), false);
    assert.equal(JSON.stringify(after.body).includes(stored.salt), false);

    const bad = await hub.request('/api/pairing/password', { password: 'abc' });
    assert.equal(bad.status, 400);

    const cleared = await hub.request('/api/pairing/password', { password: '' });
    assert.equal(cleared.status, 200);
    assert.deepEqual(cleared.body, { configured: false });
    assert.equal(fs.existsSync(file), false);
  });
});

test('Task3: temporary Tailscale pairing endpoints and listener source are removed', async () => {
  await withHub(async (hub) => {
    for (const route of ['/api/pairing/v2/peer', '/api/pairing/v2/confirm']) {
      const res = await hub.request(route, { endpoint: 'http://100.64.0.7:8420', shortCode: '123456' });
      assert.equal(res.status, 404, route);
    }
  });
  assert.equal(fs.existsSync(path.join(root, 'server', 'agentPairListener.ts')), false);
  assert.equal(fs.existsSync(path.join(root, 'tests', 'tailscalePairing.test.ts')), false);
});

test('Task3: both pairing UIs are wired to the password APIs and docs drop temporary-port pairing', () => {
  const settings = fs.readFileSync(path.join(root, 'src', 'views', 'SettingsTab.tsx'), 'utf8');
  const devices = fs.readFileSync(path.join(root, 'src', 'views', 'DevicesTab.tsx'), 'utf8');
  const remote = fs.readFileSync(path.join(root, 'docs', 'REMOTE.md'), 'utf8');
  const parity = fs.readFileSync(path.join(root, 'docs', 'PARITY-0.7.0.md'), 'utf8');

  assert.match(settings, /\/api\/pairing\/password/);
  assert.match(settings, /pairing password|配对口令/i);
  assert.doesNotMatch(settings, /pairCreated\.hash|stored\.hash/);

  assert.match(devices, /\/api\/pairing\/v2\/pending/);
  assert.match(devices, /\/api\/pairing\/v2\/approve/);
  assert.match(devices, /identityFingerprint|fingerprint/);
  assert.match(devices, /password input|口令|password/i);
  assert.doesNotMatch(devices, /\/api\/pairing\/v2\/peer/);
  assert.doesNotMatch(devices, /\/api\/pairing\/v2\/confirm['"]/);
  assert.doesNotMatch(devices, /Tailscale 配对|temporary port|临时端口/i);

  assert.match(remote, /配对口令|pairing password/i);
  assert.match(remote, /SSH/);
  assert.match(remote, /口令/);
  assert.doesNotMatch(remote, /临时开一个配对端点|临时端点|temporary port/i);
  assert.match(parity, /口令配对|配对口令|password pairing/i);
});
