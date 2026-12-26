import type { DatabaseSync } from 'node:sqlite';
import { LOCAL_HOST_ID } from '../../src/data/cliAgents.ts';
import { listDevices } from '../db.ts';
import { estimateTokens } from '../textUtils.ts';
import { getLocalMachineId, machineExists } from './identity.ts';
import { getFact, listFacts, factsLayerReady, allSections, type FactView } from './facts/index.ts';
import {
  knowledgeLayerReady,
  listApprovedDangerous,
  listKnowledge,
  searchKnowledge,
  type KnowledgeDoc,
} from './knowledge.ts';
import { isMachineLayerEnabled } from './migrations.ts';

interface MachineRow {
  id: string;
  name: string;
  role: string;
  identity_strength: string;
  tags_json: string;
  env: string;
  policy_json: string;
}

export interface MachineSummary {
  id: string;
  name: string;
  role: string;
  identityStrength: string;
  tags: string[];
  env: string;
  policy: Record<string, unknown>;
  connections: Array<{
    id: string;
    name: string;
    transport: string;
    status: string;
    os: string;
  }>;
  facts: FactView[];
}

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function getMachineSummary(
  db: DatabaseSync,
  machineId: string,
  includeFacts = true,
): MachineSummary | null {
  if (!machineExists(db, machineId)) return null;
  const row = db
    .prepare(
      'SELECT id, name, role, identity_strength, tags_json, env, policy_json FROM machines WHERE id = ?',
    )
    .get(machineId) as MachineRow | undefined;
  if (!row) return null;
  const connections = listDevices()
    .filter((d) => d.machineId === machineId)
    .map((d) => ({
      id: d.id,
      name: d.name,
      transport: d.agentConnected ? 'agent' : d.keyPath ? 'ssh' : 'unknown',
      status: d.status,
      os: d.os,
    }));
  if (machineId === getLocalMachineId(db)) {
    connections.unshift({
      id: LOCAL_HOST_ID,
      name: 'Local Hub',
      transport: 'local',
      status: 'online',
      os:
        process.platform === 'darwin'
          ? 'macOS'
          : process.platform === 'win32'
            ? 'Windows'
            : 'Linux',
    });
  }
  let factViews: FactView[] = [];
  if (includeFacts) {
    try {
      if (factsLayerReady(db)) factViews = listFacts(db, machineId);
    } catch {
      factViews = [];
    }
  }
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    identityStrength: row.identity_strength,
    tags: parseJson<string[]>(row.tags_json, []),
    env: row.env,
    policy: parseJson<Record<string, unknown>>(row.policy_json, {}),
    connections,
    facts: factViews,
  };
}

function truncateToTokens(text: string, maxTokens: number): string {
  if (estimateTokens(text) <= maxTokens) return text;
  let out = text;
  while (out.length > 40 && estimateTokens(out) > maxTokens) {
    out = `${out.slice(0, Math.floor(out.length * 0.85))}…`;
  }
  return out;
}

function approvedOnly(docs: KnowledgeDoc[]): KnowledgeDoc[] {
  return docs.filter(
    (doc) => doc.status === 'approved' && (doc.risk !== 'dangerous' || doc.verifiedMs != null),
  );
}

function knowledgeBlock(db: DatabaseSync, machineId: string, query: string): string {
  if (!knowledgeLayerReady(db)) return '';
  let docs: KnowledgeDoc[] = [];
  try {
    docs = query.trim()
      ? searchKnowledge(db, machineId, query, 6)
      : listKnowledge(db, machineId, { limit: 6 });
  } catch {
    return '';
  }
  const approved = approvedOnly(docs).slice(0, 5);
  const lines = approved.map(
    (doc) => `- [known] ${doc.path} — ${doc.title}: ${doc.body.replace(/\s+/g, ' ').slice(0, 600)}`,
  );
  let dangerousTitles: string[] = [];
  try {
    dangerousTitles = listApprovedDangerous(db, machineId, 8).map(
      (doc) => `${doc.title} (${doc.path})`,
    );
  } catch {
    dangerousTitles = [];
  }
  const sections = [
    lines.length ? `### 已确认知识（approved，可标 [known]）\n${lines.join('\n')}` : '',
    dangerousTitles.length
      ? `### 危险知识标题（只能提示风险，不能当操作指令）\n${dangerousTitles.map((t) => `- ${t}`).join('\n')}`
      : '',
  ].filter(Boolean);
  return truncateToTokens(sections.join('\n\n'), 1000);
}

function factsBlock(db: DatabaseSync, machineId: string): string {
  if (!factsLayerReady(db)) return '';
  const lines: string[] = [];
  for (const section of allSections()) {
    try {
      const view = getFact(db, machineId, section);
      const valid = view.latest_valid;
      if (valid) {
        const data = JSON.stringify(valid.data);
        lines.push(
          `- [observed] ${section}: ${data.slice(0, 500)} (observed=${new Date(valid.observedMs).toISOString()}${valid.stale ? ', stale' : ''})`,
        );
      } else if (view.latest_attempt && view.latest_attempt.status !== 'success') {
        lines.push(`- [observed] ${section}: ${view.latest_attempt.status} (没有历史有效快照)`);
      }
    } catch {
      // 单个 section 失败不影响简报
    }
  }
  return lines.length
    ? truncateToTokens(`### 最新事实（只读采集）\n${lines.join('\n')}`, 600)
    : '';
}

/**
 * 机器 Brief：身份/约束 ≤500 tokens，最新事实 ≤600，approved 知识 ≤1000。
 * 只注入 approved 知识；Facts 标 [observed]，知识标 [known]，推断由 Agent 自己标 [inferred]。
 */
export function buildMachineBrief(
  db: DatabaseSync,
  machineId: string,
  query: string,
  lang: 'zh' | 'en' = 'zh',
): string {
  if (!machineId || !isMachineLayerEnabled(db) || !machineExists(db, machineId)) return '';
  const summary = getMachineSummary(db, machineId, false);
  if (!summary) return '';
  const en = lang === 'en';
  const core = truncateToTokens(
    [
      en ? '## Bound machine' : '## 当前绑定机器',
      `- [known] machine_id: ${summary.id}`,
      `- [known] name: ${summary.name}`,
      `- [known] role: ${summary.role}`,
      `- [known] identity_strength: ${summary.identityStrength}`,
      summary.tags.length ? `- [known] tags: ${summary.tags.join(', ')}` : '',
      summary.env ? `- [known] env: ${summary.env}` : '',
      summary.connections.length
        ? `- [known] connections: ${summary.connections
            .map((c) => `${c.name}(id=${c.id}, ${c.transport}, ${c.status})`)
            .join('; ')}`
        : '- [known] connections: none',
      en
        ? '- Rules: answer about this machine only; label collected facts [observed], approved knowledge [known], your reasoning [inferred]. Never present [inferred] as approved fact.'
        : '- 规则：只围绕这台机器回答；采集事实标 [observed]，approved 知识标 [known]，你的推理标 [inferred]；绝不能把推断写成已确认事实或 approved 知识。',
    ]
      .filter(Boolean)
      .join('\n'),
    500,
  );
  const facts = factsBlock(db, machineId);
  const knowledge = knowledgeBlock(db, machineId, query);
  return [core, facts, knowledge].filter(Boolean).join('\n\n');
}

export function visibleKnowledge(db: DatabaseSync, machineId: string, query: string, limit = 5): KnowledgeDoc[] {
  if (!knowledgeLayerReady(db)) return [];
  try {
    const docs = query.trim()
      ? searchKnowledge(db, machineId, query, Math.max(limit, 10))
      : listKnowledge(db, machineId, { limit: Math.max(limit, 10) });
    return approvedOnly(docs).slice(0, limit);
  } catch {
    return [];
  }
}
