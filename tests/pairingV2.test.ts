import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  buildControlledPairingString,
  buildHubInvite,
  getOrCreateHubSigningKey,
  parseControlledPairingString,
  verifyControlledPairing,
} from '../server/pairingV2.ts';

function newDeviceKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    privateKey,
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  };
}

function canonical(payload: Record<string, unknown>): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(payload).sort(([a], [b]) => a.localeCompare(b))),
  );
}

function signPayload(
  privateKey: ReturnType<typeof crypto.createPrivateKey>,
  payload: Record<string, unknown>,
): string {
  return crypto.sign(null, Buffer.from(canonical(payload)), privateKey).toString('base64');
}

function makePairingString(
  host: string,
  key: ReturnType<typeof newDeviceKey>,
  shortCode: string,
  expiresAt: number,
): string {
  const params = new URLSearchParams({
    host,
    pub: key.publicKey,
    code: shortCode,
    exp: String(expiresAt),
  });
  params.set(
    'sig',
    signPayload(key.privateKey, {
      host,
      publicKey: key.publicKey,
      shortCode,
      expiresAt,
    }),
  );
  return `sinan-pair://v1?${params}`;
}

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('合法配对串解析出四个字段且验签通过', () => {
  const key = newDeviceKey();
  const expiresAt = Date.now() + 10 * 60_000;
  const raw = makePairingString('https://b.example:8420', key, '123456', expiresAt);

  const p = parseControlledPairingString(raw);
  assert.equal(p.host, 'https://b.example:8420');
  assert.equal(p.publicKey, key.publicKey);
  assert.equal(p.shortCode, '123456');
  assert.equal(p.expiresAt, expiresAt);
  assert.ok(p.signature);
  assert.equal(verifyControlledPairing(p, expiresAt - 1), 'ok');
});

test('过期配对串返回 expired', () => {
  const key = newDeviceKey();
  const now = Date.now();
  const raw = makePairingString('http://192.0.2.10:8420', key, '654321', now - 1000);

  assert.equal(verifyControlledPairing(parseControlledPairingString(raw), now), 'expired');
});

test('公钥改一个字符返回 bad_signature', () => {
  const key = newDeviceKey();
  const now = Date.now();
  const raw = makePairingString('http://b.local:8420', key, '112233', now + 60_000);
  const p = parseControlledPairingString(raw);
  const index = 10;
  const flipped = p.publicKey[index] === 'A' ? 'B' : 'A';
  const tampered = {
    ...p,
    publicKey: p.publicKey.slice(0, index) + flipped + p.publicKey.slice(index + 1),
  };

  assert.notEqual(tampered.publicKey, p.publicKey);
  assert.equal(verifyControlledPairing(tampered, now), 'bad_signature');
});

test('短码不是 6 位数字直接拒绝', () => {
  const key = newDeviceKey();
  const expiresAt = Date.now() + 60_000;
  const short = makePairingString('http://b.local', key, '12345', expiresAt);
  const letters = makePairingString('http://b.local', key, 'abcdef', expiresAt);
  const long = makePairingString('http://b.local', key, '1234567', expiresAt);

  assert.throws(() => parseControlledPairingString(short), /6 位/);
  assert.throws(() => parseControlledPairingString(letters), /6 位/);
  assert.throws(() => parseControlledPairingString(long), /6 位/);
});

test('buildControlledPairingString produces a parseable, verifiable pairing string', () => {
  const keys = crypto.generateKeyPairSync('ed25519');
  const privateKey = keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const der = keys.publicKey.export({ format: 'der', type: 'spki' });
  const signingKey = {
    privateKey,
    publicKey: der.toString('base64'),
    fingerprint: crypto.createHash('sha256').update(der).digest('hex'),
  };
  const expiresAt = Date.now() + 10 * 60_000;
  const raw = buildControlledPairingString(
    'https://b.example:8420',
    signingKey.publicKey,
    '654321',
    expiresAt,
    signingKey,
  );

  const parsed = parseControlledPairingString(raw);
  assert.equal(parsed.host, 'https://b.example:8420');
  assert.equal(parsed.publicKey, signingKey.publicKey);
  assert.equal(parsed.shortCode, '654321');
  assert.equal(parsed.expiresAt, expiresAt);
  assert.equal(verifyControlledPairing(parsed, expiresAt - 1), 'ok');
  assert.equal(signingKey.fingerprint.length, 64);
});

test('hub 签名密钥持久化、复用且文件权限为 600', () => {
  const dir = tempDir('sinan-pairing-v2-key-');
  try {
    const first = getOrCreateHubSigningKey(dir);
    assert.match(first.fingerprint, /^[0-9a-f]{64}$/);
    const file = path.join(dir, 'hub-signing-key.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);

    const second = getOrCreateHubSigningKey(dir);
    assert.equal(second.privateKey, first.privateKey);
    assert.equal(second.publicKey, first.publicKey);
    assert.equal(second.fingerprint, first.fingerprint);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hub 邀请串带公钥指纹且签名可被 A 的公钥验证', () => {
  const dir = tempDir('sinan-pairing-v2-invite-');
  try {
    const key = getOrCreateHubSigningKey(dir);
    const hubUrl = 'https://hub.example:8420';
    const token = 'one-time-token';
    const expiresAt = Date.now() + 60_000;
    const invite = buildHubInvite(hubUrl, token, key, expiresAt);

    const url = new URL(invite);
    assert.equal(url.protocol, 'sinan-hub:');
    assert.equal(url.hostname, 'v1');
    assert.equal(url.searchParams.get('hub'), hubUrl);
    assert.equal(url.searchParams.get('pub'), key.publicKey);
    assert.equal(url.searchParams.get('fp'), key.fingerprint);
    assert.equal(url.searchParams.get('token'), token);
    assert.equal(url.searchParams.get('exp'), String(expiresAt));

    const publicKey = crypto.createPublicKey({
      key: Buffer.from(key.publicKey, 'base64'),
      format: 'der',
      type: 'spki',
    });
    const payload = canonical({
      hubUrl,
      token,
      publicKey: key.publicKey,
      fingerprint: key.fingerprint,
      expiresAt,
    });
    const sig = url.searchParams.get('sig')!;
    assert.equal(crypto.verify(null, Buffer.from(payload), publicKey, Buffer.from(sig, 'base64')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
