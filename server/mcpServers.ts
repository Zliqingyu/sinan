import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getKv, setKv } from './db.ts';
import { decryptSecret, encryptSecret } from './crypto.ts';
import type { McpServerConfig } from './mcpClient.ts';

const KEY = 'mcpServers';

export interface ParsedMcpCandidate {
  id?: string;
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
}

export interface DiscoveredMcpPreview {
  key: string;
  source: string;
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command: string;
  args: string[];
  url: string;
  envKeys: string[];
  headerKeys: string[];
  alreadyExists: boolean;
}

interface DiscoveredInternal extends DiscoveredMcpPreview {
  env: Record<string, string>;
  headers: Record<string, string>;
}

function encryptMap(map: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(map || {}).map(([k, v]) => [k, `v1:${encryptSecret(String(v))}`]));
}

function looksEncrypted(value: string): boolean {
  const parts = value.slice(3).split(':');
  return parts.length === 3 && parts.every((p) => /^[0-9a-f]+$/i.test(p));
}

function decryptMap(map: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(map || {}).map(([k, v]) => [
      k,
      typeof v === 'string' && v.startsWith('v1:') && looksEncrypted(v)
        ? decryptSecret(v.slice(3))
        : String(v ?? ''),
    ]),
  );
}

export function listMcpServers(): McpServerConfig[] {
  const raw = getKv<McpServerConfig[]>(KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && typeof s.id === 'string' && (typeof s.command === 'string' || typeof s.url === 'string'))
    .map((s) => ({ ...s, env: decryptMap(s.env), headers: decryptMap(s.headers) }));
}

export function saveMcpServers(list: McpServerConfig[]): void {
  setKv(
    KEY,
    list.map((s) => ({ ...s, env: encryptMap(s.env), headers: encryptMap(s.headers) })),
  );
}

/** 界面回传的是打码后的值；'***' 表示保留原值。 */
function mergeMasked(
  incoming: Record<string, string> | undefined,
  base: Record<string, string> | undefined,
): Record<string, string> {
  if (!incoming || typeof incoming !== 'object' || Object.keys(incoming).length === 0) return base || {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(incoming)) {
    out[k] = v === '***' ? base?.[k] ?? '' : String(v);
  }
  return out;
}

export function upsertMcpServer(input: Partial<McpServerConfig> & { id: string }): McpServerConfig {
  const list = listMcpServers();
  const idx = list.findIndex((s) => s.id === input.id);
  const base: McpServerConfig =
    idx >= 0
      ? list[idx]
      : {
          id: input.id,
          name: input.name || input.id,
          transport: 'stdio',
          command: '',
          args: [],
          env: {},
          enabled: true,
        };
  const next: McpServerConfig = {
    ...base,
    ...input,
    id: input.id,
    name: (input.name ?? base.name).trim() || input.id,
    transport: input.transport ?? base.transport ?? 'stdio',
    command: input.command ?? base.command ?? '',
    args: Array.isArray(input.args) ? input.args.map(String) : base.args,
    env: mergeMasked(input.env, base.env),
    url: input.url ?? base.url ?? '',
    headers: mergeMasked(input.headers, base.headers),
    enabled: input.enabled ?? base.enabled,
  };
  if (idx >= 0) list[idx] = next;
  else list.push(next);
  saveMcpServers(list);
  return next;
}

export function deleteMcpServer(id: string): void {
  saveMcpServers(listMcpServers().filter((s) => s.id !== id));
}

/** Env values are secrets; never send them back to the browser. */
export function maskMcpServers(list: McpServerConfig[]) {
  return list.map((s) => ({
    ...s,
    env: Object.fromEntries(Object.keys(s.env || {}).map((k) => [k, '***'])),
    headers: Object.fromEntries(Object.keys(s.headers || {}).map((k) => [k, '***'])),
  }));
}

function toStringMap(obj: unknown): Record<string, string> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k && v !== undefined && v !== null) out[k] = String(v);
  }
  return out;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeServerEntry(raw: unknown, fallbackName?: string): ParsedMcpCandidate | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = (typeof r.name === 'string' && r.name.trim()) || (fallbackName || '').trim();
  const url = typeof r.url === 'string' ? r.url.trim() : typeof r.serverUrl === 'string' ? r.serverUrl.trim() : '';
  const command = typeof r.command === 'string' ? r.command.trim() : '';
  const rawType = typeof r.transport === 'string' ? r.transport : typeof r.type === 'string' ? r.type : '';
  const lowerType = rawType.toLowerCase();

  if (url) {
    if (!isValidHttpUrl(url)) return null;
    const isSse = lowerType === 'sse' || /\/sse(?:[/?#]|$)/i.test(url);
    return {
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : undefined,
      name: name || new URL(url).hostname,
      transport: isSse ? 'sse' : 'http',
      command: '',
      args: [],
      env: {},
      url,
      headers: toStringMap(r.headers),
    };
  }

  if (command) {
    const args = Array.isArray(r.args)
      ? r.args.map(String)
      : typeof r.args === 'string' && r.args.trim()
        ? r.args.trim().split(/\s+/)
        : [];
    return {
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : undefined,
      name: name || command.split(/[\\/]/).pop() || 'mcp-server',
      transport: 'stdio',
      command,
      args,
      env: toStringMap(r.env),
      url: '',
      headers: {},
    };
  }

  return null;
}

/**
 * 解析 MCP 导入文本：
 * - Chatbox deep link: chatbox://mcp/install?server=<base64>
 * - Claude/Cursor/CC-Switch/Magpie: { "mcpServers": { name: { ... } } }
 * - Array / { servers: [...] } / single server JSON
 * - 直接粘贴远程 https://... MCP URL
 */
export function parseMcpImportPayload(rawInput: string): ParsedMcpCandidate[] {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return [];
  if (trimmed.length > 512 * 1024) {
    throw new Error('Import payload too large (max 512KB)');
  }

  if (/^chatbox:\/\/mcp\/install/i.test(trimmed)) {
    let encoded = '';
    try {
      const parsedUrl = new URL(trimmed);
      encoded = parsedUrl.searchParams.get('server') || '';
    } catch {
      const m = trimmed.match(/[?&]server=([^&]+)/i);
      encoded = m ? decodeURIComponent(m[1]) : '';
    }
    if (!encoded) throw new Error('Missing server payload in chatbox:// link');
    const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = Buffer.from(b64, 'base64').toString('utf8');
    return parseMcpImportPayload(jsonStr);
  }

  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    if (!isValidHttpUrl(trimmed)) throw new Error('Invalid MCP URL');
    const isSse = /\/sse(?:[/?#]|$)/i.test(trimmed);
    return [
      {
        name: new URL(trimmed).hostname,
        transport: isSse ? 'sse' : 'http',
        command: '',
        args: [],
        env: {},
        url: trimmed,
        headers: {},
      },
    ];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('Invalid JSON or chatbox:// link');
  }

  const out: ParsedMcpCandidate[] = [];
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      const norm = normalizeServerEntry(item);
      if (norm) out.push(norm);
    }
    return out;
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const serverMap =
      (obj.mcpServers && typeof obj.mcpServers === 'object' && !Array.isArray(obj.mcpServers)
        ? (obj.mcpServers as Record<string, unknown>)
        : null) ||
      (obj.mcp && typeof obj.mcp === 'object' && !Array.isArray(obj.mcp)
        ? (obj.mcp as Record<string, unknown>)
        : null);

    if (serverMap) {
      for (const [k, v] of Object.entries(serverMap)) {
        const norm = normalizeServerEntry(v, k);
        if (norm) out.push(norm);
      }
      return out;
    }

    if (Array.isArray(obj.servers)) {
      for (const item of obj.servers) {
        const norm = normalizeServerEntry(item);
        if (norm) out.push(norm);
      }
      return out;
    }

    const single = normalizeServerEntry(obj);
    if (single) return [single];
  }

  return out;
}

function makeServerId(name: string, idx: number): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'mcp';
  return `${slug}-${Date.now().toString(36)}${idx ? `-${idx}` : ''}`;
}

export function importMcpCandidates(
  candidates: ParsedMcpCandidate[],
  platform: 'pc' | 'mobile',
): { imported: McpServerConfig[]; skippedLocal: string[] } {
  const existing = listMcpServers();
  const imported: McpServerConfig[] = [];
  const skippedLocal: string[] = [];

  candidates.forEach((cand, idx) => {
    if (platform === 'mobile' && cand.transport === 'stdio') {
      skippedLocal.push(cand.name);
      return;
    }
    if (cand.transport !== 'stdio' && !isValidHttpUrl(cand.url)) return;
    if (cand.transport === 'stdio' && !cand.command.trim()) return;

    const match = existing.find(
      (e) =>
        (cand.id && e.id === cand.id) ||
        e.name.toLowerCase() === cand.name.toLowerCase() ||
        (cand.url && e.url && e.url === cand.url),
    );
    const saved = upsertMcpServer({
      id: match?.id || cand.id || makeServerId(cand.name, idx),
      name: cand.name,
      transport: cand.transport,
      command: cand.transport === 'stdio' ? cand.command : '',
      args: cand.transport === 'stdio' ? cand.args : [],
      env: cand.transport === 'stdio' ? cand.env : {},
      url: cand.transport === 'stdio' ? '' : cand.url,
      headers: cand.transport === 'stdio' ? {} : cand.headers,
      enabled: true,
    });
    imported.push(saved);
  });

  return { imported, skippedLocal };
}

function readJsonFileSafe(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 512 * 1024) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseCodexTomlMcp(filePath: string): Array<{ name: string; raw: Record<string, unknown> }> {
  try {
    if (!fs.existsSync(filePath)) return [];
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 512 * 1024) return [];
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    const map = new Map<string, { command?: string; args?: string[]; url?: string; env: Record<string, string> }>();
    let curName = '';
    let inEnv = false;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const sec = line.match(/^\[mcp_servers\.([^\].\s"']+)(?:\.(env))?\]$/);
      if (sec) {
        curName = sec[1];
        inEnv = sec[2] === 'env';
        if (!map.has(curName)) map.set(curName, { env: {} });
        continue;
      }
      if (line.startsWith('[')) {
        curName = '';
        inEnv = false;
        continue;
      }
      if (!curName) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim();
      const entry = map.get(curName)!;
      if (inEnv) {
        entry.env[k] = v.replace(/^['"]|['"]$/g, '');
      } else if (k === 'command') {
        entry.command = v.replace(/^['"]|['"]$/g, '');
      } else if (k === 'url') {
        entry.url = v.replace(/^['"]|['"]$/g, '');
      } else if (k === 'args' && v.startsWith('[')) {
        try {
          const jsonArr = JSON.parse(v.replace(/'/g, '"'));
          if (Array.isArray(jsonArr)) entry.args = jsonArr.map(String);
        } catch {
          // ignore malformed array
        }
      }
    }

    return Array.from(map.entries()).map(([name, raw]) => ({ name, raw }));
  } catch {
    return [];
  }
}

function scanLocalMcpInternal(): DiscoveredInternal[] {
  const home = os.homedir();
  const existing = listMcpServers();
  const jsonSources: Array<{ source: string; file: string }> = [
    { source: 'Claude Code', file: path.join(home, '.claude.json') },
    { source: 'Claude Settings', file: path.join(home, '.claude', 'settings.json') },
    { source: 'Cursor', file: path.join(home, '.cursor', 'mcp.json') },
    { source: 'Gemini CLI', file: path.join(home, '.gemini', 'settings.json') },
    { source: 'Magpie', file: path.join(home, '.config', 'magpie', 'library.json') },
  ];

  const out: DiscoveredInternal[] = [];
  const pushEntry = (source: string, name: string, raw: unknown) => {
    const norm = normalizeServerEntry(raw, name);
    if (!norm) return;
    const key = `${source}:${norm.name}`;
    const alreadyExists = existing.some(
      (e) =>
        e.name.toLowerCase() === norm.name.toLowerCase() ||
        (norm.url && e.url && e.url === norm.url) ||
        (norm.command && e.command === norm.command && e.args.join(' ') === norm.args.join(' ')),
    );
    out.push({
      key,
      source,
      name: norm.name,
      transport: norm.transport,
      command: norm.command,
      args: norm.args,
      url: norm.url,
      envKeys: Object.keys(norm.env),
      headerKeys: Object.keys(norm.headers),
      alreadyExists,
      env: norm.env,
      headers: norm.headers,
    });
  };

  for (const src of jsonSources) {
    const data = readJsonFileSafe(src.file);
    if (!data) continue;
    const mcpMap =
      (data.mcpServers && typeof data.mcpServers === 'object' && !Array.isArray(data.mcpServers)
        ? (data.mcpServers as Record<string, unknown>)
        : null) ||
      (data.mcp && typeof data.mcp === 'object' && !Array.isArray(data.mcp)
        ? (data.mcp as Record<string, unknown>)
        : null);
    if (mcpMap) {
      for (const [name, cfg] of Object.entries(mcpMap)) {
        pushEntry(src.source, name, cfg);
      }
    }
  }

  for (const { name, raw } of parseCodexTomlMcp(path.join(home, '.codex', 'config.toml'))) {
    pushEntry('Codex', name, raw);
  }

  return out;
}

export function discoverLocalMcpPreviews(): DiscoveredMcpPreview[] {
  return scanLocalMcpInternal().map(({ env: _e, headers: _h, ...preview }) => preview);
}

export function importDiscoveredMcpServers(keys: string[]): { imported: McpServerConfig[] } {
  const keySet = new Set(keys);
  const all = scanLocalMcpInternal().filter((item) => keySet.has(item.key));
  const candidates: ParsedMcpCandidate[] = all.map((item) => ({
    name: item.name,
    transport: item.transport,
    command: item.command,
    args: item.args,
    env: item.env,
    url: item.url,
    headers: item.headers,
  }));
  const { imported } = importMcpCandidates(candidates, 'pc');
  return { imported };
}
