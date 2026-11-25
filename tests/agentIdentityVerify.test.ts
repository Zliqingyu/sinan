import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { resolveAgentIdentityFields } from '../server/agentIdentityVerify.ts';

function identity(host: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const der = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const fingerprint = createHash('sha256').update(der).digest('hex');
  const signature = sign(null, Buffer.from(`sinan-agent-identity-v1|http://${host}`, 'utf8'), privateKey).toString('base64');
  return {
    publicKey: der.toString('base64'),
    fingerprint,
    signature,
    privateKey,
  };
}

test('valid agent identity signature binds the fingerprint', () => {
  const id = identity('hub.example:3000');
  assert.equal(
    resolveAgentIdentityFields(
      { identityPublicKey: id.publicKey, identityFingerprint: id.fingerprint, identitySignature: id.signature },
      'hub.example:3000',
    ),
    id.fingerprint,
  );
});

test('signature from a different hub is rejected', () => {
  const id = identity('other.example:3000');
  assert.equal(
    resolveAgentIdentityFields(
      { identityPublicKey: id.publicKey, identityFingerprint: id.fingerprint, identitySignature: id.signature },
      'hub.example:3000',
    ),
    null,
  );
});

test('fingerprint that does not match the public key is rejected', () => {
  const id = identity('hub.example:3000');
  assert.equal(
    resolveAgentIdentityFields(
      { identityPublicKey: id.publicKey, identityFingerprint: '0'.repeat(64), identitySignature: id.signature },
      'hub.example:3000',
    ),
    null,
  );
});
