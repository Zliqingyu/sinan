import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-pair-'));
const { issuePairingCode, redeemPairingCode } = await import('../server/db.ts');

test('默认配对码一次性、24 小时', () => {
  const a = issuePairingCode('http://hub');
  assert.equal(redeemPairingCode(a.code), true);
  assert.equal(redeemPairingCode(a.code), false, '第二次必须失败');
  assert.ok((a.expiresAt || 0) - Date.now() > 23 * 3600_000, '默认有效期约 24 小时');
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
