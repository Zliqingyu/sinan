import type { DatabaseSync } from 'node:sqlite';
import { backfillMachineBindings, ensureLocalMachine } from './identity.ts';
import { eventsSchemaValid } from './events.ts';

export const MACHINE_SCHEMA_VERSION = '2026-11-machine-01';
export const MACHINE_BACKFILL_VERSION = '2026-11-machine-02';
export const MACHINE_EVENTS_VERSION = '2026-11-machine-03';
export const MACHINE_FACTS_VERSION = '2026-11-machine-04';
export const MACHINE_KNOWLEDGE_VERSION = '2026-11-machine-05';
export const MACHINE_EXT_EXEC_VERSION = '2026-11-machine-06';

export interface MachineInitStatus {
  status: 'pending' | 'ok' | 'failed';
  at?: number;
  error?: string;
  applied?: string[];
}

let initStatus: MachineInitStatus = { status: 'pending' };
let eventsInitStatus: MachineInitStatus = { status: 'pending' };
let factsInitStatus: MachineInitStatus = { status: 'pending' };
let knowledgeInitStatus: MachineInitStatus = { status: 'pending' };

export function getMachineInitStatus(): MachineInitStatus {
  return initStatus;
}

export function getMachineEventsInitStatus(): MachineInitStatus {
  return eventsInitStatus;
}

function kvRead(db: DatabaseSync, key: string): unknown {
  try {
    const row = db.prepare('SELECT value FROM kv_store WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as unknown;
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

function kvWrite(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare('INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)').run(
    key,
    JSON.stringify(value),
  );
}

export function isMachineLayerEnabled(db: DatabaseSync): boolean {
  if (initStatus.status !== 'ok') return false;
  return kvRead(db, 'machineLayerEnabled') !== false;
}

function hasVersion(db: DatabaseSync, version: string): boolean {
  const row = db.prepare('SELECT 1 as ok FROM schema_migrations WHERE version = ?').get(version) as
    | { ok: number }
    | undefined;
  return Boolean(row?.ok);
}

function recordVersion(db: DatabaseSync, version: string): void {
  db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_ms) VALUES (?, ?)').run(
    version,
    Date.now(),
  );
}

function devicesHasMachineId(db: DatabaseSync): boolean {
  const cols = db.prepare('PRAGMA table_info(devices)').all() as Array<{ name: string }>;
  return cols.some((c) => c.name === 'machine_id');
}

function createEventsSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS machine_events (
      id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      origin_machine_id TEXT NOT NULL,
      device_id TEXT NOT NULL DEFAULT '',
      actor_type TEXT NOT NULL CHECK (actor_type IN ('user','agent','system')),
      actor_id TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL CHECK (source IN ('server','agent','user')),
      trust TEXT NOT NULL CHECK (trust IN ('verified','reported')),
      kind TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info'
        CHECK (severity IN ('info','notice','warning','critical')),
      risk_level TEXT NOT NULL DEFAULT 'low'
        CHECK (risk_level IN ('low','medium','high','critical')),
      approval_id TEXT,
      approved_by TEXT,
      execution_result TEXT
        CHECK (execution_result IS NULL OR execution_result IN ('success','failed','denied','unknown')),
      summary TEXT NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}',
      correlation_id TEXT NOT NULL DEFAULT '',
      occurred_ms INTEGER NOT NULL,
      recorded_ms INTEGER NOT NULL,
      time_source TEXT NOT NULL DEFAULT 'server'
        CHECK (time_source IN ('server','agent','derived')),
      dedupe_key TEXT NOT NULL DEFAULT '',
      retention_days INTEGER NOT NULL DEFAULT 90,
      retain_until_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_machine_events_timeline
      ON machine_events(machine_id, occurred_ms DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_machine_events_category
      ON machine_events(machine_id, category, occurred_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_machine_events_correlation
      ON machine_events(correlation_id) WHERE correlation_id <> '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_machine_events_dedupe
      ON machine_events(machine_id, dedupe_key) WHERE dedupe_key <> '';
    CREATE INDEX IF NOT EXISTS idx_machine_events_cleanup
      ON machine_events(occurred_ms, retention_days);
  `);
}

function createSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS machines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'unknown',
      identity_strength TEXT NOT NULL DEFAULT 'unknown'
        CHECK (identity_strength IN ('strong','weak','unknown')),
      tags_json TEXT NOT NULL DEFAULT '[]',
      env TEXT NOT NULL DEFAULT '',
      policy_json TEXT NOT NULL DEFAULT '{}',
      created_ms INTEGER NOT NULL,
      updated_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS machine_identifiers (
      id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      identifier_type TEXT NOT NULL,
      identifier_hash TEXT NOT NULL,
      strength TEXT NOT NULL CHECK (strength IN ('strong','weak')),
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','ambiguous')),
      source TEXT NOT NULL,
      verified_ms INTEGER,
      created_ms INTEGER NOT NULL,
      UNIQUE(identifier_type, identifier_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_machine_identifiers_machine
      ON machine_identifiers(machine_id);
    CREATE INDEX IF NOT EXISTS idx_machine_identifiers_lookup
      ON machine_identifiers(identifier_type, identifier_hash, state);

    CREATE TABLE IF NOT EXISTS machine_identity_conflicts (
      id TEXT PRIMARY KEY,
      identifier_type TEXT NOT NULL,
      identifier_hash TEXT NOT NULL,
      candidate_machine_ids_json TEXT NOT NULL,
      detected_ms INTEGER NOT NULL,
      resolved_ms INTEGER,
      resolution TEXT
    );
  `);
  if (!devicesHasMachineId(db)) {
    db.exec("ALTER TABLE devices ADD COLUMN machine_id TEXT NOT NULL DEFAULT ''");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_devices_machine ON devices(machine_id)');
}

/**
 * 旧版本的“扩展执行”开关只改界面、不参与执行判定。
 * 现在判定真正生效，升级时把已有设备设为开启，避免 Agent 突然全部被禁用；
 * 用户之后仍可在设备安全页逐台关闭。
 */
function enableExistingExtendedExecution(db: DatabaseSync): void {
  const rows = db.prepare('SELECT id, data FROM devices').all() as Array<{
    id: string;
    data: string;
  }>;
  const update = db.prepare('UPDATE devices SET data = ? WHERE id = ?');
  for (const row of rows) {
    let data: { sec?: Record<string, unknown> };
    try {
      data = JSON.parse(row.data) as { sec?: Record<string, unknown> };
    } catch {
      continue;
    }
    const sec = { extExec: true, roOutside: true, revoked: false, ...(data.sec || {}) };
    sec.extExec = true;
    data.sec = sec;
    update.run(JSON.stringify(data), row.id);
  }
}

/**
 * 机器层初始化。Schema 与回填在同一个事务里：
 * 任何一步失败都会整体回滚，不留下半张表、半列或版本记录。
 * 失败不阻塞 Hub 启动，旧 Devices 功能照常。
 */
export function runMachineMigrations(db: DatabaseSync): {
  status: 'ok' | 'failed';
  applied: string[];
  error?: string;
  eventsStatus?: 'ok' | 'failed';
  factsStatus?: 'ok' | 'failed';
  knowledgeStatus?: 'ok' | 'failed';
} {
  const applied: string[] = [];
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS kv_store (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_ms INTEGER NOT NULL
      );
    `);

    db.exec('BEGIN IMMEDIATE');
    createSchema(db);
    ensureLocalMachine(db);
    if (!hasVersion(db, MACHINE_BACKFILL_VERSION)) {
      backfillMachineBindings(db);
      recordVersion(db, MACHINE_BACKFILL_VERSION);
      applied.push(MACHINE_BACKFILL_VERSION);
    }
    if (!hasVersion(db, MACHINE_SCHEMA_VERSION)) {
      recordVersion(db, MACHINE_SCHEMA_VERSION);
      applied.push(MACHINE_SCHEMA_VERSION);
    }
    if (!hasVersion(db, MACHINE_EXT_EXEC_VERSION)) {
      enableExistingExtendedExecution(db);
      recordVersion(db, MACHINE_EXT_EXEC_VERSION);
      applied.push(MACHINE_EXT_EXEC_VERSION);
    }
    // 状态写入必须与 Schema/回填同一个事务：避免 COMMIT 成功后 kv 写入失败，
    // 造成“实际已迁移但状态标 failed”的不一致。
    if (kvRead(db, 'machineLayerEnabled') === null) {
      kvWrite(db, 'machineLayerEnabled', true);
    }
    const nextStatus: MachineInitStatus = { status: 'ok', at: Date.now(), applied };
    kvWrite(db, 'machineLayerInit', nextStatus);
    db.exec('COMMIT');
    initStatus = nextStatus;

    // 事件/事实/知识都是增量能力：各自独立事务。任一失败不拖垮 Step 1。
    const events = runEventsMigration(db);
    if (events.applied.length) applied.push(...events.applied);
    const facts = runFactsMigration(db);
    if (facts.applied.length) applied.push(...facts.applied);
    const knowledge = runKnowledgeMigration(db);
    if (knowledge.applied.length) applied.push(...knowledge.applied);
    return {
      status: 'ok',
      applied,
      eventsStatus: events.status,
      factsStatus: facts.status,
      knowledgeStatus: knowledge.status,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // transaction may not have started
    }
    const message = err instanceof Error ? err.message : String(err);
    initStatus = { status: 'failed', at: Date.now(), error: message, applied: [] };
    const unavailable: MachineInitStatus = {
      status: 'failed',
      at: Date.now(),
      error: 'machine layer unavailable',
      applied: [],
    };
    eventsInitStatus = unavailable;
    factsInitStatus = unavailable;
    knowledgeInitStatus = unavailable;
    try {
      kvWrite(db, 'machineLayerInit', initStatus);
    } catch {
      // kv table should exist; ignore if it does not
    }
    return {
      status: 'failed',
      applied: [],
      error: message,
      eventsStatus: 'failed',
      factsStatus: 'failed',
      knowledgeStatus: 'failed',
    };
  }
}

function createFactsSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS machine_facts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id TEXT NOT NULL,
      section TEXT NOT NULL,
      observed_ms INTEGER NOT NULL,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      expires_ms INTEGER,
      collector_version TEXT,
      data_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_facts_machine_section
      ON machine_facts(machine_id, section, observed_ms DESC);
  `);
}

function factsSchemaValidLocal(db: DatabaseSync): boolean {
  try {
    const cols = db.prepare('PRAGMA table_info(machine_facts)').all() as Array<{ name: string }>;
    const needed = [
      'id', 'machine_id', 'section', 'observed_ms', 'source', 'status',
      'expires_ms', 'collector_version', 'data_json',
    ];
    return needed.every((name) => cols.some((c) => c.name === name));
  } catch {
    return false;
  }
}

function runFactsMigration(db: DatabaseSync): {
  status: 'ok' | 'failed';
  applied: string[];
  error?: string;
} {
  try {
    db.exec('BEGIN IMMEDIATE');
    createFactsSchema(db);
    if (!factsSchemaValidLocal(db)) throw new Error('machine_facts schema invalid');
    const applied: string[] = [];
    if (!hasVersion(db, MACHINE_FACTS_VERSION)) {
      recordVersion(db, MACHINE_FACTS_VERSION);
      applied.push(MACHINE_FACTS_VERSION);
    }
    const nextStatus: MachineInitStatus = { status: 'ok', at: Date.now(), applied };
    kvWrite(db, 'machineFactsInit', nextStatus);
    db.exec('COMMIT');
    factsInitStatus = nextStatus;
    return { status: 'ok', applied };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    const message = err instanceof Error ? err.message : String(err);
    factsInitStatus = { status: 'failed', at: Date.now(), error: message, applied: [] };
    try {
      kvWrite(db, 'machineFactsInit', factsInitStatus);
    } catch {
      // ignore
    }
    return { status: 'failed', applied: [], error: message };
  }
}

function createKnowledgeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS machine_knowledge_index (
      machine_id TEXT NOT NULL,
      path TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      origin TEXT NOT NULL,
      status TEXT NOT NULL,
      risk TEXT NOT NULL,
      verified_ms INTEGER,
      verified_by TEXT,
      content_hash TEXT NOT NULL,
      updated_ms INTEGER NOT NULL,
      PRIMARY KEY (machine_id, path)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS machine_knowledge_fts USING fts5(
      machine_id UNINDEXED,
      path UNINDEXED,
      title,
      body
    );
    CREATE TABLE IF NOT EXISTS machine_knowledge_dirty (
      machine_id TEXT NOT NULL,
      path TEXT NOT NULL,
      reason TEXT NOT NULL,
      ts_ms INTEGER NOT NULL,
      PRIMARY KEY (machine_id, path)
    );
  `);
}

function knowledgeSchemaValidLocal(db: DatabaseSync): boolean {
  try {
    const cols = db.prepare('PRAGMA table_info(machine_knowledge_index)').all() as Array<{
      name: string;
    }>;
    const needed = [
      'machine_id', 'path', 'title', 'body', 'origin', 'status', 'risk',
      'verified_ms', 'verified_by', 'content_hash', 'updated_ms',
    ];
    if (!needed.every((name) => cols.some((c) => c.name === name))) return false;
    const fts = db
      .prepare("SELECT 1 as ok FROM sqlite_master WHERE name = 'machine_knowledge_fts'")
      .get() as { ok: number } | undefined;
    const dirty = db
      .prepare("SELECT 1 as ok FROM sqlite_master WHERE name = 'machine_knowledge_dirty'")
      .get() as { ok: number } | undefined;
    return Boolean(fts?.ok && dirty?.ok);
  } catch {
    return false;
  }
}

function runKnowledgeMigration(db: DatabaseSync): {
  status: 'ok' | 'failed';
  applied: string[];
  error?: string;
} {
  try {
    db.exec('BEGIN IMMEDIATE');
    createKnowledgeSchema(db);
    if (!knowledgeSchemaValidLocal(db)) throw new Error('machine_knowledge schema invalid');
    const applied: string[] = [];
    if (!hasVersion(db, MACHINE_KNOWLEDGE_VERSION)) {
      recordVersion(db, MACHINE_KNOWLEDGE_VERSION);
      applied.push(MACHINE_KNOWLEDGE_VERSION);
    }
    const nextStatus: MachineInitStatus = { status: 'ok', at: Date.now(), applied };
    kvWrite(db, 'machineKnowledgeInit', nextStatus);
    db.exec('COMMIT');
    knowledgeInitStatus = nextStatus;
    return { status: 'ok', applied };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    const message = err instanceof Error ? err.message : String(err);
    knowledgeInitStatus = { status: 'failed', at: Date.now(), error: message, applied: [] };
    try {
      kvWrite(db, 'machineKnowledgeInit', knowledgeInitStatus);
    } catch {
      // ignore
    }
    return { status: 'failed', applied: [], error: message };
  }
}

function runEventsMigration(db: DatabaseSync): {
  status: 'ok' | 'failed';
  applied: string[];
  error?: string;
} {
  try {
    db.exec('BEGIN IMMEDIATE');
    createEventsSchema(db);
    if (!eventsSchemaValid(db)) {
      throw new Error('machine_events schema invalid');
    }
    const applied: string[] = [];
    if (!hasVersion(db, MACHINE_EVENTS_VERSION)) {
      recordVersion(db, MACHINE_EVENTS_VERSION);
      applied.push(MACHINE_EVENTS_VERSION);
    }
    const nextStatus: MachineInitStatus = { status: 'ok', at: Date.now(), applied };
    kvWrite(db, 'machineEventsInit', nextStatus);
    db.exec('COMMIT');
    eventsInitStatus = nextStatus;
    return { status: 'ok', applied };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    const message = err instanceof Error ? err.message : String(err);
    eventsInitStatus = { status: 'failed', at: Date.now(), error: message, applied: [] };
    try {
      kvWrite(db, 'machineEventsInit', eventsInitStatus);
    } catch {
      // ignore
    }
    return { status: 'failed', applied: [], error: message };
  }
}
