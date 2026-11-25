import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  readPairingPassword,
  setPairingPassword,
  verifyPairingPassword,
} from '../server/pairingPassword.ts';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-pairing-password-'));
}

function expectedHash(password: string, salt: string): string {
  return crypto
    .scryptSync(password, Buffer.from(salt, 'hex'), 32, { N: 16384, r: 8, p: 1 })
    .toString('hex');
}

test('setPairingPassword writes only salt + scrypt hash to a 600-mode pairing.json', () => {
  const dir = path.join(tempDir(), 'nested', 'agent');
  const stored = setPairingPassword(dir, 'correct-horse');

  assert.match(stored.salt, /^[0-9a-f]{32}$/); // 16 random bytes in hex
  assert.match(stored.hash, /^[0-9a-f]{64}$/); // 32-byte scrypt output in hex
  assert.equal(stored.hash, expectedHash('correct-horse', stored.salt));

  const file = path.join(dir, 'pairing.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes('correct-horse'), false); // plaintext never hits disk
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ['hash', 'salt']);
  assert.deepEqual(JSON.parse(raw), stored);
});

test('each set uses a fresh salt and readPairingPassword round-trips the stored record', () => {
  const dir = tempDir();
  assert.equal(readPairingPassword(dir), null);

  const first = setPairingPassword(dir, 'same-password');
  const second = setPairingPassword(dir, 'same-password');
  assert.notEqual(first.salt, second.salt);
  assert.notEqual(first.hash, second.hash);

  assert.deepEqual(readPairingPassword(dir), second);
  assert.notDeepEqual(readPairingPassword(dir), first);
});

test('verifyPairingPassword accepts the correct password and rejects wrong input', () => {
  const { salt, hash } = setPairingPassword(tempDir(), 's3cret!');

  assert.equal(verifyPairingPassword(hash, salt, 's3cret!'), true);
  assert.equal(verifyPairingPassword(hash, salt, 's3cret'), false);
  assert.equal(verifyPairingPassword(hash, salt, 'wrong-password'), false);
  assert.equal(verifyPairingPassword(hash, salt, ''), false);
});

test('verifyPairingPassword rejects a malformed stored hash without throwing', () => {
  const { salt } = setPairingPassword(tempDir(), 's3cret!');
  assert.equal(verifyPairingPassword('not-a-hash', salt, 's3cret!'), false);
  assert.equal(verifyPairingPassword('aa'.repeat(32), 'zz', 's3cret!'), false);
});

test('setPairingPassword rejects passwords outside 4-32 characters', () => {
  const dir = tempDir();
  assert.throws(() => setPairingPassword(dir, 'abc'));
  assert.throws(() => setPairingPassword(dir, 'a'.repeat(33)));
  assert.equal(readPairingPassword(dir), null);

  assert.equal(setPairingPassword(dir, 'abcd').salt.length, 32);
  assert.equal(setPairingPassword(dir, 'a'.repeat(32)).hash.length, 64);
});

test('setting an empty password clears the stored password file', () => {
  const dir = tempDir();
  setPairingPassword(dir, 's3cret!');
  assert.notEqual(readPairingPassword(dir), null);

  setPairingPassword(dir, '');
  assert.equal(fs.existsSync(path.join(dir, 'pairing.json')), false);
  assert.equal(readPairingPassword(dir), null);
});
