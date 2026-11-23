import type { DatabaseSync } from 'node:sqlite';
import { backfillMachineBindings, ensureLocalMachine } from './identity.ts';

export const MACHINE_SCHEMA_VERSION = '2026-11-machine-01';
export const MACHINE_BACKFILL_VERSION = '2026-11-machine-02';

export interface MachineInitStatus {
  status: 'pending' | 'ok' | 'failed';
  at?: number;
  error?: string;
  applied?: string[];
}

let initStatus: MachineInitStatus = { status: 'pending' };

export function getMachineInitStatus(): MachineInitStatus {
  return initStatus;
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
 * 机器层初始化。Schema 与回填在同一个事务里：
 * 任何一步失败都会整体回滚，不留下半张表、半列或版本记录。
 * 失败不阻塞 Hub 启动，旧 Devices 功能照常。
 */
export function runMachineMigrations(db: DatabaseSync): {
  status: 'ok' | 'failed';
  applied: string[];
  error?: string;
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
    // 状态写入必须与 Schema/回填同一个事务：避免 COMMIT 成功后 kv 写入失败，
    // 造成“实际已迁移但状态标 failed”的不一致。
    if (kvRead(db, 'machineLayerEnabled') === null) {
      kvWrite(db, 'machineLayerEnabled', true);
    }
    const nextStatus: MachineInitStatus = { status: 'ok', at: Date.now(), applied };
    kvWrite(db, 'machineLayerInit', nextStatus);
    db.exec('COMMIT');
    initStatus = nextStatus;
    return { status: 'ok', applied };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // transaction may not have started
    }
    const message = err instanceof Error ? err.message : String(err);
    initStatus = { status: 'failed', at: Date.now(), error: message, applied: [] };
    try {
      kvWrite(db, 'machineLayerInit', initStatus);
    } catch {
      // kv table should exist; ignore if it does not
    }
    return { status: 'failed', applied: [], error: message };
  }
}
