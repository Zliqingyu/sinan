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

test('loopback auto login works without an opt-in; APIs still need a token', async () => {
  await withServer({}, async (base) => {
    const auto = await fetch(`${base}/api/auth/auto`, { method: 'POST' });
    assert.equal(auto.status, 200);
    const body = (await auto.json()) as { token?: string };
    assert.ok(body.token);
    const noToken = await fetch(`${base}/api/machines`);
    assert.equal(noToken.status, 401);
    const withToken = await fetch(`${base}/api/machines`, {
      headers: { Authorization: `Bearer ${body.token}` },
    });
    assert.equal(withToken.status, 200);
  });
});

test('opt-in auto login still works for local development', async () => {
  await withServer({}, async (base) => {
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
  await withServer({}, async (base) => {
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

async function pairingCodeFor(base: string): Promise<{ code: string; token: string }> {
  const auto = (await (await fetch(`${base}/api/auth/auto`, { method: 'POST' })).json()) as {
    token: string;
  };
  const boot = await fetch(`${base}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${auto.token}` },
  });
  assert.equal(boot.status, 200);
  const data = (await boot.json()) as { pairing?: { code?: string } };
  assert.ok(data.pairing?.code);
  return { code: data.pairing.code, token: auto.token };
}

async function postLogin(base: string, code: string) {
  return fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
}

test('the single pairing code logs into the console and can be rotated', async () => {
  await withServer({}, async (base) => {
    const { code, token: adminToken } = await pairingCodeFor(base);

    const login = await postLogin(base, code);
    assert.equal(login.status, 200);
    const { token } = (await login.json()) as { token: string };
    assert.ok(token);
    const machines = await fetch(`${base}/api/machines`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(machines.status, 200);

    const wrong = await postLogin(base, 'SN-WRONG-CODE');
    assert.equal(wrong.status, 401);

    const refreshed = await fetch(`${base}/api/pairing/refresh`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(refreshed.status, 200);
    const next = (await refreshed.json()) as { code: string };
    assert.notEqual(next.code, code);
    assert.equal((await postLogin(base, code)).status, 401, '旧配对码失效');
    assert.equal((await postLogin(base, next.code)).status, 200);
  });
});

test('pairing-code login is rate limited after repeated wrong codes', async () => {
  await withServer({}, async (base) => {
    for (let i = 0; i < 10; i += 1) {
      const res = await postLogin(base, 'SN-WRONG-CODE');
      assert.equal(res.status, 401);
    }
    const limited = await postLogin(base, 'SN-WRONG-CODE');
    assert.equal(limited.status, 429);
  });
});

test('a successful pairing-code login clears previous failures', async () => {
  await withServer({}, async (base) => {
    const { code } = await pairingCodeFor(base);
    for (let i = 0; i < 9; i += 1) {
      assert.equal((await postLogin(base, 'SN-WRONG-CODE')).status, 401);
    }
    assert.equal((await postLogin(base, code)).status, 200);
    for (let i = 0; i < 9; i += 1) {
      assert.equal((await postLogin(base, 'SN-WRONG-CODE')).status, 401);
    }
  });
});

test('the local hub machine cannot be purged', async () => {
  await withServer({}, async (base) => {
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
