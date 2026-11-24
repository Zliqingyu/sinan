import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { machineExists, resolveDevice } from './identity.ts';
import {
  EVENT_CATEGORIES,
  EVENT_KINDS,
  eventTypeSpec,
  trustForSource,
  type EventActorType,
  type EventCategory,
  type EventExecutionResult,
  type EventRiskLevel,
  type EventSeverity,
  type EventSource,
  type EventTrust,
} from './eventTypes.ts';
import { filterDetail, redactText } from './redact.ts';

/** Agent 事件限流：每台机器每分钟/每天最多写入的 Agent 事件数。 */
export const AGENT_EVENT_RATE_LIMIT = 600;
export const AGENT_EVENT_DAILY_LIMIT = 50_000;
const AGENT_EVENT_WINDOW_MS = 60_000;
const agentEventWindows = new Map<string, number[]>();
const agentDailyCounts = new Map<string, { day: number; count: number }>();
const agentRateWarned = new Map<string, number>();

function warnAgentRateLimit(machineId: string, now: number): void {
  const lastWarn = agentRateWarned.get(machineId) || 0;
  if (now - lastWarn >= AGENT_EVENT_WINDOW_MS) {
    agentRateWarned.set(machineId, now);
    console.warn('[machine-events] agent event rate limit reached:', machineId);
  }
}

function allowAgentEvent(machineId: string): boolean {
  const now = Date.now();
  const day = Math.floor(now / 86_400_000);
  const daily = agentDailyCounts.get(machineId);
  if (!daily || daily.day !== day) {
    agentDailyCounts.set(machineId, { day, count: 0 });
  }
  const today = agentDailyCounts.get(machineId)!;
  if (today.count >= AGENT_EVENT_DAILY_LIMIT) {
    warnAgentRateLimit(machineId, now);
    return false;
  }
  const window = agentEventWindows.get(machineId) || [];
  while (window.length && now - window[0] >= AGENT_EVENT_WINDOW_MS) window.shift();
  if (window.length >= AGENT_EVENT_RATE_LIMIT) {
    agentEventWindows.set(machineId, window);
    warnAgentRateLimit(machineId, now);
    return false;
  }
  window.push(now);
  today.count += 1;
  agentEventWindows.set(machineId, window);
  return true;
}

export interface RecordEventInput {
  machineId?: string;
  deviceId?: string;
  actorType: EventActorType;
  actorId?: string;
  source: EventSource;
  kind: string;
  severity?: EventSeverity;
  riskLevel?: EventRiskLevel;
  approvalId?: string;
  approvedBy?: string;
  executionResult?: EventExecutionResult;
  summary: string;
  detail?: Record<string, unknown>;
  correlationId?: string;
  occurredMs?: number;
  dedupeKey?: string;
  retentionDays?: number;
  retainUntilMs?: number;
}

export interface MachineEvent {
  id: string;
  machineId: string;
  originMachineId: string;
  deviceId: string;
  actorType: EventActorType;
  actorId: string;
  source: EventSource;
  trust: EventTrust;
  kind: string;
  category: EventCategory;
  severity: EventSeverity;
  riskLevel: EventRiskLevel;
  approvalId: string | null;
  approvedBy: string | null;
  executionResult: EventExecutionResult | null;
  summary: string;
  detail: Record<string, unknown>;
  correlationId: string;
  occurredMs: number;
  recordedMs: number;
  timeSource: 'server' | 'agent' | 'derived';
  dedupeKey: string;
  retentionDays: number;
  retainUntilMs: number | null;
}

export interface ListEventsOptions {
  limit?: number;
  beforeTs?: number;
  beforeId?: string;
  category?: string;
  kind?: string;
  actorType?: string;
  sinceMs?: number;
  untilMs?: number;
}

export interface ListEventsResult {
  events: MachineEvent[];
  next: { beforeTs: number; beforeId: string } | null;
}

const SEVERITIES = new Set<EventSeverity>(['info', 'notice', 'warning', 'critical']);
const RISKS = new Set<EventRiskLevel>(['low', 'medium', 'high', 'critical']);
const RESULTS = new Set<EventExecutionResult>(['success', 'failed', 'denied', 'unknown']);
const ACTORS = new Set<EventActorType>(['user', 'agent', 'system']);
const SOURCES = new Set<EventSource>(['server', 'agent', 'user']);
const CATEGORIES = new Set<string>(EVENT_CATEGORIES);
const KINDS = new Set<string>(EVENT_KINDS);
const IDLE_ABORT_NOTE = '[machine-events]';

let cleanupRunning = false;

function machineLayerDisabled(db: DatabaseSync): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM kv_store WHERE key = 'machineLayerEnabled'")
      .get() as { value: string } | undefined;
    if (!row) return false;
    try {
      return JSON.parse(row.value) === false;
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

/** 成功/失败只能落一个结果，避免 finish 与 catch 重复记录。 */
export function createSingleOutcomeTracker(
  onOutcome: (ok: boolean) => void,
): { success: () => void; fail: () => void } {
  let settled = false;
  return {
    success: () => {
      if (settled) return;
      settled = true;
      onOutcome(true);
    },
    fail: () => {
      if (settled) return;
      settled = true;
      onOutcome(false);
    },
  };
}

export function eventsTableAvailable(db: DatabaseSync): boolean {
  try {
    const row = db
      .prepare("SELECT 1 as ok FROM sqlite_master WHERE type = 'table' AND name = 'machine_events'")
      .get() as { ok: number } | undefined;
    return Boolean(row?.ok);
  } catch {
    return false;
  }
}

const REQUIRED_EVENT_COLUMNS = new Set([
  'id','machine_id','origin_machine_id','device_id','actor_type','actor_id','source','trust',
  'kind','category','severity','risk_level','approval_id','approved_by','execution_result',
  'summary','detail_json','correlation_id','occurred_ms','recorded_ms','time_source',
  'dedupe_key','retention_days','retain_until_ms',
]);

export function eventsSchemaValid(db: DatabaseSync): boolean {
  if (!eventsTableAvailable(db)) return false;
  try {
    const cols = db.prepare('PRAGMA table_info(machine_events)').all() as Array<{ name: string }>;
    return [...REQUIRED_EVENT_COLUMNS].every((name) => cols.some((c) => c.name === name));
  } catch {
    return false;
  }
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

export function machineEventsReady(db: DatabaseSync): boolean {
  return (
    eventsSchemaValid(db) &&
    !kvStatusFailed(db, 'machineEventsInit') &&
    !kvStatusFailed(db, 'machineLayerInit') &&
    !machineLayerDisabled(db)
  );
}

function resolveMachineId(db: DatabaseSync, machineId?: string, deviceId?: string): string | null {
  if (machineId && machineId.trim()) {
    const id = machineId.trim();
    if (!machineExists(db, id)) return null;
    // 同时给了 deviceId 时必须与 machineId 指向同一台机器，防止串机
    if (deviceId && deviceId.trim()) {
      const result = resolveDevice(db, deviceId.trim());
      if (result.status !== 'resolved' || result.machineId !== id) return null;
    }
    return id;
  }
  if (deviceId && deviceId.trim()) {
    const result = resolveDevice(db, deviceId.trim());
    if (result.status !== 'resolved') return null;
    return machineExists(db, result.machineId) ? result.machineId : null;
  }
  return null;
}

function normalizeDedupeKey(key: string | undefined): string {
  const text = String(key || '').trim();
  if (!text) return '';
  return text.replace(/[\r\n\u0000-\u001f]/g, '').slice(0, 200);
}

export function recordMachineEvent(
  db: DatabaseSync,
  input: RecordEventInput,
): { ok: true; id: string; deduped: boolean } | { ok: false; reason: string } {
  try {
    if (!machineEventsReady(db)) return { ok: false, reason: 'events_unavailable' };
    const spec = eventTypeSpec(input.kind);
    if (!spec) return { ok: false, reason: 'unknown_kind' };
    if (!SOURCES.has(input.source) || !spec.sources.includes(input.source)) {
      return { ok: false, reason: 'source_not_allowed' };
    }
    if (!ACTORS.has(input.actorType)) return { ok: false, reason: 'bad_actor' };
    const machineId = resolveMachineId(db, input.machineId, input.deviceId);
    if (!machineId) return { ok: false, reason: 'unbound_machine' };
    if (input.source === 'agent' && !allowAgentEvent(machineId)) {
      return { ok: false, reason: 'rate_limited' };
    }

    const trust = trustForSource(input.source);
    const recordedMs = Date.now();
    let occurredMs = recordedMs;
    let timeSource: 'server' | 'agent' | 'derived' = 'server';
    if (input.source === 'agent') {
      const raw = Number(input.occurredMs);
      if (Number.isFinite(raw) && raw > 0) {
        const min = recordedMs - 5 * 60_000;
        const max = recordedMs + 60_000;
        const clamped = Math.min(max, Math.max(min, Math.round(raw)));
        occurredMs = clamped;
        timeSource = clamped === Math.round(raw) ? 'agent' : 'derived';
      } else {
        timeSource = 'derived';
      }
    }

    let severity: EventSeverity = spec.defaultSeverity || 'info';
    if (input.severity && SEVERITIES.has(input.severity)) severity = input.severity;
    if (input.source === 'agent' && severity === 'critical') severity = 'warning';

    let riskLevel: EventRiskLevel = 'low';
    if (input.source !== 'agent' && spec.allowRisk && input.riskLevel && RISKS.has(input.riskLevel)) {
      riskLevel = input.riskLevel;
    }
    const rawRetention = Number(input.retentionDays);
    let retentionDays =
      Number.isFinite(rawRetention) && rawRetention > 0
        ? Math.min(3650, Math.max(1, Math.round(rawRetention)))
        : 90;
    if (riskLevel === 'high' || riskLevel === 'critical') {
      retentionDays = Math.max(365, retentionDays);
    }
    const rawRetainUntil = Number(input.retainUntilMs);
    const retainUntilMs =
      Number.isFinite(rawRetainUntil) && rawRetainUntil > 0
        ? // 保留豁免不能超出这条事件自身的保留窗口，否则可永久逃避清理
          Math.min(Math.round(rawRetainUntil), recordedMs + retentionDays * 86400000)
        : null;
    const executionResult =
      input.executionResult && RESULTS.has(input.executionResult) ? input.executionResult : null;
    const detail = filterDetail(input.detail, spec.fields);
    const summary = redactText(input.summary || input.kind);
    const dedupeKey = normalizeDedupeKey(input.dedupeKey);
    const id = `evt_${crypto.randomBytes(12).toString('hex')}`;

    const result = db
      .prepare(
        `INSERT OR IGNORE INTO machine_events
          (id, machine_id, origin_machine_id, device_id, actor_type, actor_id, source, trust,
           kind, category, severity, risk_level, approval_id, approved_by, execution_result,
           summary, detail_json, correlation_id, occurred_ms, recorded_ms, time_source,
           dedupe_key, retention_days, retain_until_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        machineId,
        machineId,
        input.deviceId ? String(input.deviceId) : '',
        input.actorType,
        input.actorId ? String(input.actorId).slice(0, 120) : '',
        input.source,
        trust,
        input.kind,
        spec.category,
        severity,
        riskLevel,
        input.approvalId ? String(input.approvalId).slice(0, 120) : null,
        input.approvedBy ? String(input.approvedBy).slice(0, 120) : null,
        executionResult,
        summary,
        JSON.stringify(detail),
        input.correlationId ? String(input.correlationId).slice(0, 200) : '',
        occurredMs,
        recordedMs,
        timeSource,
        dedupeKey,
        retentionDays,
        retainUntilMs,
      );

    if (Number(result.changes) > 0) return { ok: true, id, deduped: false };
    if (dedupeKey) {
      const row = db
        .prepare('SELECT id FROM machine_events WHERE machine_id = ? AND dedupe_key = ?')
        .get(machineId, dedupeKey) as { id: string } | undefined;
      if (row?.id) return { ok: true, id: row.id, deduped: true };
    }
    return { ok: false, reason: 'insert_ignored' };
  } catch (err) {
    console.warn(
      IDLE_ABORT_NOTE,
      'write failed:',
      input.kind,
      err instanceof Error ? err.message : err,
    );
    return { ok: false, reason: 'write_failed' };
  }
}

export function listMachineEvents(
  db: DatabaseSync,
  machineId: string,
  opts: ListEventsOptions = {},
): ListEventsResult {
  if (!machineEventsReady(db)) throw new Error('events_unavailable');
  if (!machineExists(db, machineId)) throw new Error('machine_not_found');
  const rawLimit = Number(opts.limit);
  const limit =
    opts.limit === undefined
      ? 50
      : Math.min(200, Math.max(1, Math.round(Number.isFinite(rawLimit) ? rawLimit : 50)));
  const where: string[] = ['machine_id = ?'];
  const args: Array<string | number> = [machineId];

  if (opts.category) {
    if (!CATEGORIES.has(opts.category)) throw new Error('bad_category');
    where.push('category = ?');
    args.push(opts.category);
  }
  if (opts.kind) {
    if (!KINDS.has(opts.kind)) throw new Error('bad_kind');
    where.push('kind = ?');
    args.push(opts.kind);
  }
  if (opts.actorType) {
    if (!ACTORS.has(opts.actorType as EventActorType)) throw new Error('bad_actor');
    where.push('actor_type = ?');
    args.push(opts.actorType);
  }
  if (Number.isFinite(Number(opts.sinceMs))) {
    where.push('occurred_ms >= ?');
    args.push(Math.round(Number(opts.sinceMs)));
  }
  if (Number.isFinite(Number(opts.untilMs))) {
    where.push('occurred_ms <= ?');
    args.push(Math.round(Number(opts.untilMs)));
  }
  if (Number.isFinite(Number(opts.beforeTs)) && opts.beforeId) {
    where.push('(occurred_ms < ? OR (occurred_ms = ? AND id < ?))');
    args.push(Math.round(Number(opts.beforeTs)), Math.round(Number(opts.beforeTs)), String(opts.beforeId));
  }

  const rows = db
    .prepare(
      `SELECT * FROM machine_events
       WHERE ${where.join(' AND ')}
       ORDER BY occurred_ms DESC, id DESC
       LIMIT ?`,
    )
    .all(...args, limit) as Array<Record<string, unknown>>;

  const events = rows.map(mapRow);
  const last = events[events.length - 1];
  return {
    events,
    next: events.length === limit && last ? { beforeTs: last.occurredMs, beforeId: last.id } : null,
  };
}

function mapRow(row: Record<string, unknown>): MachineEvent {
  let detail: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row.detail_json || '{}')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      detail = parsed as Record<string, unknown>;
    }
  } catch {
    detail = {};
  }
  return {
    id: String(row.id),
    machineId: String(row.machine_id),
    originMachineId: String(row.origin_machine_id),
    deviceId: String(row.device_id || ''),
    actorType: row.actor_type as EventActorType,
    actorId: String(row.actor_id || ''),
    source: row.source as EventSource,
    trust: row.trust as EventTrust,
    kind: String(row.kind),
    category: row.category as EventCategory,
    severity: row.severity as EventSeverity,
    riskLevel: row.risk_level as EventRiskLevel,
    approvalId: row.approval_id ? String(row.approval_id) : null,
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    executionResult: row.execution_result
      ? (row.execution_result as EventExecutionResult)
      : null,
    summary: String(row.summary || ''),
    detail,
    correlationId: String(row.correlation_id || ''),
    occurredMs: Number(row.occurred_ms) || 0,
    recordedMs: Number(row.recorded_ms) || 0,
    timeSource: (row.time_source as 'server' | 'agent' | 'derived') || 'server',
    dedupeKey: String(row.dedupe_key || ''),
    retentionDays: Number(row.retention_days) || 90,
    retainUntilMs: row.retain_until_ms ? Number(row.retain_until_ms) : null,
  };
}

export function clearMachineEvents(
  db: DatabaseSync,
  machineId: string,
  beforeMs?: number,
): number {
  if (!machineEventsReady(db)) throw new Error('events_unavailable');
  if (!machineExists(db, machineId)) throw new Error('machine_not_found');
  const now = Date.now();
  const cutoff = Math.min(now, Number.isFinite(Number(beforeMs)) ? Number(beforeMs) : now);
  let deleted = 0;
  try {
    db.exec('BEGIN IMMEDIATE');
    const row = db
      .prepare(
        `SELECT COUNT(*) as c FROM machine_events
         WHERE machine_id = ? AND occurred_ms < ?
           AND (retain_until_ms IS NULL OR retain_until_ms < ?)
           AND risk_level NOT IN ('high','critical')`,
      )
      .get(machineId, cutoff, now) as { c: number };
    deleted = Number(row?.c || 0);
    db.prepare(
      `DELETE FROM machine_events
       WHERE machine_id = ? AND occurred_ms < ?
         AND (retain_until_ms IS NULL OR retain_until_ms < ?)
         AND risk_level NOT IN ('high','critical')`,
    ).run(machineId, cutoff, now);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    console.warn(IDLE_ABORT_NOTE, 'clear failed:', err instanceof Error ? err.message : err);
    throw new Error('clear_failed');
  }
  if (deleted > 0) {
    recordMachineEvent(db, {
      machineId,
      actorType: 'system',
      actorId: 'events-clear',
      source: 'server',
      kind: 'system.events_cleared',
      summary: `Cleared ${deleted} machine events`,
      detail: { deleted, beforeMs: cutoff },
      dedupeKey: `clear:${machineId}:${now}:${crypto.randomBytes(3).toString('hex')}`,
      retentionDays: 365,
    });
  }
  return deleted;
}

export function cleanupMachineEvents(db: DatabaseSync, now = Date.now()): number {
  if (cleanupRunning || !machineEventsReady(db)) return 0;
  cleanupRunning = true;
  try {
    let counts: Array<{ machine_id: string; c: number }> = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      counts = db
        .prepare(
          `SELECT machine_id, COUNT(*) as c
           FROM machine_events
           WHERE occurred_ms < ? - retention_days * 86400000
             AND (retain_until_ms IS NULL OR retain_until_ms < ?)
           GROUP BY machine_id`,
        )
        .all(now, now) as Array<{ machine_id: string; c: number }>;
      if (!counts.length) {
        db.exec('ROLLBACK');
        return 0;
      }
      db.prepare(
        `DELETE FROM machine_events
         WHERE occurred_ms < ? - retention_days * 86400000
           AND (retain_until_ms IS NULL OR retain_until_ms < ?)`,
      ).run(now, now);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      console.warn(IDLE_ABORT_NOTE, 'cleanup failed:', err instanceof Error ? err.message : err);
      return 0;
    }

    let total = 0;
    for (const row of counts) {
      const deleted = Number(row.c) || 0;
      total += deleted;
      recordMachineEvent(db, {
        machineId: row.machine_id,
        actorType: 'system',
        actorId: 'events-retention',
        source: 'server',
        kind: 'system.events_cleared',
        summary: `Retention removed ${deleted} machine events`,
        detail: { deleted, beforeMs: now },
        dedupeKey: `cleanup:${row.machine_id}:${now}:${crypto.randomBytes(3).toString('hex')}`,
        retentionDays: 365,
      });
    }
    return total;
  } catch (err) {
    console.warn(IDLE_ABORT_NOTE, 'cleanup failed:', err instanceof Error ? err.message : err);
    return 0;
  } finally {
    cleanupRunning = false;
  }
}

/** 启动后做一次清理，之后每 6 小时一次；写入失败不影响 Hub。 */
export function startEventMaintenance(db: DatabaseSync): () => void {
  const initial = setTimeout(() => {
    cleanupMachineEvents(db);
  }, 5000);
  initial.unref?.();
  const timer = setInterval(() => {
    cleanupMachineEvents(db);
  }, 6 * 3600_000);
  timer.unref?.();
  return () => {
    clearTimeout(initial);
    clearInterval(timer);
  };
}
