import type { Client } from 'ssh2';
import type { WebSocket } from 'ws';
import { attachAgentSocket } from './agentHub.ts';
import { getDevicePublic, issuePairingCode } from './db.ts';
import { connectSshClient } from './sshManager.ts';

type Broadcast = (evt: { type: string; payload: unknown }) => void;

/** 把 SSH exec 的 stdin/stdout 包装成 attachAgentSocket 需要的 WebSocket 形状。 */
class StdioWs {
  readonly OPEN = 1;
  readyState = 1;
  private handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  private buffer = '';
  private stream: NodeJS.ReadWriteStream;

  constructor(stream: NodeJS.ReadWriteStream) {
    this.stream = stream;
    stream.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      for (;;) {
        const idx = this.buffer.indexOf('\n');
        if (idx < 0) return;
        const line = this.buffer.slice(0, idx);
        this.buffer = this.buffer.slice(idx + 1);
        if (line.trim()) this.emit('message', Buffer.from(line, 'utf8'));
      }
    });
    stream.on('close', () => {
      this.readyState = 3;
      this.emit('close');
    });
    stream.on('error', (err) => this.emit('error', err));
  }

  send(data: string) {
    try {
      this.stream.write(String(data) + '\n');
    } catch {
      // stream closed
    }
  }

  close() {
    this.readyState = 3;
    try {
      this.stream.end();
    } catch {
      // ignore
    }
  }

  on(event: string, fn: (...args: unknown[]) => void) {
    const list = this.handlers.get(event) || [];
    list.push(fn);
    this.handlers.set(event, list);
    return this;
  }

  private emit(event: string, ...args: unknown[]) {
    for (const fn of this.handlers.get(event) || []) {
      try {
        fn(...args);
      } catch {
        // ignore handler errors
      }
    }
  }
}

interface Session {
  client: Client;
  ws: StdioWs;
  stopped: boolean;
  code: string;
}

const sessions = new Map<string, Session>();

function stdioCommand(deviceId: string, code: string, os: string, nodePath?: string): string {
  const hub = `stdio://${deviceId}`;
  if (os === 'Windows') {
    const node = nodePath ? `'${nodePath.replace(/'/g, "''")}'` : 'node';
    const script = `$p = Join-Path $env:USERPROFILE '.sinan-agent\\agent.mjs'; & ${node} $p --stdio --hub '${hub}' --code '${code}'`;
    return `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`;
  }
  const node = nodePath ? `'${nodePath.replace(/'/g, `'\\''`)}'` : '"$(command -v node)"';
  const script = `exec ${node} "$HOME/.sinan-agent/agent.mjs" --stdio --hub '${hub}' --code '${code}'`;
  return `bash -lc ${JSON.stringify(script)}`;
}

/** 不经过任何端口：A 通过 SSH 直接跑 B 上的 agent，JSON 走 stdin/stdout。 */
export async function startStdioAgent(deviceId: string, broadcast: Broadcast): Promise<void> {
  const existing = sessions.get(deviceId);
  if (existing && existing.ws.readyState === 1) return;

  const device = getDevicePublic(deviceId);
  if (!device) throw new Error('设备不存在');
  const code = existing?.code || issuePairingCode('http://localhost', { ttlDays: 1, reusable: true, replace: false }).code;

  const { client } = await connectSshClient(deviceId);
  let stream: NodeJS.ReadWriteStream;
  try {
    stream = await new Promise<NodeJS.ReadWriteStream>((resolve, reject) => {
      client.exec(stdioCommand(deviceId, code, device.os, device.nodePath), (err, s) => {
        if (err) reject(err);
        else resolve(s as unknown as NodeJS.ReadWriteStream);
      });
    });
  } catch (err) {
    client.end();
    throw err;
  }

  const ws = new StdioWs(stream);
  const session: Session = { client, ws, stopped: false, code };
  sessions.set(deviceId, session);
  attachAgentSocket(ws as unknown as WebSocket, 'stdio', broadcast);

  ws.on('close', () => {
    sessions.delete(deviceId);
    try {
      client.end();
    } catch {
      // ignore
    }
    if (session.stopped) return;
    const rec = getDevicePublic(deviceId);
    if (!rec?.stdioAgent) return;
    setTimeout(() => {
      void startStdioAgent(deviceId, broadcast).catch(() => {
        // 下一轮重试
      });
    }, 5000).unref();
  });
}

export function stopStdioAgent(deviceId: string): void {
  const session = sessions.get(deviceId);
  if (!session) return;
  session.stopped = true;
  sessions.delete(deviceId);
  try {
    session.ws.close();
  } catch {
    // ignore
  }
  try {
    session.client.end();
  } catch {
    // ignore
  }
}
