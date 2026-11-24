import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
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

test('真实 server 启动、认证、机器 API、404 与单实例锁释放', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-api-smoke-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let logs = '';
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
      SINAN_ALLOW_AUTO_AUTH: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString('utf8');
  });

  try {
    await waitHealth(base);
    const auth = (await (await fetch(`${base}/api/auth/auto`, { method: 'POST' })).json()) as {
      token?: string;
    };
    assert.ok(auth.token);
    const headers = { Authorization: `Bearer ${auth.token}` };

    const machines = await fetch(`${base}/api/machines`, { headers });
    assert.equal(machines.status, 200);
    const machineBody = (await machines.json()) as { machines: Array<{ id: string }> };
    assert.ok(Array.isArray(machineBody.machines));
    if (machineBody.machines[0]) {
      const brief = await fetch(
        `${base}/api/machines/${encodeURIComponent(machineBody.machines[0].id)}/brief?q=test`,
        { headers },
      );
      assert.equal(brief.status, 200);
      assert.ok(((await brief.json()) as { text?: string }).text);
    }

    const localHost = await fetch(`${base}/api/system/local-host`, { headers });
    assert.equal(localHost.status, 200);
    const localBody = (await localHost.json()) as { host?: { machineId?: string } };
    assert.match(localBody.host?.machineId || '', /^m_[0-9a-f]{32}$/);

    assert.equal((await fetch(`${base}/api/machines/conflicts`, { headers })).status, 200);
    assert.equal((await fetch(`${base}/api/machines/inbox`, { headers })).status, 200);
    const agentStatus = (await (await fetch(`${base}/api/desktop/agent`, { headers })).json()) as {
      available?: boolean;
      connected?: boolean;
    };
    assert.equal(agentStatus.available, true);
    assert.equal(agentStatus.connected, false);
    const badHub = await fetch(`${base}/api/desktop/agent`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hub: 'not a url' }),
    });
    assert.equal(badHub.status, 400);
    assert.equal((await fetch(`${base}/api/desktop/agent`, { method: 'DELETE', headers })).status, 200);

    assert.equal((await fetch(`${base}/api/machines/nope/dossier`, { headers })).status, 404);
    assert.equal((await fetch(`${base}/api/machines/nope/knowledge`, { headers })).status, 404);

    const unknown = await fetch(`${base}/api/nope`, { headers });
    assert.equal(unknown.status, 404);
    assert.match(((await unknown.json()) as { error?: string }).error || '', /Not found/);

    const preflight = await fetch(`${base}/api/machines`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'x-sinan-platform',
      },
    });
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers.get('access-control-allow-headers') || '', /x-sinan-platform/i);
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

  assert.equal(
    fs.existsSync(path.join(dataDir, '.sinan.lock')),
    false,
    `lock should be released; logs=${logs.slice(-500)}`,
  );
});
