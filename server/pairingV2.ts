import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { verifyChallenge } from './agentIdentity.ts';

export interface SigningKey {
  privateKey: string;
  publicKey: string;
  fingerprint: string;
}

export interface ControlledPairing {
  host: string;
  publicKey: string;
  shortCode: string;
  expiresAt: number;
  signature: string;
}

const PAIR_PREFIX = 'sinan-pair://v1?';
const HUB_PREFIX = 'sinan-hub://v1?';
const HUB_KEY_FILE = 'hub-signing-key.json';

/** 键排序后的 canonical JSON；签名必须覆盖规范化内容，不能依赖 URL 参数顺序。 */
function canonical(payload: Record<string, unknown>): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(payload).sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
}

function publicKeyFields(key: crypto.KeyObject): { publicKey: string; fingerprint: string } {
  const der = key.export({ format: 'der', type: 'spki' }) as Buffer;
  return {
    publicKey: der.toString('base64'),
    fingerprint: crypto.createHash('sha256').update(der).digest('hex'),
  };
}

export function getOrCreateHubSigningKey(dataDir: string): SigningKey {
  const file = path.join(dataDir, HUB_KEY_FILE);
  try {
    const existing = JSON.parse(fs.readFileSync(file, 'utf8')) as SigningKey;
    if (
      existing &&
      typeof existing.privateKey === 'string' &&
      typeof existing.publicKey === 'string' &&
      typeof existing.fingerprint === 'string'
    ) {
      return existing;
    }
  } catch {
    // 尚未生成或文件损坏，下面重新生成
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const key: SigningKey = {
    privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    ...publicKeyFields(publicKey),
  };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  let fd: number;
  try {
    fd = fs.openSync(file, 'wx', 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      const concurrent = JSON.parse(fs.readFileSync(file, 'utf8')) as SigningKey;
      if (
        concurrent &&
        typeof concurrent.privateKey === 'string' &&
        typeof concurrent.publicKey === 'string' &&
        typeof concurrent.fingerprint === 'string'
      ) {
        return concurrent;
      }
    }
    throw err;
  }
  try {
    fs.writeFileSync(fd, JSON.stringify(key));
  } finally {
    fs.closeSync(fd);
  }
  return key;
}

export function parseControlledPairingString(raw: string): ControlledPairing {
  if (typeof raw !== 'string' || !raw.startsWith(PAIR_PREFIX)) {
    throw new Error('无效的被控端配对串');
  }
  const params = new URLSearchParams(raw.slice(PAIR_PREFIX.length));
  const host = params.get('host') || '';
  const publicKey = params.get('pub') || '';
  const shortCode = params.get('code') || '';
  const exp = params.get('exp') || '';
  const signature = params.get('sig') || '';
  if (!host || !publicKey || !signature || !/^\d+$/.test(exp)) {
    throw new Error('被控端配对串缺少 host、公钥、有效期或签名');
  }
  if (!/^\d{6}$/.test(shortCode)) {
    throw new Error('被控端配对串短码必须是 6 位数字');
  }
  const expiresAt = Number(exp);
  if (!Number.isSafeInteger(expiresAt)) {
    throw new Error('被控端配对串有效期无效');
  }
  return { host, publicKey, shortCode, expiresAt, signature };
}

export function verifyControlledPairing(
  p: ControlledPairing,
  now: number,
): 'ok' | 'expired' | 'bad_signature' {
  const payload = canonical({
    host: p.host,
    publicKey: p.publicKey,
    shortCode: p.shortCode,
    expiresAt: p.expiresAt,
  });
  if (!verifyChallenge(p.publicKey, payload, p.signature)) return 'bad_signature';
  return p.expiresAt <= now ? 'expired' : 'ok';
}

/** 由 B 本地 hub 接口调用：浏览器拿不到 node:crypto，配对串只能在服务端签名。 */
export function buildControlledPairingString(
  host: string,
  publicKey: string,
  shortCode: string,
  expiresAt: number,
  key: SigningKey,
): string {
  const canonicalPayload = canonical({ host, publicKey, shortCode, expiresAt });
  const signature = crypto
    .sign(null, Buffer.from(canonicalPayload), crypto.createPrivateKey(key.privateKey))
    .toString('base64');
  const params = new URLSearchParams({ host, pub: publicKey, code: shortCode, exp: String(expiresAt), sig: signature });
  return `${PAIR_PREFIX}${params}`;
}

export function buildHubInvite(
  hubUrl: string,
  token: string,
  key: SigningKey,
  expiresAt: number,
): string {
  const privateKey = crypto.createPrivateKey(key.privateKey);
  const signature = crypto.sign(
    null,
    Buffer.from(
      canonical({
        hubUrl,
        token,
        publicKey: key.publicKey,
        fingerprint: key.fingerprint,
        expiresAt,
      }),
    ),
    privateKey,
  ).toString('base64');
  const params = new URLSearchParams({
    hub: hubUrl,
    pub: key.publicKey,
    fp: key.fingerprint,
    token,
    exp: String(expiresAt),
    sig: signature,
  });
  return `${HUB_PREFIX}${params}`;
}
