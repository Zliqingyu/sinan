import { spawn } from 'node:child_process';

export interface McpServerConfig {
  id: string;
  name: string;
  transport?: 'stdio' | 'http' | 'sse';
  command: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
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

type Rpc = (method: string, params?: unknown) => Promise<unknown>;

function transportOf(cfg: McpServerConfig): 'stdio' | 'http' | 'sse' {
  if (cfg.transport === 'http' || cfg.transport === 'sse') return cfg.transport;
  return 'stdio';
}

function baseHeaders(cfg: McpServerConfig, extra: Record<string, string> = {}): Record<string, string> {
  return { ...(cfg.headers || {}), ...extra };
}

/** 一次 stdio 会话：起进程、跑完、关掉。 */
async function withStdio<T>(cfg: McpServerConfig, fn: (rpc: Rpc) => Promise<T>, timeoutMs = 30_000): Promise<T> {
  const env = { ...process.env, ...(cfg.env || {}) };
  delete env.SINAN_API_TOKEN;
  const child = spawn(cfg.command, cfg.args || [], {
    env,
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

  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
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
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => {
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
      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`MCP ${method} timed out`));
      }, timeoutMs);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      child.stdin!.write(payload + '\n');
    });
  };

  try {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'sinan', version: '0.1' },
    });
    child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    return await fn(rpc);
  } finally {
    child.kill();
  }
}

interface SseEvent {
  event: string;
  data: string;
}

async function pumpSse(
  body: ReadableStream<Uint8Array>,
  onEvent: (evt: SseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {
      // already closed
    });
  };
  signal?.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder();
  let buffer = '';
  let event = 'message';
  let data: string[] = [];
  for (;;) {
    if (signal?.aborted) break;
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (line === '') {
        if (data.length) onEvent({ event, data: data.join('\n') });
        event = 'message';
        data = [];
      } else if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).trim());
      }
    }
  }
  signal?.removeEventListener('abort', cancel);
}

async function readHttpRpcResponse(res: Response, id: number, timeoutMs: number): Promise<unknown> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !res.body) {
    const json = (await res.json()) as RpcResponse;
    if (json.error) throw new Error(json.error.message || 'MCP error');
    return json.result;
  }
  return new Promise<unknown>((resolve, reject) => {
    const ac = new AbortController();
    const finish = (fn: () => void) => {
      ac.abort();
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('MCP HTTP response timed out'))), timeoutMs);
    void pumpSse(
      res.body!,
      (evt) => {
        try {
          const json = JSON.parse(evt.data) as RpcResponse;
          if (json.id === id) {
            clearTimeout(timer);
            const errMsg = json.error ? json.error.message || 'MCP error' : '';
            if (errMsg) finish(() => reject(new Error(errMsg)));
            else finish(() => resolve(json.result));
          }
        } catch {
          // ignore non-JSON data
        }
      },
      ac.signal,
    ).catch((err) => {
      clearTimeout(timer);
      ac.abort();
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

/** Streamable HTTP：每次 POST 一个 JSON-RPC，响应可能是 JSON 或 SSE。 */
async function withHttp<T>(cfg: McpServerConfig, fn: (rpc: Rpc) => Promise<T>, timeoutMs = 30_000): Promise<T> {
  if (!cfg.url) throw new Error('MCP URL is missing');
  let sessionId = '';
  let nextId = 1;
  let protocolVersion = '';
  let initialized = false;

  const post = async (payload: Record<string, unknown>): Promise<unknown> => {
    const headers = baseHeaders(cfg, {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    });
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    if (initialized && protocolVersion) headers['MCP-Protocol-Version'] = protocolVersion;
    const res = await fetch(cfg.url!, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    if (res.status === 202 || res.status === 204) return null;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`MCP HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
    }
    // 通知没有 id，服务端可能返回 200 空 body
    if (payload.id === undefined) return null;
    return readHttpRpcResponse(res, Number(payload.id), timeoutMs);
  };

  const rpc: Rpc = (method, params) => post({ jsonrpc: '2.0', id: nextId++, method, params });
  const init = (await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'sinan', version: '0.1' },
  })) as { protocolVersion?: string } | null;
  protocolVersion = init?.protocolVersion || '2024-11-05';
  initialized = true;
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  return fn(rpc);
}

/** 老式 HTTP+SSE：GET 建立事件流，拿到 endpoint 后用 POST 发消息，响应从流里回来。 */
async function withSse<T>(cfg: McpServerConfig, fn: (rpc: Rpc) => Promise<T>, timeoutMs = 30_000): Promise<T> {
  if (!cfg.url) throw new Error('MCP URL is missing');
  const ctrl = new AbortController();
  const res = await fetch(cfg.url, {
    headers: baseHeaders(cfg, { Accept: 'text/event-stream' }),
    redirect: 'error',
    signal: ctrl.signal,
  });
  if (!res.ok || !res.body) throw new Error(`MCP SSE ${res.status}`);

  let endpoint = '';
  let endpointResolve: () => void = () => {};
  let endpointReject: (err: Error) => void = () => {};
  const endpointReady = new Promise<void>((resolve, reject) => {
    endpointResolve = resolve;
    endpointReject = reject;
  });
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 1;

  void pumpSse(res.body, (evt) => {
    if (evt.event === 'endpoint') {
      try {
        const next = new URL(evt.data, cfg.url!);
        const base = new URL(cfg.url!);
        if (next.origin !== base.origin) {
          endpointReject(new Error('MCP SSE endpoint must stay on the configured origin'));
          return;
        }
        endpoint = next.toString();
        endpointResolve();
      } catch {
        // ignore bad endpoint
      }
      return;
    }
    try {
      const msg = JSON.parse(evt.data) as RpcResponse;
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const p = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'));
        else p.resolve(msg.result);
      }
    } catch {
      // ignore
    }
  }).catch(() => {
    for (const p of pending.values()) p.reject(new Error('MCP SSE closed'));
    pending.clear();
    endpointReject(new Error('MCP SSE closed before endpoint'));
  });

  try {
    await Promise.race([
      endpointReady,
      new Promise<void>((_, reject) => setTimeout(() => reject(new Error('MCP SSE endpoint timeout')), timeoutMs)),
    ]);

    const post = async (payload: Record<string, unknown>) => {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: baseHeaders(cfg, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`MCP SSE POST ${response.status}`);
      return response;
    };

    const rpc: Rpc = (method, params) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          if (pending.delete(id)) reject(new Error(`MCP ${method} timed out`));
        }, timeoutMs);
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        });
        void post({ jsonrpc: '2.0', id, method, params }).catch((err) => {
          if (pending.delete(id)) {
            clearTimeout(timer);
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      });

    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'sinan', version: '0.1' },
    });
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => {});
    return await fn(rpc);
  } finally {
    ctrl.abort();
  }
}

async function withSession<T>(cfg: McpServerConfig, fn: (rpc: Rpc) => Promise<T>): Promise<T> {
  const transport = transportOf(cfg);
  if (transport === 'http') return withHttp(cfg, fn);
  if (transport === 'sse') return withSse(cfg, fn);
  return withStdio(cfg, fn);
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
