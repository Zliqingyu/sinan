import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const root = path.resolve(import.meta.dirname, '..');

interface TestHub {
  base: string;
  wsBase: string;
  dataDir: string;
  configDir: string;
  headers: Record<string, string>;
  stop: () => Promise<void>;
}

async function spawnHub(): Promise<TestHub> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-manual-pair-data-'));
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-manual-pair-agent-'));
  const port = await new Promise<number>((resolve) => {
    const probe = http.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const p = (probe.address() as { port: number }).port;
      probe.close(() => resolve(p));
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(root, 'server.ts')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      SINAN_DATA_DIR: dataDir,
      SINAN_AGENT_CONFIG_DIR: configDir,
      SINAN_DIST_DIR: path.join(root, 'dist'),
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
    wsBase: `ws://127.0.0.1:${port}`,
    dataDir,
    configDir,
    headers: { Authorization: `Bearer ${auth.token || ''}`, 'Content-Type': 'application/json' },
    stop: async () => {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(configDir, { recursive: true, force: true });
    },
  };
}

async function postJson(hub: TestHub, route: string, body: unknown) {
  const res = await fetch(`${hub.base}${route}`, {
    method: 'POST',
    headers: hub.headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function createPairing(b: TestHub) {
  const res = await postJson(b, '/api/pairing/v2/create', {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as {
    pairing: string;
    host: string;
    fingerprint: string;
    shortCode: string;
    expiresAt: number;
  };
}

async function acceptPairing(a: TestHub, pairing: string, shortCode: string) {
  return postJson(a, '/api/pairing/v2/accept', { pairing, shortCode });
}

function inviteFields(invite: string) {
  const url = new URL(invite);
  return {
    hub: url.searchParams.get('hub') || '',
    publicKey: url.searchParams.get('pub') || '',
    fingerprint: url.searchParams.get('fp') || '',
    token: url.searchParams.get('token') || '',
    expiresAt: Number(url.searchParams.get('exp')),
    signature: url.searchParams.get('sig') || '',
  };
}

function canonical(payload: Record<string, unknown>): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(payload).sort(([a], [b]) => a.localeCompare(b))),
  );
}

function wsPair(wsBase: string, token: string): Promise<{ kind: string; message: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws/agent`);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('pair handshake timeout'));
    }, 5000);
    ws.once('open', () => {
      ws.send(JSON.stringify({
        type: 'pair',
        code: token,
        hostname: 'manual-pair-test',
        os: 'linux',
        arch: 'x64',
        user: 'tester',
      }));
    });
    ws.once('message', (raw) => {
      clearTimeout(timer);
      const msg = JSON.parse(String(raw)) as { type?: string; message?: string };
      ws.close();
      resolve({ kind: msg.type || '', message: msg.message || '' });
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

test('B creates a pairing string that A accepts into a verifiable signed invite', async () => {
  const a = await spawnHub();
  const b = await spawnHub();
  try {
    const created = await createPairing(b);
    assert.match(created.shortCode, /^\d{6}$/);
    assert.match(created.fingerprint, /^[0-9a-f]{64}$/);
    const accepted = await acceptPairing(a, created.pairing, created.shortCode);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    const invite = String(accepted.body.invite || '');
    assert.match(invite, /^sinan-hub:\/\/v1\?/);
    const fields = inviteFields(invite);
    assert.equal(fields.fingerprint, accepted.body.hubFingerprint);
    assert.match(fields.token, /^[A-Z0-9-]{4,32}$/);
    assert.ok(fields.expiresAt > Date.now());

    const pub = crypto.createPublicKey({
      key: Buffer.from(fields.publicKey, 'base64'),
      format: 'der',
      type: 'spki',
    });
    const payload = canonical({
      hubUrl: fields.hub,
      token: fields.token,
      publicKey: fields.publicKey,
      fingerprint: fields.fingerprint,
      expiresAt: fields.expiresAt,
    });
    assert.equal(
      crypto.verify(null, Buffer.from(payload), pub, Buffer.from(fields.signature, 'base64')),
      true,
    );
  } finally {
    await a.stop();
    await b.stop();
  }
});

test('A rejects a mismatched short code with 400', async () => {
  const a = await spawnHub();
  const b = await spawnHub();
  try {
    const created = await createPairing(b);
    const wrong = created.shortCode === '000000' ? '111111' : '000000';
    const res = await acceptPairing(a, created.pairing, wrong);
    assert.equal(res.status, 400);
    assert.match(String(res.body.error), /短码/);
  } finally {
    await a.stop();
    await b.stop();
  }
});

test('A rejects an expired pairing string with 400', async () => {
  const a = await spawnHub();
  try {
    const keys = crypto.generateKeyPairSync('ed25519');
    const der = keys.publicKey.export({ format: 'der', type: 'spki' });
    const publicKey = der.toString('base64');
    const expired = Date.now() - 1000;
    const payload = canonical({
      host: 'https://b.example',
      publicKey,
      shortCode: '123456',
      expiresAt: expired,
    });
    const params = new URLSearchParams({
      host: 'https://b.example',
      pub: publicKey,
      code: '123456',
      exp: String(expired),
      sig: crypto.sign(null, Buffer.from(payload), keys.privateKey).toString('base64'),
    });
    const res = await acceptPairing(a, `sinan-pair://v1?${params}`, '123456');
    assert.equal(res.status, 400);
    assert.match(String(res.body.error), /过期|expired/);
  } finally {
    await a.stop();
  }
});

test('the invite token is consumed by the first agent handshake', async () => {
  const a = await spawnHub();
  const b = await spawnHub();
  try {
    const created = await createPairing(b);
    const accepted = await acceptPairing(a, created.pairing, created.shortCode);
    assert.equal(accepted.status, 200);
    const token = inviteFields(String(accepted.body.invite)).token;

    const first = await wsPair(a.wsBase, token);
    assert.equal(first.kind, 'paired', JSON.stringify(first));
    const second = await wsPair(a.wsBase, token);
    assert.equal(second.kind, 'error', JSON.stringify(second));
    assert.match(second.message, /pairing code/i);
  } finally {
    await a.stop();
    await b.stop();
  }
});

test('B saves the invite only after the displayed hub fingerprint is confirmed', async () => {
  const a = await spawnHub();
  const b = await spawnHub();
  try {
    const created = await createPairing(b);
    const accepted = await acceptPairing(a, created.pairing, created.shortCode);
    const invite = String(accepted.body.invite);

    const wrong = await postJson(b, '/api/pairing/v2/invite', {
      invite,
      fingerprint: '0'.repeat(64),
    });
    assert.equal(wrong.status, 400);

    const saved = await postJson(b, '/api/pairing/v2/invite', {
      invite,
      fingerprint: accepted.body.hubFingerprint,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const cfg = JSON.parse(fs.readFileSync(path.join(b.configDir, 'config.json'), 'utf8')) as {
      hubs: Array<{ hub: string; pairCode: string }>;
    };
    assert.equal(cfg.hubs.length, 1);
    assert.match(cfg.hubs[0].hub, /\/ws\/agent$/);
    assert.equal(cfg.hubs[0].pairCode, inviteFields(invite).token);
  } finally {
    await a.stop();
    await b.stop();
  }
});
