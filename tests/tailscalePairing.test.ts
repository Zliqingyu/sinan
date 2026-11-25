import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {
  startTailscalePairListener,
  TAILSCALE_PAIR_TIMEOUT_MS,
  type BoundPairServer,
} from '../server/agentPairListener.ts';
import type { ControlledPairing } from '../server/pairingV2.ts';
import { listLocalTailnetAddresses } from '../server/discovery.ts';
import { AGENT_MJS_SCRIPT } from '../server/agentScript.ts';

function loopbackBind() {
  const bound: BoundPairServer[] = [];
  const hosts: string[] = [];
  const listen = async (host: string, port: number, handler: http.RequestListener) => {
    hosts.push(host);
    const server = http.createServer(handler);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    const entry: BoundPairServer = {
      port: (server.address() as { port: number }).port,
      close: () =>
        new Promise<void>((resolve) => {
          if (!server.listening) return resolve();
          server.close(() => resolve());
        }),
    };
    bound.push(entry);
    return entry;
  };
  return { listen, hosts, bound };
}

function deviceKey() {
  const keys = crypto.generateKeyPairSync('ed25519');
  const der = keys.publicKey.export({ type: 'spki', format: 'der' });
  return {
    privateKey: keys.privateKey,
    publicKey: der.toString('base64'),
    fingerprint: crypto.createHash('sha256').update(der).digest('hex'),
  };
}

function listenerOptions(overrides: Record<string, unknown> = {}) {
  const key = deviceKey();
  return {
    host: '100.64.0.7',
    name: 'controlled-box',
    publicKey: key.publicKey,
    fingerprint: key.fingerprint,
    shortCode: '135790',
    expiresAt: Date.now() + 600_000,
    ...overrides,
  };
}

async function unreachable(port: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}/api/pairing/v2/info`);
    return false;
  } catch {
    return true;
  }
}

function runAgentPairPrint(listen: string): Promise<{ code: number; output: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-pair-'));
  const file = path.join(dir, 'agent.mjs');
  fs.writeFileSync(file, AGENT_MJS_SCRIPT);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, '--pair-print', '--pair-listen', listen], {
      env: { ...process.env, HOME: dir, SINAN_HUB: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('agent pair-print timeout: ' + output));
    }, 8000);
    child.stdout.on('data', (c: Buffer) => { output += c.toString('utf8'); });
    child.stderr.on('data', (c: Buffer) => { output += c.toString('utf8'); });
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
    child.once('exit', (code) => {
      clearTimeout(timer);
      fs.rmSync(dir, { recursive: true, force: true });
      resolve({ code: code ?? -1, output });
    });
  });
}

async function spawnTestHub(): Promise<{ base: string; headers: Record<string, string>; stop: () => Promise<void> }> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-pair-proxy-'));
  const port = await new Promise<number>((resolve) => {
    const probe = http.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const p = (probe.address() as { port: number }).port;
      probe.close(() => resolve(p));
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'server.ts')], {
    cwd: path.join(import.meta.dirname, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      SINAN_DATA_DIR: dataDir,
      SINAN_DIST_DIR: path.join(import.meta.dirname, '..', 'dist'),
      SINAN_DISABLE_AUTO_IMPORT: '1',
      SINAN_ALLOW_AUTO_AUTH: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', () => {});
  for (let i = 0; i < 200; i += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const auth = (await (await fetch(`${base}/api/auth/auto`, { method: 'POST' })).json()) as {
    token?: string;
  };
  return {
    base,
    headers: { Authorization: `Bearer ${auth.token || ''}`, 'Content-Type': 'application/json' },
    stop: async () => {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

test('hub proxy refuses pairing requests to non-tailnet addresses', async () => {
  const hub = await spawnTestHub();
  try {
    for (const route of ['/api/pairing/v2/peer', '/api/pairing/v2/confirm']) {
      const res = await fetch(`${hub.base}${route}`, {
        method: 'POST',
        headers: hub.headers,
        body: JSON.stringify({ endpoint: 'http://192.168.1.10:8420', shortCode: '123456' }),
      });
      assert.equal(res.status, 400, route);
      assert.match(((await res.json()) as { error: string }).error, /Tailscale|100\.64/);
    }
  } finally {
    await hub.stop();
  }
});

test('generated agent prints a six-digit short code and public fingerprint for tailnet pairing', async () => {
  const result = await runAgentPairPrint('100.64.0.9');
  assert.equal(result.code, 0, result.output);
  const line = result.output.split('\n').find((l) => l.includes('pairingInfo {'));
  assert.ok(line, result.output);
  const info = JSON.parse(line.slice(line.indexOf('{'))) as {
    host: string;
    fingerprint: string;
    shortCode: string;
    expiresAt: number;
  };
  assert.equal(info.host, '100.64.0.9');
  assert.match(info.fingerprint, /^[0-9a-f]{64}$/);
  assert.match(info.shortCode, /^\d{6}$/);
  assert.ok(info.expiresAt > Date.now() && info.expiresAt <= Date.now() + TAILSCALE_PAIR_TIMEOUT_MS + 1000);
  assert.match(AGENT_MJS_SCRIPT, /api\/pairing\/v2\/confirm/);
});

test('generated agent refuses to open a pairing endpoint on a non-tailnet address', async () => {
  const result = await runAgentPairPrint('192.168.1.10');
  assert.notEqual(result.code, 0);
  assert.match(result.output, /100\.64/);
});

test('local tailnet address discovery only returns 100.64.0.0/10 interfaces', () => {
  const ifaces = {
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }],
    tailscale0: [{ address: '100.101.2.3', family: 'IPv4', internal: false }],
  } as unknown as ReturnType<typeof os.networkInterfaces>;

  assert.deepEqual(listLocalTailnetAddresses(ifaces), ['100.101.2.3']);
});

test('tailnet listener only binds the supplied 100.64.0.0/10 address and exposes identity, not channels', async () => {
  const fake = loopbackBind();
  const options = listenerOptions({ listen: fake.listen });
  const release = await startTailscalePairListener(options);

  try {
    assert.deepEqual(fake.hosts, ['100.64.0.7']);
    const res = await fetch(
      `http://127.0.0.1:${fake.bound[0].port}/api/pairing/v2/info`,
    );
    assert.equal(res.status, 200);
    const info = (await res.json()) as Record<string, unknown>;
    assert.equal(info.name, 'controlled-box');
    assert.equal(info.publicKey, options.publicKey);
    assert.equal(info.fingerprint, options.fingerprint);
    assert.equal(info.shortCode, '135790');
    assert.deepEqual(info.channels, []);
  } finally {
    release();
  }
});

test('non-tailnet bind address is rejected before a socket is created', async () => {
  const fake = loopbackBind();
  await assert.rejects(
    () =>
      startTailscalePairListener(
        listenerOptions({ host: '192.168.1.10', listen: fake.listen }),
      ),
    /Tailscale|100\.64/,
  );
  assert.deepEqual(fake.hosts, []);
  assert.equal(fake.bound.length, 0);
});

test('matching short code confirms once, closes the port, and cannot confirm twice', async () => {
  const fake = loopbackBind();
  const confirmed: string[] = [];
  const options = listenerOptions({
    listen: fake.listen,
    onConfirm: (info: { shortCode: string }) => confirmed.push(info.shortCode),
  });
  const release = await startTailscalePairListener(options);
  const port = fake.bound[0].port;
  const url = `http://127.0.0.1:${port}/api/pairing/v2/confirm`;

  const ok = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shortCode: '135790', fingerprint: options.fingerprint }),
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(confirmed, ['135790']);
  assert.equal(await unreachable(port), true, 'port must close after confirmation');

  release();
});

test('mismatched short code hard-fails confirmation and leaves the listener open', async () => {
  const fake = loopbackBind();
  let confirmed = 0;
  const options = listenerOptions({
    listen: fake.listen,
    onConfirm: () => { confirmed += 1; },
  });
  const release = await startTailscalePairListener(options);
  const port = fake.bound[0].port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/pairing/v2/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shortCode: '000000' }),
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /短码|code/i);
    assert.equal(confirmed, 0);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/pairing/v2/info`)).status, 200);
  } finally {
    release();
  }
});

test('the listener closes itself after the ten-minute timeout', async () => {
  assert.equal(TAILSCALE_PAIR_TIMEOUT_MS, 10 * 60_000);
  const fake = loopbackBind();
  const options = listenerOptions({ listen: fake.listen, timeoutMs: 60 });
  const release = await startTailscalePairListener(options);
  const port = fake.bound[0].port;

  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await unreachable(port), true, 'port must close on timeout');
  release();
});

test('an invalid controlled pairing string blocks confirmation', async () => {
  const fake = loopbackBind();
  const key = deviceKey();
  const pairing: ControlledPairing = {
    host: 'https://b.example',
    publicKey: key.publicKey,
    shortCode: '246801',
    expiresAt: Date.now() + 60_000,
    signature: '',
  };
  let confirmed = 0;
  const options = listenerOptions({
    listen: fake.listen,
    shortCode: pairing.shortCode,
    pairing,
    onConfirm: () => { confirmed += 1; },
  });
  const release = await startTailscalePairListener(options);

  try {
    const res = await fetch(
      `http://127.0.0.1:${fake.bound[0].port}/api/pairing/v2/confirm`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shortCode: pairing.shortCode }),
      },
    );
    assert.equal(res.status, 400);
    assert.equal(confirmed, 0);
  } finally {
    release();
  }
});
