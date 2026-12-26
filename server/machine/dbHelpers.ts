import type { DatabaseSync } from 'node:sqlite';

export function kvGet(db: DatabaseSync, key: string): unknown {
  const row = db.prepare('SELECT value FROM kv_store WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as unknown;
  } catch {
    return null;
  }
}

export function kvSet(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare('INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
}

export function kvStatusFailed(db: DatabaseSync, key: string): boolean {
  const parsed = kvGet(db, key) as { status?: string } | null;
  return parsed?.status === 'failed';
}

export function tableExists(db: DatabaseSync, name: string): boolean {
  try {
    return Boolean(db.prepare('SELECT 1 as ok FROM sqlite_master WHERE name = ?').get(name));
  } catch {
    return false;
  }
}
