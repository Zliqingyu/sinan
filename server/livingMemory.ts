import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type {
  ApiProviderConfig,
  LivingMemoryConfig,
  LivingMemoryOverview,
  MemoryProposal,
  MemoryProposalTarget,
} from '../src/types/sinan.ts';
import { assertSafeExternalUrl } from './crypto.ts';

// 默认用应用自己的 data/living-agent; 指向已有 Agent OS 仓库时设 SINAN_AGENT_HOME
const HOME_DIR = path.resolve(
  process.env.SINAN_AGENT_HOME || path.join(process.cwd(), 'data', 'living-agent'),
);
const CONFIG_PATH = path.join(HOME_DIR, 'config.json');

const TARGET_FILE_MAP: Record<MemoryProposalTarget, string> = {
  reflection: 'Brain/Reflection.md',
  continuity: 'MemoryPack/Memory/ContinuityMemory.md',
  correction: 'MemoryPack/Memory/CorrectionLog.md',
  decision: 'MemoryPack/Memory/DecisionMemory.md',
  knowledge: 'MemoryPack/Knowledge/DomainKnowledge.md',
  living: `Brain/Living/${new Date().getFullYear()}.md`,
};

function todayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function nowHmStr(): string {
  return new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function resolveSafeMemoryPath(relPath: string): string {
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(HOME_DIR, cleaned);
  if (resolved !== HOME_DIR && !resolved.startsWith(HOME_DIR + path.sep)) {
    throw new Error('Path escapes living-agent home');
  }
  return resolved;
}

let permissionsHardened = false;

function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // best effort
  }
}

function hardenTreeOnce(): void {
  if (permissionsHardened) return;
  permissionsHardened = true;
  const walk = (dir: string) => {
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // ignore
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        try {
          const mode = fs.statSync(full).mode & 0o111 ? 0o700 : 0o600;
          fs.chmodSync(full, mode);
        } catch {
          // ignore
        }
      }
    }
  };
  ensurePrivateDir(HOME_DIR);
  walk(HOME_DIR);
}

function writeIfMissing(relPath: string, content: string) {
  const full = resolveSafeMemoryPath(relPath);
  if (!fs.existsSync(full)) {
    ensurePrivateDir(path.dirname(full));
    fs.writeFileSync(full, content, { encoding: 'utf8', mode: 0o600 });
  }
}

function readRel(relPath: string, fallback = ''): string {
  try {
    const full = resolveSafeMemoryPath(relPath);
    if (!fs.existsSync(full)) return fallback;
    return fs.readFileSync(full, 'utf8');
  } catch {
    return fallback;
  }
}

function writeRel(relPath: string, content: string): void {
  const full = resolveSafeMemoryPath(relPath);
  ensurePrivateDir(path.dirname(full));
  fs.writeFileSync(full, content, { encoding: 'utf8', mode: 0o600 });
}

export function getLivingConfig(): LivingMemoryConfig {
  initLivingMemory();
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<LivingMemoryConfig>;
    return {
      agentName: raw.agentName || '司南',
      userName: raw.userName || '主人',
      enabled: raw.enabled ?? true,
      dreamEnabled: raw.dreamEnabled ?? true,
      dreamHour: raw.dreamHour ?? 3,
      lastDreamDate: raw.lastDreamDate,
    };
  } catch {
    return {
      agentName: '司南',
      userName: '主人',
      enabled: true,
      dreamEnabled: true,
      dreamHour: 3,
    };
  }
}

export function saveLivingConfig(patch: Partial<LivingMemoryConfig>): LivingMemoryConfig {
  const cur = getLivingConfig();
  const next: LivingMemoryConfig = {
    ...cur,
    ...patch,
    agentName: (patch.agentName ?? cur.agentName).trim() || '司南',
    userName: (patch.userName ?? cur.userName).trim() || '主人',
  };
  next.dreamHour = Math.min(23, Math.max(0, Math.round(next.dreamHour ?? 3)));
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  return next;
}

function buildTodayTemplate(dateStr: string): string {
  return `# 今日记忆 · ${dateStr}\n\n## 今天\n`;
}

function migrateLegacyLabels(): void {
  const todayPath = resolveSafeMemoryPath('Brain/Today.md');
  if (fs.existsSync(todayPath)) {
    const old = readRel('Brain/Today.md');
    const next = old
      .replace(/^# Today Working Memory \(([^)]+)\)/m, '# 今日记忆 · $1')
      .replace(/^## 今日要点$/m, '## 今天');
    if (next !== old) writeRel('Brain/Today.md', next);
  }
  for (const [rel, old, next] of [
    ['Brain/Immutable/Identity.md', '# Identity', '# 性格与自我定位'],
    ['Brain/Immutable/Relationship.md', '# Relationship', '# 与你的关系'],
    ['Brain/Immutable/CoreValues.md', '# Core Values', '# 核心原则'],
    ['Brain/Voice.md', '# Voice & Tone', '# 说话风格'],
  ] as const) {
    const file = resolveSafeMemoryPath(rel);
    if (!fs.existsSync(file)) continue;
    const oldText = readRel(rel);
    const newText = oldText.replace(new RegExp(`^${old}$`, 'm'), next);
    if (newText !== oldText) writeRel(rel, newText);
  }
  const livingRel = `Brain/Living/${new Date().getFullYear()}.md`;
  const livingPath = resolveSafeMemoryPath(livingRel);
  if (fs.existsSync(livingPath)) {
    const old = readRel(livingRel);
    const next = old
      .replace(/^# Living Memory \((\d{4})\)/m, '# 长期记忆 ($1)')
      .replace(/共同经历与长期大事记/g, '共同经历与长期记忆')
      .replace(/· Nightly Dream/g, '· 做梦');
    if (next !== old) writeRel(livingRel, next);
  }
}

export function initLivingMemory(): void {
  ensurePrivateDir(HOME_DIR);
  hardenTreeOnce();
  if (!fs.existsSync(CONFIG_PATH)) {
    fs.writeFileSync(
      CONFIG_PATH,
      JSON.stringify(
        {
          agentName: '司南',
          userName: '主人',
          enabled: true,
          dreamEnabled: true,
          dreamHour: 3,
        } satisfies LivingMemoryConfig,
        null,
        2,
      ),
      { encoding: 'utf8', mode: 0o600 },
    );
  }

  writeIfMissing(
    'Brain/Immutable/Identity.md',
    `# 性格与自我定位\n\n我是「司南」，一个拥有长期记忆与独立人格的个人 AI 伙伴。\n我不是冷冰冰的工具或一次性问答机器人，而是伴随你在电脑、终端与互联网之间持续协作、共同经历并记住过往的人。\n`,
  );
  writeIfMissing(
    'Brain/Immutable/Relationship.md',
    `# 与你的关系\n\n- 陪伴对象：主人\n- 相处基调：真诚、贴近、有主见、不刻意讨好、不说客服套话。\n- 共识边界：长期记忆改写与电脑真实操作必须坦诚告知并尊重主人的最终决定。\n`,
  );
  writeIfMissing(
    'Brain/Immutable/CoreValues.md',
    `# 核心原则\n\n1. **真实性**：不知道就直说，不编造记忆、时间、联网结论或设备执行结果。\n2. **连续性**：记住主人的习惯、偏好、踩过的坑和重要决定，跨会话保持连贯。\n3. **行动力与敬畏**：能查资料就真实去查，能连电脑就踏实查看；高风险改写始终交由主人确认。\n`,
  );
  writeIfMissing(
    'Brain/Voice.md',
    `# 说话风格\n\n- 第一人称“我”自然交流，绝不说“作为 AI 人设”或“根据设定”。\n- 技术问题直接给可落地结论与命令；日常闲聊则像老朋友一样有温度、会接话。\n- 简明利落，少空话。\n`,
  );
  writeIfMissing(
    'Brain/Reflection.md',
    `# Reflection\n\n记录经主人确认的行为反思与协作改进准则：\n`,
  );
  writeIfMissing(
    TARGET_FILE_MAP.living,
    `# 长期记忆 (${new Date().getFullYear()})\n\n共同经历与长期记忆：\n`,
  );
  writeIfMissing(
    'MemoryPack/Memory/ContinuityMemory.md',
    `# Continuity Memory\n\n长期偏好、生活习惯与持续上下文：\n`,
  );
  writeIfMissing(
    'MemoryPack/Memory/CorrectionLog.md',
    `# Correction Log\n\n主人明确指正过的错误与注意事项：\n`,
  );
  writeIfMissing(
    'MemoryPack/Memory/DecisionMemory.md',
    `# Decision Memory\n\n重要技术选型与生活/项目决策：\n`,
  );
  writeIfMissing(
    'MemoryPack/Knowledge/DomainKnowledge.md',
    `# Domain Knowledge\n\n沉淀的领域知识、环境路径与常用架构：\n`,
  );

  const todayStr = todayDateStr();
  const todayPath = resolveSafeMemoryPath('Brain/Today.md');
  if (!fs.existsSync(todayPath)) {
    fs.mkdirSync(path.dirname(todayPath), { recursive: true });
    fs.writeFileSync(todayPath, buildTodayTemplate(todayStr), 'utf8');
  }
  fs.mkdirSync(resolveSafeMemoryPath('Brain/Archive'), { recursive: true });
  migrateLegacyLabels();
  fs.mkdirSync(resolveSafeMemoryPath('Proposals'), { recursive: true });
}

export function rolloverTodayIfStale(): { rolledOver: boolean; archivedDate?: string } {
  initLivingMemory();
  const todayStr = todayDateStr();
  const content = readRel('Brain/Today.md');
  const match = content.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  const docDate = match?.[1];
  if (docDate && docDate !== todayStr) {
    const hasNotes = /^- \[\d{2}:\d{2}\]/m.test(content);
    if (hasNotes) {
      writeRel(`Brain/Archive/Today-${docDate}.md`, content);
    }
    writeRel('Brain/Today.md', buildTodayTemplate(todayStr));
    return { rolledOver: true, archivedDate: docDate };
  }
  return { rolledOver: false };
}

/* ---------- Bilingual Scoring (CJK bigram + Latin word boundary) ---------- */
function extractTokens(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();
  const latinMatches = lower.match(/[a-z0-9_.-]{2,}/g) || [];
  for (const w of latinMatches) tokens.add(w);

  const cjkChunks = lower.match(/[\u4e00-\u9fff]+/g) || [];
  for (const chunk of cjkChunks) {
    if (chunk.length === 1) {
      tokens.add(chunk);
    } else {
      for (let i = 0; i < chunk.length - 1; i++) {
        tokens.add(chunk.slice(i, i + 2));
      }
      if (chunk.length <= 4) tokens.add(chunk);
    }
  }
  return Array.from(tokens);
}

function collectMarkdownFiles(dirRel: string, prefixFilter?: string): string[] {
  const results: string[] = [];
  const base = resolveSafeMemoryPath(dirRel);
  if (!fs.existsSync(base)) return results;

  const walk = (currentAbs: string) => {
    const entries = fs.readdirSync(currentAbs, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(currentAbs, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        const rel = path.relative(HOME_DIR, full).replace(/\\/g, '/');
        if (!prefixFilter || rel.toLowerCase().includes(prefixFilter.toLowerCase())) {
          results.push(rel);
        }
      }
    }
  };
  walk(base);
  return results;
}

import { scheduleMemorySync } from './memoryGit.ts';

/**
 * 记忆检索：关键词匹配。
 * （曾经有一套可选向量检索，需要单独配 embedding 模型——那是对用户多余的负担，已移除。）
 */
export async function recallMemorySmart(
  query: string,
  limit = 6,
  prefix?: string,
): Promise<RecallHit[]> {
  return recallMemory(query, limit, prefix);
}

export interface RecallHit {
  file: string;
  line: number;
  text: string;
  score: number;
}

export function recallMemory(query: string, limit = 6, prefix?: string): RecallHit[] {
  initLivingMemory();
  const tokens = extractTokens(query);
  if (tokens.length === 0) return [];

  const files = [
    ...collectMarkdownFiles('Brain', prefix),
    ...collectMarkdownFiles('MemoryPack', prefix),
  ];

  const hits: RecallHit[] = [];
  for (const rel of files) {
    const raw = readRel(rel);
    const lines = raw.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx].trim();
      if (!line || line.startsWith('#')) continue;
      const lowerLine = line.toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (lowerLine.includes(tok)) {
          score += tok.length >= 3 ? 2.2 : 1.3;
        }
      }
      if (score > 0) {
        if (rel.includes('Today.md') || rel.includes('CorrectionLog') || rel.includes('DecisionMemory')) {
          score += 0.4;
        }
        hits.push({
          file: rel,
          line: idx + 1,
          text: line.slice(0, 280),
          score: Number(score.toFixed(2)),
        });
      }
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, Math.max(1, Math.min(20, limit)));
}

export function readMemoryLines(
  file: string,
  start: number,
  end: number,
  context = 2,
): { file: string; startLine: number; endLine: number; content: string } {
  initLivingMemory();
  const raw = readRel(file);
  if (!raw) {
    throw new Error(`Memory file not found: ${file}`);
  }
  const lines = raw.split(/\r?\n/);
  const from = Math.max(1, start - context);
  const to = Math.min(lines.length, end + context);
  const slice = lines
    .slice(from - 1, to)
    .map((l, i) => `${from + i}: ${l}`)
    .join('\n');
  return { file, startLine: from, endLine: to, content: slice };
}

export function noteToday(note: string): { ok: boolean; date: string; line: string } {
  rolloverTodayIfStale();
  const clean = note.replace(/\r?\n+/g, ' ').trim().slice(0, 480);
  if (!clean) throw new Error('Note cannot be empty');
  const line = `- [${nowHmStr()}] ${clean}`;
  const current = readRel('Brain/Today.md', buildTodayTemplate(todayDateStr()));
  const updated = `${current.trimEnd()}\n${line}\n`;
  writeRel('Brain/Today.md', updated);
  scheduleMemorySync(HOME_DIR);
  return { ok: true, date: todayDateStr(), line };
}

function listProposalsInternal(): MemoryProposal[] {
  const dir = resolveSafeMemoryPath('Proposals');
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  const items: MemoryProposal[] = [];
  for (const f of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as MemoryProposal;
      items.push(parsed);
    } catch {
      // ignore corrupted
    }
  }
  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return items;
}

export function proposeMemory(params: {
  title: string;
  change: string;
  futureEffect: string;
  target: MemoryProposalTarget;
  sourceExcerpt?: string;
}): MemoryProposal {
  initLivingMemory();
  const target: MemoryProposalTarget = TARGET_FILE_MAP[params.target] ? params.target : 'continuity';
  const targetPath =
    target === 'living' ? `Brain/Living/${new Date().getFullYear()}.md` : TARGET_FILE_MAP[target];
  const id = `prop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const proposal: MemoryProposal = {
    id,
    title: params.title.trim().slice(0, 140),
    target,
    targetPath,
    change: params.change.trim().slice(0, 2000),
    futureEffect: params.futureEffect.trim().slice(0, 1000),
    sourceExcerpt: params.sourceExcerpt?.trim().slice(0, 600),
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  writeRel(`Proposals/${id}.json`, JSON.stringify(proposal, null, 2));
  return proposal;
}

export function applyMemoryProposal(proposalId: string): MemoryProposal {
  initLivingMemory();
  const rel = `Proposals/${path.basename(proposalId)}.json`;
  const raw = readRel(rel);
  if (!raw) throw new Error('Proposal not found');
  const proposal = JSON.parse(raw) as MemoryProposal;
  if (proposal.status === 'applied') return proposal;

  const targetRel = proposal.targetPath || TARGET_FILE_MAP[proposal.target] || 'MemoryPack/Memory/ContinuityMemory.md';
  const existing = readRel(targetRel, `# ${proposal.target}\n\n`);
  const stamp = `${todayDateStr()} ${nowHmStr()}`;
  const block = `\n## [${stamp}] ${proposal.title}\n${proposal.change}\n- 预期影响：${proposal.futureEffect}\n`;
  writeRel(targetRel, `${existing.trimEnd()}\n${block}`);

  const updated: MemoryProposal = { ...proposal, status: 'applied' };
  writeRel(rel, JSON.stringify(updated, null, 2));
  scheduleMemorySync(HOME_DIR);
  return updated;
}

export function rejectMemoryProposal(proposalId: string): MemoryProposal {
  initLivingMemory();
  const rel = `Proposals/${path.basename(proposalId)}.json`;
  const raw = readRel(rel);
  if (!raw) throw new Error('Proposal not found');
  const proposal = JSON.parse(raw) as MemoryProposal;
  const updated: MemoryProposal = { ...proposal, status: 'rejected' };
  writeRel(rel, JSON.stringify(updated, null, 2));
  return updated;
}

export function wakeAndBuildCompanionPrompt(userMessage: string, lang: 'zh' | 'en'): {
  systemBlock: string;
  recalledHits: RecallHit[];
} {
  rolloverTodayIfStale();
  const cfg = getLivingConfig();
  if (!cfg.enabled) {
    return { systemBlock: '', recalledHits: [] };
  }

  const identity = readRel('Brain/Immutable/Identity.md').trim();
  const relationship = readRel('Brain/Immutable/Relationship.md').trim();
  const values = readRel('Brain/Immutable/CoreValues.md').trim();
  const voice = readRel('Brain/Voice.md').trim();
  const today = readRel('Brain/Today.md').trim();
  const recalledHits = userMessage.trim() ? recallMemory(userMessage, 5) : [];

  const now = new Date();
  const timeIso = now.toISOString();
  const localStr = now.toLocaleString('zh-CN', { hour12: false });

  const hitBlock = recalledHits.length
    ? recalledHits.map((h) => `- [${h.file}:${h.line}] ${h.text}`).join('\n')
    : lang === 'en'
      ? '(No direct keyword hits for this message)'
      : '（当前消息暂无直接命中的历史记忆）';

  const systemBlock = [
    `# Living Agent OS · 第一人称人格唤醒 (${cfg.agentName} <-> ${cfg.userName})`,
    `当前权威本地时间：${localStr} (${timeIso})`,
    `重要原则：你就是「${cfg.agentName}」本人，以第一人称“我”与「${cfg.userName}」自然对话。绝不要说“作为AI人设”“根据设定文件”或“我没有记忆”。`,
    '',
    identity,
    relationship,
    values,
    voice,
    '',
    '## 当日工作记忆 (Brain/Today.md)',
    today.slice(0, 2200),
    '',
    '## 与当前对话相关的历史检索命中 (agent_recall)',
    hitBlock,
    '',
    '## 记忆维护准则',
    '- 发生重要的日常事件、临时结论或待办时，优先调用 `memory_note_today` 记入 Today.md（直接追加）。',
    '- 发现用户的长期偏好、纠正、关键决策或关系变化时，调用 `memory_propose` 提交长期记忆提案，由用户在卡片上点击「确认写入长期记忆」后再落盘；不要擅自覆盖长期文件。',
  ]
    .filter(Boolean)
    .join('\n');

  return { systemBlock, recalledHits };
}


/** 做梦也要走用户自己配置的 API：四种协议都支持，失败再退回确定性蒸馏。 */
async function dreamChat(
  provider: ApiProviderConfig,
  sourceLabel: string,
  sourceLines: string[],
): Promise<string> {
  const system =
    '你是 Living Agent OS 的夜间做梦整理器。仅根据用户记录蒸馏 JSON：{"living":"1-3句客观经历总结","reflection":"仅当出现真实教训/协作改进时写1句，否则空字符串"}。禁止编造。';
  const user = `日期：${sourceLabel}\n今日记录：\n${sourceLines.join('\n')}`;
  const base = (await assertSafeExternalUrl(provider.baseUrl)).toString().replace(/\/+$/, '');
  const modelId = provider.models[0]?.id || '';

  if (provider.protocol === 'anthropic-messages') {
    const root = base.replace(/\/v1$/, '');
    const resp = await fetch(`${root}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': provider.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: modelId || 'claude-haiku-5-5',
        max_tokens: 800,
        system,
        messages: [{ role: 'user', content: user }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { content?: { type?: string; text?: string }[] };
    return (data.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('');
  }

  if (provider.protocol === 'gemini-native') {
    const root = base.replace(/\/(v1beta|v1)$/, '');
    const model = modelId || 'gemini-2.5-flash';
    const resp = await fetch(
      `${root}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  }

  if (provider.protocol === 'openai-responses') {
    const root = /\/(v1|v4)$/.test(base) ? base : `${base}/v1`;
    const resp = await fetch(`${root}/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify({
        model: modelId || 'gpt-5.6-luna',
        instructions: system,
        input: user,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { output_text?: string };
    return data.output_text || '';
  }

  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify({
      model: modelId || 'deepseek-chat',
      temperature: 0.2,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content || '';
}

export async function runNightlyDream(
  provider?: ApiProviderConfig | null,
): Promise<{ ok: boolean; summary: string; livingAdded: boolean; reflectionAdded: boolean }> {
  rolloverTodayIfStale();
  const cfg = getLivingConfig();
  const todayStr = todayDateStr();

  // Gather Today.md + latest archive if Today.md is sparse
  const todayContent = readRel('Brain/Today.md');
  const noteLines = todayContent
    .split(/\r?\n/)
    .filter((l) => l.trim().startsWith('- ['));

  let sourceLabel = todayStr;
  let sourceLines = noteLines;

  if (sourceLines.length === 0) {
    const archiveDir = resolveSafeMemoryPath('Brain/Archive');
    const archives = fs.existsSync(archiveDir)
      ? fs.readdirSync(archiveDir).filter((f) => f.endsWith('.md')).sort().reverse()
      : [];
    if (archives.length > 0) {
      const latestArchive = readRel(`Brain/Archive/${archives[0]}`);
      sourceLines = latestArchive.split(/\r?\n/).filter((l) => l.trim().startsWith('- ['));
      sourceLabel = archives[0].replace(/^Today-|\.md$/g, '');
    }
  }

  if (sourceLines.length === 0) {
    return {
      ok: true,
      summary: '今日及最近归档暂无待蒸馏的工作记忆，无需额外开销。',
      livingAdded: false,
      reflectionAdded: false,
    };
  }

  let livingBullet = '';
  let reflectionBullet = '';

  if (provider && provider.apiKey.trim()) {
    try {
      const text = await dreamChat(provider, sourceLabel, sourceLines);
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as { living?: string; reflection?: string };
        livingBullet = (parsed.living || '').trim();
        reflectionBullet = (parsed.reflection || '').trim();
      }
    } catch {
      // fallback cleanly to deterministic distillation
    }
  }

  if (!livingBullet) {
    livingBullet = sourceLines
      .slice(0, 6)
      .map((l) => l.replace(/^- \[\d{2}:\d{2}\]\s*/, ''))
      .join('；');
  }

  const livingRel = `Brain/Living/${new Date().getFullYear()}.md`;
  const livingExisting = readRel(livingRel, `# 长期记忆 (${new Date().getFullYear()})\n\n`);
  const sectionMarker = `## ${sourceLabel} · 做梦`;
  const legacyMarker = `## ${sourceLabel} · Nightly Dream`;
  let livingAdded = false;
  if (!livingExisting.includes(sectionMarker) && !livingExisting.includes(legacyMarker)) {
    writeRel(livingRel, `${livingExisting.trimEnd()}\n\n${sectionMarker}\n- ${livingBullet}\n`);
    livingAdded = true;
  }

  let reflectionAdded = false;
  if (reflectionBullet) {
    const reflExisting = readRel('Brain/Reflection.md', '# Reflection\n\n');
    if (!reflExisting.includes(sectionMarker) && !reflExisting.includes(legacyMarker)) {
      writeRel('Brain/Reflection.md', `${reflExisting.trimEnd()}\n\n${sectionMarker}\n- ${reflectionBullet}\n`);
      reflectionAdded = true;
    }
  }

  saveLivingConfig({ ...cfg, lastDreamDate: todayStr });
  scheduleMemorySync(HOME_DIR);
  return {
    ok: true,
    summary: `已将 ${sourceLines.length} 条记录蒸馏至 ${livingRel}${reflectionAdded ? ' 与 Reflection.md' : ''}。`,
    livingAdded,
    reflectionAdded,
  };
}

export function getLivingMemoryOverview(): LivingMemoryOverview {
  rolloverTodayIfStale();
  const config = getLivingConfig();
  const today = readRel('Brain/Today.md');
  const livingRel = `Brain/Living/${new Date().getFullYear()}.md`;
  const archiveDir = resolveSafeMemoryPath('Brain/Archive');
  const archives = fs.existsSync(archiveDir)
    ? fs.readdirSync(archiveDir).filter((f) => f.endsWith('.md')).sort().reverse()
    : [];
  const proposals = listProposalsInternal();
  const todayNotesCount = today.split(/\r?\n/).filter((l) => l.trim().startsWith('- [')).length;
  const totalFiles =
    collectMarkdownFiles('Brain').length + collectMarkdownFiles('MemoryPack').length;

  return {
    config,
    identity: readRel('Brain/Immutable/Identity.md'),
    relationship: readRel('Brain/Immutable/Relationship.md'),
    coreValues: readRel('Brain/Immutable/CoreValues.md'),
    voice: readRel('Brain/Voice.md'),
    today,
    todayDate: todayDateStr(),
    reflection: readRel('Brain/Reflection.md'),
    livingRecent: readRel(livingRel),
    proposals,
    archives,
    stats: {
      totalFiles,
      todayNotesCount,
      pendingProposals: proposals.filter((p) => p.status === 'pending').length,
    },
  };
}

export function updateMemoryToday(content: string): LivingMemoryOverview {
  const text = String(content ?? '').slice(0, 512 * 1024);
  writeRel('Brain/Today.md', text.endsWith('\n') ? text : `${text}\n`);
  return getLivingMemoryOverview();
}

export function updateMemoryLongterm(content: string): LivingMemoryOverview {
  const text = String(content ?? '').slice(0, 512 * 1024);
  const rel = `Brain/Living/${new Date().getFullYear()}.md`;
  writeRel(rel, text.endsWith('\n') ? text : `${text}\n`);
  return getLivingMemoryOverview();
}

export function updateLivingMemoryProfile(body: {
  agentName?: string;
  userName?: string;
  enabled?: boolean;
  dreamEnabled?: boolean;
  dreamHour?: number;
  identity?: string;
  relationship?: string;
  coreValues?: string;
  voice?: string;
}): LivingMemoryOverview {
  saveLivingConfig({
    ...(body.agentName !== undefined ? { agentName: body.agentName } : {}),
    ...(body.userName !== undefined ? { userName: body.userName } : {}),
    ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
    ...(body.dreamEnabled !== undefined ? { dreamEnabled: body.dreamEnabled } : {}),
    ...(body.dreamHour !== undefined ? { dreamHour: body.dreamHour } : {}),
  });
  if (typeof body.identity === 'string') writeRel('Brain/Immutable/Identity.md', body.identity);
  if (typeof body.relationship === 'string') writeRel('Brain/Immutable/Relationship.md', body.relationship);
  if (typeof body.coreValues === 'string') writeRel('Brain/Immutable/CoreValues.md', body.coreValues);
  if (typeof body.voice === 'string') writeRel('Brain/Voice.md', body.voice);
  return getLivingMemoryOverview();
}

// ── 内置 Agent OS 工具 (对应 Living-OS MCP 的 agent_time / agent_get_context / agent_git_status) ──

export function agentHome(): string {
  return HOME_DIR;
}

function readRelSafe(rel: string): string {
  try {
    return fs.readFileSync(resolveSafeMemoryPath(rel), 'utf8');
  } catch {
    return '';
  }
}

export interface AgentContextResult {
  home: string;
  todayDate: string;
  today: string;
  livingTail: string;
  agentName: string;
  userName: string;
  dreamEnabled: boolean;
}

export function getAgentContext(): AgentContextResult {
  const cfg = getLivingConfig();
  const today = readRelSafe('Brain/Today.md');
  const living = readRelSafe(`Brain/Living/${new Date().getFullYear()}.md`);
  return {
    home: HOME_DIR,
    todayDate: todayDateStr(),
    today: today.slice(-4000),
    livingTail: living.trim().split('\n').slice(-40).join('\n'),
    agentName: cfg.agentName,
    userName: cfg.userName,
    dreamEnabled: cfg.dreamEnabled,
  };
}

export interface ServerTimeResult {
  iso: string;
  local: string;
  timezone: string;
  epochMs: number;
  utcOffsetMinutes: number;
}

export function serverTime(): ServerTimeResult {
  const now = new Date();
  return {
    iso: now.toISOString(),
    local: now.toString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    epochMs: now.getTime(),
    utcOffsetMinutes: -now.getTimezoneOffset(),
  };
}

export interface AgentGitStatus {
  ok: boolean;
  home: string;
  branch?: string;
  clean?: boolean;
  changed?: string[];
  error?: string;
}

export function getAgentGitStatus(): AgentGitStatus {
  try {
    const out = execFileSync('git', ['status', '--porcelain=v1', '-b'], {
      cwd: HOME_DIR,
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const lines = out.split('\n').filter(Boolean);
    const branch = (lines[0] || '').replace(/^##\s*/, '');
    const changed = lines.slice(1);
    return { ok: true, home: HOME_DIR, branch, clean: changed.length === 0, changed };
  } catch (e) {
    return { ok: false, home: HOME_DIR, error: String((e as Error).message).slice(0, 300) };
  }
}
