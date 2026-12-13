import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DeviceIdentityStore, normalizeDeviceCode, normalizeVerifyCode } from '../server/deviceIdentity.ts';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-device-identity-'));
}

test('device code is stable, verification code can be refreshed', () => {
  const dir = tempDir();
  try {
    const store = new DeviceIdentityStore(dir);
    const first = store.get();
    assert.match(first.deviceCode, /^\d{9}$/);
    assert.match(first.verifyCode, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.ok(store.verify(first.deviceCode, first.verifyCode));

    const reopened = new DeviceIdentityStore(dir);
    assert.equal(reopened.get().deviceCode, first.deviceCode);
    assert.equal(reopened.get().verifyCode, first.verifyCode);

    const refreshed = store.refresh();
    assert.equal(refreshed.deviceCode, first.deviceCode);
    assert.notEqual(refreshed.verifyCode, first.verifyCode);
    assert.equal(store.verify(first.deviceCode, first.verifyCode), false);
    assert.ok(store.verify(refreshed.deviceCode, refreshed.verifyCode));

    const mode = fs.statSync(path.join(dir, 'device-identity.json')).mode & 0o777;
    assert.equal(mode, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('codes normalize spaces, dashes and lowercase', () => {
  assert.equal(normalizeDeviceCode('123 456-789'), '123456789');
  assert.equal(normalizeDeviceCode('1234567890'), '123456789');
  assert.equal(normalizeVerifyCode('ab c-12'), 'ABC12');
  assert.equal(normalizeVerifyCode('abc123'), 'ABC123');

  const dir = tempDir();
  try {
    const store = new DeviceIdentityStore(dir);
    const identity = store.get();
    const displayCode = `${identity.deviceCode.slice(0, 3)} ${identity.deviceCode.slice(3, 6)} ${identity.deviceCode.slice(6)}`;
    assert.ok(store.verify(displayCode, identity.verifyCode.toLowerCase()));
    assert.equal(store.verify('000000000', identity.verifyCode), false);
    assert.equal(store.verify(identity.deviceCode, 'AAAAAA'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
