import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SkillItem } from '../src/types/sinan.ts';
import { getKv, setKv } from './db.ts';

const CUSTOM_KEY = 'customSkills';
const LOCAL_STATE_KEY = 'localSkillStates';
const MAX_REMOTE_BYTES = 256 * 1024;
const ALLOWED_GITHUB_HOSTS = new Set(['github.com', 'api.github.com', 'raw.githubusercontent.com']);

interface StoredCustomSkill {
  id: string;
  name: string;
  description: string;
  content: string;
  enabled: boolean;
}

export interface SkillImportCandidate {
  slug: string;
  name: string;
  description: string;
  content: string;
  originPath?: string;
}

export function parseFrontmatter(raw: string): { name?: string; description?: string; body: string } {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { body: raw.trim() };
  const fm = m[1];
  const body = m[2].trim();
  let name: string | undefined;
  let description: string | undefined;
  for (const line of fm.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key === 'name' && val) name = val;
    if (key === 'description' && val) description = val;
  }
  return { name, description, body };
}

function sanitizeSlug(raw: string): string {
  const s = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return s || `skill-${Date.now().toString(36)}`;
}

function skillSearchDirs(): Array<{ origin: string; dir: string }> {
  const home = os.homedir();
  const list = [
    { origin: 'project', dir: path.resolve(process.cwd(), '.claude', 'skills') },
    { origin: 'claude', dir: path.resolve(home, '.claude', 'skills') },
    { origin: 'agents', dir: path.resolve(home, '.agents', 'skills') },
    { origin: 'codex', dir: path.resolve(home, '.codex', 'skills') },
    { origin: 'magpie', dir: path.resolve(home, '.config', 'magpie', 'library', 'skills') },
  ];
  const seen = new Set<string>();
  return list.filter((item) => {
    if (seen.has(item.dir)) return false;
    seen.add(item.dir);
    return true;
  });
}

function scanLocalSkills(): SkillItem[] {
  const states = getKv<Record<string, boolean>>(LOCAL_STATE_KEY) || {};
  const found: SkillItem[] = [];
  const seenIds = new Set<string>();

  for (const { origin, dir: rootDir } of skillSearchDirs()) {
    if (!fs.existsSync(rootDir)) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (!/^[a-zA-Z0-9._-]+$/.test(ent.name)) continue;
      const skillFile = path.resolve(rootDir, ent.name, 'SKILL.md');
      if (!skillFile.startsWith(rootDir + path.sep)) continue;
      if (!fs.existsSync(skillFile)) continue;
      try {
        const stat = fs.statSync(skillFile);
        if (!stat.isFile() || stat.size > 128 * 1024) continue;
        const raw = fs.readFileSync(skillFile, 'utf8');
        const parsed = parseFrontmatter(raw);
        const id = `local:${ent.name}`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        found.push({
          id,
          name: parsed.name || ent.name,
          description: parsed.description || '',
          content: parsed.body,
          enabled: states[id] === true,
          source: 'local',
          origin,
          path: skillFile,
        });
      } catch {
        // skip unreadable skill
      }
    }
  }
  return found;
}

function readCustomSkills(): StoredCustomSkill[] {
  const raw = getKv<StoredCustomSkill[]>(CUSTOM_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string');
}

export function listSkills(): SkillItem[] {
  const local = scanLocalSkills();
  const custom: SkillItem[] = readCustomSkills().map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description || '',
    content: s.content || '',
    enabled: Boolean(s.enabled),
    source: 'custom',
  }));
  return [...custom, ...local];
}

export function upsertCustomSkill(input: {
  id?: string;
  name: string;
  description?: string;
  content: string;
  enabled?: boolean;
}): SkillItem {
  const list = readCustomSkills();
  const cleanName = input.name.trim();
  const cleanDesc = (input.description || '').trim();
  const cleanContent = input.content.trim();
  const existingIdx = input.id ? list.findIndex((s) => s.id === input.id) : -1;
  const id =
    existingIdx >= 0
      ? list[existingIdx].id
      : `skill-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom'}-${Date.now().toString(36)}`;
  const next: StoredCustomSkill = {
    id,
    name: cleanName,
    description: cleanDesc,
    content: cleanContent,
    enabled: input.enabled ?? (existingIdx >= 0 ? list[existingIdx].enabled : true),
  };
  if (existingIdx >= 0) list[existingIdx] = next;
  else list.unshift(next);
  setKv(CUSTOM_KEY, list);
  return { ...next, source: 'custom' };
}

export function patchSkill(
  id: string,
  patch: { enabled?: boolean; name?: string; description?: string; content?: string },
): SkillItem | null {
  if (id.startsWith('local:')) {
    const local = scanLocalSkills().find((s) => s.id === id);
    if (!local) return null;
    if (typeof patch.enabled === 'boolean') {
      const states = getKv<Record<string, boolean>>(LOCAL_STATE_KEY) || {};
      states[id] = patch.enabled;
      setKv(LOCAL_STATE_KEY, states);
      return { ...local, enabled: patch.enabled };
    }
    return local;
  }

  const list = readCustomSkills();
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  const cur = list[idx];
  const updated: StoredCustomSkill = {
    ...cur,
    name: typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim() : cur.name,
    description: typeof patch.description === 'string' ? patch.description.trim() : cur.description,
    content: typeof patch.content === 'string' && patch.content.trim() ? patch.content.trim() : cur.content,
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
  };
  list[idx] = updated;
  setKv(CUSTOM_KEY, list);
  return { ...updated, source: 'custom' };
}

export function deleteCustomSkill(id: string): boolean {
  if (id.startsWith('local:')) return false;
  const list = readCustomSkills();
  const next = list.filter((s) => s.id !== id);
  if (next.length === list.length) return false;
  setKv(CUSTOM_KEY, next);
  return true;
}

export function getEnabledSkillsPrompt(platform: 'pc' | 'mobile' = 'pc'): string {
  const active = listSkills().filter((s) => {
    if (!s.enabled || !s.content.trim()) return false;
    // 手机端仅使用对话级便携 Skill，跳过 PC 本机目录 Skill
    if (platform === 'mobile' && s.source === 'local') return false;
    return true;
  });
  if (!active.length) return '';
  const blocks = active.map((s) => {
    const header = s.description ? `### ${s.name}\n_${s.description}_` : `### ${s.name}`;
    return `${header}\n${s.content.slice(0, 4000)}`;
  });
  return `## 已启用技能（Skills）\n${blocks.join('\n\n')}`;
}

function parseMarkdownSkillCandidate(rawText: string, fallbackName = 'imported-skill', originPath?: string): SkillImportCandidate | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const parsed = parseFrontmatter(trimmed);
  const h1 = parsed.body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const name = (parsed.name || h1 || fallbackName).trim();
  const content = parsed.body || trimmed;
  if (!content) return null;
  return {
    slug: sanitizeSlug(name),
    name,
    description: parsed.description || '',
    content,
    originPath,
  };
}

export function parseSkillTextImport(rawInput: string, fileName?: string): SkillImportCandidate[] {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return [];
  if (trimmed.length > MAX_REMOTE_BYTES) {
    throw new Error('Skill payload too large (max 256KB)');
  }

  // Magpie library.json / Skill JSON bundle
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const items: unknown[] = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object'
          ? Array.isArray((parsed as Record<string, unknown>).skills)
            ? ((parsed as Record<string, unknown>).skills as unknown[])
            : [parsed]
          : [];
      const out: SkillImportCandidate[] = [];
      for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const r = item as Record<string, unknown>;
        const name = typeof r.name === 'string' ? r.name.trim() : '';
        const content =
          typeof r.content === 'string'
            ? r.content
            : typeof r.instructions === 'string'
              ? r.instructions
              : typeof r.prompt === 'string'
                ? r.prompt
                : '';
        if (!name || !content.trim()) continue;
        out.push({
          slug: sanitizeSlug(name),
          name,
          description: typeof r.description === 'string' ? r.description.trim() : '',
          content: content.trim(),
        });
      }
      if (out.length) return out;
    } catch {
      // fall back to markdown
    }
  }

  const baseName = fileName
    ? fileName.replace(/\.md$/i, '').replace(/^skill$/i, '') || 'imported-skill'
    : 'imported-skill';
  const cand = parseMarkdownSkillCandidate(trimmed, baseName);
  return cand ? [cand] : [];
}

function assertAllowedGitHubUrl(rawUrl: string): URL {
  if (rawUrl.includes('..') || /%2e%2e/i.test(rawUrl)) {
    throw new Error('Invalid GitHub path');
  }
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || !ALLOWED_GITHUB_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Only https://github.com or raw.githubusercontent.com URLs are allowed');
  }
  return parsed;
}

async function fetchGitHubText(rawUrl: string): Promise<string> {
  const url = assertAllowedGitHubUrl(rawUrl);
  const res = await fetch(url.toString(), {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      'User-Agent': 'Sinan-Hub/1.0',
      Accept: 'application/vnd.github+json, text/plain, */*',
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub HTTP ${res.status}`);
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_REMOTE_BYTES) {
    throw new Error('Remote skill file exceeds 256KB limit');
  }
  return text;
}

export interface ParsedGitHubSkillRef {
  kind: 'raw' | 'repo';
  rawUrl?: string;
  owner: string;
  repo: string;
  branch?: string;
  subpath?: string;
}

export function parseGitHubSkillRef(input: string): ParsedGitHubSkillRef {
  const trimmed = String(input || '').trim();
  if (!trimmed) throw new Error('Empty GitHub URL or owner/repo');
  if (trimmed.includes('..') || /%2e%2e/i.test(trimmed)) {
    throw new Error('Invalid GitHub path');
  }

  const safeSeg = /^[a-zA-Z0-9_.-]+$/;
  const shortMatch = trimmed.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)(?:\/(.+))?$/);
  if (shortMatch && !trimmed.includes('://')) {
    const [, owner, repo, rest] = shortMatch;
    if (rest && rest.includes('..')) throw new Error('Invalid subpath');
    return { kind: 'repo', owner, repo, subpath: rest?.replace(/^\/+|\/+$/g, '') };
  }

  const url = assertAllowedGitHubUrl(trimmed);
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.')) {
    throw new Error('Invalid GitHub path');
  }

  if (url.hostname.toLowerCase() === 'raw.githubusercontent.com') {
    if (parts.length < 4 || !safeSeg.test(parts[0]) || !safeSeg.test(parts[1])) {
      throw new Error('Invalid raw.githubusercontent.com URL');
    }
    return {
      kind: 'raw',
      rawUrl: url.toString(),
      owner: parts[0],
      repo: parts[1],
      branch: parts[2],
      subpath: parts.slice(3).join('/'),
    };
  }

  if (parts.length < 2 || !safeSeg.test(parts[0]) || !safeSeg.test(parts[1])) {
    throw new Error('Invalid GitHub repository URL');
  }
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');

  if (parts[2] === 'blob' && parts.length >= 5) {
    const branch = parts[3];
    const filePath = parts.slice(4).join('/');
    return {
      kind: 'raw',
      rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`,
      owner,
      repo,
      branch,
      subpath: filePath,
    };
  }

  if (parts[2] === 'tree' && parts.length >= 4) {
    return {
      kind: 'repo',
      owner,
      repo,
      branch: parts[3],
      subpath: parts.slice(4).join('/'),
    };
  }

  return { kind: 'repo', owner, repo };
}

export async function previewGitHubSkillImport(input: string): Promise<SkillImportCandidate[]> {
  const ref = parseGitHubSkillRef(input);
  if (ref.kind === 'raw' && ref.rawUrl) {
    const text = await fetchGitHubText(ref.rawUrl);
    const dirName = ref.subpath?.split('/').slice(-2, -1)[0] || ref.repo;
    const cand = parseMarkdownSkillCandidate(text, dirName, ref.subpath);
    return cand ? [cand] : [];
  }

  // 先尝试直接命中标准路径（避免 API 限流）
  const branches = ref.branch ? [ref.branch] : ['main', 'master'];
  const directPaths = ref.subpath
    ? [
        ref.subpath.endsWith('.md') ? ref.subpath : `${ref.subpath}/SKILL.md`,
        `.claude/skills/${ref.subpath}/SKILL.md`,
        `skills/${ref.subpath}/SKILL.md`,
      ]
    : ['SKILL.md', `.claude/skills/${ref.repo}/SKILL.md`, `skills/${ref.repo}/SKILL.md`];

  for (const br of branches) {
    for (const p of directPaths) {
      const rawUrl = `https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${br}/${p}`;
      try {
        const text = await fetchGitHubText(rawUrl);
        const dirName = p.split('/').slice(-2, -1)[0] || ref.repo;
        const cand = parseMarkdownSkillCandidate(text, dirName, p);
        if (cand) return [cand];
      } catch {
        // try next candidate
      }
    }
  }

  // 回退使用 GitHub Tree API 扫描仓库内所有 SKILL.md（类似 CC-Switch）
  const treeRef = ref.branch || 'HEAD';
  const treeJson = await fetchGitHubText(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/git/trees/${encodeURIComponent(treeRef)}?recursive=1`,
  );
  const parsedTree = JSON.parse(treeJson) as { tree?: Array<{ path?: string; type?: string }> };
  const prefix = ref.subpath ? `${ref.subpath}/` : '';
  const skillPaths = (parsedTree.tree || [])
    .filter((n) => {
      if (n.type !== 'blob' || typeof n.path !== 'string') return false;
      if (prefix && !n.path.startsWith(prefix)) return false;
      return n.path === 'SKILL.md' || n.path.endsWith('/SKILL.md');
    })
    .slice(0, 12)
    .map((n) => n.path!);

  const results: SkillImportCandidate[] = [];
  for (const branch of branches) {
    for (const sp of skillPaths) {
      try {
        const text = await fetchGitHubText(`https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${branch}/${sp}`);
        const dirName = sp.split('/').slice(-2, -1)[0] || ref.repo;
        const cand = parseMarkdownSkillCandidate(text, dirName, sp);
        if (cand) results.push(cand);
      } catch {
        // skip
      }
    }
    if (results.length) break;
  }

  return results;
}

export function commitSkillImport(params: {
  items: SkillImportCandidate[];
  target: 'custom' | 'local';
  platform: 'pc' | 'mobile';
}): { imported: SkillItem[] } {
  const { items, target, platform } = params;
  if (target === 'local' && platform === 'mobile') {
    throw new Error('手机端不支持安装到本地目录，请使用对话技能库');
  }

  const imported: SkillItem[] = [];
  if (target === 'local') {
    const baseDir = path.resolve(os.homedir(), '.claude', 'skills');
    fs.mkdirSync(baseDir, { recursive: true });
    const states = getKv<Record<string, boolean>>(LOCAL_STATE_KEY) || {};

    for (const item of items) {
      const name = item.name.trim();
      const content = item.content.trim();
      if (!name || !content) continue;
      const baseSlug = sanitizeSlug(item.slug || name);
      let slug = baseSlug;
      let skillDir = path.resolve(baseDir, slug);
      // Magpie 式冲突保护：同名 Skill 不覆盖，改成 -2、-3…，已有文件永远不动
      for (let n = 2; fs.existsSync(path.resolve(skillDir, 'SKILL.md')) && n <= 50; n++) {
        slug = `${baseSlug}-${n}`;
        skillDir = path.resolve(baseDir, slug);
      }
      if (!skillDir.startsWith(baseDir + path.sep)) {
        throw new Error('Invalid skill directory');
      }
      const skillFile = path.resolve(skillDir, 'SKILL.md');
      if (!skillFile.startsWith(skillDir + path.sep)) {
        throw new Error('Invalid skill path');
      }
      fs.mkdirSync(skillDir, { recursive: true });
      const frontmatter = [
        '---',
        `name: ${name.replace(/[\r\n]+/g, ' ')}`,
        ...(item.description?.trim() ? [`description: ${item.description.trim().replace(/[\r\n]+/g, ' ')}`] : []),
        '---',
        '',
        content,
        '',
      ].join('\n');
      fs.writeFileSync(skillFile, frontmatter, 'utf8');
      const id = `local:${slug}`;
      states[id] = true;
      imported.push({
        id,
        name,
        description: item.description?.trim() || '',
        content,
        enabled: true,
        source: 'local',
        origin: 'claude',
        path: skillFile,
      });
    }
    setKv(LOCAL_STATE_KEY, states);
    return { imported };
  }

  const existingCustom = readCustomSkills();
  for (const item of items) {
    const name = item.name.trim();
    const content = item.content.trim();
    if (!name || !content) continue;
    // 同名对话技能就地更新，不产生重复条目
    const same = existingCustom.find((s) => s.name.trim().toLowerCase() === name.toLowerCase());
    imported.push(
      upsertCustomSkill({
        id: same?.id,
        name,
        description: item.description?.trim() || '',
        content,
        enabled: true,
      }),
    );
  }
  return { imported };
}
