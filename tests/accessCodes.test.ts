import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccessCodeStore } from '../server/accessCodes.ts';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-access-codes-'));
}

test('access codes are created, verified, persisted and revoked', () => {
  const dir = tempDir();
  try {
    const store = new AccessCodeStore(dir);
    assert.equal(store.list().length, 0);

    const created = store.create('  我的手机  ');
    assert.equal(created.name, '我的手机');
    assert.match(created.code, /^sn_[A-Za-z0-9_-]{20,64}$/);
    assert.ok(store.verify(created.code));
    assert.equal(store.verify('sn_not-a-real-code'), null);

    // A new store instance must read the same code from disk.
    const reopened = new AccessCodeStore(dir);
    assert.equal(reopened.list()[0]?.code, created.code);
    assert.ok(reopened.verify(created.code));

    const rotated = reopened.rotate(created.id);
    assert.ok(rotated);
    assert.notEqual(rotated.code, created.code);
    assert.equal(reopened.verify(created.code), null);
    assert.ok(reopened.verify(rotated.code));

    reopened.touch(created.id, '192.168.1.9');
    const listed = reopened.list()[0];
    assert.ok(listed.lastUsedAt);
    assert.equal(listed.lastUsedIp, '192.168.1.9');

    assert.equal(reopened.remove(created.id), true);
    assert.equal(reopened.verify(rotated.code), null);
    assert.equal(reopened.remove(created.id), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('access code file is private and names are sanitized', () => {
  const dir = tempDir();
  try {
    const store = new AccessCodeStore(dir);
    const created = store.create('a\u0000b\nc');
    assert.equal(created.name, 'a b c');
    const mode = fs.statSync(path.join(dir, 'access-codes.json')).mode & 0o777;
    assert.equal(mode, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('access codes are capped', () => {
  const dir = tempDir();
  try {
    const store = new AccessCodeStore(dir);
    for (let i = 0; i < 50; i += 1) store.create(`device-${i}`);
    assert.throws(() => store.create('one-too-many'), /最多/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
