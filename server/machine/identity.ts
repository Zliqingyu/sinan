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

export const AGENT_PUBLIC_KEY_IDENTIFIER = 'agent_identity_pubkey';
export const SSH_HOST_KEY_IDENTIFIER = 'ssh_host_key';

const STRONG_TYPES = new Set([
  'local_hub_id',
  'linux_machine_id',
  'darwin_platform_uuid',
  'windows_smbios_uuid',
  'agent_node_id',
  AGENT_PUBLIC_KEY_IDENTIFIER,
  SSH_HOST_KEY_IDENTIFIER,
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

function isKnownRemoteHost(data: Device): boolean {
  const host = normalizeHostName(String(data.remoteHostname || ''));
  return Boolean(host) && host !== normalizeHostName(os.hostname());
}

/**
 * loopback 只用于“本机连接”。远程 Agent / SSH 隧道也会是 127.0.0.1，
 * 不能因此并进 hub 本机；Agent 交给强身份，SSH 用已探测的主机名排除。
 */
function mayUseLoopbackLocalBinding(data: Device): boolean {
  return isLoopbackDevice(data) && !hasAgentEvidence(data) && !isKnownRemoteHost(data);
}

function isWrongLocalAgentBinding(
  data: Device,
  stored: string,
  localMachineId: string | null,
): boolean {
  return Boolean(localMachineId && stored === localMachineId && hasAgentEvidence(data));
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

/** 当前连接在数据库中已有的机器绑定；无效/已撤销的旧绑定按未绑定处理。 */
export function getBoundMachineId(db: DatabaseSync, deviceId: string): string {
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get(deviceId) as
    | { machine_id: string }
    | undefined;
  const raw = String(row?.machine_id || '').trim();
  return raw && machineExists(db, raw) ? raw : '';
}

interface AuthoritativeBinding {
  machineId: string;
  candidates: string[];
}

/**
 * 统一授权：已配对（持有 device token）的同名设备→机器绑定优先于新接入的 SSH/agent 强标识。
 * 三种接法因此共用一条机器记录；多个配对机器或绑定冲突只返回候选，交给 needs_review。
 */
function authoritativeMachine(db: DatabaseSync, deviceId: string): AuthoritativeBinding {
  const stored = getBoundMachineId(db, deviceId);
  const row = db.prepare('SELECT data FROM devices WHERE id = ?').get(deviceId) as
    | { data: string }
    | undefined;
  if (!row) return { machineId: stored, candidates: [] };
  let data: Device | null = null;
  try {
    data = JSON.parse(row.data) as Device;
  } catch {
    // ignore
  }
  const host = normalizeHostName(String(data?.remoteHostname || data?.name || ''));
  if (!host) return { machineId: stored, candidates: [] };

  const pairedMachines = new Set<string>();
  const rows = db
    .prepare('SELECT id, data, agent_token_hash FROM devices WHERE id != ?')
    .all(deviceId) as Array<{ id: string; data: string; agent_token_hash: string }>;
  for (const other of rows) {
    if (!String(other.agent_token_hash || '').trim()) continue;
    let paired: Device | null = null;
    try {
      paired = JSON.parse(other.data) as Device;
    } catch {
      continue;
    }
    const pairedHost = normalizeHostName(String(paired?.remoteHostname || paired?.name || ''));
    if (!pairedHost || pairedHost !== host) continue;
    const machineId = getBoundMachineId(db, other.id);
    if (machineId) pairedMachines.add(machineId);
  }
  const pairedIds = Array.from(pairedMachines);
  if (pairedIds.length > 1) {
    return { machineId: stored, candidates: Array.from(new Set([...pairedIds, ...(stored ? [stored] : [])])) };
  }
  if (!pairedIds.length) return { machineId: stored, candidates: [] };
  const pairedMachine = pairedIds[0];
  if (stored && stored !== pairedMachine) {
    return { machineId: stored, candidates: [stored, pairedMachine] };
  }
  return { machineId: pairedMachine, candidates: [] };
}

/** 配对绑定存在而设备尚未写入时补写；已有绑定不动。 */
function applyBinding(db: DatabaseSync, deviceId: string, machineId: string): void {
  if (machineId && !getBoundMachineId(db, deviceId)) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(machineId, deviceId);
  }
}

/** 指纹值允许 hex（agent 身份）与 SSH256:<base64>（host key），但拒绝空白与超长脏数据。 */
function normalizeStrongValue(value: unknown): string {
  const trimmed = String(value || '').trim();
  if (!trimmed || trimmed.length > 256 || /\s/.test(trimmed)) return '';
  if (!/^[A-Za-z0-9+/_:=.-]+$/.test(trimmed)) return '';
  return trimmed;
}

function activeOwner(db: DatabaseSync, type: string, hash: string): string {
  const row = db
    .prepare(
      "SELECT machine_id FROM machine_identifiers WHERE identifier_type = ? AND identifier_hash = ? AND state = 'active'",
    )
    .get(type, hash) as { machine_id: string } | undefined;
  return row?.machine_id || '';
}

function activeEntry(
  db: DatabaseSync,
  machineId: string,
  type: string,
): { id: string; hash: string } | null {
  const row = db
    .prepare(
      "SELECT id, identifier_hash FROM machine_identifiers WHERE machine_id = ? AND identifier_type = ? AND state = 'active'",
    )
    .get(machineId, type) as { id: string; identifier_hash: string } | undefined;
  return row ? { id: row.id, hash: row.identifier_hash } : null;
}

interface PendingReview {
  machineId: string;
  type: string;
  value: string;
  hash: string;
  source: IdentifierSource;
  reason: string;
  detectedMs: number;
}

function reviewKey(machineId: string, type: string): string {
  return `machineIdentityReview:${machineId}:${type}`;
}

function readReview(db: DatabaseSync, machineId: string, type: string): PendingReview | null {
  const raw = kvGet(db, reviewKey(machineId, type));
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<PendingReview>;
  return typeof value.value === 'string' && typeof value.hash === 'string'
    ? {
        machineId,
        type,
        value: value.value,
        hash: value.hash,
        source: value.source || 'manual',
        reason: value.reason || 'identifier_changed',
        detectedMs: Number(value.detectedMs) || Date.now(),
      }
    : null;
}

function clearReview(db: DatabaseSync, machineId: string, type: string): void {
  db.prepare('DELETE FROM kv_store WHERE key = ?').run(reviewKey(machineId, type));
}

/**
 * 变化待复核：只记录新值与候选机器，绝不改写活跃标识或设备绑定。
 * 用户确认后由 confirmIdentityRotation 覆盖旧值。
 */
export function recordIdentityReview(
  db: DatabaseSync,
  deviceId: string,
  type: string,
  value: string,
  reason = 'identifier_changed',
): ResolveResult {
  const normalized = normalizeStrongValue(value);
  if (!normalized) return resolveDevice(db, deviceId);
  const source: IdentifierSource = type === SSH_HOST_KEY_IDENTIFIER ? 'ssh' : 'agent';
  const ref: IdentifierRef = { type, value: normalized, strength: 'strong', source };
  const { hash } = normalizeIdentifier(ref);
  const machineId = getBoundMachineId(db, deviceId);
  if (!machineId) {
    recordConflict(db, type, hash, []);
    return { status: 'needs_review', candidates: [], identifiers: [ref] };
  }
  kvSet(db, reviewKey(machineId, type), {
    value: normalized,
    hash,
    source,
    reason,
    detectedMs: Date.now(),
  } satisfies Partial<PendingReview>);
  recordConflict(db, type, hash, [machineId]);
  return { status: 'needs_review', candidates: [machineId], identifiers: [ref] };
}

export function listIdentityReviews(db: DatabaseSync): Array<{
  machineId: string;
  type: string;
  value: string;
  candidates: string[];
  detectedMs: number;
  reason: string;
}> {
  const rows = db
    .prepare("SELECT key, value FROM kv_store WHERE key LIKE 'machineIdentityReview:%'")
    .all() as Array<{ key: string; value: string }>;
  const reviews: Array<{
    machineId: string;
    type: string;
    value: string;
    candidates: string[];
    detectedMs: number;
    reason: string;
  }> = [];
  for (const row of rows) {
    const [, machineId, type] = row.key.split(':');
    if (!machineId || !type || !machineExists(db, machineId)) continue;
    const pending = readReview(db, machineId, type);
    if (!pending) continue;
    reviews.push({
      machineId,
      type,
      value: pending.value,
      candidates: [machineId],
      detectedMs: pending.detectedMs,
      reason: pending.reason,
    });
  }
  return reviews.sort((a, b) => b.detectedMs - a.detectedMs);
}

/** 用户确认后把待复核的新指纹覆盖旧指纹；没有确认记录时什么都不做。 */
export function confirmIdentityRotation(
  db: DatabaseSync,
  machineId: string,
  type: string,
  value?: string,
): ResolveResult {
  const pending = readReview(db, machineId, type);
  if (!pending || !machineExists(db, machineId)) return { status: 'unresolved' };
  if (value && normalizeStrongValue(value) !== pending.value) {
    return { status: 'needs_review', candidates: [machineId], identifiers: [] };
  }
  const owner = activeOwner(db, type, pending.hash);
  if (owner && owner !== machineId) {
    return { status: 'needs_review', candidates: [machineId, owner], identifiers: [] };
  }
  const ref: IdentifierRef = {
    type,
    value: pending.value,
    strength: 'strong',
    source: pending.source,
  };
  if (!owner) {
    const current = activeEntry(db, machineId, type);
    if (current) {
      try {
        db.prepare(
          `UPDATE machine_identifiers
           SET identifier_hash = ?, source = ?, verified_ms = ?, state = 'active'
           WHERE id = ?`,
        ).run(pending.hash, pending.source, Date.now(), current.id);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/UNIQUE constraint failed/i.test(message)) throw err;
        const owners = db
          .prepare('SELECT machine_id FROM machine_identifiers WHERE identifier_type = ? AND identifier_hash = ?')
          .all(type, pending.hash) as Array<{ machine_id: string }>;
        return {
          status: 'needs_review',
          candidates: Array.from(new Set([machineId, ...owners.map((o) => o.machine_id)])),
          identifiers: [ref],
        };
      }
    } else {
      const reg = registerIdentifier(db, machineId, ref);
      if (!reg.ok) {
        return {
          status: 'needs_review',
          candidates: Array.from(new Set([machineId, ...reg.existingMachineIds])),
          identifiers: [ref],
        };
      }
    }
  }
  clearReview(db, machineId, type);
  db.prepare(
    `UPDATE machine_identity_conflicts
     SET resolution = 'accepted_rotation', resolved_ms = ?
     WHERE identifier_type = ? AND identifier_hash = ? AND resolved_ms IS NULL`,
  ).run(Date.now(), type, pending.hash);
  return { status: 'resolved', machineId, via: [ref] };
}

/** 撤销机器：删除机器记录及其全部标识/待复核状态；重新加入必然拿到新的 machine_id。 */
export function revokeMachine(db: DatabaseSync, machineId: string): { ok: boolean } {
  if (!machineExists(db, machineId) || machineId === getLocalMachineId(db)) return { ok: false };
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("UPDATE devices SET machine_id = '' WHERE machine_id = ?").run(machineId);
    db.prepare('DELETE FROM machine_identifiers WHERE machine_id = ?').run(machineId);
    db.prepare('DELETE FROM kv_store WHERE key LIKE ?').run(`machineIdentityReview:${machineId}:%`);
    db.prepare('DELETE FROM machine_identity_conflicts WHERE candidate_machine_ids_json LIKE ?').run(
      `%${machineId}%`,
    );
    db.prepare('DELETE FROM machines WHERE id = ?').run(machineId);
    db.exec('COMMIT');
    return { ok: true };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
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

  // 已配对设备的绑定优先；SSH/agent 标识随后只做校验，不据此新建机器。
  const binding = authoritativeMachine(db, rawId);
  if (binding.candidates.length) {
    return { status: 'needs_review', candidates: binding.candidates, identifiers: [] };
  }
  if (binding.machineId && binding.machineId !== stored) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(binding.machineId, rawId);
    stored = binding.machineId;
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

/**
 * 单个强标识归属：device 已有绑定 > 标识已有归属 > 新建机器。
 * 已有绑定与新指纹冲突时不改绑、不覆盖；轮换走 needs_review + confirmIdentityRotation。
 */
function bindStrongRef(db: DatabaseSync, deviceId: string, ref: IdentifierRef): ResolveResult {
  const row = db.prepare('SELECT data, machine_id FROM devices WHERE id = ?').get(deviceId) as
    | { data: string; machine_id: string }
    | undefined;
  if (!row) return { status: 'unresolved' };
  const { type, hash } = normalizeIdentifier(ref);
  const normalizedRef = { ...ref, type, value: String(ref.value).trim() };
  const owner = activeOwner(db, type, hash);
  const binding = authoritativeMachine(db, deviceId);
  if (binding.candidates.length) {
    return { status: 'needs_review', candidates: binding.candidates, identifiers: [normalizedRef] };
  }
  const stored = binding.machineId;
  applyBinding(db, deviceId, stored);

  if (stored) {
    if (owner && owner !== stored) {
      recordConflict(db, type, hash, [stored, owner]);
      return { status: 'needs_review', candidates: [stored, owner], identifiers: [normalizedRef] };
    }
    const current = activeEntry(db, stored, type);
    if (current && current.hash !== hash) {
      return recordIdentityReview(db, deviceId, type, normalizedRef.value, 'identifier_changed');
    }
    if (!current) {
      const reg = registerIdentifier(db, stored, normalizedRef);
      if (!reg.ok) {
        return {
          status: 'needs_review',
          candidates: Array.from(new Set([stored, ...reg.existingMachineIds])),
          identifiers: [normalizedRef],
        };
      }
    }
    return { status: 'resolved', machineId: stored, via: [normalizedRef] };
  }

  if (owner) {
    if (!machineExists(db, owner)) {
      return { status: 'needs_review', candidates: [owner], identifiers: [normalizedRef] };
    }
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(owner, deviceId);
    return { status: 'resolved', machineId: owner, via: [normalizedRef] };
  }

  let name = deviceId;
  try {
    name = String((JSON.parse(row.data) as Device).name || deviceId);
  } catch {
    // ignore
  }
  const machineId = `m_${crypto.randomBytes(16).toString('hex')}`;
  createMachine(db, machineId, name, 'strong');
  const reg = registerIdentifier(db, machineId, normalizedRef);
  if (!reg.ok) {
    db.prepare('DELETE FROM machines WHERE id = ?').run(machineId);
    return {
      status: 'needs_review',
      candidates: Array.from(new Set([machineId, ...reg.existingMachineIds])),
      identifiers: [normalizedRef],
    };
  }
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(machineId, deviceId);
  return { status: 'resolved', machineId, via: [normalizedRef] };
}

/** 被控端 Ed25519 身份公钥指纹（Task 1 fingerprint / Task 2 pubkey_fingerprint）。 */
export function ensureAgentPublicKey(
  db: DatabaseSync,
  deviceId: string,
  publicKeyFingerprint: string,
): ResolveResult {
  const normalized = normalizeStrongValue(publicKeyFingerprint);
  if (!normalized) return resolveDevice(db, deviceId);
  return bindStrongRef(db, deviceId, {
    type: AGENT_PUBLIC_KEY_IDENTIFIER,
    value: normalized,
    strength: 'strong',
    source: 'agent',
  });
}

/** SSH host key 指纹：首次 TOFU，之后变化只能经 needs_review 确认，不能自动接受。 */
export function ensureSshHostKeyFingerprint(
  db: DatabaseSync,
  deviceId: string,
  fingerprint: string,
): ResolveResult {
  const normalized = normalizeStrongValue(fingerprint);
  if (!normalized) return resolveDevice(db, deviceId);
  return bindStrongRef(db, deviceId, {
    type: SSH_HOST_KEY_IDENTIFIER,
    value: normalized,
    strength: 'strong',
    source: 'ssh',
  });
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
  const binding = authoritativeMachine(db, deviceId);
  if (binding.candidates.length) {
    return { status: 'needs_review', candidates: binding.candidates, identifiers: [ref] };
  }
  const stored = binding.machineId;
  if (rawStored && !getBoundMachineId(db, deviceId) && !stored) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('', deviceId);
  }
  applyBinding(db, deviceId, stored);

  const owner = db
    .prepare(
      "SELECT machine_id FROM machine_identifiers WHERE identifier_type = ? AND identifier_hash = ? AND state = 'active'",
    )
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

function ensureNodeIdentity(db: DatabaseSync, deviceId: string, value: string): ResolveResult {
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
  const binding = authoritativeMachine(db, deviceId);
  if (binding.candidates.length) {
    return { status: 'needs_review', candidates: binding.candidates, identifiers: [ref] };
  }
  if (binding.machineId && binding.machineId !== stored) {
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(binding.machineId, deviceId);
    stored = binding.machineId;
  }

  // 这个 node id 已经登记过：按已有归属处理，weak 线索不能改变它
  const owner = db
    .prepare(
      "SELECT machine_id FROM machine_identifiers WHERE identifier_type = ? AND identifier_hash = ? AND state = 'active'",
    )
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

/**
 * Agent 握手：node id 与身份公钥指纹一起上报。
 * 原有只传 node id 的调用保持旧行为（旧 device token / 旧 agent 迁移期仍可用）。
 */
export function ensureAgentIdentity(
  db: DatabaseSync,
  deviceId: string,
  value: string,
  publicKeyFingerprint?: string,
): ResolveResult {
  const normalized = normalizeStrongValue(publicKeyFingerprint);
  const nodeId = String(value || '').trim();
  const nodeValid = /^m_[0-9a-f]{32}$/.test(nodeId);
  if (!nodeValid || !normalized) {
    const legacy = ensureNodeIdentity(db, deviceId, value);
    return !nodeValid && normalized ? ensureAgentPublicKey(db, deviceId, normalized) : legacy;
  }

  const pubRef: IdentifierRef = {
    type: AGENT_PUBLIC_KEY_IDENTIFIER,
    value: normalized,
    strength: 'strong',
    source: 'agent',
  };
  const pubHash = normalizeIdentifier(pubRef).hash;
  const nodeHash = hashIdentifier(nodeId);
  const pubOwner = activeOwner(db, pubRef.type, pubHash);
  const nodeOwner = activeOwner(db, 'agent_node_id', nodeHash);
  const binding = authoritativeMachine(db, deviceId);
  if (binding.candidates.length) {
    return { status: 'needs_review', candidates: binding.candidates, identifiers: [pubRef] };
  }
  const stored = binding.machineId;
  applyBinding(db, deviceId, stored);
  if (pubOwner && nodeOwner && pubOwner !== nodeOwner) {
    recordConflict(db, pubRef.type, pubHash, [pubOwner, nodeOwner]);
    return {
      status: 'needs_review',
      candidates: [pubOwner, nodeOwner],
      identifiers: [pubRef],
    };
  }
  const conflicting = [pubOwner, nodeOwner].filter((owner) => owner && stored && owner !== stored);
  if (conflicting.length) {
    const candidates = Array.from(new Set([stored, ...conflicting]));
    if (pubOwner && pubOwner !== stored) recordConflict(db, pubRef.type, pubHash, candidates);
    if (nodeOwner && nodeOwner !== stored) {
      recordConflict(db, 'agent_node_id', nodeHash, candidates);
    }
    return { status: 'needs_review', candidates, identifiers: [pubRef] };
  }
  if (!stored && pubOwner && !nodeOwner) {
    // 公钥已有归属而 node id 是新的：沿用原机器，不另建设备
    db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run(pubOwner, deviceId);
  }

  const nodeResult = ensureNodeIdentity(db, deviceId, value);
  if (nodeResult.status === 'unresolved') return nodeResult;
  const pubResult = ensureAgentPublicKey(db, deviceId, normalized);
  if (pubResult.status === 'resolved' && nodeResult.status === 'resolved') {
    return {
      status: 'resolved',
      machineId: nodeResult.machineId,
      via: [...nodeResult.via, ...pubResult.via],
    };
  }
  return pubResult;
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
