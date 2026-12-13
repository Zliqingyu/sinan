import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type DeviceIdentity = {
  deviceCode: string;
  verifyCode: string;
  createdAt: string;
  rotatedAt: string;
};

type FileShape = { version: 1 } & DeviceIdentity;

const FILE_NAME = 'device-identity.json';
// 与向日葵/ToDesk 一致：识别码稳定，验证码可刷新。去掉 0/O/1/I 等易混字符。
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const VERIFY_RE = /^[A-HJ-NP-Z2-9]{6}$/;

function newDeviceCode(): string {
  return String(crypto.randomInt(100_000_000, 1_000_000_000));
}

function newVerifyCode(): string {
  let out = '';
  for (let i = 0; i < 6; i += 1) out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  return out;
}

export function normalizeDeviceCode(raw: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 9);
}

export function normalizeVerifyCode(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

function formatDeviceCode(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3, 6)} ${code.slice(6, 9)}`;
}

export function displayDeviceIdentity(identity: DeviceIdentity) {
  return {
    ...identity,
    deviceCodeDisplay: formatDeviceCode(identity.deviceCode),
  };
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/** 生成并保存本机的识别码和验证码；识别码永久不变，验证码可随时刷新。 */
export class DeviceIdentityStore {
  private readonly dataDir: string;
  private readonly file: string;
  private identity: DeviceIdentity | null = null;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, FILE_NAME);
  }

  private persist(identity: DeviceIdentity) {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    const body: FileShape = { version: 1, ...identity };
    fs.writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      // best effort
    }
  }

  private load(): DeviceIdentity {
    if (this.identity) return this.identity;
    const now = new Date().toISOString();
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as FileShape;
      if (
        parsed &&
        typeof parsed.deviceCode === 'string' &&
        /^\d{9}$/.test(parsed.deviceCode) &&
        typeof parsed.verifyCode === 'string' &&
        VERIFY_RE.test(parsed.verifyCode)
      ) {
        this.identity = {
          deviceCode: parsed.deviceCode,
          verifyCode: parsed.verifyCode,
          createdAt: parsed.createdAt || now,
          rotatedAt: parsed.rotatedAt || now,
        };
        return this.identity;
      }
      console.warn('[device-identity] invalid file, regenerating');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        console.warn('[device-identity] could not read:', err instanceof Error ? err.message : err);
      }
    }
    const identity: DeviceIdentity = {
      deviceCode: newDeviceCode(),
      verifyCode: newVerifyCode(),
      createdAt: now,
      rotatedAt: now,
    };
    this.identity = identity;
    this.persist(identity);
    return identity;
  }

  get(): DeviceIdentity {
    return { ...this.load() };
  }

  refresh(): DeviceIdentity {
    const current = this.load();
    const next: DeviceIdentity = {
      ...current,
      verifyCode: newVerifyCode(),
      rotatedAt: new Date().toISOString(),
    };
    this.identity = next;
    this.persist(next);
    return { ...next };
  }

  verify(rawDeviceCode: string, rawVerifyCode: string): boolean {
    const current = this.load();
    const deviceCode = normalizeDeviceCode(rawDeviceCode);
    const verifyCode = normalizeVerifyCode(rawVerifyCode);
    if (!/^\d{9}$/.test(deviceCode) || !VERIFY_RE.test(verifyCode)) return false;
    // 同时比较两个字段，避免通过响应时间区分哪一项错误。
    const deviceOk = sameText(deviceCode, current.deviceCode);
    const verifyOk = sameText(verifyCode, current.verifyCode);
    return deviceOk && verifyOk;
  }
}
