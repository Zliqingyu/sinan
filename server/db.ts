import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  INITIAL_AUDIT,
  INITIAL_CONN_LOGS,
  INITIAL_DEVICES,
  INITIAL_KEYCHAIN,
  INITIAL_KNOWN_HOSTS,
  INITIAL_NETWORK_CHANNELS,
  INITIAL_PAIRING,
  INITIAL_PF_RULES,
  INITIAL_PRESETS,
  INITIAL_PROVIDERS,
  INITIAL_SESSIONS,
  INITIAL_SNIPPETS,
  INITIAL_STANDALONE_SESSIONS,
} from '../src/data/mockData.ts';
import type {
  ApiProviderConfig,
  AppPrefs,
  AuditEntry,
  ConnLog,
  Device,
  KeychainItem,
  KnownHost,
  NetworkChannelConfig,
  PairingInfo,
  PortForwardRule,
  PromptPreset,
  SinanSession,
  SnippetItem,
  StandaloneSession,
} from '../src/types/sinan.ts';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  maskSecret,
  randomToken,
  sha256Hex,
  verifyPassword,
} from './crypto.ts';
import { runMachineMigrations } from './machine/migrations.ts';
import { acquireDataDirLock } from './instanceLock.ts';

try {
  // 新建的密钥、数据库、附件默认只给当前用户读写
  process.umask(0o077);
} catch {
  // ignore
}

const DATA_DIR = path.resolve(process.env.SINAN_DATA_DIR || path.join(process.cwd(), 'data'));
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}
try {
  fs.chmodSync(DATA_DIR, 0o700);
} catch {
  // best effort
}
try {
  acquireDataDirLock(DATA_DIR);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

const DB_PATH = path.join(DATA_DIR, 'sinan.db');
const db = new DatabaseSync(DB_PATH);
try {
  fs.chmodSync(DB_PATH, 0o600);
} catch {
  // best effort
}

/** 内部使用：机器层模块需要复用同一个连接与事务。不要在 API 层直接操作它。 */
export function getDbHandle(): DatabaseSync {
  return db;
}

export function getDataDir(): string {
  return DATA_DIR;
}

// 机器层迁移失败时 devices.machine_id 可能不存在。显式探测 schema 能力，
// 不靠捕获 SQL 异常静默重试。结果按进程缓存（迁移只在本进程启动时执行一次）。
let deviceMachineIdCapability: boolean | null = null;
function devicesSupportMachineId(): boolean {
  if (deviceMachineIdCapability !== null) return deviceMachineIdCapability;
  try {
    const cols = db.prepare('PRAGMA table_info(devices)').all() as Array<{ name: string }>;
    deviceMachineIdCapability = cols.some((c) => c.name === 'machine_id');
  } catch {
    deviceMachineIdCapability = false;
  }
  return deviceMachineIdCapability;
}

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS auth_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    passcode_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    claimed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS kv_store (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    password_enc TEXT NOT NULL DEFAULT '',
    totp_enc TEXT NOT NULL DEFAULT '',
    agent_token_hash TEXT NOT NULL DEFAULT '',
    is_real INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    protocol TEXT NOT NULL,
    base_url TEXT NOT NULL,
    api_key_enc TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    models_json TEXT NOT NULL,
    last_tested TEXT,
    last_test_ok INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS standalone_sessions (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_ms INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sinan_sessions (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_ms INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS keychain (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    fp TEXT NOT NULL,
    added TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'key',
    username TEXT NOT NULL DEFAULT '',
    private_key_enc TEXT NOT NULL DEFAULT '',
    passphrase_enc TEXT NOT NULL DEFAULT '',
    public_key TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS pairing_codes (
    code TEXT PRIMARY KEY,
    created_ms INTEGER NOT NULL,
    expires_ms INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0
  );
`);

// 老库补列：允许多次使用的长期配对码
for (const col of ['uses INTEGER NOT NULL DEFAULT 0', 'max_uses INTEGER NOT NULL DEFAULT 1']) {
  try {
    db.exec(`ALTER TABLE pairing_codes ADD COLUMN ${col}`);
  } catch {
    // 已存在
  }
}

// 老库补列：TOTP 密钥（加密存储）
try {
  db.exec("ALTER TABLE devices ADD COLUMN totp_enc TEXT NOT NULL DEFAULT ''");
} catch {
  // 已存在
}

// 老库补列：密钥的公钥（用于复制到服务器）
try {
  db.exec("ALTER TABLE keychain ADD COLUMN public_key TEXT NOT NULL DEFAULT ''");
} catch {
  // 已存在
}

export const DEFAULT_PREFS: AppPrefs = {
  theme: 'dark',
  font: 'm',
  density: 'cozy',
  memFilters: true,
  lang: 'zh',
  enabledAgents: ['claude', 'pi', 'codex', 'gemini'],
};

function generatePairingCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const seg = (n: number) =>
    Array.from({ length: n }, () => chars[crypto.randomInt(chars.length)]).join('');
  return `SN-${seg(4)}-${seg(4)}`;
}

function seedIfEmpty() {
  const devCount = (db.prepare('SELECT COUNT(*) as c FROM devices').get() as { c: number }).c;
  if (devCount === 0 && !getKv('seeded_v1')) {
    // 真实产品：不塞演示设备/会话；只保留默认偏好和几个提示词预设
    setKv('prefs', DEFAULT_PREFS);
    setKv('chatTabEnabled', true);
    setKv('audits', []);
    setKv('pfRules', []);
    setKv('snippets', []);
    setKv('knownHosts', []);
    setKv('connLogs', []);
    setKv('channels', []);
    const insPreset = db.prepare(
      'INSERT OR IGNORE INTO presets (id, name, prompt, sort_order) VALUES (?, ?, ?, ?)',
    );
    INITIAL_PRESETS.forEach((pr, idx) => {
      insPreset.run(pr.id, pr.name, pr.prompt, idx);
    });
    setKv('seeded_v1', true);
  }
}

// 老版本塞过演示数据；第一次升级时清掉，真实设备/会话不动
function cleanupDemoSeed() {
  if (getKv<boolean>('demo_cleanup_v1')) return;
  const demo = {
    sessions: new Set(INITIAL_STANDALONE_SESSIONS.map((s) => s.id)),
    sinan: new Set(INITIAL_SESSIONS.map((s) => s.id)),
    providers: new Set(INITIAL_PROVIDERS.map((p) => p.id)),
    keys: new Set(INITIAL_KEYCHAIN.map((_, i) => `key-${i + 1}`)),
    channels: new Set(INITIAL_NETWORK_CHANNELS.map((c) => c.id)),
  };
  db.prepare('DELETE FROM devices WHERE is_real = 0').run();
  for (const id of demo.sessions) db.prepare('DELETE FROM standalone_sessions WHERE id = ?').run(id);
  for (const id of demo.sinan) db.prepare('DELETE FROM sinan_sessions WHERE id = ?').run(id);
  for (const id of demo.providers) {
    db.prepare("DELETE FROM providers WHERE id = ? AND api_key_enc = ''").run(id);
  }
  for (const id of demo.keys) db.prepare('DELETE FROM keychain WHERE id = ?').run(id);

  const storedChannels = getKv<NetworkChannelConfig[]>('channels');
  if (Array.isArray(storedChannels) && storedChannels.length && storedChannels.every((c) => demo.channels.has(c.id))) {
    setKv('channels', []);
  }
  const pairing = getKv<PairingInfo>('pairing');
  if (pairing && pairing.code === INITIAL_PAIRING.code) setKv('pairing', null);
  for (const key of ['audits', 'pfRules', 'snippets', 'knownHosts', 'connLogs']) {
    const value = getKv<unknown[]>(key);
    if (Array.isArray(value) && value.length === 0) continue;
  }
  setKv('demo_cleanup_v1', true);
}


export function getKv<T = unknown>(key: string): T | null {
  const row = db.prepare('SELECT value FROM kv_store WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export interface MemoryVectorRow {
  path: string;
  line: number;
  text: string;
  vec: Buffer;
}

export function setKv(key: string, value: unknown): void {
  db.prepare('INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)').run(
    key,
    JSON.stringify(value),
  );
}

seedIfEmpty();
cleanupDemoSeed();
// 机器层：Schema 与回填在同一事务里；失败不阻塞旧功能。
runMachineMigrations(db);

/* ---------------- Auth ---------------- */
export function getAuthStatus(): { configured: boolean; envManaged: boolean } {
  const envPass = (process.env.SINAN_ADMIN_PASSCODE || '').trim();
  if (envPass) {
    return { configured: true, envManaged: true };
  }
  const row = db.prepare('SELECT id FROM auth_config WHERE id = 1').get() as { id: number } | undefined;
  return { configured: Boolean(row), envManaged: false };
}

export function claimInitialPasscode(passcode: string): boolean {
  const clean = passcode.trim();
  if (clean.length < 4) return false;
  const envPass = (process.env.SINAN_ADMIN_PASSCODE || '').trim();
  if (envPass) return false;
  const existing = db.prepare('SELECT id FROM auth_config WHERE id = 1').get();
  if (existing) return false;
  const { hash, salt } = hashPassword(clean);
  const res = db
    .prepare(
      'INSERT OR IGNORE INTO auth_config (id, passcode_hash, salt, claimed_at) VALUES (1, ?, ?, ?)',
    )
    .run(hash, salt, new Date().toISOString());
  return res.changes > 0;
}

export function checkPasscode(passcode: string): boolean {
  const clean = passcode.trim();
  if (!clean) return false;
  const envPass = (process.env.SINAN_ADMIN_PASSCODE || '').trim();
  if (envPass) {
    const a = Buffer.from(sha256Hex(clean));
    const b = Buffer.from(sha256Hex(envPass));
    return a.length === b.length && Boolean(a.equals(b));
  }
  const row = db
    .prepare('SELECT passcode_hash, salt FROM auth_config WHERE id = 1')
    .get() as { passcode_hash: string; salt: string } | undefined;
  if (!row) return false;
  return verifyPassword(clean, row.passcode_hash, row.salt);
}

/* ---------------- Devices ---------------- */
/**
 * 通道按「手机怎么找到电脑」只分三类：direct / mesh / reverse。
 * 老数据里是 LAN / Tunnel / Tailscale / 公网 / Relay / SSH，读的时候做一次归并。
 */
export function listNetworkChannels(): NetworkChannelConfig[] {
  const rows = getKv<NetworkChannelConfig[]>('channels') || [];
  return rows.map((c) => {
    const kind = c.kind as string;
    if (kind === 'direct' || kind === 'mesh' || kind === 'reverse') return c;
    let next: NetworkChannelConfig['kind'] = 'direct';
    if (kind === 'Tailscale') next = 'mesh';
    else if (kind === 'Relay') next = 'reverse';
    else if (kind === 'Tunnel') {
      const ep = (c.endpoint || '').toLowerCase();
      next = /tailscale|headscale|ts\.net/.test(ep) ? 'mesh' : 'reverse';
    }
    return { ...c, kind: next };
  });
}

export function listDevices(): Device[] {
  const supportsMachineId = devicesSupportMachineId();
  const rows = db
    .prepare(
      `SELECT data, password_enc, is_real${supportsMachineId ? ', machine_id' : ", '' AS machine_id"}
       FROM devices ORDER BY is_real DESC, sort_order ASC`,
    )
    .all() as Array<{ data: string; password_enc: string; is_real: number; machine_id: string }>;
  return rows.map((r) => {
    const parsed = JSON.parse(r.data) as Device;
    const { password: _drop, ...safe } = parsed;
    return {
      ...safe,
      machineId: String(r.machine_id || parsed.machineId || ''),
      password: '',
      hasPassword: Boolean(r.password_enc),
      isReal: r.is_real === 1 || Boolean(parsed.isReal),
    };
  });
}

export function getDevicePublic(id: string): Device | null {
  const supportsMachineId = devicesSupportMachineId();
  const row = db
    .prepare(
      `SELECT data, password_enc, totp_enc, is_real${supportsMachineId ? ', machine_id' : ", '' AS machine_id"}
       FROM devices WHERE id = ?`,
    )
    .get(id) as
    | {
        data: string;
        password_enc: string;
        totp_enc: string;
        is_real: number;
        machine_id: string;
      }
    | undefined;
  if (!row) return null;
  const parsed = JSON.parse(row.data) as Device;
  const { password: _drop, ...safe } = parsed;
  return {
    ...safe,
    machineId: String(row.machine_id || parsed.machineId || ''),
    password: '',
    hasPassword: Boolean(row.password_enc),
    hasTotp: Boolean(row.totp_enc),
    isReal: row.is_real === 1 || Boolean(parsed.isReal),
  };
}

export function getDeviceInternal(id: string): { device: Device; password: string; totpSecret: string; isReal: boolean } | null {
  const supportsMachineId = devicesSupportMachineId();
  const row = db
    .prepare(
      `SELECT data, password_enc, totp_enc, is_real${supportsMachineId ? ', machine_id' : ", '' AS machine_id"}
       FROM devices WHERE id = ?`,
    )
    .get(id) as
    | {
        data: string;
        password_enc: string;
        totp_enc: string;
        is_real: number;
        machine_id: string;
      }
    | undefined;
  if (!row) return null;
  const parsed = JSON.parse(row.data) as Device;
  return {
    device: { ...parsed, machineId: String(row.machine_id || parsed.machineId || '') },
    password: row.password_enc ? decryptSecret(row.password_enc) : '',
    totpSecret: row.totp_enc ? decryptSecret(row.totp_enc) : '',
    isReal: row.is_real === 1 || Boolean(parsed.isReal),
  };
}

export function upsertDevice(
  device: Device,
  opts?: { password?: string; totpSecret?: string; agentTokenHash?: string; isReal?: boolean },
): Device {
  const supportsMachineId = devicesSupportMachineId();
  const existing = db
    .prepare(
      `SELECT password_enc, totp_enc, agent_token_hash, is_real, sort_order${
        supportsMachineId ? ', machine_id' : ''
      } FROM devices WHERE id = ?`,
    )
    .get(device.id) as
    | {
        password_enc: string;
        totp_enc: string;
        agent_token_hash: string;
        is_real: number;
        sort_order: number;
        machine_id?: string;
      }
    | undefined;

  const { password: inlinePass, totpSecret: inlineTotp, ...cleanDev } = device;
  const rawPass = opts?.password !== undefined ? opts.password : inlinePass;
  const passwordEnc =
    rawPass && rawPass.trim()
      ? encryptSecret(rawPass.trim())
      : existing?.password_enc || '';
  const rawTotp = opts?.totpSecret !== undefined ? opts.totpSecret : inlineTotp;
  const totpEnc =
    rawTotp && String(rawTotp).trim()
      ? encryptSecret(String(rawTotp).trim())
      : existing?.totp_enc || '';
  const tokenHash =
    opts?.agentTokenHash !== undefined
      ? opts.agentTokenHash
      : existing?.agent_token_hash || '';
  const isRealVal =
    opts?.isReal !== undefined
      ? opts.isReal
        ? 1
        : 0
      : existing
        ? existing.is_real
        : device.isReal
          ? 1
          : 0;
  const sortOrder =
    existing?.sort_order ??
    ((db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as nxt FROM devices').get() as { nxt: number })
      .nxt);

  const stored: Device = { ...cleanDev, password: '', isReal: isRealVal === 1 };
  if (supportsMachineId) {
    // 机器层可用：UPSERT，更新分支不触碰 machine_id / sort_order，避免被重置。
    db.prepare(
      `INSERT INTO devices (id, data, password_enc, totp_enc, agent_token_hash, is_real, sort_order, machine_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         data = excluded.data,
         password_enc = excluded.password_enc,
         totp_enc = excluded.totp_enc,
         agent_token_hash = excluded.agent_token_hash,
         is_real = excluded.is_real`,
    ).run(
      device.id,
      JSON.stringify(stored),
      passwordEnc,
      totpEnc,
      tokenHash,
      isRealVal,
      sortOrder,
      existing?.machine_id || '',
    );
  } else {
    // 机器层迁移失败、旧 schema 无 machine_id：保持原来的 INSERT OR REPLACE 行为，
    // 设备配对/重连/更新不被机器层失败阻塞。
    db.prepare(
      'INSERT OR REPLACE INTO devices (id, data, password_enc, totp_enc, agent_token_hash, is_real, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(device.id, JSON.stringify(stored), passwordEnc, totpEnc, tokenHash, isRealVal, sortOrder);
  }

  return { ...stored, hasPassword: Boolean(passwordEnc), hasTotp: Boolean(totpEnc) };
}

export interface BackupBundle {
  sinan: 1;
  exportedAt: string;
  includeSecrets: boolean;
  prefs: unknown;
  devices: Device[];
  keychain: KeychainItem[];
  providers: ApiProviderConfig[];
  knownHosts: unknown;
  snippets: unknown;
  pfRules: unknown;
}

/** 只导出用户自己的配置；会话、审计、日志、agent 令牌不进来。 */
export function exportBackup(includeSecrets: boolean): BackupBundle {
  const devices = listDevices()
    .filter((d) => !d.agentConnected && !d.agentRemote && !d.stdioAgent)
    .map((d) => {
      if (!includeSecrets) return d;
      const rec = getDeviceInternal(d.id);
      return { ...d, password: rec?.password || '', totpSecret: rec?.totpSecret || '' };
    });
  const keychain = listKeychainMasked().map((k) => {
    if (!includeSecrets) return k;
    const rec = getKeychainInternal(k.name);
    return { ...k, privateKey: rec?.privateKey || '', passphrase: rec?.passphrase || '' };
  });
  const providers = listProvidersMasked().map((p) => {
    if (!includeSecrets) return p;
    const rec = getProviderInternal(p.id);
    return { ...p, apiKey: rec?.apiKey || '' };
  });
  return {
    sinan: 1,
    exportedAt: new Date().toISOString(),
    includeSecrets,
    prefs: getKv('prefs') || DEFAULT_PREFS,
    devices,
    keychain,
    providers,
    knownHosts: getKv('knownHosts') || [],
    snippets: getKv('snippets') || [],
    pfRules: getKv('pfRules') || [],
  };
}

export function importBackup(raw: unknown): { devices: number; keys: number; providers: number } {
  const data = raw as Partial<BackupBundle>;
  if (!data || data.sinan !== 1) throw new Error('不是司南的备份文件');
  let devices = 0;
  let keys = 0;
  let providers = 0;
  for (const d of Array.isArray(data.devices) ? data.devices : []) {
    if (!d?.id || !d?.name) continue;
    // 不覆盖 hub 自己创建的 agent 设备，避免把在线设备写坏
    const existing = getDevicePublic(d.id);
    if (existing && (!existing.manual || existing.agentConnected || existing.stdioAgent)) continue;
    const password = typeof d.password === 'string' ? d.password : undefined;
    const totpSecret = typeof d.totpSecret === 'string' ? d.totpSecret : undefined;
    const {
      agentConnected: _agentConnected,
      agentRemote: _agentRemote,
      stdioAgent: _stdioAgent,
      tunnelPort: _tunnelPort,
      nodePath: _nodePath,
      ...clean
    } = d;
    upsertDevice(
      { ...clean, agentConnected: false, isReal: true, manual: true },
      { password, totpSecret, isReal: true },
    );
    devices += 1;
  }
  const existingKeys = new Set(listKeychainMasked().map((k) => k.name));
  for (const k of Array.isArray(data.keychain) ? data.keychain : []) {
    if (!k?.name || existingKeys.has(k.name)) continue;
    addKeychainItem(k);
    existingKeys.add(k.name);
    keys += 1;
  }
  for (const p of Array.isArray(data.providers) ? data.providers : []) {
    if (!p?.id) continue;
    upsertProvider(p);
    providers += 1;
  }
  if (data.prefs && typeof data.prefs === 'object') {
    setKv('prefs', { ...DEFAULT_PREFS, ...(data.prefs as Record<string, unknown>) });
  }
  if (Array.isArray(data.knownHosts)) setKv('knownHosts', data.knownHosts);
  if (Array.isArray(data.snippets)) setKv('snippets', data.snippets);
  if (Array.isArray(data.pfRules)) setKv('pfRules', data.pfRules);
  return { devices, keys, providers };
}

export function deleteDevice(id: string): void {
  db.prepare('DELETE FROM devices WHERE id = ?').run(id);
}

export function findDeviceByAgentToken(rawToken: string): Device | null {
  if (!rawToken) return null;
  const hash = sha256Hex(rawToken);
  const row = db
    .prepare('SELECT data, password_enc, is_real FROM devices WHERE agent_token_hash = ?')
    .get(hash) as { data: string; password_enc: string; is_real: number } | undefined;
  if (!row) return null;
  const parsed = JSON.parse(row.data) as Device;
  return {
    ...parsed,
    password: '',
    hasPassword: Boolean(row.password_enc),
    isReal: row.is_real === 1,
  };
}

/* ---------------- Providers ---------------- */
export function listProvidersMasked(): ApiProviderConfig[] {
  const rows = db
    .prepare('SELECT * FROM providers ORDER BY sort_order ASC')
    .all() as Array<{
    id: string;
    name: string;
    protocol: ApiProviderConfig['protocol'];
    base_url: string;
    api_key_enc: string;
    enabled: number;
    models_json: string;
    last_tested: string | null;
    last_test_ok: number | null;
  }>;
  return rows.map((r) => {
    const rawKey = r.api_key_enc ? decryptSecret(r.api_key_enc) : '';
    return {
      id: r.id,
      name: r.name,
      protocol: r.protocol,
      baseUrl: r.base_url,
      apiKey: '',
      hasKey: Boolean(rawKey),
      keyPreview: rawKey ? maskSecret(rawKey) : '',
      enabled: r.enabled === 1,
      models: JSON.parse(r.models_json),
      lastTested: r.last_tested || undefined,
      lastTestOk: r.last_test_ok === null ? undefined : r.last_test_ok === 1,
    };
  });
}

export function getProviderInternal(id: string): ApiProviderConfig | null {
  const r = db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as
    | {
        id: string;
        name: string;
        protocol: ApiProviderConfig['protocol'];
        base_url: string;
        api_key_enc: string;
        enabled: number;
        models_json: string;
        last_tested: string | null;
        last_test_ok: number | null;
      }
    | undefined;
  if (!r) return null;
  const rawKey = r.api_key_enc ? decryptSecret(r.api_key_enc) : '';
  return {
    id: r.id,
    name: r.name,
    protocol: r.protocol,
    baseUrl: r.base_url,
    apiKey: rawKey,
    hasKey: Boolean(rawKey),
    keyPreview: rawKey ? maskSecret(rawKey) : '',
    enabled: r.enabled === 1,
    models: JSON.parse(r.models_json),
    lastTested: r.last_tested || undefined,
    lastTestOk: r.last_test_ok === null ? undefined : r.last_test_ok === 1,
  };
}

export function upsertProvider(
  p: Partial<ApiProviderConfig> & { id: string },
  clearKey = false,
): ApiProviderConfig {
  const existing = db.prepare('SELECT * FROM providers WHERE id = ?').get(p.id) as
    | {
        name: string;
        protocol: ApiProviderConfig['protocol'];
        base_url: string;
        api_key_enc: string;
        enabled: number;
        models_json: string;
        last_tested: string | null;
        last_test_ok: number | null;
        sort_order: number;
      }
    | undefined;

  const keyEnc = clearKey
    ? ''
    : p.apiKey && p.apiKey.trim()
      ? encryptSecret(p.apiKey.trim())
      : existing?.api_key_enc || '';

  const sortOrder =
    existing?.sort_order ??
    ((db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as nxt FROM providers').get() as { nxt: number })
      .nxt);

  const name = p.name ?? existing?.name ?? 'Provider';
  const protocol = p.protocol ?? existing?.protocol ?? 'openai-chat';
  const baseUrl = p.baseUrl ?? existing?.base_url ?? '';
  const enabled = p.enabled !== undefined ? (p.enabled ? 1 : 0) : existing?.enabled ?? 1;
  const modelsJson = p.models ? JSON.stringify(p.models) : existing?.models_json ?? '[]';
  const lastTested = p.lastTested !== undefined ? p.lastTested : existing?.last_tested ?? null;
  const lastTestOk =
    p.lastTestOk !== undefined ? (p.lastTestOk ? 1 : 0) : existing?.last_test_ok ?? null;

  db.prepare(
    `INSERT OR REPLACE INTO providers
      (id, name, protocol, base_url, api_key_enc, enabled, models_json, last_tested, last_test_ok, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(p.id, name, protocol, baseUrl, keyEnc, enabled, modelsJson, lastTested, lastTestOk, sortOrder);

  const rawKey = keyEnc ? decryptSecret(keyEnc) : '';
  return {
    id: p.id,
    name,
    protocol,
    baseUrl,
    apiKey: '',
    hasKey: Boolean(rawKey),
    keyPreview: rawKey ? maskSecret(rawKey) : '',
    enabled: enabled === 1,
    models: JSON.parse(modelsJson),
    lastTested: lastTested || undefined,
    lastTestOk: lastTestOk === null ? undefined : lastTestOk === 1,
  };
}

export function deleteProvider(id: string): void {
  db.prepare('DELETE FROM providers WHERE id = ?').run(id);
}

/* ---------------- Presets ---------------- */
export function listPresets(): PromptPreset[] {
  return db
    .prepare('SELECT id, name, prompt FROM presets ORDER BY sort_order ASC')
    .all() as unknown as PromptPreset[];
}

export function upsertPreset(pr: PromptPreset): PromptPreset {
  const existing = db.prepare('SELECT sort_order FROM presets WHERE id = ?').get(pr.id) as
    | { sort_order: number }
    | undefined;
  const sortOrder =
    existing?.sort_order ??
    ((db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as nxt FROM presets').get() as { nxt: number }).nxt);
  db.prepare('INSERT OR REPLACE INTO presets (id, name, prompt, sort_order) VALUES (?, ?, ?, ?)').run(
    pr.id,
    pr.name,
    pr.prompt,
    sortOrder,
  );
  return pr;
}

export function deletePreset(id: string): void {
  const count = (db.prepare('SELECT COUNT(*) as c FROM presets').get() as { c: number }).c;
  if (count <= 1) return;
  db.prepare('DELETE FROM presets WHERE id = ?').run(id);
}

/* ---------------- Sessions ---------------- */
export function listStandaloneSessions(): StandaloneSession[] {
  const rows = db
    .prepare('SELECT data FROM standalone_sessions ORDER BY updated_ms DESC')
    .all() as Array<{ data: string }>;
  return rows.map((r) => JSON.parse(r.data) as StandaloneSession);
}

export function getStandaloneSession(id: string): StandaloneSession | null {
  const row = db.prepare('SELECT data FROM standalone_sessions WHERE id = ?').get(id) as
    | { data: string }
    | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.data) as StandaloneSession;
  } catch {
    return null;
  }
}

export function upsertStandaloneSession(ses: StandaloneSession): void {
  db.prepare('INSERT OR REPLACE INTO standalone_sessions (id, data, updated_ms) VALUES (?, ?, ?)').run(
    ses.id,
    JSON.stringify(ses),
    Date.now(),
  );
}

export function deleteStandaloneSession(id: string): void {
  db.prepare('DELETE FROM standalone_sessions WHERE id = ?').run(id);
}

export function listSinanSessions(): SinanSession[] {
  const rows = db
    .prepare('SELECT data FROM sinan_sessions ORDER BY updated_ms DESC')
    .all() as Array<{ data: string }>;
  return rows.map((r) => JSON.parse(r.data) as SinanSession);
}

export function getSinanSession(id: string): SinanSession | null {
  const row = db.prepare('SELECT data FROM sinan_sessions WHERE id = ?').get(id) as
    | { data: string }
    | undefined;
  return row ? (JSON.parse(row.data) as SinanSession) : null;
}

export function deleteSinanSession(id: string): void {
  db.prepare('DELETE FROM sinan_sessions WHERE id = ?').run(id);
}

export function upsertSinanSession(ses: SinanSession): void {
  db.prepare('INSERT OR REPLACE INTO sinan_sessions (id, data, updated_ms) VALUES (?, ?, ?)').run(
    ses.id,
    JSON.stringify(ses),
    Date.now(),
  );
}

/* ---------------- Keychain ---------------- */
export function listKeychainMasked(): KeychainItem[] {
  const rows = db.prepare('SELECT * FROM keychain').all() as Array<{
    id: string;
    name: string;
    type: string;
    fp: string;
    added: string;
    kind: string;
    username: string;
    private_key_enc: string;
    passphrase_enc: string;
    public_key: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    fp: r.fp,
    added: r.added,
    kind: (r.kind as KeychainItem['kind']) || 'key',
    username: r.username || undefined,
    publicKey: r.public_key || undefined,
    hasSecret: Boolean(r.private_key_enc || r.passphrase_enc),
  }));
}

export function getKeychainInternal(nameOrId: string): {
  privateKey: string;
  passphrase: string;
  username: string;
} | null {
  const r = db
    .prepare('SELECT username, private_key_enc, passphrase_enc FROM keychain WHERE name = ? OR id = ? LIMIT 1')
    .get(nameOrId, nameOrId) as
    | { username: string; private_key_enc: string; passphrase_enc: string }
    | undefined;
  if (!r) return null;
  return {
    username: r.username || '',
    privateKey: r.private_key_enc ? decryptSecret(r.private_key_enc) : '',
    passphrase: r.passphrase_enc ? decryptSecret(r.passphrase_enc) : '',
  };
}

export function addKeychainItem(item: KeychainItem): KeychainItem {
  const id = item.id || `key-${Date.now().toString(36)}`;
  const fp = (item.fp || '').trim();
  const added = item.added || new Date().toISOString().slice(0, 10);
  const pkEnc = item.privateKey ? encryptSecret(item.privateKey) : '';
  const ppEnc = item.passphrase ? encryptSecret(item.passphrase) : '';
  db.prepare(
    'INSERT INTO keychain (id, name, type, fp, added, kind, username, private_key_enc, passphrase_enc, public_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    (item.name || '').trim(),
    item.type || 'Ed25519',
    fp,
    added,
    item.kind || 'key',
    item.username || '',
    pkEnc,
    ppEnc,
    (item.publicKey || '').trim(),
  );
  return {
    id,
    name: (item.name || '').trim(),
    type: item.type || 'Ed25519',
    fp,
    added,
    kind: item.kind || 'key',
    username: item.username,
    publicKey: item.publicKey || undefined,
    hasSecret: Boolean(pkEnc || ppEnc),
  };
}

export function deleteKeychainByIndex(idx: number): void {
  const rows = db.prepare('SELECT id FROM keychain').all() as Array<{ id: string }>;
  const target = rows[idx];
  if (target) {
    db.prepare('DELETE FROM keychain WHERE id = ?').run(target.id);
  }
}

/* ---------------- Pairing ---------------- */
export function issuePairingCode(
  baseUrl: string,
  opts: { ttlDays?: number; ttlMinutes?: number; reusable?: boolean; replace?: boolean } = {},
): PairingInfo {
  const requested = opts.ttlMinutes ?? (opts.ttlDays ?? 1) * 1440;
  const minutes = Math.min(525600, Math.max(5, Math.round(requested)));
  const ttlMs = minutes * 60 * 1000;
  const maxUses = opts.reusable ? 9999 : 1;
  const code = generatePairingCode();
  const now = Date.now();
  // 过期码先清掉；stdio 重试会持续生成内部码
  db.prepare('DELETE FROM pairing_codes WHERE expires_ms < ?').run(now);
  // 默认同一时间只保留一个有效配对码；内部安装用的码不动用户的
  if (opts.replace !== false) db.prepare('DELETE FROM pairing_codes').run();
  db.prepare(
    'INSERT INTO pairing_codes (code, created_ms, expires_ms, used, uses, max_uses) VALUES (?, ?, ?, 0, 0, ?)',
  ).run(code, now, now + ttlMs, maxUses);
  const cleanOrigin = baseUrl.replace(/\/$/, '');
  const ttlText = minutes < 60 ? `${minutes} 分钟` : minutes < 1440 ? `${Math.round(minutes / 60)} 小时` : `${Math.round((minutes / 1440) * 10) / 10} 天`;
  const next: PairingInfo = {
    code,
    ttl: `${ttlText}内有效${opts.reusable ? '，可多次使用' : '，仅一次'}`,
    expiresAt: now + ttlMs,
    newDevice: '',
    commands: {
      windows: `irm "${cleanOrigin}/api/agent/install.ps1?code=${code}" | iex`,
      linux: `curl -fsSL "${cleanOrigin}/api/agent/install.sh?code=${code}" | bash`,
    },
    scriptPreview: {
      windows: `irm "${cleanOrigin}/api/agent/install.ps1?code=${code}" | iex`,
      linux: `curl -fsSL "${cleanOrigin}/api/agent/install.sh?code=${code}" | bash`,
    },
  };
  // replace:false 是内部安装码，不能顶掉界面上给用户看的那个码
  if (opts.replace !== false) setKv('pairing', next);
  return next;
}

export function redeemPairingCode(code: string): boolean {
  const clean = code.trim().toUpperCase();
  if (!clean) return false;
  const now = Date.now();
  const res = db
    .prepare(
      'UPDATE pairing_codes SET uses = uses + 1, used = CASE WHEN uses + 1 >= max_uses THEN 1 ELSE 0 END WHERE code = ? AND uses < max_uses AND expires_ms > ?',
    )
    .run(clean, now);
  return res.changes > 0;
}

export function createDeviceToken(): { raw: string; hash: string } {
  const raw = `sn_dev_${randomToken(24)}`;
  return { raw, hash: sha256Hex(raw) };
}

/* ---------------- Logs, Audits, Vault Lists ---------------- */
export function appendAudit(entry: AuditEntry): AuditEntry[] {
  const cur = getKv<AuditEntry[]>('audits') || [];
  const next = [entry, ...cur].slice(0, 50);
  setKv('audits', next);
  return next;
}

export function appendConnLog(entry: ConnLog): ConnLog[] {
  const cur = getKv<ConnLog[]>('connLogs') || [];
  const next = [entry, ...cur].slice(0, 60);
  setKv('connLogs', next);
  return next;
}

export function getKnownHost(addr: string): KnownHost | null {
  const cur = getKv<KnownHost[]>('knownHosts') || [];
  return cur.find((k) => k.addr === addr) || null;
}

export function addKnownHostIfMissing(addr: string, fp: string): KnownHost[] {
  const cur = getKv<KnownHost[]>('knownHosts') || [];
  const idx = cur.findIndex((k) => k.addr === addr);
  if (idx >= 0) {
    if (cur[idx].fp === fp) return cur;
    const next = cur.map((k, i) => (i === idx ? { addr, fp } : k));
    setKv('knownHosts', next);
    return next;
  }
  const next = [{ addr, fp }, ...cur];
  setKv('knownHosts', next);
  return next;
}

export function getBootstrapState(origin: string) {
  const pairing = getKv<PairingInfo>('pairing') || issuePairingCode(origin);
  const cleanOrigin = origin.replace(/\/$/, '');
  const dynamicPairing: PairingInfo = cleanOrigin
    ? {
        ...pairing,
        commands: {
          linux: `curl -fsSL "${cleanOrigin}/api/agent/install.sh?code=${pairing.code}" | bash`,
          windows: `irm "${cleanOrigin}/api/agent/install.ps1?code=${pairing.code}" | iex`,
        },
      }
    : pairing;

  return {
    prefs: { ...DEFAULT_PREFS, ...(getKv<Partial<AppPrefs>>('prefs') || {}) },
    chatTabEnabled: getKv<boolean>('chatTabEnabled') ?? true,
    devices: listDevices(),
    providers: listProvidersMasked(),
    presets: listPresets(),
    standaloneSessions: listStandaloneSessions(),
    sinanSessions: listSinanSessions(),
    audits: getKv<AuditEntry[]>('audits') || [],
    keychain: listKeychainMasked(),
    pfRules: getKv<PortForwardRule[]>('pfRules') || [],
    snippets: getKv<SnippetItem[]>('snippets') || [],
    knownHosts: getKv<KnownHost[]>('knownHosts') || [],
    connLogs: getKv<ConnLog[]>('connLogs') || [],
    channels: listNetworkChannels(),
    pairing: dynamicPairing,
  };
}
