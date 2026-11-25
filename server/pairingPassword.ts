// 被控端配对口令：只落盘随机 salt + scrypt 哈希，明文不写文件。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface PairingPasswordRecord {
  salt: string;
  hash: string;
}

const PAIRING_FILE = 'pairing.json';
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const SCRYPT_OPTIONS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 };

function pairingFile(configDir: string): string {
  return path.join(configDir, PAIRING_FILE);
}

function derive(input: string, salt: string): Buffer {
  return crypto.scryptSync(input, Buffer.from(salt, 'hex'), KEY_BYTES, SCRYPT_OPTIONS);
}

/** 设置/轮换口令；传空串表示清空（删除文件，不影响已签发 token）。 */
export function setPairingPassword(configDir: string, password: string): PairingPasswordRecord {
  if (password === '') {
    fs.rmSync(pairingFile(configDir), { force: true });
    return { salt: '', hash: '' };
  }
  if (password.length < 4 || password.length > 32) {
    throw new Error('Pairing password must be 4-32 characters');
  }

  const salt = crypto.randomBytes(SALT_BYTES).toString('hex');
  const hash = derive(password, salt).toString('hex');
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const file = pairingFile(configDir);
  fs.writeFileSync(file, JSON.stringify({ salt, hash }), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return { salt, hash };
}

/** 读取当前 salt/hash；未设置或记录损坏时返回 null。 */
export function readPairingPassword(configDir: string): PairingPasswordRecord | null {
  try {
    const saved = JSON.parse(fs.readFileSync(pairingFile(configDir), 'utf8')) as Partial<PairingPasswordRecord>;
    if (saved && typeof saved.salt === 'string' && typeof saved.hash === 'string') {
      return { salt: saved.salt, hash: saved.hash };
    }
  } catch {}
  return null;
}

/** 用请求里的 salt 重算哈希并恒定时间比对；任何格式错误都当验证失败。 */
export function verifyPairingPassword(hash: string, salt: string, input: string): boolean {
  if (input.length < 4 || input.length > 32) return false;
  try {
    const expected = Buffer.from(hash, 'hex');
    if (expected.length !== KEY_BYTES) return false;
    const actual = derive(input, salt);
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
