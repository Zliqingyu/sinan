import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base32Decode, totpCode } from '../server/totp.ts';

test('base32Decode handles padding-free secrets', () => {
  assert.equal(base32Decode('JBSWY3DPEHPK3PXP').toString('hex'), '48656c6c6f21deadbeef');
});

test('totpCode matches RFC 6238 SHA-1 vector', () => {
  // "12345678901234567890" as Base32, 8 digits
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totpCode(secret, 59_000, 30, 8), '94287082');
  assert.equal(totpCode(secret, 1111111109_000, 30, 8), '07081804');
});
