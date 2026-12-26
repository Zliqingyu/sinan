import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-pairing-test-'));
const db = await import('../server/db.ts');
const { createPairingCode, verifyPairingCode, getBootstrapState, ensurePairingCode } = db;

test('single pairing code is reused and ignores case/whitespace', () => {
  const a = ensurePairingCode();
  assert.match(a.code, /^SN-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(verifyPairingCode(a.code), true);
  assert.equal(verifyPairingCode(` ${a.code.toLowerCase()} `), true);
  assert.equal(verifyPairingCode('SN-WRONG-CODE'), false);
  assert.equal(ensurePairingCode().code, a.code);
  assert.equal(getBootstrapState().pairing.code, a.code);
});

test('creating a new pairing code invalidates the old one', () => {
  const old = ensurePairingCode();
  const next = createPairingCode();
  assert.notEqual(next.code, old.code);
  assert.equal(verifyPairingCode(old.code), false);
  assert.equal(verifyPairingCode(next.code), true);
  assert.equal(getBootstrapState().pairing.code, next.code);
});
