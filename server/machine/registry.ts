import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getDataDir } from '../db.ts';
import { machineExists } from './identity.ts';
import { getMachineSummary } from './context.ts';
import { machineEventsReady, listMachineEvents } from './events.ts';
import { knowledgeLayerReady, listKnowledge } from './knowledge.ts';

export interface MachineListItem {
  id: string;
  name: string;
  role: string;
  identityStrength: string;
  tags: string[];
  env: string;
  deviceCount: number;
  updatedMs: number;
}

function parseTags(text: string): string[] {
  try {
    const value = JSON.parse(text) as unknown;
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function listMachines(db: DatabaseSync): MachineListItem[] {
  const rows = db
    .prepare(
      `SELECT m.id, m.name, m.role, m.identity_strength, m.tags_json, m.env, m.updated_ms,
              (SELECT COUNT(*) FROM devices d WHERE d.machine_id = m.id) AS device_count
       FROM machines m ORDER BY m.updated_ms DESC`,
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    role: String(row.role),
    identityStrength: String(row.identity_strength),
    tags: parseTags(String(row.tags_json || '[]')),
    env: String(row.env || ''),
    deviceCount: Number(row.device_count || 0),
    updatedMs: Number(row.updated_ms || 0),
  }));
}

export function getMachineDossier(db: DatabaseSync, machineId: string): Record<string, unknown> | null {
  if (!machineExists(db, machineId)) return null;
  const summary = getMachineSummary(db, machineId);
  if (!summary) return null;
  let knowledge: Array<Record<string, unknown>> = [];
  if (knowledgeLayerReady(db)) {
    try {
      knowledge = listKnowledge(db, machineId, { limit: 200 }).map((doc) => ({
        path: doc.path,
        title: doc.title,
        origin: doc.origin,
        status: doc.status,
        risk: doc.risk,
        verifiedMs: doc.verifiedMs,
        verifiedBy: doc.verifiedBy || null,
        contentHash: doc.contentHash,
        updatedMs: doc.updatedMs,
        needsReview: doc.needsReview,
      }));
    } catch {
      knowledge = [];
    }
  }
  let events: unknown[] = [];
  if (machineEventsReady(db)) {
    try {
      events = listMachineEvents(db, machineId, { limit: 50 }).events;
    } catch {
      events = [];
    }
  }
  const conflicts = listMachineConflicts(db).filter(
    (conflict) =>
      conflict.resolvedMs == null && conflict.candidateMachineIds.includes(machineId),
  );
  return {
    machine: {
      id: summary.id,
      name: summary.name,
      role: summary.role,
      identityStrength: summary.identityStrength,
      tags: summary.tags,
      env: summary.env,
      policy: summary.policy,
    },
    connections: summary.connections,
    conflicts,
    facts: summary.facts,
    knowledge,
    events,
  };
}

export interface MachinePatch {
  role?: string;
  tags?: string[];
  env?: string;
  policy?: Record<string, unknown>;
}

export function updateMachine(db: DatabaseSync, machineId: string, patch: MachinePatch): boolean {
  if (!machineExists(db, machineId)) return false;
  const sets: string[] = [];
  const args: Array<string | number> = [];
  if (typeof patch.role === 'string') {
    sets.push('role = ?');
    args.push(patch.role.slice(0, 40));
  }
  if (Array.isArray(patch.tags)) {
    const tags = patch.tags
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.trim().slice(0, 40))
      .filter(Boolean)
      .slice(0, 20);
    sets.push('tags_json = ?');
    args.push(JSON.stringify(tags));
  }
  if (typeof patch.env === 'string') {
    sets.push('env = ?');
    args.push(patch.env.slice(0, 200));
  }
  if (patch.policy && typeof patch.policy === 'object' && !Array.isArray(patch.policy)) {
    const policy = JSON.stringify(patch.policy);
    if (policy.length > 16 * 1024) return false;
    sets.push('policy_json = ?');
    args.push(policy);
  }
  if (!sets.length) return true;
  sets.push('updated_ms = ?');
  args.push(Date.now(), machineId);
  db.prepare(`UPDATE machines SET ${sets.join(', ')} WHERE id = ?`).run(...args);
  return true;
}

export interface ConflictRow {
  id: string;
  identifierType: string;
  identifierHash: string;
  candidateMachineIds: string[];
  detectedMs: number;
  resolvedMs: number | null;
  resolution: string | null;
}

export function listMachineConflicts(db: DatabaseSync): ConflictRow[] {
  const rows = db
    .prepare(
      `SELECT id, identifier_type, identifier_hash, candidate_machine_ids_json,
              detected_ms, resolved_ms, resolution
       FROM machine_identity_conflicts ORDER BY detected_ms DESC LIMIT 200`,
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    identifierType: String(row.identifier_type),
    identifierHash: String(row.identifier_hash),
    candidateMachineIds: (() => {
      try {
        const v = JSON.parse(String(row.candidate_machine_ids_json || '[]')) as unknown;
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
      } catch {
        return [];
      }
    })(),
    detectedMs: Number(row.detected_ms || 0),
    resolvedMs: row.resolved_ms == null ? null : Number(row.resolved_ms),
    resolution: row.resolution == null ? null : String(row.resolution),
  }));
}


function tableExists(db: DatabaseSync, name: string): boolean {
  try {
    return Boolean(db.prepare('SELECT 1 as ok FROM sqlite_master WHERE name = ?').get(name));
  } catch {
    return false;
  }
}

/**
 * 彻底删除机器资产：知识文件、索引、Facts、Events、身份标识和机器行。
 * 只用于用户明确确认的机器下线/租期结束；不做自动清理。
 */
export function purgeMachine(
  db: DatabaseSync,
  machineId: string,
  deleteDevices: boolean,
): { devices: number; filesRemoved: boolean } {
  if (!machineExists(db, machineId)) throw new Error('machine_not_found');
  const ids = db
    .prepare('SELECT id FROM devices WHERE machine_id = ?')
    .all(machineId) as Array<{ id: string }>;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (deleteDevices) {
      db.prepare('DELETE FROM devices WHERE machine_id = ?').run(machineId);
    } else {
      db.prepare("UPDATE devices SET machine_id = '' WHERE machine_id = ?").run(machineId);
    }
    if (tableExists(db, 'machine_knowledge_index')) {
      db.prepare('DELETE FROM machine_knowledge_index WHERE machine_id = ?').run(machineId);
      db.prepare('DELETE FROM machine_knowledge_fts WHERE machine_id = ?').run(machineId);
      db.prepare('DELETE FROM machine_knowledge_dirty WHERE machine_id = ?').run(machineId);
    }
    if (tableExists(db, 'machine_facts')) {
      db.prepare('DELETE FROM machine_facts WHERE machine_id = ?').run(machineId);
    }
    if (tableExists(db, 'machine_events')) {
      db.prepare('DELETE FROM machine_events WHERE machine_id = ?').run(machineId);
    }
    if (tableExists(db, 'machine_identity_conflicts')) {
      db.prepare('DELETE FROM machine_identity_conflicts WHERE candidate_machine_ids_json LIKE ?').run(
        `%${machineId}%`,
      );
    }
    if (tableExists(db, 'machine_identifiers')) {
      db.prepare('DELETE FROM machine_identifiers WHERE machine_id = ?').run(machineId);
    }
    db.prepare('DELETE FROM machines WHERE id = ?').run(machineId);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
  let filesRemoved = true;
  const dir = path.join(getDataDir(), 'machines', machineId);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    filesRemoved = false;
  }
  return { devices: ids.length, filesRemoved };
}

export interface MachineInboxItem {
  machineId: string;
  name: string;
  pendingKnowledge: number;
  conflicts: number;
}

export function getMachineInbox(db: DatabaseSync): {
  items: MachineInboxItem[];
  pendingKnowledge: number;
  conflicts: number;
} {
  const machines = listMachines(db);
  const openConflicts = listMachineConflicts(db).filter((c) => c.resolvedMs == null);
  const knowledgeReady = knowledgeLayerReady(db);
  const items: MachineInboxItem[] = [];
  for (const machine of machines) {
    let pendingKnowledge = 0;
    if (knowledgeReady) {
      try {
        const row = db
          .prepare(
            `SELECT COUNT(*) as c FROM machine_knowledge_index
             WHERE machine_id = ? AND status = 'proposed'`,
          )
          .get(machine.id) as { c: number };
        pendingKnowledge = Number(row?.c || 0);
      } catch {
        pendingKnowledge = 0;
      }
    }
    const conflicts = openConflicts.filter((c) => c.candidateMachineIds.includes(machine.id)).length;
    if (pendingKnowledge || conflicts) {
      items.push({ machineId: machine.id, name: machine.name, pendingKnowledge, conflicts });
    }
  }
  return {
    items,
    pendingKnowledge: items.reduce((sum, item) => sum + item.pendingKnowledge, 0),
    conflicts: items.reduce((sum, item) => sum + item.conflicts, 0),
  };
}
