import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

async function waitHealth(base: string, timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become healthy');
}

async function withServer(
  env: Record<string, string>,
  run: (base: string) => Promise<void>,
): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-auth-boundary-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(root, 'server.ts')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      SINAN_DATA_DIR: dataDir,
      SINAN_DIST_DIR: path.join(root, 'dist'),
      SINAN_DESKTOP_AGENT_DIR: path.join(dataDir, 'agent'),
      SINAN_DISABLE_AUTO_IMPORT: '1',
      ...env,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  try {
    await waitHealth(base);
    await run(base);
  } finally {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 5000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

test('auto admin login is unavailable without an explicit opt-in', async () => {
  await withServer({}, async (base) => {
    const auto = await fetch(`${base}/api/auth/auto`, { method: 'POST' });
    assert.equal(auto.status, 404);
    const machines = await fetch(`${base}/api/machines`);
    assert.equal(machines.status, 401);
  });
});

test('opt-in auto login still works for local development', async () => {
  await withServer({ SINAN_ALLOW_AUTO_AUTH: '1' }, async (base) => {
    const auto = await fetch(`${base}/api/auth/auto`, { method: 'POST' });
    assert.equal(auto.status, 200);
    const body = (await auto.json()) as { token?: string };
    assert.ok(body.token);
    const machines = await fetch(`${base}/api/machines`, {
      headers: { Authorization: `Bearer ${body.token}` },
    });
    assert.equal(machines.status, 200);
  });
});

test('opt-in auto login rejects a spoofed Host header', async () => {
  await withServer({ SINAN_ALLOW_AUTO_AUTH: '1' }, async (base) => {
    const url = new URL(base);
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: url.hostname,
          port: url.port,
          path: '/api/auth/auto',
          method: 'POST',
          headers: { Host: 'evil.example.com' },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode || 0));
        },
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 404);
  });
});

test('device-generated keys are approved by the hub, then revocable', async () => {
  await withServer({ SINAN_ALLOW_AUTO_AUTH: '1' }, async (base) => {
    const secret = `sk_${'a'.repeat(43)}`;
    const requestRes = await fetch(`${base}/api/client-pair/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev_test', name: '我的手机', secret, code: '123456' }),
    });
    assert.equal(requestRes.status, 201);
    const request = (await requestRes.json()) as { request: { id: string; code: string } };
    assert.equal(request.request.code, '123456');
    assert.equal(
      (await (await fetch(`${base}/api/client-pair/status/${request.request.id}`)).json() as { status: string })
        .status,
      'pending',
    );

    const auto = (await (await fetch(`${base}/api/auth/auto`, { method: 'POST' })).json()) as {
      token: string;
    };
    const headers = { Authorization: `Bearer ${auto.token}`, 'Content-Type': 'application/json' };

    const unauthenticated = await fetch(`${base}/api/client-pair/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: request.request.id }),
    });
    assert.equal(unauthenticated.status, 401);

    const approve = await fetch(`${base}/api/client-pair/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ requestId: request.request.id }),
    });
    assert.equal(approve.status, 200);
    const approved = (await approve.json()) as { client: { id: string; name: string } };
    assert.equal(approved.client.name, '我的手机');
    assert.equal(
      (await (await fetch(`${base}/api/client-pair/status/${request.request.id}`)).json() as { status: string })
        .status,
      'approved',
    );

    const machines = await fetch(`${base}/api/machines`, {
      headers: { Authorization: `Bearer ${secret}` },
    });
    assert.equal(machines.status, 200);

    const revoked = await fetch(`${base}/api/client-pair/clients/${approved.client.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auto.token}` },
    });
    assert.equal(revoked.status, 200);

    const after = await fetch(`${base}/api/machines`, {
      headers: { Authorization: `Bearer ${secret}` },
    });
    assert.equal(after.status, 401);
  });
});

test('the local hub machine cannot be purged', async () => {
  await withServer({ SINAN_ALLOW_AUTO_AUTH: '1' }, async (base) => {
    const auto = await (await fetch(`${base}/api/auth/auto`, { method: 'POST' })).json() as {
      token: string;
    };
    const headers = { Authorization: `Bearer ${auto.token}` };
    const local = await (await fetch(`${base}/api/system/local-host`, { headers })).json() as {
      host?: { machineId?: string };
    };
    const machineId = local.host?.machineId;
    assert.ok(machineId);
    const purge = await fetch(`${base}/api/machines/${machineId}/purge`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(purge.status, 400);
    const machines = await (await fetch(`${base}/api/machines`, { headers })).json() as {
      machines: Array<{ id: string }>;
    };
    assert.ok(machines.machines.some((m) => m.id === machineId));
  });
});
