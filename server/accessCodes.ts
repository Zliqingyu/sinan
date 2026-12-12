import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type AccessCode = {
  id: string;
  name: string;
  code: string;
  createdAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  rotatedAt?: string | null;
};

type FileShape = { version: 1; codes: AccessCode[] };

const FILE_NAME = 'access-codes.json';
const MAX_CODES = 50;
const TOUCH_INTERVAL_MS = 60_000;
const CODE_RE = /^sn_[A-Za-z0-9_-]{20,64}$/;

function newCode(): string {
  return `sn_${crypto.randomBytes(24).toString('base64url')}`;
}

function newId(): string {
  return `ac_${crypto.randomBytes(8).toString('hex')}`;
}

function cleanName(raw: unknown): string {
  const name = String(raw ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 60);
  return name || '未命名设备';
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * 每个客户端设备一个长期接入码。文件保存在数据目录（600），
 * 结构与备份一起走；删除或轮换立即生效。
 */
export class AccessCodeStore {
  private readonly dataDir: string;
  private readonly file: string;
  private codes: AccessCode[] = [];
  private loaded = false;
  private lastTouched = new Map<string, number>();

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, FILE_NAME);
  }

  private load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as FileShape;
      if (Array.isArray(parsed?.codes)) {
        this.codes = parsed.codes
          .filter(
            (entry) =>
              entry &&
              typeof entry.id === 'string' &&
              typeof entry.name === 'string' &&
              typeof entry.code === 'string' &&
              CODE_RE.test(entry.code),
          )
          .map((entry) => ({
            id: entry.id,
            name: entry.name.slice(0, 60) || '未命名设备',
            code: entry.code,
            createdAt: entry.createdAt || new Date().toISOString(),
            lastUsedAt: entry.lastUsedAt || null,
            lastUsedIp: entry.lastUsedIp || null,
            rotatedAt: entry.rotatedAt || null,
          }));
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        console.warn('[access-codes] could not read:', err instanceof Error ? err.message : err);
      }
    }
  }

  private persist() {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, codes: this.codes }, null, 2)}\n`, {
      mode: 0o600,
    });
    fs.renameSync(tmp, this.file);
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      // best effort
    }
  }

  list(): AccessCode[] {
    this.load();
    return this.codes.map((entry) => ({ ...entry }));
  }

  count(): number {
    this.load();
    return this.codes.length;
  }

  create(rawName: unknown): AccessCode {
    this.load();
    if (this.codes.length >= MAX_CODES) {
      throw new Error(`最多只能创建 ${MAX_CODES} 个接入码`);
    }
    const entry: AccessCode = {
      id: newId(),
      name: cleanName(rawName),
      code: newCode(),
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      lastUsedIp: null,
      rotatedAt: null,
    };
    this.codes.push(entry);
    this.persist();
    return { ...entry };
  }

  verify(token: string): AccessCode | null {
    this.load();
    if (!token || !CODE_RE.test(token)) return null;
    for (const entry of this.codes) {
      if (safeEqual(entry.code, token)) return { ...entry };
    }
    return null;
  }

  touch(id: string, ip: string) {
    this.load();
    const now = Date.now();
    if (now - (this.lastTouched.get(id) || 0) < TOUCH_INTERVAL_MS) return;
    const entry = this.codes.find((item) => item.id === id);
    if (!entry) return;
    this.lastTouched.set(id, now);
    entry.lastUsedAt = new Date(now).toISOString();
    entry.lastUsedIp = (ip || '').slice(0, 64) || null;
    try {
      this.persist();
    } catch (err) {
      console.warn('[access-codes] could not save:', err instanceof Error ? err.message : err);
    }
  }

  rotate(id: string): AccessCode | null {
    this.load();
    const entry = this.codes.find((item) => item.id === id);
    if (!entry) return null;
    entry.code = newCode();
    entry.rotatedAt = new Date().toISOString();
    entry.lastUsedAt = null;
    entry.lastUsedIp = null;
    this.lastTouched.delete(id);
    this.persist();
    return { ...entry };
  }

  remove(id: string): boolean {
    this.load();
    const index = this.codes.findIndex((item) => item.id === id);
    if (index < 0) return false;
    this.codes.splice(index, 1);
    this.lastTouched.delete(id);
    this.persist();
    return true;
  }
}
