import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { machineExists } from './identity.ts';
import { isMachineLayerEnabled } from './migrations.ts';
import {
  KnowledgePathError,
  normalizeKnowledgePath,
  resolveKnowledgePath,
} from './knowledgePaths.ts';

export type KnowledgeOrigin = 'user' | 'observed' | 'agent' | 'imported';
export type KnowledgeStatus = 'proposed' | 'approved' | 'archived';
export type KnowledgeRisk = 'normal' | 'dangerous';

export interface KnowledgeMeta {
  title: string;
  origin: KnowledgeOrigin;
  status: KnowledgeStatus;
  risk: KnowledgeRisk;
  verified?: string;
  verifiedBy?: string;
}

export interface KnowledgeDoc extends KnowledgeMeta {
  machineId: string;
  path: string;
  body: string;
  content: string;
  verifiedMs: number | null;
  contentHash: string;
  updatedMs: number;
  needsReview: boolean;
}

export class KnowledgeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function knowledgeErrorStatus(code: string): number {
  if (code === 'knowledge_unavailable') return 503;
  if (code === 'machine_not_found' || code === 'knowledge_not_found') return 404;
  if (code === 'knowledge_conflict' || code === 'base_hash_required') return 409;
  if (code === 'knowledge_failed') return 500;
  return 400;
}

const ORIGINS = new Set<KnowledgeOrigin>(['user', 'observed', 'agent', 'imported']);
const STATUSES = new Set<KnowledgeStatus>(['proposed', 'approved', 'archived']);
const RISKS = new Set<KnowledgeRisk>(['normal', 'dangerous']);
const REVIEW_DAYS = 90;

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function cleanLine(value: unknown, max = 300): string {
  return String(value ?? '')
    .replace(/[\r\n\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

function splitFrontmatter(content: string): { meta: Record<string, string>; body: string } {
  const text = String(content ?? '');
  if (!text.startsWith('---\n') && !text.startsWith('---\r\n')) {
    return { meta: {}, body: text };
  }
  const normalized = text.replace(/\r\n/g, '\n');
  const end = normalized.indexOf('\n---\n', 4);
  if (end < 0) return { meta: {}, body: text };
  const rawMeta = normalized.slice(4, end);
  const body = normalized.slice(end + 5);
  const meta: Record<string, string> = {};
  for (const line of rawMeta.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf(':');
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) meta[key] = value;
  }
  return { meta, body };
}

function titleFromBody(body: string, filePath: string): string {
  const heading = body.match(/^#\s+(.+)$/m)?.[1];
  if (heading) return cleanLine(heading, 200);
  return cleanLine(path.posix.basename(filePath, '.md'), 200) || 'Untitled';
}

function parseKnowledge(
  machineId: string,
  relPath: string,
  content: string,
  updatedMs: number,
): KnowledgeDoc {
  const { meta, body } = splitFrontmatter(content);
  const origin = ORIGINS.has(meta.origin as KnowledgeOrigin)
    ? (meta.origin as KnowledgeOrigin)
    : 'user';
  const status = STATUSES.has(meta.status as KnowledgeStatus)
    ? (meta.status as KnowledgeStatus)
    : 'proposed';
  const risk = RISKS.has(meta.risk as KnowledgeRisk) ? (meta.risk as KnowledgeRisk) : 'normal';
  const verifiedMs = meta.verified ? Date.parse(meta.verified) : NaN;
  return {
    machineId,
    path: relPath,
    title: cleanLine(meta.title, 200) || titleFromBody(body, relPath),
    body,
    content,
    origin,
    status,
    risk,
    verified: meta.verified ? cleanLine(meta.verified, 40) : undefined,
    verifiedBy: meta.verified_by ? cleanLine(meta.verified_by, 120) : undefined,
    verifiedMs: Number.isFinite(verifiedMs) ? verifiedMs : null,
    contentHash: sha256(content),
    updatedMs,
    needsReview:
      status === 'proposed' && updatedMs > 0 && Date.now() - updatedMs > REVIEW_DAYS * 86400000,
  };
}

function serializeKnowledge(meta: KnowledgeMeta, body: string): string {
  const lines = [
    '---',
    `title: ${cleanLine(meta.title, 200)}`,
    `origin: ${meta.origin}`,
    `status: ${meta.status}`,
    `risk: ${meta.risk}`,
  ];
  if (meta.verified) lines.push(`verified: ${cleanLine(meta.verified, 40)}`);
  if (meta.verifiedBy) lines.push(`verified_by: ${cleanLine(meta.verifiedBy, 120)}`);
  lines.push('---', body.replace(/\r\n/g, '\n'));
  return lines.join('\n');
}

function kvStatusFailed(db: DatabaseSync, key: string): boolean {
  try {
    const row = db.prepare('SELECT value FROM kv_store WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (!row) return false;
    const parsed = JSON.parse(row.value) as { status?: string };
    return parsed?.status === 'failed';
  } catch {
    return false;
  }
}

function tableExists(db: DatabaseSync, name: string): boolean {
  try {
    return Boolean(
      db.prepare('SELECT 1 as ok FROM sqlite_master WHERE name = ?').get(name),
    );
  } catch {
    return false;
  }
}

export function knowledgeLayerReady(db: DatabaseSync): boolean {
  return (
    isMachineLayerEnabled(db) &&
    !kvStatusFailed(db, 'machineLayerInit') &&
    !kvStatusFailed(db, 'machineKnowledgeInit') &&
    tableExists(db, 'machine_knowledge_index') &&
    tableExists(db, 'machine_knowledge_fts') &&
    tableExists(db, 'machine_knowledge_dirty')
  );
}

function assertReady(db: DatabaseSync): void {
  if (!knowledgeLayerReady(db)) throw new KnowledgeError('knowledge_unavailable', 'knowledge layer unavailable');
}

function assertMachine(db: DatabaseSync, machineId: string): void {
  if (!machineExists(db, machineId)) throw new KnowledgeError('machine_not_found', 'machine not found');
}

function atomicWrite(absPath: string, content: string): void {
  const dir = path.dirname(absPath);
  const tmp = path.join(dir, `.${path.basename(absPath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, absPath);
    try {
      const dirFd = fs.openSync(dir, 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch {
      // 目录 fsync 不是所有平台都支持；文件本身已 fsync + rename
    }
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
    throw err;
  }
}

function markDirty(db: DatabaseSync, machineId: string, relPath: string, reason: string): void {
  try {
    db.prepare(
      `INSERT INTO machine_knowledge_dirty (machine_id, path, reason, ts_ms)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(machine_id, path) DO UPDATE SET reason = excluded.reason, ts_ms = excluded.ts_ms`,
    ).run(machineId, relPath, reason.slice(0, 200), Date.now());
  } catch {
    // 索引失败已经发生，dirty 写入再失败只能留日志
    console.warn('[machine-knowledge] failed to mark dirty:', machineId, relPath);
  }
}

function indexOne(db: DatabaseSync, doc: KnowledgeDoc): boolean {
  try {
    db.exec('BEGIN IMMEDIATE');
    db.prepare(
      `INSERT INTO machine_knowledge_index
        (machine_id, path, title, body, origin, status, risk, verified_ms, verified_by, content_hash, updated_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(machine_id, path) DO UPDATE SET
         title = excluded.title, body = excluded.body, origin = excluded.origin,
         status = excluded.status, risk = excluded.risk, verified_ms = excluded.verified_ms,
         verified_by = excluded.verified_by, content_hash = excluded.content_hash,
         updated_ms = excluded.updated_ms`,
    ).run(
      doc.machineId,
      doc.path,
      doc.title,
      doc.body,
      doc.origin,
      doc.status,
      doc.risk,
      doc.verifiedMs,
      doc.verifiedBy || null,
      doc.contentHash,
      doc.updatedMs,
    );
    db.prepare('DELETE FROM machine_knowledge_fts WHERE machine_id = ? AND path = ?').run(
      doc.machineId,
      doc.path,
    );
    db.prepare(
      'INSERT INTO machine_knowledge_fts (machine_id, path, title, body) VALUES (?, ?, ?, ?)',
    ).run(doc.machineId, doc.path, doc.title, doc.body);
    db.prepare('DELETE FROM machine_knowledge_dirty WHERE machine_id = ? AND path = ?').run(
      doc.machineId,
      doc.path,
    );
    db.exec('COMMIT');
    return true;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    markDirty(db, doc.machineId, doc.path, err instanceof Error ? err.message : 'index_failed');
    return false;
  }
}

function readDoc(machineId: string, relPath: string, absPath: string): KnowledgeDoc {
  const content = fs.readFileSync(absPath, 'utf8');
  const st = fs.statSync(absPath);
  return parseKnowledge(machineId, relPath, content, Math.round(st.mtimeMs));
}

export function readKnowledge(db: DatabaseSync, machineId: string, rawPath: unknown): KnowledgeDoc {
  assertReady(db);
  assertMachine(db, machineId);
  const resolved = resolveKnowledgePath(machineId, rawPath);
  if (!fs.existsSync(resolved.absPath)) {
    throw new KnowledgeError('knowledge_not_found', 'knowledge file not found');
  }
  return readDoc(machineId, resolved.relativePath, resolved.absPath);
}

function walkKnowledgeFiles(root: string, limit = 2000): string[] {
  const out: string[] = [];
  if (!fs.existsSync(root)) return out;
  const walk = (dir: string): void => {
    if (out.length >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        out.push(abs);
      }
    }
  };
  walk(root);
  return out;
}

export function listKnowledge(
  db: DatabaseSync,
  machineId: string,
  opts: { q?: string; limit?: number } = {},
): KnowledgeDoc[] {
  assertReady(db);
  assertMachine(db, machineId);
  const root = resolveKnowledgePath(machineId, 'README.md').root;
  const rawLimit = Number(opts.limit);
  const limit =
    opts.limit === undefined
      ? 100
      : Math.min(200, Math.max(1, Math.round(Number.isFinite(rawLimit) ? rawLimit : 100)));
  const q = String(opts.q || '').trim();
  if (q) return searchKnowledge(db, machineId, q, limit);
  const docs: KnowledgeDoc[] = [];
  for (const abs of walkKnowledgeFiles(root)) {
    if (docs.length >= limit) break;
    try {
      const rel = path.relative(root, abs).split(path.sep).join('/');
      const st = fs.statSync(abs);
      docs.push(parseKnowledge(machineId, rel, fs.readFileSync(abs, 'utf8'), Math.round(st.mtimeMs)));
    } catch {
      // 单个坏文件不影响列表
    }
  }
  docs.sort((a, b) => b.updatedMs - a.updatedMs || a.path.localeCompare(b.path));
  return docs;
}

function ftsQuery(q: string): string {
  return q
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((term) => `"${term.replace(/"/g, '""')}"`)
    .join(' ');
}

export function listApprovedDangerous(
  db: DatabaseSync,
  machineId: string,
  limit = 8,
): Array<{ title: string; path: string }> {
  assertReady(db);
  assertMachine(db, machineId);
  const rows = db
    .prepare(
      `SELECT title, path FROM machine_knowledge_index
       WHERE machine_id = ? AND status = 'approved' AND risk = 'dangerous'
         AND verified_ms IS NOT NULL
       ORDER BY updated_ms DESC LIMIT ?`,
    )
    .all(machineId, Math.min(20, Math.max(1, Math.round(limit)))) as Array<{
    title: string;
    path: string;
  }>;
  return rows.map((row) => ({ title: String(row.title), path: String(row.path) }));
}

export function searchKnowledge(
  db: DatabaseSync,
  machineId: string,
  q: string,
  limit = 20,
): KnowledgeDoc[] {
  assertReady(db);
  assertMachine(db, machineId);
  const query = ftsQuery(String(q || '').trim());
  if (!query) return [];
  try {
    const rows = db
      .prepare(
        `SELECT path FROM machine_knowledge_fts
         WHERE machine_id = ? AND machine_knowledge_fts MATCH ?
         ORDER BY rank LIMIT ?`,
      )
      .all(
        machineId,
        query,
        Math.min(100, Math.max(1, Math.round(Number.isFinite(Number(limit)) ? Number(limit) : 20))),
      ) as Array<{ path: string }>;
    const out: KnowledgeDoc[] = [];
    for (const row of rows) {
      try {
        out.push(readKnowledge(db, machineId, row.path));
      } catch {
        // 索引里的文件可能已被删除；rebuild 会清理
      }
    }
    if (out.length) return out;
    // FTS 对中文分词不理想：没有命中时用文件扫描兜底
  } catch {
    // FTS 查询语法/索引异常时退回文件扫描，不让搜索整体失败
  }
  const terms = String(q)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
  return listKnowledge(db, machineId, { limit }).filter((doc) => {
    const haystack = `${doc.title}\n${doc.body}\n${doc.path}`.toLowerCase();
    return terms.some((term) => haystack.includes(term));
  });
}

export interface WriteKnowledgeInput {
  path: unknown;
  content: string;
  title?: string;
  origin?: KnowledgeOrigin;
  risk?: KnowledgeRisk;
  baseHash?: string;
  actor: 'user' | 'agent';
}

export function writeKnowledge(db: DatabaseSync, machineId: string, input: WriteKnowledgeInput): KnowledgeDoc {
  assertReady(db);
  assertMachine(db, machineId);
  const resolved = resolveKnowledgePath(machineId, input.path);
  const exists = fs.existsSync(resolved.absPath);
  let existing: KnowledgeDoc | null = null;
  if (exists) {
    existing = readDoc(machineId, resolved.relativePath, resolved.absPath);
    if (!input.baseHash) {
      throw new KnowledgeError('base_hash_required', 'baseHash is required when updating a file');
    }
    if (input.baseHash !== existing.contentHash) {
      throw new KnowledgeError('knowledge_conflict', 'knowledge file changed; reload and retry');
    }
  }

  const submitted = splitFrontmatter(String(input.content ?? ''));
  const body = submitted.body;
  const origin: KnowledgeOrigin =
    input.actor === 'agent'
      ? 'agent'
      : input.origin === 'agent'
        ? 'user' // 用户 API 不能伪装成 Agent 来源；Agent 走独立工具
        : input.origin && ORIGINS.has(input.origin)
          ? input.origin
          : 'user';
  const risk: KnowledgeRisk = input.risk && RISKS.has(input.risk) ? input.risk : 'normal';
  // 普通写入和 Agent 提案都只能是 proposed；approved 只能走 approveKnowledge。
  const meta: KnowledgeMeta = {
    title:
      cleanLine(input.title, 200) ||
      cleanLine(submitted.meta.title, 200) ||
      titleFromBody(body, resolved.relativePath),
    origin,
    status: 'proposed',
    risk,
  };
  const content = serializeKnowledge(meta, body);
  atomicWrite(resolved.absPath, content);
  const st = fs.statSync(resolved.absPath);
  const doc = parseKnowledge(machineId, resolved.relativePath, content, Math.round(st.mtimeMs));
  indexOne(db, doc);
  return doc;
}

export function approveKnowledge(
  db: DatabaseSync,
  machineId: string,
  rawPath: unknown,
  verifiedBy: string,
  baseHash?: string,
): KnowledgeDoc {
  assertReady(db);
  assertMachine(db, machineId);
  const resolved = resolveKnowledgePath(machineId, rawPath);
  if (!fs.existsSync(resolved.absPath)) {
    throw new KnowledgeError('knowledge_not_found', 'knowledge file not found');
  }
  const existing = readDoc(machineId, resolved.relativePath, resolved.absPath);
  if (baseHash && baseHash !== existing.contentHash) {
    throw new KnowledgeError('knowledge_conflict', 'knowledge file changed; reload and retry');
  }
  const now = new Date();
  const meta: KnowledgeMeta = {
    title: existing.title,
    origin: existing.origin,
    status: 'approved',
    risk: existing.risk,
    verified: now.toISOString(),
    verifiedBy: cleanLine(verifiedBy, 120) || 'owner',
  };
  const content = serializeKnowledge(meta, existing.body);
  atomicWrite(resolved.absPath, content);
  const st = fs.statSync(resolved.absPath);
  const doc = parseKnowledge(machineId, resolved.relativePath, content, Math.round(st.mtimeMs));
  indexOne(db, doc);
  return doc;
}

export function archiveKnowledge(
  db: DatabaseSync,
  machineId: string,
  rawPath: unknown,
  baseHash?: string,
): KnowledgeDoc {
  assertReady(db);
  assertMachine(db, machineId);
  const resolved = resolveKnowledgePath(machineId, rawPath);
  if (!fs.existsSync(resolved.absPath)) {
    throw new KnowledgeError('knowledge_not_found', 'knowledge file not found');
  }
  const existing = readDoc(machineId, resolved.relativePath, resolved.absPath);
  if (baseHash && baseHash !== existing.contentHash) {
    throw new KnowledgeError('knowledge_conflict', 'knowledge file changed; reload and retry');
  }
  const meta: KnowledgeMeta = {
    title: existing.title,
    origin: existing.origin,
    status: 'archived',
    risk: existing.risk,
    verified: existing.verified,
    verifiedBy: existing.verifiedBy,
  };
  const content = serializeKnowledge(meta, existing.body);
  atomicWrite(resolved.absPath, content);
  const st = fs.statSync(resolved.absPath);
  const doc = parseKnowledge(machineId, resolved.relativePath, content, Math.round(st.mtimeMs));
  indexOne(db, doc);
  return doc;
}

export function deleteKnowledge(
  db: DatabaseSync,
  machineId: string,
  rawPath: unknown,
): { path: string; deleted: boolean } {
  assertReady(db);
  assertMachine(db, machineId);
  const resolved = resolveKnowledgePath(machineId, rawPath);
  let deleted = false;
  if (fs.existsSync(resolved.absPath)) {
    fs.unlinkSync(resolved.absPath);
    deleted = true;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM machine_knowledge_index WHERE machine_id = ? AND path = ?').run(
      machineId,
      resolved.relativePath,
    );
    db.prepare('DELETE FROM machine_knowledge_fts WHERE machine_id = ? AND path = ?').run(
      machineId,
      resolved.relativePath,
    );
    db.prepare('DELETE FROM machine_knowledge_dirty WHERE machine_id = ? AND path = ?').run(
      machineId,
      resolved.relativePath,
    );
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
  return { path: resolved.relativePath, deleted };
}

export function rebuildKnowledgeIndex(db: DatabaseSync, machineId: string): { indexed: number; dirty: number } {
  assertReady(db);
  assertMachine(db, machineId);
  const root = resolveKnowledgePath(machineId, 'README.md').root;
  let indexed = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM machine_knowledge_index WHERE machine_id = ?').run(machineId);
    db.prepare('DELETE FROM machine_knowledge_fts WHERE machine_id = ?').run(machineId);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw new KnowledgeError('index_rebuild_failed', err instanceof Error ? err.message : 'rebuild failed');
  }
  for (const abs of walkKnowledgeFiles(root)) {
    try {
      const rel = path.relative(root, abs).split(path.sep).join('/');
      normalizeKnowledgePath(rel);
      const st = fs.statSync(abs);
      const doc = parseKnowledge(machineId, rel, fs.readFileSync(abs, 'utf8'), Math.round(st.mtimeMs));
      if (indexOne(db, doc)) indexed += 1;
    } catch (err) {
      try {
        const rel = path.relative(root, abs).split(path.sep).join('/');
        markDirty(db, machineId, rel, err instanceof Error ? err.message : 'parse_failed');
      } catch {
        // ignore
      }
    }
  }
  const dirty = db
    .prepare('SELECT COUNT(*) as c FROM machine_knowledge_dirty WHERE machine_id = ?')
    .get(machineId) as { c: number };
  return { indexed, dirty: Number(dirty?.c || 0) };
}

/** 启动时全量扫描一次（修复文件写成功但索引未写的崩溃窗口），之后每 6 小时重试 dirty。 */
export function scanAllKnowledge(db: DatabaseSync): number {
  if (!knowledgeLayerReady(db)) return 0;
  const rows = db.prepare('SELECT id FROM machines').all() as Array<{ id: string }>;
  let scanned = 0;
  for (const row of rows) {
    try {
      rebuildKnowledgeIndex(db, row.id);
      scanned += 1;
    } catch {
      // 单台机器失败不影响其他机器
    }
  }
  return scanned;
}

export function startKnowledgeMaintenance(
  db: DatabaseSync,
  intervalMs = 6 * 3600_000,
): () => void {
  const run = () => {
    try {
      if (knowledgeLayerReady(db)) syncDirtyKnowledge(db);
    } catch (err) {
      console.warn(
        '[machine-knowledge] dirty sync failed:',
        err instanceof Error ? err.message : err,
      );
    }
  };
  const initial = setTimeout(() => {
    try {
      if (knowledgeLayerReady(db)) {
        scanAllKnowledge(db);
        syncDirtyKnowledge(db);
      }
    } catch (err) {
      console.warn(
        '[machine-knowledge] startup scan failed:',
        err instanceof Error ? err.message : err,
      );
    }
  }, 7000);
  initial.unref?.();
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return () => {
    clearTimeout(initial);
    clearInterval(timer);
  };
}

export function syncDirtyKnowledge(db: DatabaseSync, machineId?: string): number {
  assertReady(db);
  const rows = (
    machineId
      ? db
          .prepare('SELECT machine_id, path FROM machine_knowledge_dirty WHERE machine_id = ? LIMIT 200')
          .all(machineId)
      : db.prepare('SELECT machine_id, path FROM machine_knowledge_dirty LIMIT 200').all()
  ) as Array<{ machine_id: string; path: string }>;
  let synced = 0;
  for (const row of rows) {
    try {
      const resolved = resolveKnowledgePath(row.machine_id, row.path);
      if (!fs.existsSync(resolved.absPath)) {
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare('DELETE FROM machine_knowledge_dirty WHERE machine_id = ? AND path = ?').run(
            row.machine_id,
            row.path,
          );
          db.prepare('DELETE FROM machine_knowledge_index WHERE machine_id = ? AND path = ?').run(
            row.machine_id,
            row.path,
          );
          db.prepare('DELETE FROM machine_knowledge_fts WHERE machine_id = ? AND path = ?').run(
            row.machine_id,
            row.path,
          );
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore
          }
          throw err;
        }
        continue;
      }
      const doc = readDoc(row.machine_id, row.path, resolved.absPath);
      if (indexOne(db, doc)) synced += 1;
    } catch {
      // 保持 dirty，下一轮再试
    }
  }
  return synced;
}

export { KnowledgePathError };
