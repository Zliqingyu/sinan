import { getDbHandle } from '../db.ts';
import { getMachineSummary, visibleKnowledge } from './context.ts';
import {
  allSections,
  factsLayerReady,
  getFact,
  listFacts,
  type FactSection,
} from './facts/index.ts';
import { knowledgeLayerReady, writeKnowledge } from './knowledge.ts';

export function machineToolGet(machineId: string): unknown {
  const summary = getMachineSummary(getDbHandle(), machineId, false);
  if (!summary) throw new Error('machine_not_found');
  const { facts: _facts, ...identity } = summary;
  return identity;
}

function compactFact(view: unknown): unknown {
  const value = view as {
    latest_valid?: { data?: unknown } | null;
    latest_attempt?: unknown;
    section?: string;
  };
  const valid = value.latest_valid;
  if (!valid || valid.data == null) return view;
  const text = JSON.stringify(valid.data);
  if (text.length <= 4000) return view;
  return { ...value, latest_valid: { ...valid, data: `${text.slice(0, 4000)}…` } };
}

export function machineToolFacts(machineId: string, sectionRaw: unknown): unknown {
  const db = getDbHandle();
  if (!factsLayerReady(db)) throw new Error('facts_unavailable');
  const section = typeof sectionRaw === 'string' ? sectionRaw : '';
  if (section) {
    if (!allSections().includes(section as FactSection)) throw new Error('unsupported_section');
    return compactFact(getFact(db, machineId, section as FactSection));
  }
  return { sections: listFacts(db, machineId).map(compactFact) };
}

export function machineToolKnowledgeSearch(
  machineId: string,
  queryRaw: unknown,
  limitRaw: unknown,
): unknown {
  const db = getDbHandle();
  if (!knowledgeLayerReady(db)) throw new Error('knowledge_unavailable');
  const limit = Math.min(10, Math.max(1, Number(limitRaw) || 5));
  const docs = visibleKnowledge(db, machineId, String(queryRaw || ''), limit).map((doc) => ({
    path: doc.path,
    title: doc.title,
    risk: doc.risk,
    verifiedBy: doc.verifiedBy || null,
    contentHash: doc.contentHash,
    body: doc.body.slice(0, 2000),
  }));
  return { docs };
}

export function machineToolNotePropose(
  machineId: string,
  args: Record<string, unknown>,
): unknown {
  const db = getDbHandle();
  if (!knowledgeLayerReady(db)) throw new Error('knowledge_unavailable');
  const doc = writeKnowledge(db, machineId, {
    path: args.path,
    content: String(args.content || ''),
    title: typeof args.title === 'string' ? args.title : undefined,
    risk: args.risk === 'dangerous' ? 'dangerous' : 'normal',
    baseHash: typeof args.base_hash === 'string' ? args.base_hash : undefined,
    actor: 'agent',
  });
  return {
    path: doc.path,
    title: doc.title,
    status: doc.status,
    origin: doc.origin,
    risk: doc.risk,
    contentHash: doc.contentHash,
    instruction:
      'This is only a proposal. It is not approved knowledge until the user confirms it.',
  };
}
