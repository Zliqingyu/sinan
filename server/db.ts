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

const DATA_DIR = path.resolve(process.env.SINAN_DATA_DIR || path.join(process.cwd(), 'data'));
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'sinan.db');
const db = new DatabaseSync(DB_PATH);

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

  CREATE TABLE IF NOT EXISTS memory_vectors (
    path TEXT NOT NULL,
    line INTEGER NOT NULL,
    text TEXT NOT NULL,
    vec BLOB NOT NULL,
    updated_ms INTEGER NOT NULL,
    PRIMARY KEY (path, line)
  );

  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    password_enc TEXT NOT NULL DEFAULT '',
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
    passphrase_enc TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS pairing_codes (
    code TEXT PRIMARY KEY,
    created_ms INTEGER NOT NULL,
    expires_ms INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0
  );
`);

export const DEFAULT_PREFS: AppPrefs = {
  theme: 'dark',
  font: 'm',
  density: 'cozy',
  memFilters: true,
  lang: 'zh',
};

function generatePairingCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const seg = (n: number) =>
    Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `SN-${seg(4)}-${seg(4)}`;
}

function seedIfEmpty() {
  const devCount = (db.prepare('SELECT COUNT(*) as c FROM devices').get() as { c: number }).c;
  if (devCount === 0 && !getKv('seeded_v1')) {
    const insDev = db.prepare(
      'INSERT INTO devices (id, data, password_enc, agent_token_hash, is_real, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
    );
    INITIAL_DEVICES.forEach((d, idx) => {
      insDev.run(d.id, JSON.stringify(d), '', '', 0, idx);
    });

    const insProv = db.prepare(
      'INSERT INTO providers (id, name, protocol, base_url, api_key_enc, enabled, models_json, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    INITIAL_PROVIDERS.forEach((p, idx) => {
      insProv.run(
        p.id,
        p.name,
        p.protocol,
        p.baseUrl,
        p.apiKey ? encryptSecret(p.apiKey) : '',
        p.enabled ? 1 : 0,
        JSON.stringify(p.models),
        idx,
      );
    });

    const insPreset = db.prepare(
      'INSERT INTO presets (id, name, prompt, sort_order) VALUES (?, ?, ?, ?)',
    );
    INITIAL_PRESETS.forEach((pr, idx) => {
      insPreset.run(pr.id, pr.name, pr.prompt, idx);
    });

    const insChat = db.prepare(
      'INSERT INTO standalone_sessions (id, data, updated_ms) VALUES (?, ?, ?)',
    );
    INITIAL_STANDALONE_SESSIONS.forEach((s, idx) => {
      insChat.run(s.id, JSON.stringify(s), Date.now() - idx * 1000);
    });

    const insSinan = db.prepare(
      'INSERT INTO sinan_sessions (id, data, updated_ms) VALUES (?, ?, ?)',
    );
    INITIAL_SESSIONS.forEach((s, idx) => {
      insSinan.run(s.id, JSON.stringify(s), Date.now() - idx * 1000);
    });

    const insKey = db.prepare(
      'INSERT INTO keychain (id, name, type, fp, added, kind, username, private_key_enc, passphrase_enc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    INITIAL_KEYCHAIN.forEach((k, idx) => {
      insKey.run(
        `key-${idx + 1}`,
        k.name,
        k.type,
        k.fp,
        k.added,
        k.kind || 'key',
        k.username || '',
        '',
        '',
      );
    });

    setKv('prefs', DEFAULT_PREFS);
    setKv('chatTabEnabled', true);
    setKv('audits', INITIAL_AUDIT);
    setKv('pfRules', INITIAL_PF_RULES);
    setKv('snippets', INITIAL_SNIPPETS);
    setKv('knownHosts', INITIAL_KNOWN_HOSTS);
    setKv('connLogs', INITIAL_CONN_LOGS);
    setKv('channels', INITIAL_NETWORK_CHANNELS);

    const code = INITIAL_PAIRING.code;
    db.prepare(
      'INSERT OR REPLACE INTO pairing_codes (code, created_ms, expires_ms, used) VALUES (?, ?, ?, 0)',
    ).run(code, Date.now(), Date.now() + 24 * 60 * 60 * 1000);
    setKv('pairing', INITIAL_PAIRING);
    setKv('seeded_v1', true);
    setKv('seeded_providers_v2', true);
  }
}

function syncBuiltinProvidersV2() {
  if (getKv<boolean>('seeded_providers_v2')) return;
  const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), -1) as maxOrder FROM providers').get() as {
    maxOrder: number;
  };
  let nextOrder = maxRow.maxOrder + 1;
  const ins = db.prepare(
    'INSERT OR IGNORE INTO providers (id, name, protocol, base_url, api_key_enc, enabled, models_json, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const p of INITIAL_PROVIDERS) {
    const res = ins.run(
      p.id,
      p.name,
      p.protocol,
      p.baseUrl,
      p.apiKey ? encryptSecret(p.apiKey) : '',
      p.enabled ? 1 : 0,
      JSON.stringify(p.models),
      nextOrder,
    );
    if (res.changes > 0) {
      nextOrder += 1;
    }
  }
  setKv('seeded_providers_v2', true);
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

export function replaceMemoryVectors(rows: MemoryVectorRow[]): void {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM memory_vectors').run();
    const stmt = db.prepare(
      'INSERT OR REPLACE INTO memory_vectors (path, line, text, vec, updated_ms) VALUES (?, ?, ?, ?, ?)',
    );
    const now = Date.now();
    for (const row of rows) stmt.run(row.path, row.line, row.text, row.vec, now);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function listMemoryVectors(): MemoryVectorRow[] {
  const rows = db.prepare('SELECT path, line, text, vec FROM memory_vectors').all() as Array<{
    path: string;
    line: number;
    text: string;
    vec: Uint8Array;
  }>;
  return rows.map((r) => ({ path: r.path, line: r.line, text: r.text, vec: Buffer.from(r.vec) }));
}

export function countMemoryVectors(): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM memory_vectors').get() as { n: number } | undefined;
  return row?.n ?? 0;
}

export function setKv(key: string, value: unknown): void {
  db.prepare('INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)').run(
    key,
    JSON.stringify(value),
  );
}

seedIfEmpty();
syncBuiltinProvidersV2();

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
export function listDevices(): Device[] {
  const rows = db
    .prepare('SELECT data, password_enc, is_real FROM devices ORDER BY is_real DESC, sort_order ASC')
    .all() as Array<{ data: string; password_enc: string; is_real: number }>;
  return rows.map((r) => {
    const parsed = JSON.parse(r.data) as Device;
    const { password: _drop, ...safe } = parsed;
    return {
      ...safe,
      password: '',
      hasPassword: Boolean(r.password_enc),
      isReal: r.is_real === 1 || Boolean(parsed.isReal),
    };
  });
}

export function getDevicePublic(id: string): Device | null {
  const row = db
    .prepare('SELECT data, password_enc, is_real FROM devices WHERE id = ?')
    .get(id) as { data: string; password_enc: string; is_real: number } | undefined;
  if (!row) return null;
  const parsed = JSON.parse(row.data) as Device;
  const { password: _drop, ...safe } = parsed;
  return {
    ...safe,
    password: '',
    hasPassword: Boolean(row.password_enc),
    isReal: row.is_real === 1 || Boolean(parsed.isReal),
  };
}

export function getDeviceInternal(id: string): { device: Device; password: string; isReal: boolean } | null {
  const row = db
    .prepare('SELECT data, password_enc, is_real FROM devices WHERE id = ?')
    .get(id) as { data: string; password_enc: string; is_real: number } | undefined;
  if (!row) return null;
  const parsed = JSON.parse(row.data) as Device;
  return {
    device: parsed,
    password: row.password_enc ? decryptSecret(row.password_enc) : '',
    isReal: row.is_real === 1 || Boolean(parsed.isReal),
  };
}

export function upsertDevice(
  device: Device,
  opts?: { password?: string; agentTokenHash?: string; isReal?: boolean },
): Device {
  const existing = db
    .prepare('SELECT password_enc, agent_token_hash, is_real, sort_order FROM devices WHERE id = ?')
    .get(device.id) as
    | { password_enc: string; agent_token_hash: string; is_real: number; sort_order: number }
    | undefined;

  const { password: inlinePass, ...cleanDev } = device;
  const rawPass = opts?.password !== undefined ? opts.password : inlinePass;
  const passwordEnc =
    rawPass && rawPass.trim()
      ? encryptSecret(rawPass.trim())
      : existing?.password_enc || '';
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
  db.prepare(
    'INSERT OR REPLACE INTO devices (id, data, password_enc, agent_token_hash, is_real, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(device.id, JSON.stringify(stored), passwordEnc, tokenHash, isRealVal, sortOrder);

  return { ...stored, hasPassword: Boolean(passwordEnc) };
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
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    fp: r.fp,
    added: r.added,
    kind: (r.kind as KeychainItem['kind']) || 'key',
    username: r.username || undefined,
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
  const pkEnc = item.privateKey ? encryptSecret(item.privateKey) : '';
  const ppEnc = item.passphrase ? encryptSecret(item.passphrase) : '';
  db.prepare(
    'INSERT INTO keychain (id, name, type, fp, added, kind, username, private_key_enc, passphrase_enc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    item.name,
    item.type,
    item.fp,
    item.added,
    item.kind || 'key',
    item.username || '',
    pkEnc,
    ppEnc,
  );
  return {
    id,
    name: item.name,
    type: item.type,
    fp: item.fp,
    added: item.added,
    kind: item.kind || 'key',
    username: item.username,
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
export function issuePairingCode(baseUrl: string): PairingInfo {
  const code = generatePairingCode();
  const now = Date.now();
  db.prepare('INSERT INTO pairing_codes (code, created_ms, expires_ms, used) VALUES (?, ?, ?, 0)').run(
    code,
    now,
    now + 24 * 60 * 60 * 1000,
  );
  const existing = getKv<PairingInfo>('pairing') || INITIAL_PAIRING;
  const cleanOrigin = baseUrl.replace(/\/$/, '');
  const next: PairingInfo = {
    ...existing,
    code,
    ttl: '配对成功后失效',
    expiresAt: now + 24 * 60 * 60 * 1000,
    commands: {
      windows: `irm ${cleanOrigin}/api/agent/install.ps1?code=${code} | iex`,
      linux: `curl -fsSL "${cleanOrigin}/api/agent/install.sh?code=${code}" | bash`,
    },
  };
  setKv('pairing', next);
  return next;
}

export function redeemPairingCode(code: string): boolean {
  const clean = code.trim().toUpperCase();
  if (!clean) return false;
  const now = Date.now();
  const res = db
    .prepare(
      'UPDATE pairing_codes SET used = 1 WHERE code = ? AND used = 0 AND expires_ms > ?',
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
  const pairing = getKv<PairingInfo>('pairing') || INITIAL_PAIRING;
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
    audits: getKv<AuditEntry[]>('audits') || INITIAL_AUDIT,
    keychain: listKeychainMasked(),
    pfRules: getKv<PortForwardRule[]>('pfRules') || INITIAL_PF_RULES,
    snippets: getKv<SnippetItem[]>('snippets') || INITIAL_SNIPPETS,
    knownHosts: getKv<KnownHost[]>('knownHosts') || INITIAL_KNOWN_HOSTS,
    connLogs: getKv<ConnLog[]>('connLogs') || INITIAL_CONN_LOGS,
    channels: getKv<NetworkChannelConfig[]>('channels') || INITIAL_NETWORK_CHANNELS,
    pairing: dynamicPairing,
  };
}
