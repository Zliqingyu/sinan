// Hub 侧验证被控端上报的稳定身份：签名必须绑定本次连接的 hub 地址，指纹必须与公钥一致。
import { createHash } from 'node:crypto';
import { identityChallenge, verifyChallenge } from './agentIdentity.ts';

interface IdentityFields {
  identityPublicKey?: unknown;
  identityFingerprint?: unknown;
  identitySignature?: unknown;
}

/** 验证成功返回公钥指纹；任何不匹配返回 null，调用方按旧 agent 处理。 */
export function resolveAgentIdentityFields(fields: IdentityFields, host: string): string | null {
  const publicKey = String(fields.identityPublicKey || '');
  const fingerprint = String(fields.identityFingerprint || '');
  const signature = String(fields.identitySignature || '');
  if (!publicKey || !/^[0-9a-f]{64}$/.test(fingerprint) || !signature) return null;

  const der = Buffer.from(publicKey, 'base64');
  if (!der.length || createHash('sha256').update(der).digest('hex') !== fingerprint) return null;

  const hosts = host ? [host] : [];
  for (const candidate of hosts) {
    for (const scheme of ['http://', 'https://']) {
      if (verifyChallenge(publicKey, identityChallenge(scheme + candidate), signature)) return fingerprint;
    }
  }
  return null;
}
