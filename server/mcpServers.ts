import { getKv, setKv } from './db.ts';
import type { McpServerConfig } from './mcpClient.ts';

const KEY = 'mcpServers';

export function listMcpServers(): McpServerConfig[] {
  const raw = getKv<McpServerConfig[]>(KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter((s) => s && typeof s.id === 'string' && typeof s.command === 'string');
}

export function saveMcpServers(list: McpServerConfig[]): void {
  setKv(KEY, list);
}

export function upsertMcpServer(input: Partial<McpServerConfig> & { id: string }): McpServerConfig {
  const list = listMcpServers();
  const idx = list.findIndex((s) => s.id === input.id);
  const base: McpServerConfig =
    idx >= 0
      ? list[idx]
      : { id: input.id, name: input.name || input.id, command: '', args: [], env: {}, enabled: true };
  const next: McpServerConfig = {
    ...base,
    ...input,
    id: input.id,
    name: (input.name ?? base.name).trim() || input.id,
    args: Array.isArray(input.args) ? input.args.map(String) : base.args,
    env: input.env && typeof input.env === 'object' ? input.env : base.env,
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
  }));
}
