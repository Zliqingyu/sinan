import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClientAccessStore } from '../server/clientAccess.ts';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-client-access-'));
}

const secret = 'sk_' + 'a'.repeat(43);

test('device-generated secret goes through request, approval and revoke', () => {
  const dir = tempDir();
  try {
    const store = new ClientAccessStore(dir);
    const request = store.createRequest({
      deviceId: 'dev_1',
      name: '我的手机',
      secret,
      code: '123456',
      ip: '192.168.1.9',
    });
    assert.match(request.id, /^pr_/);
    assert.equal(request.name, '我的手机');
    assert.equal(store.status(request.id), 'pending');
    assert.equal(store.listPending().length, 1);

    const client = store.approve(request.id);
    assert.ok(client);
    assert.equal(client.name, '我的手机');
    assert.equal(store.status(request.id), 'approved');
    assert.equal(store.listPending().length, 0);
    assert.ok(store.verify(secret));
    assert.equal(store.verify('sk_' + 'b'.repeat(43)), null);

    // Secret is not written to disk in plaintext.
    const raw = fs.readFileSync(path.join(dir, 'client-access.json'), 'utf8');
    assert.equal(raw.includes(secret), false);

    // A reopened store keeps the approved client.
    const reopened = new ClientAccessStore(dir);
    assert.ok(reopened.verify(secret));

    reopened.touch(client.id, '10.0.0.5');
    const listed = reopened.listClients()[0];
    assert.ok(listed.lastUsedAt);
    assert.equal(listed.lastUsedIp, '10.0.0.5');

    assert.equal(reopened.revoke(client.id), true);
    assert.equal(reopened.verify(secret), null);
    assert.equal(reopened.revoke(client.id), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a new request from the same device replaces the old secret on approval', () => {
  const dir = tempDir();
  try {
    const store = new ClientAccessStore(dir);
    const first = store.createRequest({ deviceId: 'dev_1', name: '手机', secret, code: '111111', ip: '' });
    store.approve(first.id);
    const newer = 'sk_' + 'c'.repeat(43);
    const second = store.createRequest({ deviceId: 'dev_1', name: '手机', secret: newer, code: '222222', ip: '' });
    assert.equal(store.verify(secret)?.name, '手机');
    store.approve(second.id);
    assert.equal(store.verify(secret), null);
    assert.ok(store.verify(newer));
    assert.equal(store.listClients().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects malformed requests and keeps the file private', () => {
  const dir = tempDir();
  try {
    const store = new ClientAccessStore(dir);
    assert.throws(
      () => store.createRequest({ deviceId: 'dev_1', name: 'x', secret: 'bad', code: '123456', ip: '' }),
      /密钥/,
    );
    assert.throws(
      () => store.createRequest({ deviceId: 'dev_1', name: 'x', secret, code: '12', ip: '' }),
      /验证码/,
    );
    store.createRequest({ deviceId: 'dev_1', name: 'x', secret, code: '123456', ip: '' });
    const mode = fs.statSync(path.join(dir, 'client-access.json')).mode & 0o777;
    assert.equal(mode, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
