import crypto from 'node:crypto';
import os from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import type { Device } from '../../src/types/sinan.ts';
import { normalizeHostName } from '../hostNames.ts';

export type IdentifierStrength = 'strong' | 'weak';
export type IdentifierSource = 'agent' | 'ssh' | 'local' | 'manual' | 'legacy';

export interface IdentifierRef {
  type: string;
  value: string;
  strength: IdentifierStrength;
  source: IdentifierSource;
}

export type ResolveResult =
  | { status: 'resolved'; machineId: string; via: IdentifierRef[] }
  | { status: 'unresolved' }
  | { status: 'needs_review'; candidates: string[]; identifiers: IdentifierRef[] };

interface ResolveInternal {
  candidates: string[];
  strongCandidates: string[];
  via: IdentifierRef[];
}

const STRONG_TYPES = new Set([
  'local_hub_id',
  'linux_machine_id',
  'darwin_platform_uuid',
  'windows_smbios_uuid',
  'agent_node_id',
]);

const LOCAL_CONNECTION_IDS = new Set(['__local__', 'local', 'localhost', '本机']);

export function isLocalConnectionId(value?: string): boolean {
  return LOCAL_CONNECTION_IDS.has(String(value || '').trim().toLowerCase());
}

function isLoopbackDevice(data: Device): boolean {
  const ip = String(data.ip || '').trim().toLowerCase();
  return ip === '127.0.0.1' || ip === 'localhost' || ip === '::1' || ip === '[::1]';
}

function hasAgentEvidence(data: Device): boolean {
  return Boolean(
    data.agentConnected ||
      data.agentRemote ||
      data.stdioAgent ||
      (data.agentVer && data.agentVer !== '—'),
  );
}

function deviceHostName(data: Device): string {
  return normalizeHostName(String(data.remoteHostname || data.name || ''));
}

function isSameHostAsHub(data: Device): boolean {
  const host = deviceHostName(data);
  return Boolean(host) && host === normalizeHostName(os.hostname());
}

/**
 * loopback 只用于“本机连接”。远程 Agent 走 SSH 隧道时 ip 也会是 127.0.0.1，
 * 不能因此并进 hub 本机；只有同一主机名（或没有 Agent 证据的旧本机条目）才允许。
 */
function mayUseLoopbackLocalBinding(data: Device): boolean {
  return isLoopbackDevice(data) && (!hasAgentEvidence(data) || isSameHostAsHub(data));
}

function isWrongLocalAgentBinding(
  data: Device,
  stored: string,
  localMachineId: string | null,
): boolean {
  return Boolean(
    localMachineId &&
      stored === localMachineId &&
      hasAgentEvidence(data) &&
      !isSameHostAsHub(data),
  );
}

export function hashIdentifier(value: string): string {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function normalizeIdentifier(ref: IdentifierRef): { type: string; hash: string } {
  return { type: ref.type, hash: hashIdentifier(String(ref.value).trim()) };
}

function kvGet(db: DatabaseSync, key: string): unknown {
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

function kvSet(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare('INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)').run(
    key,
    JSON.stringify(value),
  );
}

export function machineExists(db: DatabaseSync, machineId: string): boolean {
  if (!machineId) return false;
  const row = db.prepare('SELECT 1 as ok FROM machines WHERE id = ?').get(machineId) as
    | { ok: number }
    | undefined;
  return Boolean(row?.ok);
}

export function getLocalMachineId(db: DatabaseSync): string | null {
  const raw = kvGet(db, 'localMachineId');
  return typeof raw === 'string' && /^m_[0-9a-f]{32}$/.test(raw) ? raw : null;
}

function createMachine(
  db: DatabaseSync,
  id: string,
  name: string,
  strength: 'strong' | 'weak' | 'unknown',
  role = 'unknown',
): void {
  const now = Date.now();
  db.prepare(
    `INSERT INTO machines (id, name, role, identity_strength, tags_json, env, policy_json, created_ms, updated_ms)
     VALUES (?, ?, ?, ?, '[]', '', '{}', ?, ?)`,
  ).run(id, name || 'unknown machine', role, strength, now, now);
}

function recordConflict(
  db: DatabaseSync,
  type: string,
  hash: string,
  candidates: string[],
): string {
  const now = Date.now();
  const existing = db
    .prepare(
      `SELECT id FROM machine_identity_conflicts
       WHERE identifier_type = ? AND identifier_hash = ? AND resolved_ms IS NULL
       ORDER BY detected_ms DESC LIMIT 1`,
    )
    .get(type, hash) as { id: string } | undefined;
  if (existing?.id) {
    db.prepare('UPDATE machine_identity_conflicts SET candidate_machine_ids_json = ? WHERE id = ?').run(
      JSON.stringify(candidates),
      existing.id,
    );
    return existing.id;
  }
  const id = `conf-${crypto.randomBytes(8).toString('hex')}`;
  db.prepare(
    `INSERT INTO machine_identity_conflicts
       (id, identifier_type, identifier_hash, candidate_machine_ids_json, detected_ms, resolved_ms, resolution)
     VALUES (?, ?, ?, ?, ?, NULL, NULL)`,
  ).run(id, type, hash, JSON.stringify(candidates), now);
  return id;
}

export function registerIdentifier(
  db: DatabaseSync,
  machineId: string,
  ref: IdentifierRef,
): { ok: true } | { ok: false; conflictId: string; existingMachineIds: string[] } {
  if (!machineExists(db, machineId)) {
    return { ok: false, conflictId: '', existingMachineIds: [] };
  }
  const { type, hash } = normalizeIdentifier(ref);
  const now = Date.now();
  const id = `id_${crypto.randomBytes(8).toString('hex')}`;
  try {
    db.prepare(
      `INSERT INTO machine_identifiers
         (id, machine_id, identifier_type, identifier_hash, strength, state, source, verified_ms, created_ms)
       VALUES (?, ?, ?, ?, ?, 'active', ?, NULL, ?)`,
    ).run(id, machineId, type, hash, ref.strength, ref.source, now);
    if (ref.strength === 'strong') {
      db.prepare(
        `UPDATE machines SET identity_strength = 'strong', updated_ms = ?
         WHERE id = ? AND identity_strength != 'strong'`,
      ).run(now, machineId);
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/UNIQUE constraint failed/i.test(message)) throw err;
    const rows = db
      .prepare(
        'SELECT machine_id FROM machine_identifiers WHERE identifier_type = ? AND identifier_hash = ?',
      )
      .all(type, hash) as Array<{ machine_id: string }>;
    const existingMachineIds = Array.from(new Set(rows.map((r) => r.machine_id)));
    if (existingMachineIds.length === 1 && existingMachineIds[0] === machineId) {
      return { ok: true };
    }
    const conflictId = recordConflict(db, type, hash, existingMachineIds);
    return { ok: false, conflictId, existingMachineIds };
  }
}

function resolveInternal(db: DatabaseSync, refs: IdentifierRef[]): ResolveInternal {
  const seen = new Set<string>();
  const unique: Array<IdentifierRef & { hash: string }> = [];
  for (const ref of refs) {
    if (!ref.value || !String(ref.value).trim()) continue;
    const { type, hash } = normalizeIdentifier(ref);
    const key = `${type}\u0000${hash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ ...ref, type, hash });
  }
  if (!unique.length) return { candidates: [], strongCandidates: [], via: [] };

  const where = unique.map(() => '(identifier_type = ? AND identifier_hash = ?)').join(' OR ');
  const args: string[] = [];
  for (const ref of unique) args.push(ref.type, ref.hash);
  const rows = db
    .prepare(
      `SELECT machine_id, identifier_type, identifier_hash, strength
       FROM machine_identifiers
       WHERE state = 'active' AND (${where})`,
    )
    .all(...args) as Array<{
    machine_id: string;
    identifier_type: string;
    identifier_hash: string;
    strength: string;
  }>;

  const candidates = new Set<string>();
  const strongCandidates = new Set<string>();
  const matchedKeys = new Set<string>();
  for (const row of rows) {
    candidates.add(row.machine_id);
    if (row.strength === 'strong') strongCandidates.add(row.machine_id);
    matchedKeys.add(`${row.identifier_type}\u0000${row.identifier_hash}`);
  }
  const via = unique
    .filter((ref) => matchedKeys.has(`${ref.type}\u0000${ref.hash}`))
    .map(({ type, value, strength, source }) => ({ type, value, strength, source }));
  return {
    candidates: Array.from(candidates),
    strongCandidates: Array.from(strongCandidates),
    via,
  };
}

export function resolveIdentifiers(db: DatabaseSync, refs: IdentifierRef[]): ResolveResult {
  const r = resolveInternal(db, refs);
  if (!r.candidates.length) return { status: 'unresolved' };
  if (r.candidates.length > 1) {
    return { status: 'needs_review', candidates: r.candidates, identifiers: r.via };
  }
  if (r.strongCandidates.length > 0) {
    return { status: 'resolved', machineId: r.candidates[0], via: r.via };
  }
  return { status: 'needs_review', candidates: r.candidates, identifiers: r.via };
}

/** 旧设备 JSON 里的 machineId 只是线索，一律 weak。 */
export function classifyLegacyMachineId(value: string, data: Device): IdentifierRef | null {
  const trimmed = String(value || '').trim();
  if (!trimmed) return null;
  if (/^m_[0-9a-f]{8}$/i.test(trimmed)) {
    const hasAgentEvidence = Boolean(
      data.agentConnected || data.agentRemote || data.stdioAgent || (data.agentVer && data.agentVer !== '—'),
    );
    return {
      type: hasAgentEvidence ? 'legacy_hostname_sha1' : 'legacy_random_id',
      value: trimmed,
      strength: 'weak',
      source: 'legacy',
    };
  }
  if (/^m_auto_/i.test(trimmed)) {
    return { type: 'legacy_derived_id', value: trimmed, strength: 'weak', source: 'legacy' };
  }
  if (/^m_[0-9a-z]+$/i.test(trimmed)) {
    return { type: 'legacy_derived_id', value: trimmed, strength: 'weak', source: 'legacy' };
  }
  return { type: 'legacy_unknown_id', value: trimmed, strength: 'weak', source: 'legacy' };
}

export function collectDeviceIdentifiers(data: Device): IdentifierRef[] {
  const refs: IdentifierRef[] = [];
  const legacy = data.machineId ? classifyLegacyMachineId(String(data.machineId), data) : null;
  if (legacy) refs.push(legacy);
  const host = normalizeHostName(String(data.remoteHostname || data.name || ''));
  if (host) {
    refs.push({ type: 'hostname_hash', value: host, strength: 'weak', source: 'legacy' });
  }
  return refs;
}

export function ensureLocalMachine(db: DatabaseSync): string {
  let id = getLocalMachineId(db);
  if (!id) {
    id = `m_${crypto.randomBytes(16).toString('hex')}`;
    kvSet(db, 'localMachineId', id);
  }
  if (!machineExists(db, id)) {
    createMachine(db, id, os.hostname() || 'local hub', 'strong', 'workstation');
  }
  // local_hub_id 的值就是本机持久 id 本身；哈希后登记为 strong 标识
  const ref: IdentifierRef = { type: 'local_hub_id', value: id, strength: 'strong', source: 'local' };
  registerIdentifier(db, id, ref);
  return id;
}

export function keepSeparate(db: DatabaseSync, conflictId: string): boolean {
  const conflict = db
    .prepare(
      'SELECT identifier_type, identifier_hash, resolved_ms FROM machine_identity_conflicts WHERE id = ?',
    )
    .get(conflictId) as
    | { identifier_type: string; identifier_hash: string; resolved_ms: number | null }
    | undefined;
  if (!conflict || conflict.resolved_ms !== null) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE machine_identifiers SET state = 'ambiguous'
       WHERE identifier_type = ? AND identifier_hash = ? AND state = 'active'`,
    ).run(conflict.identifier_type, conflict.identifier_hash);
    db.prepare(
      `UPDATE machine_identity_conflicts
       SET resolution = 'keep_separate', resolved_ms = ?
       WHERE id = ? AND resolved_ms IS NULL`,
    ).run(Date.now(), conflictId);
    db.exec('COMMIT');
    return true;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}

export function resolveDevice(
  db: DatabaseSync,
  deviceId: string,
  extraIdentifiers?: IdentifierRef[],
): ResolveResult {
  const rawId = String(deviceId || '').trim();
  if (!rawId) return { status: 'unresolved' };

  if (isLocalConnectionId(rawId)) {
    const local = getLocalMachineId(db);
    if (local && machineExists(db, local)) {
      return {
        status: 'resolved',
        machineId: local,
        via: [{ type: 'local_hub_id', value: local, strength: 'strong', source: 'local' }],
      };
    }
    return { status: 'unresolved' };
  }

  const row = db.prepare('SELECT data, machine_id FROM devices WHERE id = ?').get(rawId) as
    | { data: string; machine_id: string }
    | undefined;
  if (!row) return { status: 'unresolved' };

  let data: Device;
  try {
    data = JSON.parse(row.data) as Device;
  } catch {
    return { status: 'unresolved' };
  }

  let stored = String(row.machine_id || '').trim();
  const localMachineId = getLocalMachineId(db);
  if (
    localMachineId &&
    machineExists(db, localMachineId) &&
    mayUseLoopbackLocalBinding(data) &&
    (!stored || stored === 'local' || stored === '__local__' || !machineExists(db, stored))
  ) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(localMachineId, rawId);
    return { status: 'resolved', machineId: localMachineId, via: [] };
  }
  if (isWrongLocalAgentBinding(data, stored, localMachineId)) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('', rawId);
    stored = '';
  }
  if (stored === 'local' || stored === '__local__') {
    const local = getLocalMachineId(db);
    if (local && machineExists(db, local)) {
      db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(local, rawId);
      stored = local;
    } else {
      return { status: 'needs_review', candidates: [], identifiers: [] };
    }
  }

  const refs = [...collectDeviceIdentifiers(data), ...(extraIdentifiers || [])];
  const r = resolveInternal(db, refs);

  if (stored) {
    if (!machineExists(db, stored)) {
      return {
        status: 'needs_review',
        candidates: Array.from(new Set([stored, ...r.candidates])),
        identifiers: r.via,
      };
    }
    if (r.candidates.length > 1) {
      return { status: 'needs_review', candidates: r.candidates, identifiers: r.via };
    }
    if (r.candidates.length === 1 && r.candidates[0] !== stored && r.strongCandidates.length > 0) {
      return {
        status: 'needs_review',
        candidates: Array.from(new Set([stored, r.candidates[0]])),
        identifiers: r.via,
      };
    }
    // weak 命中不同机器不能推翻已有绑定；绑定权威
    return { status: 'resolved', machineId: stored, via: r.via };
  }

  // 空绑定：只有唯一 strong 命中才允许懒回填
  if (r.candidates.length === 1 && r.strongCandidates.length > 0) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(r.candidates[0], rawId);
    return { status: 'resolved', machineId: r.candidates[0], via: r.via };
  }
  if (!r.candidates.length) return { status: 'unresolved' };
  return { status: 'needs_review', candidates: r.candidates, identifiers: r.via };
}

/** Agent 首次上报持久 node id 时调用：没有绑定就为它建档。 */
export function ensureStrongIdentifier(
  db: DatabaseSync,
  deviceId: string,
  ref: IdentifierRef,
): ResolveResult {
  if (ref.strength !== 'strong') return resolveDevice(db, deviceId);
  const { type, hash } = normalizeIdentifier(ref);
  const row = db.prepare('SELECT data, machine_id FROM devices WHERE id = ?').get(deviceId) as
    | { data: string; machine_id: string }
    | undefined;
  if (!row) return { status: 'unresolved' };
  let name = deviceId;
  try {
    name = String((JSON.parse(row.data) as Device).name || deviceId);
  } catch {
    // ignore
  }
  const rawStored = String(row.machine_id || '').trim();
  const stored = rawStored && machineExists(db, rawStored) ? rawStored : '';
  if (rawStored && !stored) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('', deviceId);
  }

  const owner = db
    .prepare('SELECT machine_id FROM machine_identifiers WHERE identifier_type = ? AND identifier_hash = ?')
    .get(type, hash) as { machine_id: string } | undefined;
  if (owner?.machine_id) {
    if (stored && stored !== owner.machine_id) {
      return {
        status: 'needs_review',
        candidates: Array.from(new Set([stored, owner.machine_id])),
        identifiers: [ref],
      };
    }
    if (machineExists(db, owner.machine_id)) {
      if (!stored) {
        db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(owner.machine_id, deviceId);
      }
      return { status: 'resolved', machineId: owner.machine_id, via: [ref] };
    }
    return { status: 'unresolved' };
  }

  let machineId = stored;
  if (!machineId) {
    machineId = `m_${crypto.randomBytes(16).toString('hex')}`;
    createMachine(db, machineId, name, 'strong');
  }
  const reg = registerIdentifier(db, machineId, ref);
  if (!reg.ok) {
    if (!stored) db.prepare('DELETE FROM machines WHERE id = ?').run(machineId);
    const candidates = reg.existingMachineIds.length ? reg.existingMachineIds : [machineId];
    return {
      status: 'needs_review',
      candidates: Array.from(new Set([machineId, ...candidates])),
      identifiers: [ref],
    };
  }
  if (!stored) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(machineId, deviceId);
  }
  db.prepare(
    "UPDATE machines SET identity_strength = 'strong' WHERE id = ? AND identity_strength != 'strong'",
  ).run(machineId);
  return { status: 'resolved', machineId, via: [ref] };
}

export function ensureAgentIdentity(db: DatabaseSync, deviceId: string, value: string): ResolveResult {
  const trimmed = String(value || '').trim();
  if (!/^m_[0-9a-f]{32}$/.test(trimmed)) return resolveDevice(db, deviceId);
  const ref: IdentifierRef = {
    type: 'agent_node_id',
    value: trimmed,
    strength: 'strong',
    source: 'agent',
  };
  const { type, hash } = normalizeIdentifier(ref);

  const row = db.prepare('SELECT data, machine_id FROM devices WHERE id = ?').get(deviceId) as
    | { data: string; machine_id: string }
    | undefined;
  if (!row) return { status: 'unresolved' };
  let data: Device | null = null;
  let name = deviceId;
  try {
    data = JSON.parse(row.data) as Device;
    name = String(data.name || deviceId);
  } catch {
    // ignore
  }
  const rawStored = String(row.machine_id || '').trim();
  let stored = rawStored && machineExists(db, rawStored) ? rawStored : '';
  if (rawStored && !stored) {
    // 旧 agent 曾把 hostname 哈希写成 machine_id；不存在的绑定视为未绑定
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('', deviceId);
  }
  // 旧版本 agent 经隧道连接时可能被错误并入 hub 本机；强身份到达后纠正。
  if (data && isWrongLocalAgentBinding(data, stored, getLocalMachineId(db))) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('', deviceId);
    stored = '';
  }

  // 这个 node id 已经登记过：按已有归属处理，weak 线索不能改变它
  const owner = db
    .prepare('SELECT machine_id FROM machine_identifiers WHERE identifier_type = ? AND identifier_hash = ?')
    .get(type, hash) as { machine_id: string } | undefined;
  if (owner?.machine_id) {
    if (stored && stored !== owner.machine_id) {
      return {
        status: 'needs_review',
        candidates: Array.from(new Set([stored, owner.machine_id])),
        identifiers: [ref],
      };
    }
    if (machineExists(db, owner.machine_id)) {
      if (!stored) {
        db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(owner.machine_id, deviceId);
      }
      return { status: 'resolved', machineId: owner.machine_id, via: [ref] };
    }
    return { status: 'unresolved' };
  }

  // 未登记过：已有绑定就沿用，否则用强身份新建机器（weak 冲突不能阻止强身份建档）
  let machineId = stored && machineExists(db, stored) ? stored : '';
  if (!machineId) {
    machineId = `m_${crypto.randomBytes(16).toString('hex')}`;
    createMachine(db, machineId, name, 'strong');
  }
  const reg = registerIdentifier(db, machineId, ref);
  if (!reg.ok) {
    if (!stored) db.prepare('DELETE FROM machines WHERE id = ?').run(machineId);
    const candidates = reg.existingMachineIds.length ? reg.existingMachineIds : [machineId];
    return {
      status: 'needs_review',
      candidates: Array.from(new Set([machineId, ...candidates])),
      identifiers: [ref],
    };
  }
  if (!stored) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(machineId, deviceId);
  }
  return { status: 'resolved', machineId, via: [ref] };
}

function runBackfill(
  db: DatabaseSync,
  onlyUnbound: boolean,
): {
  scanned: number;
  bound: number;
  created: number;
  review: number;
} {
  const rows = db.prepare('SELECT id, data, machine_id FROM devices').all() as Array<{
    id: string;
    data: string;
    machine_id: string;
  }>;
  let bound = 0;
  let created = 0;
  let review = 0;
  for (const row of rows) {
    let data: Device;
    try {
      data = JSON.parse(row.data) as Device;
    } catch {
      continue;
    }
    const refs = collectDeviceIdentifiers(data);
    const rawStored = String(row.machine_id || '').trim();
    let stored = rawStored && machineExists(db, rawStored) ? rawStored : '';
    if (rawStored && !stored) {
      // 修复历史脏绑定：m_<8位hostname> 之类不存在的 machine_id
      db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('', row.id);
    }
    const localMachineId = getLocalMachineId(db);
    if (isWrongLocalAgentBinding(data, stored, localMachineId)) {
      db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('', row.id);
      stored = '';
    }
    if (
      localMachineId &&
      machineExists(db, localMachineId) &&
      mayUseLoopbackLocalBinding(data) &&
      !stored
    ) {
      db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(localMachineId, row.id);
      for (const ref of refs) registerIdentifier(db, localMachineId, ref);
      bound += 1;
      continue;
    }

    if (stored) {
      if (onlyUnbound) continue;
      for (const ref of refs) registerIdentifier(db, stored, ref);
      continue;
    }

    const r = resolveInternal(db, refs);
    if (r.candidates.length === 1) {
      if (r.strongCandidates.length > 0) {
        db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(r.candidates[0], row.id);
        for (const ref of refs) registerIdentifier(db, r.candidates[0], ref);
        bound += 1;
      } else {
        for (const via of r.via) {
          const norm = normalizeIdentifier(via);
          recordConflict(db, norm.type, norm.hash, r.candidates);
        }
        review += 1;
      }
      continue;
    }
    if (r.candidates.length > 1) {
      for (const via of r.via) {
        const norm = normalizeIdentifier(via);
        recordConflict(db, norm.type, norm.hash, r.candidates);
      }
      review += 1;
      continue;
    }

    // 没有任何匹配：用 legacy/weak 线索建立临时机器（首次建档）
    const machineId = `m_${crypto.randomBytes(16).toString('hex')}`;
    createMachine(db, machineId, data.name || row.id, 'weak');
    let anyOk = false;
    for (const ref of refs) {
      const reg = registerIdentifier(db, machineId, ref);
      if (reg.ok) anyOk = true;
    }
    if (!anyOk) {
      db.prepare('DELETE FROM machines WHERE id = ?').run(machineId);
      review += 1;
      continue;
    }
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(machineId, row.id);
    created += 1;
  }
  return { scanned: rows.length, bound, created, review };
}

/** 启动时的版本化回填：处理全部设备（已有绑定只补登记，不覆盖）。 */
export function backfillMachineBindings(db: DatabaseSync): {
  scanned: number;
  bound: number;
  created: number;
  review: number;
} {
  return runBackfill(db, false);
}

/**
 * auto-import 之后补跑：只处理 machine_id 为空的设备。
 * 幂等；不覆盖已有绑定；不修改 devices.data。
 */
export function backfillUnboundDevices(db: DatabaseSync): {
  scanned: number;
  bound: number;
  created: number;
  review: number;
} {
  return runBackfill(db, true);
}
