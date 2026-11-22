import { getKv, setKv } from './db.ts';
import { decryptSecret, encryptSecret } from './crypto.ts';
import type { McpServerConfig } from './mcpClient.ts';

const KEY = 'mcpServers';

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
