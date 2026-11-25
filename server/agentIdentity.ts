// 被控端稳定身份：Ed25519 私钥只留在被控端，hub 只拿到公钥与指纹。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface DeviceIdentity {
  privateKey: string;
  publicKey: string;
  fingerprint: string;
}

const IDENTITY_FILE = 'identity.json';

// 握手签名覆盖 hub 地址，避免同一身份的签名被搬到另一个 hub 重放。
export function identityChallenge(hub: string): string {
  return 'sinan-agent-identity-v1|' + hub;
}

export function loadOrCreateIdentity(configDir: string): DeviceIdentity {
  const file = path.join(configDir, IDENTITY_FILE);
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<DeviceIdentity>;
    if (
      saved &&
      typeof saved.privateKey === 'string' &&
      typeof saved.publicKey === 'string' &&
      typeof saved.fingerprint === 'string'
    ) {
      return {
        privateKey: saved.privateKey,
        publicKey: saved.publicKey,
        fingerprint: saved.fingerprint,
      };
    }
  } catch {}

  const keys = crypto.generateKeyPairSync('ed25519');
  const der = keys.publicKey.export({ type: 'spki', format: 'der' });
  const identity: DeviceIdentity = {
    privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: der.toString('base64'),
    fingerprint: crypto.createHash('sha256').update(der).digest('hex'),
  };

  try {
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(identity, null, 2), { mode: 0o600, flag: 'wx' });
    fs.chmodSync(file, 0o600);
    return identity;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      // 并发启动时采用已发布的那份身份，保证上报的公钥与磁盘一致。
      const published = JSON.parse(fs.readFileSync(file, 'utf8')) as DeviceIdentity;
      return {
        privateKey: published.privateKey,
        publicKey: published.publicKey,
        fingerprint: published.fingerprint,
      };
    }
    throw err;
  }
}

export function signChallenge(privateKey: string, challenge: string): string {
  const key = crypto.createPrivateKey(privateKey);
  return crypto.sign(null, Buffer.from(challenge, 'utf8'), key).toString('base64');
}

export function verifyChallenge(publicKey: string, challenge: string, signature: string): boolean {
  try {
    const key = crypto.createPublicKey({
      key: Buffer.from(publicKey, 'base64'),
      format: 'der',
      type: 'spki',
    });
    return crypto.verify(
      null,
      Buffer.from(challenge, 'utf8'),
      key,
      Buffer.from(signature, 'base64'),
    );
  } catch {
    return false;
  }
}
