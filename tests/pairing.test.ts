import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-pairing-test-'));
const db = await import('../server/db.ts');
const { issuePairingCode, redeemPairingCode } = db;

test('默认配对码长期有效、可重复使用', () => {
  const a = issuePairingCode('http://hub');
  assert.equal(redeemPairingCode(a.code), true);
  assert.equal(redeemPairingCode(a.code), true, '长期码可以重复使用');
  assert.ok((a.expiresAt || 0) - Date.now() > 364 * 24 * 3600_000, '默认有效期约一年');
});

test('长期码 7 天内可多次使用', () => {
  const b = issuePairingCode('http://hub', { ttlDays: 7, reusable: true });
  assert.ok((b.expiresAt || 0) - Date.now() > 6 * 24 * 3600_000, '7 天有效期');
  assert.equal(redeemPairingCode(b.code), true);
  assert.equal(redeemPairingCode(b.code), true, '可以重复使用');
  assert.equal(redeemPairingCode(b.code), true);
});

test('重新生成会作废旧码', () => {
  const c = issuePairingCode('http://hub', { ttlDays: 7, reusable: true });
  assert.equal(redeemPairingCode(c.code), true);
  issuePairingCode('http://hub');
  assert.equal(redeemPairingCode(c.code), false, '旧码立即失效');
});

test('内部安装码不会顶掉界面上显示的配对码', () => {
  const shown = issuePairingCode('http://192.0.2.10:8420', { ttlDays: 7 });
  const internal = issuePairingCode('http://127.0.0.1:8420', {
    ttlMinutes: 120,
    reusable: false,
    replace: false,
  });

  assert.notEqual(internal.code, shown.code);
  assert.equal(db.getBootstrapState('http://192.0.2.10:8420').pairing.code, shown.code);
  assert.equal(redeemPairingCode(internal.code), true);
});

test('长期码可以永久有效', () => {
  const c = issuePairingCode('http://hub', { permanent: true, reusable: true });
  assert.equal(c.expiresAt, 0);
  assert.match(c.ttl, /永久/);
  assert.equal(redeemPairingCode(c.code), true);
  assert.equal(redeemPairingCode(c.code), true);
  const row = db.getBootstrapState('http://hub').pairing;
  assert.equal(row.code, c.code);
});
