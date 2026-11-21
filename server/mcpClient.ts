import { spawn } from 'node:child_process';

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
}

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

interface RpcResponse {
  id?: number;
  result?: unknown;
  error?: { message?: string };
}

/**
 * Open one stdio MCP session, run `fn`, then shut the process down.
 * Stateless on purpose: local chat turns are short, and a hung server must
 * never take the hub with it.
 */
async function withSession<T>(
  cfg: McpServerConfig,
  fn: (rpc: (method: string, params?: unknown) => Promise<unknown>) => Promise<T>,
  timeoutMs = 30_000,
): Promise<T> {
  const child = spawn(cfg.command, cfg.args || [], {
    env: { ...process.env, ...(cfg.env || {}) },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let nextId = 1;
  let buffer = '';
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let stderrTail = '';

  const failAll = (err: Error) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let msg: RpcResponse;
      try {
        msg = JSON.parse(line) as RpcResponse;
      } catch {
        continue;
      }
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const p = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'));
        else p.resolve(msg.result);
      }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-800);
  });
  child.on('error', (err) => failAll(err instanceof Error ? err : new Error(String(err))));
  child.on('exit', (code) => {
    if (pending.size) failAll(new Error(`MCP server exited (${code}). ${stderrTail.slice(-200)}`));
  });

  const rpc = (method: string, params?: unknown): Promise<unknown> => {
    const id = nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write(payload + '\n');
      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`MCP ${method} timed out`));
      }, timeoutMs);
      const origResolve = resolve;
      const origReject = reject;
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          origResolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          origReject(e);
        },
      });
    });
  };

  try {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'sinan', version: '0.1' },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    return await fn(rpc);
  } finally {
    child.kill();
  }
}

export async function listMcpTools(cfg: McpServerConfig): Promise<McpToolInfo[]> {
  return withSession(cfg, async (rpc) => {
    const result = (await rpc('tools/list')) as { tools?: McpToolInfo[] } | undefined;
    return (result?.tools || []).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }));
  });
}

export async function callMcpTool(
  cfg: McpServerConfig,
  tool: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  return withSession(cfg, async (rpc) => rpc('tools/call', { name: tool, arguments: args }));
}
