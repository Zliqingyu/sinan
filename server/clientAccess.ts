import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type PendingClientRequest = {
  id: string;
  deviceId: string;
  name: string;
  secretHash: string;
  code: string;
  ip: string;
  createdAt: string;
  expiresAt: string;
};

export type ApprovedClient = {
  id: string;
  requestId: string;
  deviceId: string;
  name: string;
  secretHash: string;
  createdAt: string;
  approvedAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
};

type FileShape = {
  version: 1;
  pending: PendingClientRequest[];
  clients: ApprovedClient[];
};

const FILE_NAME = 'client-access.json';
const PENDING_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING = 20;
const TOUCH_INTERVAL_MS = 60_000;
const SECRET_RE = /^sk_[A-Za-z0-9_-]{30,64}$/;
const CODE_RE = /^\d{6}$/;
const HASH_RE = /^[a-f0-9]{64}$/;

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

function cleanName(raw: unknown): string {
  const name = String(raw ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 60);
  return name || '未命名设备';
}

function safeEqualHex(a: string, b: string): boolean {
  if (!HASH_RE.test(a) || !HASH_RE.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function publicPending(entry: PendingClientRequest) {
  return {
    id: entry.id,
    deviceId: entry.deviceId,
    name: entry.name,
    code: entry.code,
    ip: entry.ip,
    createdAt: entry.createdAt,
    expiresAt: entry.expiresAt,
  };
}

function publicClient(entry: ApprovedClient) {
  return {
    id: entry.id,
    deviceId: entry.deviceId,
    name: entry.name,
    createdAt: entry.createdAt,
    approvedAt: entry.approvedAt,
    lastUsedAt: entry.lastUsedAt,
    lastUsedIp: entry.lastUsedIp,
  };
}

/**
 * 设备自己生成密钥并提交接入申请，hub 只保存密钥的 SHA-256 和待批准请求。
 * 批准后设备用本地密钥作为 Bearer；hub 端永远拿不到明文密钥。
 */
export class ClientAccessStore {
  private readonly dataDir: string;
  private readonly file: string;
  private pending: PendingClientRequest[] = [];
  private clients: ApprovedClient[] = [];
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
      if (Array.isArray(parsed?.pending)) {
        this.pending = parsed.pending.filter(
          (entry) =>
            entry &&
            typeof entry.id === 'string' &&
            typeof entry.deviceId === 'string' &&
            typeof entry.name === 'string' &&
            HASH_RE.test(entry.secretHash) &&
            CODE_RE.test(entry.code),
        );
      }
      if (Array.isArray(parsed?.clients)) {
        this.clients = parsed.clients.filter(
          (entry) =>
            entry &&
            typeof entry.id === 'string' &&
            typeof entry.requestId === 'string' &&
            typeof entry.deviceId === 'string' &&
            typeof entry.name === 'string' &&
            HASH_RE.test(entry.secretHash),
        );
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        console.warn('[client-access] could not read:', err instanceof Error ? err.message : err);
      }
    }
    this.prunePending(false);
  }

  private prunePending(persist: boolean) {
    const now = Date.now();
    const before = this.pending.length;
    this.pending = this.pending.filter((entry) => Date.parse(entry.expiresAt) > now);
    if (persist && before !== this.pending.length) this.persist();
  }

  private persist() {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    const body: FileShape = { version: 1, pending: this.pending, clients: this.clients };
    fs.writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      // best effort
    }
  }

  createRequest(input: {
    deviceId: string;
    name: unknown;
    secret: string;
    code: string;
    ip: string;
  }): ReturnType<typeof publicPending> {
    this.load();
    this.prunePending(true);
    if (!SECRET_RE.test(input.secret)) throw new Error('设备密钥格式不正确');
    if (!CODE_RE.test(input.code)) throw new Error('验证码格式不正确');
    if (!input.deviceId || input.deviceId.length > 80) throw new Error('设备标识不正确');
    this.pending = this.pending.filter((entry) => entry.deviceId !== input.deviceId);
    if (this.pending.length >= MAX_PENDING) throw new Error('待批准设备过多，请先在 hub 上处理');
    const now = Date.now();
    const entry: PendingClientRequest = {
      id: newId('pr'),
      deviceId: input.deviceId,
      name: cleanName(input.name),
      secretHash: sha256Hex(input.secret),
      code: input.code,
      ip: (input.ip || '').slice(0, 64),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + PENDING_TTL_MS).toISOString(),
    };
    this.pending.push(entry);
    this.persist();
    return publicPending(entry);
  }

  listPending() {
    this.load();
    this.prunePending(true);
    return this.pending.map(publicPending);
  }

  approve(requestId: string) {
    this.load();
    this.prunePending(true);
    const index = this.pending.findIndex((entry) => entry.id === requestId);
    if (index < 0) return null;
    const request = this.pending[index];
    this.pending.splice(index, 1);
    // 同一台设备重新申请时替换旧密钥，旧密钥立即失效。
    this.clients = this.clients.filter((entry) => entry.deviceId !== request.deviceId);
    const now = new Date().toISOString();
    const client: ApprovedClient = {
      id: newId('cl'),
      requestId: request.id,
      deviceId: request.deviceId,
      name: request.name,
      secretHash: request.secretHash,
      createdAt: request.createdAt,
      approvedAt: now,
      lastUsedAt: null,
      lastUsedIp: null,
    };
    this.clients.push(client);
    this.persist();
    return publicClient(client);
  }

  reject(requestId: string): boolean {
    this.load();
    const before = this.pending.length;
    this.pending = this.pending.filter((entry) => entry.id !== requestId);
    if (before === this.pending.length) return false;
    this.persist();
    return true;
  }

  listClients() {
    this.load();
    return this.clients.map(publicClient);
  }

  status(requestId: string): 'pending' | 'approved' | 'unknown' {
    this.load();
    this.prunePending(true);
    if (this.pending.some((entry) => entry.id === requestId)) return 'pending';
    if (this.clients.some((entry) => entry.requestId === requestId)) return 'approved';
    return 'unknown';
  }

  verify(secret: string): ApprovedClient | null {
    this.load();
    if (!secret || !SECRET_RE.test(secret)) return null;
    const hash = sha256Hex(secret);
    for (const entry of this.clients) {
      if (safeEqualHex(entry.secretHash, hash)) return { ...entry };
    }
    return null;
  }

  touch(id: string, ip: string) {
    this.load();
    const now = Date.now();
    if (now - (this.lastTouched.get(id) || 0) < TOUCH_INTERVAL_MS) return;
    const entry = this.clients.find((item) => item.id === id);
    if (!entry) return;
    this.lastTouched.set(id, now);
    entry.lastUsedAt = new Date(now).toISOString();
    entry.lastUsedIp = (ip || '').slice(0, 64) || null;
    try {
      this.persist();
    } catch (err) {
      console.warn('[client-access] could not save:', err instanceof Error ? err.message : err);
    }
  }

  revoke(clientId: string): boolean {
    this.load();
    const before = this.clients.length;
    this.clients = this.clients.filter((entry) => entry.id !== clientId);
    if (before === this.clients.length) return false;
    this.persist();
    return true;
  }
}
