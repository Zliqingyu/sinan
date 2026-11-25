import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENT_MJS_SCRIPT } from '../server/agentScript.ts';
import {
  identityChallenge,
  loadOrCreateIdentity,
  signChallenge,
  verifyChallenge,
} from '../server/agentIdentity.ts';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-identity-'));
}

test('loadOrCreateIdentity creates a 64-hex fingerprint and a 600-mode identity file', () => {
  const dir = tempDir();
  const identity = loadOrCreateIdentity(dir);

  assert.match(identity.fingerprint, /^[0-9a-f]{64}$/);
  assert.match(identity.privateKey, /PRIVATE KEY/);
  assert.equal(typeof identity.publicKey, 'string');

  const file = path.join(dir, 'identity.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.privateKey, identity.privateKey);
  assert.equal(saved.fingerprint, identity.fingerprint);
});

test('loadOrCreateIdentity reuses the same identity on a second call', () => {
  const dir = tempDir();
  const first = loadOrCreateIdentity(dir);
  const second = loadOrCreateIdentity(dir);

  assert.deepEqual(second, first);
});

test('verifyChallenge accepts a signature made by signChallenge', () => {
  const identity = loadOrCreateIdentity(tempDir());
  const signature = signChallenge(identity.privateKey, 'challenge-abc');

  assert.match(signature, /^[A-Za-z0-9+/]+={0,2}$/);
  assert.equal(verifyChallenge(identity.publicKey, 'challenge-abc', signature), true);
});

test('verifyChallenge rejects a signature for a tampered challenge', () => {
  const identity = loadOrCreateIdentity(tempDir());
  const signature = signChallenge(identity.privateKey, 'challenge-abc');

  assert.equal(verifyChallenge(identity.publicKey, 'challenge-xyz', signature), false);
});

function captureHandshake(
  scriptPath: string,
  home: string,
  mode: 'pair' | 'hello',
  configDir?: string,
): Promise<Record<string, unknown>> {
  if (mode === 'hello') {
    const dir = path.join(home, '.sinan-agent');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'config.json'),
      JSON.stringify({
        hubs: [{ hub: 'stdio://local', deviceId: 'dev-test', deviceToken: 'sn_dev_test' }],
      }),
    );
  }
  const args = mode === 'pair'
    ? [scriptPath, '--stdio', '--code', 'TEST']
    : [scriptPath, '--stdio'];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      env: {
        ...process.env,
        HOME: home,
        SINAN_HUB: '',
        ...(configDir ? { SINAN_AGENT_CONFIG_DIR: configDir } : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`agent timeout; stderr=${err}`));
    }, 8000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      const line = out.split('\n').find((l) => l.includes(`"type":"${mode}"`));
      if (!line) return;
      clearTimeout(timer);
      try {
        const msg = JSON.parse(line) as Record<string, unknown>;
        child.kill('SIGKILL');
        resolve(msg);
      } catch (e) {
        child.kill('SIGKILL');
        reject(e);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString('utf8'); });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

test('generated agent honors SINAN_AGENT_CONFIG_DIR', async () => {
  const scriptPath = path.join(tempDir(), 'agent.mjs');
  fs.writeFileSync(scriptPath, AGENT_MJS_SCRIPT);
  const home = tempDir();
  const configDir = path.join(tempDir(), 'custom-agent');

  await captureHandshake(scriptPath, home, 'pair', configDir);

  assert.equal(fs.existsSync(path.join(configDir, 'identity.json')), true);
  assert.equal(fs.existsSync(path.join(home, '.sinan-agent', 'identity.json')), false);
});

test('pair and hello handshakes carry a stable identity key and a valid challenge signature', async () => {
  const scriptPath = path.join(tempDir(), 'agent.mjs');
  fs.writeFileSync(scriptPath, AGENT_MJS_SCRIPT);
  const home = tempDir();

  const pair = await captureHandshake(scriptPath, home, 'pair');
  const hello = await captureHandshake(scriptPath, home, 'hello');

  for (const msg of [pair, hello]) {
    const publicKey = String(msg.identityPublicKey || '');
    const fingerprint = String(msg.identityFingerprint || '');
    const signature = String(msg.identitySignature || '');
    assert.match(fingerprint, /^[0-9a-f]{64}$/);
    assert.match(signature, /^[A-Za-z0-9+/]+={0,2}$/);
    assert.equal(
      verifyChallenge(publicKey, identityChallenge('stdio://local'), signature),
      true,
    );
    assert.match(String(msg.agentNodeId || ''), /^m_[0-9a-f]{32}$/);
    assert.equal(JSON.stringify(msg).includes('PRIVATE KEY'), false);
  }
  assert.equal(pair.identityPublicKey, hello.identityPublicKey);
  assert.equal(pair.identityFingerprint, hello.identityFingerprint);
  assert.equal(pair.agentNodeId, hello.agentNodeId);

  const identityFile = path.join(home, '.sinan-agent', 'identity.json');
  assert.equal(fs.statSync(identityFile).mode & 0o777, 0o600);
});
