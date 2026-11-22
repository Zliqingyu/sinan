import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import type { DetectedAgent, Device, DirNode, SinanSession } from '../src/types/sinan.ts';
import { normalizeHostName } from './hostNames.ts';
import {
  appendAudit,
  appendConnLog,
  createDeviceToken,
  findDeviceByAgentToken,
  getDevicePublic,
  getSinanSession,
  listDevices,
  redeemPairingCode,
  upsertDevice,
  upsertSinanSession,
} from './db.ts';


interface ConnectedAgent {
  deviceId: string;
  ws: WebSocket;
  lastSeen: number;
  pendingFs: Map<
    string,
    {
      resolve: (data: unknown) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }
  >;
}

const activeAgents = new Map<string, ConnectedAgent>();
const termClients = new Map<string, { ws: WebSocket; deviceId: string }>();

const watchdogs = new Map<string, NodeJS.Timeout>();

function stopWatchdog(deviceId: string) {
  const timer = watchdogs.get(deviceId);
  if (timer) clearInterval(timer);
  watchdogs.delete(deviceId);
}

// 45 秒没有任何消息就判死：TCP 半开连接不会自己报错，只能靠心跳兜底
function startWatchdog(deviceId: string, ws: WebSocket) {
  stopWatchdog(deviceId);
  watchdogs.set(
    deviceId,
    setInterval(() => {
      const entry = activeAgents.get(deviceId);
      if (!entry || entry.ws !== ws) {
        stopWatchdog(deviceId);
        return;
      }
      if (Date.now() - entry.lastSeen > 45_000) {
        try {
          ws.close(4002, 'heartbeat timeout');
        } catch {
          // already closing
        }
        stopWatchdog(deviceId);
      }
    }, 15_000),
  );
}

export function isAgentConnected(deviceId: string): boolean {
  const conn = activeAgents.get(deviceId);
  return Boolean(conn && conn.ws.readyState === conn.ws.OPEN);
}

export function listConnectedAgentIds(): string[] {
  return Array.from(activeAgents.keys()).filter((id) => isAgentConnected(id));
}

function nowTime(): string {
  return new Date().toLocaleTimeString('en-GB', { hour12: false });
}

// 配对码失败限流：同一 IP 每分钟最多 10 次
const pairAttempts = new Map<string, { n: number; t: number }>();
function allowPairAttempt(ip: string): boolean {
  const now = Date.now();
  const cur = pairAttempts.get(ip);
  if (!cur || now - cur.t > 60_000) {
    pairAttempts.set(ip, { n: 1, t: now });
    return true;
  }
  cur.n += 1;
  return cur.n <= 10;
}

/**
 * 同一设备重复连接：旧连接还活着（45s 内有心跳）就拒绝新连接，避免两个 agent 互相顶掉；
 * 旧连接像僵死连接则关掉它，让新连接接管。
 */
function deviceAlreadyConnected(deviceId: string, ws: WebSocket): boolean {
  const prev = activeAgents.get(deviceId);
  if (!prev || prev.ws === ws || prev.ws.readyState !== prev.ws.OPEN) return false;
  if (Date.now() - prev.lastSeen > 45_000) {
    try {
      prev.ws.close(4002, 'stale connection replaced');
    } catch {
      // already closing
    }
    return false;
  }
  return true;
}

export function attachAgentSocket(
  ws: WebSocket,
  remoteIp: string,
  broadcast: (evt: { type: string; payload: unknown }) => void,
) {
  let boundDeviceId: string | null = null;
  let sessionBinding = '';

  // 每次连接一把临时会话密钥（X25519 + HKDF + AES-GCM），长期设备令牌只用于握手
  let sessionKey: Buffer | null = null;
  const seenEventIds = new Set<string>();
  const hubKeys = crypto.generateKeyPairSync('x25519');
  const hubPub = hubKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const sid = crypto.randomBytes(8).toString('hex');

  const sendPlain = (obj: unknown) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  };

  const send = (obj: unknown) => {
    if (ws.readyState !== ws.OPEN) return;
    if (!sessionKey) {
      sendPlain(obj);
      return;
    }
    try {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
      const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
      sendPlain({
        type: 'enc',
        iv: iv.toString('base64'),
        ct: ct.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
      });
    } catch {
      // 加密失败就丢弃这一帧，心跳会触发重连
    }
  };

  ws.on('close', () => {
    if (!boundDeviceId) return;
    stopWatchdog(boundDeviceId);
    const entry = activeAgents.get(boundDeviceId);
    if (entry && entry.ws === ws) {
      for (const [, p] of entry.pendingFs) {
        clearTimeout(p.timer);
        p.reject(new Error('Agent disconnected'));
      }
      activeAgents.delete(boundDeviceId);
      for (const [termId, client] of termClients) {
        if (client.deviceId === boundDeviceId) {
          try {
            client.ws.send(JSON.stringify({ type: 'ssh:exit' }));
          } catch {
            // client gone
          }
          termClients.delete(termId);
        }
      }
      const dev = getDevicePublic(boundDeviceId);
      if (dev) {
        const updated = upsertDevice({
          ...dev,
          status: 'offline',
          agentConnected: false,
          channel: '离线',
          latency: null,
          lastActive: '刚刚',
          diag: '离线 · WSS 断开',
        });
        broadcast({ type: 'device:updated', payload: updated });
        const logs = appendConnLog({
          t: nowTime(),
          line: `wss    agent disconnected · ${dev.name}`,
        });
        broadcast({ type: 'connlogs:updated', payload: logs });
      }
    }
  });

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'enc') {
      if (!sessionKey) return;
      try {
        const decipher = crypto.createDecipheriv(
          'aes-256-gcm',
          sessionKey,
          Buffer.from(String(msg.iv || ''), 'base64'),
        );
        decipher.setAuthTag(Buffer.from(String(msg.tag || ''), 'base64'));
        const plain = Buffer.concat([
          decipher.update(Buffer.from(String(msg.ct || ''), 'base64')),
          decipher.final(),
        ]).toString('utf8');
        msg = JSON.parse(plain) as Record<string, unknown>;
      } catch {
        return;
      }
    }

    const type = String(msg.type || '');
    if (boundDeviceId) {
      const conn = activeAgents.get(boundDeviceId);
      if (conn) conn.lastSeen = Date.now();
    }
    if (type === 'heartbeat') {
      send({ type: 'heartbeat:ack', ts: Date.now() });
      return;
    }

    if (type === 'session:key') {
      if (!boundDeviceId) {
        send({ type: 'error', message: 'Not authenticated' });
        ws.close();
        return;
      }
      try {
        const peer = crypto.createPublicKey({
          key: Buffer.from(String(msg.devicePub || ''), 'base64'),
          format: 'der',
          type: 'spki',
        });
        const shared = crypto.diffieHellman({ privateKey: hubKeys.privateKey, publicKey: peer });
        const key = Buffer.from(
          crypto.hkdfSync(
            'sha256',
            shared,
            Buffer.from(sid),
            Buffer.from(`sinan-agent-v1|${sessionBinding}`),
            32,
          ),
        );
        sendPlain({ type: 'session:ok' });
        sessionKey = key;
        if (boundDeviceId) {
          const dev = getDevicePublic(boundDeviceId);
          if (dev) {
            const updated = upsertDevice({ ...dev, diag: 'wss · AES-GCM 会话加密' });
            broadcast({ type: 'device:updated', payload: updated });
          }
        }
      } catch {
        sendPlain({ type: 'session:error' });
      }
      return;
    }

    if (type === 'pair') {
      if (!allowPairAttempt(remoteIp || 'unknown')) {
        send({ type: 'error', message: 'Too many pairing attempts, try again later' });
        ws.close();
        return;
      }
      const code = String(msg.code || '').trim().toUpperCase();
      if (!redeemPairingCode(code)) {
        send({ type: 'error', message: 'Invalid or expired pairing code' });
        ws.close();
        return;
      }

      const hostname = String(msg.hostname || 'agent-node').replace(/[^a-zA-Z0-9._-]/g, '-');
      const osName = msg.os === 'win32' ? 'Windows' : msg.os === 'darwin' ? 'macOS' : 'Linux';
      const arch = String(msg.arch || 'amd64');
      const machineId = String(msg.machineId || `m_${crypto.randomBytes(4).toString('hex')}`);
      const workdirs = Array.isArray(msg.workdirs)
        ? msg.workdirs.map((w) => String(w)).slice(0, 8)
        : ['~'];
      const agents = Array.isArray(msg.agents) ? (msg.agents as DetectedAgent[]) : [];
      const user = String(msg.user || 'agent');
      const { raw: deviceToken, hash: tokenHash } = createDeviceToken();

      // 同一台机器已经有 SSH 主机条目时，直接合并成一条，SSH 和 agent 共用
      const normHost = normalizeHostName(hostname);
      const sshHost = listDevices().find(
        (d) =>
          d.manual &&
          !d.agentConnected &&
          (normalizeHostName(d.remoteHostname || '') === normHost || normalizeHostName(d.name) === normHost),
      );
      const devId = sshHost
        ? sshHost.id
        : getDevicePublic(hostname)
          ? `${hostname}-${crypto.randomBytes(2).toString('hex')}`
          : hostname;

      const device: Device = {
        id: devId,
        machineId,
        name: sshHost?.name || hostname,
        os: osName,
        arch,
        channel: 'Relay',
        latency: 18,
        status: 'online',
        isReal: true,
        agentConnected: true,
        ip: sshHost?.ip || remoteIp || 'wss-tunnel',
        lastActive: '刚刚',
        user: sshHost?.user || user,
        port: sshHost?.port || '22',
        keyId: sshHost?.keyId || 'sinan-wss',
        keyPath: sshHost?.keyPath,
        remoteHostname: hostname,
        tunnelPort: sshHost?.tunnelPort,
        agentRemote: sshHost?.agentRemote,
        stdioAgent: sshHost?.stdioAgent,
        nodePath: sshHost?.nodePath,
        manual: sshHost?.manual,
        authType: sshHost?.authType,
        workdirs,
        agentVer: String(msg.agentVer || 'sinan-agent-mjs 1.0.0'),
        uptime: String(msg.uptime || '0 分钟'),
        diag: sshHost?.keyPath ? '正常 · SSH + WSS 实时在线' : '正常 · WSS 实时在线',
        heartbeat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2],
        agents,
        sec: { extExec: false, roOutside: true, revoked: false },
        endpoints: sshHost?.endpoints?.length
          ? sshHost.endpoints
          : [
              {
                label: 'WSS Tunnel',
                url: `wss://hub/agent/${devId}`,
                channel: 'Relay',
                active: true,
                latencyMs: 18,
              },
            ],
        files: null,
      };

      const saved = upsertDevice(device, { agentTokenHash: tokenHash, isReal: true });
      boundDeviceId = saved.id;
      sessionBinding = tokenHash;
      activeAgents.set(saved.id, {
        deviceId: saved.id,
        ws,
        lastSeen: Date.now(),
        pendingFs: new Map(),
      });
      startWatchdog(saved.id, ws);

      send({ type: 'paired', deviceId: saved.id, deviceToken, sid, hubPub });
      broadcast({ type: 'device:paired', payload: saved });
      const audits = appendAudit({ t: '刚刚', dev: saved.name, act: 'WSS Agent 接入', res: 'ok' });
      broadcast({ type: 'audits:updated', payload: audits });
      const logs = appendConnLog({ t: nowTime(), line: `wss    agent paired · ${saved.name}` });
      broadcast({ type: 'connlogs:updated', payload: logs });
      return;
    }

    if (type === 'hello') {
      const token = String(msg.deviceToken || '');
      const existing = findDeviceByAgentToken(token);
      if (!existing || existing.sec.revoked) {
        send({ type: 'error', message: 'Unauthorized or revoked device token' });
        ws.close();
        return;
      }

      if (deviceAlreadyConnected(existing.id, ws)) {
        send({ type: 'error', message: 'Another connection is already active for this device' });
        ws.close();
        return;
      }
      boundDeviceId = existing.id;
      sessionBinding = crypto.createHash('sha256').update(token).digest('hex');
      const workdirs = Array.isArray(msg.workdirs)
        ? msg.workdirs.map((w) => String(w)).slice(0, 8)
        : existing.workdirs;
      const agents = Array.isArray(msg.agents) ? (msg.agents as DetectedAgent[]) : existing.agents;

      const updated = upsertDevice(
        {
          ...existing,
          status: 'online',
          isReal: true,
          agentConnected: true,
          channel: 'Relay',
          latency: typeof msg.rtt === 'number' ? msg.rtt : existing.latency ?? 20,
          ip: existing.keyPath ? existing.ip : remoteIp || existing.ip,
          lastActive: '刚刚',
          uptime: typeof msg.uptime === 'string' ? msg.uptime : existing.uptime,
          diag: existing.keyPath ? '正常 · SSH + WSS 实时在线' : '正常 · WSS 实时在线',
          workdirs,
          agents,
        },
        { isReal: true },
      );

      activeAgents.set(updated.id, {
        deviceId: updated.id,
        ws,
        lastSeen: Date.now(),
        pendingFs: new Map(),
      });
      startWatchdog(updated.id, ws);
      send({ type: 'welcome', deviceId: updated.id, sid, hubPub });
      broadcast({ type: 'device:updated', payload: updated });
      return;
    }

    if (!boundDeviceId) {
      send({ type: 'error', message: 'Not authenticated' });
      return;
    }

    const conn = activeAgents.get(boundDeviceId);
    if (conn) conn.lastSeen = Date.now();

    if (type === 'heartbeat') {
      const dev = getDevicePublic(boundDeviceId);
      if (dev) {
        const hb = [...dev.heartbeat.slice(1), 2];
        const updated = upsertDevice({
          ...dev,
          status: 'online',
          agentConnected: true,
          latency: typeof msg.rtt === 'number' ? msg.rtt : dev.latency ?? 18,
          lastActive: '刚刚',
          uptime: typeof msg.uptime === 'string' ? msg.uptime : dev.uptime,
          heartbeat: hb,
        });
        broadcast({ type: 'device:updated', payload: updated });
      }
      send({ type: 'pong', ts: msg.ts });
      return;
    }

    if (type === 'fs:res' || type === 'exec:res' || type === 'agent:res' || type === 'agent:sessions:res' || type === 'agent:session:res') {
      const reqId = String(msg.reqId || '');
      const pending = conn?.pendingFs.get(reqId);
      if (pending) {
        clearTimeout(pending.timer);
        conn?.pendingFs.delete(reqId);
        if (msg.error) pending.reject(new Error(String(msg.error)));
        else pending.resolve(msg.data);
      }
      return;
    }

    if (type === 'term:data' || type === 'term:ready' || type === 'term:exit') {
      const id = String(msg.id || '');
      const client = termClients.get(id);
      if (client) {
        try {
          if (type === 'term:data') client.ws.send(JSON.stringify({ type: 'ssh:data', data: String(msg.data || '') }));
          else if (type === 'term:ready') client.ws.send(JSON.stringify({ type: 'ssh:ready', banner: 'sinan-agent' }));
          else client.ws.send(JSON.stringify({ type: 'ssh:exit' }));
        } catch {
          // client gone
        }
        if (type === 'term:exit') termClients.delete(id);
      }
      return;
    }

    if (type === 'sinan:event') {
      const eventId = typeof msg.id === 'string' ? msg.id : '';
      if (eventId) {
        if (seenEventIds.has(eventId)) {
          send({ type: 'ack', id: eventId });
          return;
        }
        seenEventIds.add(eventId);
        if (seenEventIds.size > 2000) {
          const first = seenEventIds.values().next().value;
          if (first) seenEventIds.delete(first);
        }
      }
      const sesId = String(msg.sessionId || '');
      const ses = getSinanSession(sesId);
      if (!ses) {
        if (eventId) send({ type: 'ack', id: eventId });
        return;
      }

      const kind = String(msg.kind || '');
      let nextSes: SinanSession = ses;

      if (kind === 'session_id') {
        const resumeId = String(msg.resumeId || '');
        if (resumeId && resumeId !== ses.resumeId) {
          nextSes = { ...ses, resumeId, updated: '刚刚' };
        }
      } else if (kind === 'tool_start') {
        nextSes = {
          ...ses,
          status: 'running',
          updated: '刚刚',
          messages: [
            ...ses.messages,
            {
              t: 'tool',
              id: String(msg.toolId || ''),
              name: String(msg.name || 'Shell'),
              cmd: String(msg.cmd || ''),
              state: msg.wait ? 'wait' : 'running',
              ms: '',
              out: String(msg.out || ''),
            },
          ],
          ...(msg.wait ? { status: 'waiting' as const } : {}),
        };
      } else if (kind === 'tool_update') {
        const toolId = String(msg.toolId || '');
        const msgs = ses.messages.map((m) =>
          m.t === 'tool' && (toolId ? m.id === toolId : m.state === 'running' || m.state === 'wait')
            ? {
                ...m,
                state: (msg.state as 'done' | 'running' | 'wait' | 'fail') || m.state,
                ms: typeof msg.ms === 'string' ? msg.ms : m.ms,
                out: typeof msg.out === 'string' ? msg.out : m.out,
              }
            : m,
        );
        nextSes = {
          ...ses,
          status:
            msg.state === 'wait'
              ? 'waiting'
              : msg.state === 'done'
                ? 'idle'
                : msg.state === 'fail'
                  ? 'error'
                  : 'running',
          updated: '刚刚',
          messages: msgs,
        };
      } else if (kind === 'agent_chunk') {
        const chunk = String(msg.text || '');
        const tag = String(msg.tag || ses.agent);
        const msgs = [...ses.messages];
        const last = msgs[msgs.length - 1];
        if (last && last.t === 'agent' && msg.append) {
          msgs[msgs.length - 1] = { ...last, text: last.text + chunk };
        } else {
          msgs.push({ t: 'agent', tag, text: chunk });
        }
        nextSes = {
          ...ses,
          status: ses.status === 'idle' || ses.status === 'error' ? ses.status : 'running',
          updated: '刚刚',
          messages: msgs,
        };
      } else if (kind === 'sys') {
        nextSes = {
          ...ses,
          status: msg.stopped ? 'stopped' : 'running',
          updated: '刚刚',
          messages: [...ses.messages, { t: 'sys', text: String(msg.text || '') }],
        };
      }

      upsertSinanSession(nextSes);
      broadcast({ type: 'sinan:session', payload: nextSes });
      if (eventId) send({ type: 'ack', id: eventId });
    }
  });
}

export function dispatchSinanToAgent(
  deviceId: string,
  payload: Record<string, unknown>,
): boolean {
  const conn = activeAgents.get(deviceId);
  if (!conn || conn.ws.readyState !== conn.ws.OPEN) return false;
  conn.ws.send(JSON.stringify(payload));
  return true;
}

/** 没有 SSH 时的终端：走已连接的 agent，由它在本机开一个 shell。 */
export function attachAgentTerminalSocket(ws: WebSocket, deviceId: string, cols = 80, rows = 24): boolean {
  const conn = activeAgents.get(deviceId);
  if (!conn) return false;
  const id = crypto.randomUUID();
  termClients.set(id, { ws, deviceId });
  const sendTerm = (obj: unknown) => {
    try {
      conn.ws.send(JSON.stringify(obj));
    } catch {
      // agent gone
    }
  };
  sendTerm({ type: 'term:open', id, cols, rows });
  ws.on('message', (raw: Buffer) => {
    try {
      const msg = JSON.parse(raw.toString('utf8')) as { type?: string; data?: string };
      if (msg.type === 'ssh:input' && typeof msg.data === 'string') sendTerm({ type: 'term:input', id, data: msg.data });
      else if (msg.type === 'ssh:close') sendTerm({ type: 'term:close', id });
    } catch {
      // ignore
    }
  });
  ws.on('close', () => {
    termClients.delete(id);
    sendTerm({ type: 'term:close', id });
  });
  return true;
}

export function disconnectAgent(deviceId: string) {
  const conn = activeAgents.get(deviceId);
  if (conn) {
    conn.ws.close();
    activeAgents.delete(deviceId);
  }
}

export async function requestAgentFs<T = unknown>(
  deviceId: string,
  action: 'list' | 'read' | 'mkdir' | 'write' | 'rename' | 'remove' | 'chmod',
  params: Record<string, unknown>,
): Promise<T> {
  const conn = activeAgents.get(deviceId);
  if (!conn || conn.ws.readyState !== conn.ws.OPEN) {
    throw new Error('Agent is offline');
  }
  const reqId = `fs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      conn.pendingFs.delete(reqId);
      reject(new Error('Agent filesystem timeout'));
    }, 10000);
    conn.pendingFs.set(reqId, {
      resolve: resolve as (data: unknown) => void,
      reject,
      timer,
    });
    conn.ws.send(JSON.stringify({ type: 'fs:req', reqId, action, ...params }));
  });
}

export async function requestAgentExec(
  deviceId: string,
  command: string,
  cwd?: string,
  timeoutMs = 15000,
): Promise<{ exitCode: number | null; output: string }> {
  const conn = activeAgents.get(deviceId);
  if (!conn || conn.ws.readyState !== conn.ws.OPEN) {
    throw new Error('Agent is offline');
  }
  const reqId = `ex-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return new Promise<{ exitCode: number | null; output: string }>((resolve, reject) => {
    const timer = setTimeout(() => {
      conn.pendingFs.delete(reqId);
      reject(new Error('Agent command timeout'));
    }, timeoutMs + 2000);
    conn.pendingFs.set(reqId, {
      resolve: resolve as (data: unknown) => void,
      reject,
      timer,
    });
    conn.ws.send(JSON.stringify({ type: 'exec:req', reqId, command, cwd, timeoutMs }));
  });
}

export async function requestAgentSessions(
  deviceId: string,
  agent: string,
  timeoutMs = 12000,
): Promise<Array<{ id: string; agent: string; project: string; mtime: number; size: number; preview?: string }>> {
  const conn = activeAgents.get(deviceId);
  if (!conn || conn.ws.readyState !== conn.ws.OPEN) {
    throw new Error('Agent is offline');
  }
  const reqId = `cs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      conn.pendingFs.delete(reqId);
      reject(new Error('List sessions timeout'));
    }, timeoutMs);
    conn.pendingFs.set(reqId, { resolve: resolve as (data: unknown) => void, reject, timer });
    conn.ws.send(JSON.stringify({ type: 'agent:sessions', agent, reqId }));
  });
}

export async function requestAgentSession(
  deviceId: string,
  agent: string,
  path: string,
  timeoutMs = 15000,
): Promise<{ messages: Array<{ role: string; text: string }>; truncated: boolean; agent: string }> {
  const conn = activeAgents.get(deviceId);
  if (!conn || conn.ws.readyState !== conn.ws.OPEN) {
    throw new Error('Agent is offline');
  }
  const reqId = `as-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      conn.pendingFs.delete(reqId);
      reject(new Error('Read session timeout'));
    }, timeoutMs);
    conn.pendingFs.set(reqId, { resolve: resolve as (data: unknown) => void, reject, timer });
    conn.ws.send(JSON.stringify({ type: 'agent:session', agent, path, reqId }));
  });
}

export async function requestAgentPrompt(
  deviceId: string,
  agentId: string,
  prompt: string,
  cwd?: string,
  timeoutMs = 180000,
): Promise<{ exitCode: number | null; output: string }> {
  const conn = activeAgents.get(deviceId);
  if (!conn || conn.ws.readyState !== conn.ws.OPEN) {
    throw new Error('Agent is offline');
  }
  const reqId = `ag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return new Promise<{ exitCode: number | null; output: string }>((resolve, reject) => {
    const timer = setTimeout(() => {
      conn.pendingFs.delete(reqId);
      reject(new Error('Agent prompt timeout'));
    }, Math.min(timeoutMs, 600000) + 2000);
    conn.pendingFs.set(reqId, { resolve: resolve as (data: unknown) => void, reject, timer });
    conn.ws.send(JSON.stringify({ type: 'agent:req', reqId, agentId, prompt, cwd, timeoutMs }));
  });
}

export function buildAgentMjsScript(): string {
  return `#!/usr/bin/env node
// Sinan Agent · Zero-dependency cross-platform WSS probe (Node.js 18+)
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import readline from 'node:readline';

const args = process.argv.slice(2);
function getArg(name) {
  const idx = args.indexOf('--' + name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : '';
}

const HUB_URLS = args.reduce((acc, a, i) => (a === '--hub' && args[i + 1] ? acc.concat(args[i + 1]) : acc), []);
if (!HUB_URLS.length && process.env.SINAN_HUB) HUB_URLS.push(process.env.SINAN_HUB);
const HUB_URL = HUB_URLS[0] || '';
const PAIR_CODE = getArg('code') || process.env.SINAN_CODE || '';
const STDIO = args.includes('--stdio');
if (STDIO) {
  const toErr = (...a) => process.stderr.write(a.map((x) => String(x)).join(' ') + '\\n');
  console.log = toErr;
  console.info = toErr;
}
const CFG_DIR = path.join(os.homedir(), '.sinan-agent');
const CFG_FILE = path.join(CFG_DIR, 'config.json');

function normalizeCfg(raw) {
  if (raw && Array.isArray(raw.hubs)) return raw;
  if (raw && raw.hub) return { hubs: [{ hub: raw.hub, deviceId: raw.deviceId, deviceToken: raw.deviceToken }] };
  return { hubs: [] };
}

function upsertHub(cfg, entry) {
  const hubs = (cfg.hubs || []).filter((h) => h.hub !== entry.hub);
  hubs.push({ ...(cfg.hubs || []).find((h) => h.hub === entry.hub), ...entry });
  cfg.hubs = hubs;
  return cfg;
}

function loadCfg() {
  try {
    return normalizeCfg(JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')));
  } catch {
    return { hubs: [] };
  }
}

function saveCfg(cfg) {
  fs.mkdirSync(CFG_DIR, { recursive: true });
  fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

// 断线期间的结果只放内存，重连后补发；进程重启就丢（不落盘）

function detectBin(bin) {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    execFile(cmd, [bin], { timeout: 1500 }, (err, stdout) => {
      if (err || !stdout.trim()) resolve(null);
      else resolve(stdout.trim().split(/\\r?\\n/)[0]);
    });
  });
}

async function detectAgents() {
  const candidates = [
    { name: 'Claude Code', bin: 'claude' },
    { name: 'Codex', bin: 'codex' },
    { name: 'Gemini CLI', bin: 'gemini' },
    { name: 'pi', bin: 'pi' },
  ];
  const found = [];
  for (const c of candidates) {
    const p = await detectBin(c.bin);
    if (p) found.push({ name: c.name, ver: 'installed', path: p, state: 'ok' });
  }
  return found;
}

// Lightweight RFC6455 WebSocket client using Node core http/https (no npm install needed)
function connectWs(urlStr, outbox) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const isSecure = u.protocol === 'wss:';
    const mod = isSecure ? https : http;
    const key = crypto.randomBytes(16).toString('base64');
    const req = mod.request({
      hostname: u.hostname,
      port: u.port || (isSecure ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });
    req.on('error', reject);
    req.on('upgrade', (res, socket, head) => {
      let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
      const listeners = { message: [], close: [] };
      const sendFrame = (opcode, payloadBuf) => {
        const mask = crypto.randomBytes(4);
        const len = payloadBuf.length;
        let header;
        if (len < 126) {
          header = Buffer.alloc(6);
          header[0] = 0x80 | opcode;
          header[1] = 0x80 | len;
          mask.copy(header, 2);
        } else if (len < 65536) {
          header = Buffer.alloc(8);
          header[0] = 0x80 | opcode;
          header[1] = 0x80 | 126;
          header.writeUInt16BE(len, 2);
          mask.copy(header, 4);
        } else {
          header = Buffer.alloc(14);
          header[0] = 0x80 | opcode;
          header[1] = 0x80 | 127;
          header.writeBigUInt64BE(BigInt(len), 2);
          mask.copy(header, 10);
        }
        const masked = Buffer.alloc(len);
        for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i % 4];
        socket.write(Buffer.concat([header, masked]));
      };

      let sessionKey = null;
      const api = {
        setSessionKey: (k) => { sessionKey = k; },
        flushOutbox: () => {
          for (const ev of outbox.events) api.sendJson(ev);
        },
        sendJson: (obj) => {
          try {
            let payload = obj;
            if (obj && obj.type === 'sinan:event' && !obj.id) {
              obj.id = 'ev-' + Date.now().toString(36) + '-' + (++outbox.seq);
              outbox.events.push(obj);
              if (outbox.events.length > 500) outbox.events.shift();
            }
            if (sessionKey) {
              const iv = crypto.randomBytes(12);
              const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
              const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
              payload = {
                type: 'enc',
                iv: iv.toString('base64'),
                ct: ct.toString('base64'),
                tag: cipher.getAuthTag().toString('base64'),
              };
            }
            sendFrame(0x1, Buffer.from(JSON.stringify(payload), 'utf8'));
          } catch {
            // socket already closed; close handler will reconnect
          }
        },
        close: () => {
          try { sendFrame(0x8, Buffer.alloc(0)); } catch {}
          socket.destroy();
        },
        onMessage: (fn) => listeners.message.push(fn),
        onClose: (fn) => listeners.close.push(fn),
      };

      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          const b0 = buf[0];
          const b1 = buf[1];
          const opcode = b0 & 0x0f;
          let len = b1 & 0x7f;
          let offset = 2;
          if (len === 126) {
            if (buf.length < 4) return;
            len = buf.readUInt16BE(2);
            offset = 4;
          } else if (len === 127) {
            if (buf.length < 10) return;
            len = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          if (buf.length < offset + len) return;
          const payload = buf.subarray(offset, offset + len);
          buf = buf.subarray(offset + len);
          if (opcode === 0x8) {
            api.close();
            return;
          }
          if (opcode === 0x9) {
            sendFrame(0xA, payload);
            continue;
          }
          if (opcode === 0x1) {
            let text = payload.toString('utf8');
            if (sessionKey) {
              try {
                const outer = JSON.parse(text);
                if (outer && outer.type === 'enc') {
                  const decipher = crypto.createDecipheriv(
                    'aes-256-gcm',
                    sessionKey,
                    Buffer.from(String(outer.iv || ''), 'base64'),
                  );
                  decipher.setAuthTag(Buffer.from(String(outer.tag || ''), 'base64'));
                  const plain = Buffer.concat([
                    decipher.update(Buffer.from(String(outer.ct || ''), 'base64')),
                    decipher.final(),
                  ]).toString('utf8');
                  text = plain;
                }
              } catch {
                return;
              }
            }
            try {
              const peek = JSON.parse(text);
              if (peek && peek.type === 'ack' && typeof peek.id === 'string') {
                for (let i = outbox.events.length - 1; i >= 0; i--) {
                  if (outbox.events[i].id === peek.id) outbox.events.splice(i, 1);
                }
              }
            } catch {}
            listeners.message.forEach((fn) => fn(text));
          }
        }
      });
      socket.on('close', () => listeners.close.forEach((fn) => fn()));
      socket.on('error', () => listeners.close.forEach((fn) => fn()));
      resolve(api);
    });
    req.end();
  });
}

const pendingApprovals = new Map();
const runningChildren = new Map();
const termSessions = new Map();

function runShellCommand(ws, sessionId, toolId, cmd, cwd, tag) {
  const start = Date.now();
  const isWin = process.platform === 'win32';
  const shellBin = isWin ? 'cmd.exe' : '/bin/sh';
  const shellArgs = isWin ? ['/c', cmd] : ['-lc', cmd];
  const child = spawn(shellBin, shellArgs, { cwd: cwd || os.homedir(), env: process.env });
  runningChildren.set(sessionId, child);
  let out = '';

  child.stdout.on('data', (d) => {
    out += d.toString('utf8');
    if (out.length > 16000) out = out.slice(-16000);
    ws.sendJson({ type: 'sinan:event', sessionId, kind: 'tool_update', toolId, state: 'running', out });
  });
  child.stderr.on('data', (d) => {
    out += d.toString('utf8');
    if (out.length > 16000) out = out.slice(-16000);
    ws.sendJson({ type: 'sinan:event', sessionId, kind: 'tool_update', toolId, state: 'running', out });
  });
  child.on('close', (code) => {
    runningChildren.delete(sessionId);
    const ms = ((Date.now() - start) / 1000).toFixed(1) + 's';
    ws.sendJson({
      type: 'sinan:event',
      sessionId,
      kind: 'tool_update',
      toolId,
      state: code === 0 ? 'done' : 'fail',
      ms,
      out: out || (code === 0 ? '(exit 0)' : '(exit ' + code + ')'),
    });
    ws.sendJson({
      type: 'sinan:event',
      sessionId,
      kind: 'agent_chunk',
      tag,
      text: code === 0 ? 'Command completed (' + ms + ').' : 'Exited with code ' + code + '.',
    });
  });
}

async function handleFs(action, msg) {
  const target = path.resolve(msg.path || os.homedir());
  if (action === 'list') {
    const entries = fs.readdirSync(target, { withFileTypes: true });
    const dirs = [];
    const files = [];
    for (const e of entries) {
      if (e.isDirectory()) dirs.push({ name: e.name, dirs: [], files: [] });
      else {
        let st;
        try { st = fs.statSync(path.join(target, e.name)); } catch { st = null; }
        files.push({
          name: e.name,
          size: st ? (st.size < 1024 ? st.size + ' B' : (st.size / 1024).toFixed(1) + ' KB') : '—',
          mtime: st ? st.mtime.toISOString().slice(5, 16).replace('T', ' ') : '—',
        });
      }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a.name.localeCompare(b.name));
    return { path: target, node: { name: path.basename(target) || '/', dirs, files } };
  }
  if (action === 'read') {
    const raw = fs.readFileSync(target);
    const truncated = raw.length > 512 * 1024;
    return { content: raw.subarray(0, 512 * 1024).toString('utf8'), truncated };
  }
  if (action === 'mkdir') {
    fs.mkdirSync(target, { recursive: true });
    return { ok: true };
  }
  if (action === 'write') {
    fs.writeFileSync(target, Buffer.from(msg.contentBase64 || '', 'base64'));
    return { ok: true };
  }
  if (action === 'rename') {
    if (!msg.to) throw new Error('Missing target path');
    fs.renameSync(target, path.resolve(msg.to));
    return { ok: true };
  }
  if (action === 'remove') {
    fs.rmSync(target, { recursive: true, force: true });
    return { ok: true };
  }
  if (action === 'chmod') {
    fs.chmodSync(target, Number(msg.mode) || 0o644);
    return { ok: true };
  }
  throw new Error('Unknown FS action');
}

function geminiSessionIndex(binPath, cwd, id) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(binPath, ['--list-sessions'], { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      resolve(null);
      return;
    }
    let out = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      resolve(null);
    }, 15000);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { out += d.toString('utf8'); });
    child.on('close', () => {
      clearTimeout(timer);
      for (const line of out.split('\\n')) {
        const m = line.match(/^\\s*(\\d+)\\.\\s.*\\[([^\\]]+)\\]/);
        if (!m) continue;
        const sid = m[2].trim();
        if (sid === id || sid.startsWith(id) || id.startsWith(sid)) {
          resolve(Number(m[1]));
          return;
        }
      }
      resolve(null);
    });
  });
}

function scheduleRetry(hubUrl, delayMs) {
  setTimeout(() => {
    void startLink(hubUrl).catch((err) => {
      console.error('[sinan-agent] retry failed:', err && err.message ? err.message : err);
      scheduleRetry(hubUrl, 5000);
    });
  }, delayMs);
}

function connectStdio(outbox) {
  const listeners = { message: [], close: [] };
  let sessionKey = null;
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const raw = line.trim();
    if (!raw) return;
    for (const fn of listeners.message) {
      try { fn(raw); } catch {}
    }
  });
  rl.on('close', () => {
    for (const fn of listeners.close) {
      try { fn(); } catch {}
    }
  });
  const api = {
    setSessionKey: (k) => { sessionKey = k; },
    flushOutbox: () => { for (const ev of outbox.events) api.sendJson(ev); },
    sendJson: (obj) => {
      try {
        let payload = obj;
        if (obj && obj.type === 'sinan:event' && !obj.id) {
          obj.id = 'ev-' + Date.now().toString(36) + '-' + (++outbox.seq);
          outbox.events.push(obj);
          if (outbox.events.length > 500) outbox.events.shift();
        }
        if (sessionKey) {
          const iv = crypto.randomBytes(12);
          const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
          const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
          payload = { type: 'enc', iv: iv.toString('base64'), ct: ct.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
        }
        process.stdout.write(JSON.stringify(payload) + '\\n');
      } catch {}
    },
    close: () => { try { process.stdin.pause(); } catch {} process.exit(0); },
    onMessage: (fn) => listeners.message.push(fn),
    onClose: (fn) => listeners.close.push(fn),
  };
  return Promise.resolve(api);
}

function encodePiProject(cwd) {
  const clean = cwd.replace(/\\/+$/, '');
  return '--' + clean.replace(/^\\//, '').replace(/\\//g, '-') + '--';
}

function latestCliSessionId(bin, cwd, sinceMs) {
  try {
    if (bin === 'pi') {
      const dir = path.join(os.homedir(), '.pi', 'agent', 'sessions', encodePiProject(cwd));
      let best = null;
      for (const n of fs.readdirSync(dir)) {
        if (!n.endsWith('.jsonl')) continue;
        const full = path.join(dir, n);
        const st = fs.statSync(full);
        if (st.mtimeMs < sinceMs - 5000) continue;
        if (!best || st.mtimeMs > best.mtime) best = { full, mtime: st.mtimeMs, name: n };
      }
      if (!best) return '';
      try {
        const first = JSON.parse(fs.readFileSync(best.full, 'utf8').split('\\n')[0]);
        if (first && first.id) return String(first.id);
      } catch {}
      const m = best.name.match(/_([0-9a-f-]{20,})\.jsonl$/i);
      return m ? m[1] : '';
    }
    if (bin === 'codex') {
      const base = path.join(os.homedir(), '.codex', 'sessions');
      let best = null;
      for (const rel of fs.readdirSync(base, { recursive: true })) {
        if (!rel.endsWith('.jsonl')) continue;
        const full = path.join(base, rel);
        const st = fs.statSync(full);
        if (st.mtimeMs < sinceMs - 5000) continue;
        if (!best || st.mtimeMs > best.mtime) best = { mtime: st.mtimeMs, name: rel };
      }
      if (!best) return '';
      const m = best.name.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      return m ? m[1] : '';
    }
  } catch {}
  return '';
}

async function startLink(hub) {
  const cfg = loadCfg();
  const entry = (cfg.hubs || []).find((h) => h.hub === hub) || {};
  const agents = await detectAgents();
  const workdirs = [process.cwd(), os.homedir()].filter((v, i, a) => a.indexOf(v) === i);

  console.log('[sinan-agent] Connecting to', hub);
  const outbox = { events: [], seq: 0 };
  const ws = STDIO ? await connectStdio(outbox) : await connectWs(hub, outbox);
  let hbTimer = null;
  let livenessTimer = null;
  let lastMsgAt = Date.now();
  const devKeys = crypto.generateKeyPairSync('x25519');
  const devPub = devKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  let pendingKey = null;
  let noCreds = false;
  let authFailed = false;

  if (PAIR_CODE && !entry.deviceToken) {
    ws.sendJson({
      type: 'pair',
      code: PAIR_CODE,
      hostname: os.hostname(),
      os: process.platform,
      arch: process.arch,
      user: os.userInfo().username,
      machineId: 'm_' + crypto.createHash('sha1').update(os.hostname()).digest('hex').slice(0, 8),
      workdirs,
      agents,
      agentVer: 'sinan-agent-mjs 1.0.0',
      uptime: Math.floor(os.uptime() / 60) + 'm',
    });
  } else if (entry.deviceToken) {
    console.log('[sinan-agent] Using saved device token for', entry.deviceId || '(unknown)');
    ws.sendJson({
      type: 'hello',
      deviceToken: entry.deviceToken,
      workdirs,
      agents,
      uptime: Math.floor(os.uptime() / 60) + 'm',
    });
  } else {
    console.error('[sinan-agent] No token for', hub, '— provide --code to pair it');
    noCreds = true;
    ws.close();
    return;
  }

  ws.onMessage(async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    lastMsgAt = Date.now();

    if (msg.type === 'paired' || msg.type === 'welcome') {
      if (msg.type === 'paired') {
        const next = loadCfg();
        upsertHub(next, { hub, deviceId: msg.deviceId, deviceToken: msg.deviceToken });
        saveCfg(next);
        console.log('[sinan-agent] Paired as', msg.deviceId);
      } else {
        console.log('[sinan-agent] Online as', msg.deviceId);
      }
      ws.flushOutbox();
      if (msg.hubPub && msg.sid) {
        try {
          const peer = crypto.createPublicKey({
            key: Buffer.from(String(msg.hubPub), 'base64'),
            format: 'der',
            type: 'spki',
          });
          const shared = crypto.diffieHellman({ privateKey: devKeys.privateKey, publicKey: peer });
          const binding = crypto
            .createHash('sha256')
            .update(String(msg.deviceToken || entry.deviceToken || ''))
            .digest('hex');
          pendingKey = Buffer.from(
            crypto.hkdfSync(
              'sha256',
              shared,
              Buffer.from(String(msg.sid)),
              Buffer.from('sinan-agent-v1|' + binding),
              32,
            ),
          );
          ws.sendJson({ type: 'session:key', devicePub: devPub });
        } catch {
          console.log('[sinan-agent] session key setup failed, staying on TLS only');
        }
      }
    } else if (msg.type === 'session:ok') {
      if (pendingKey) {
        ws.setSessionKey(pendingKey);
        console.log('[sinan-agent] session encrypted (X25519 + AES-GCM)');
      }
      ws.flushOutbox();
    } else if (msg.type === 'session:error') {
      console.log('[sinan-agent] hub rejected session key, staying on TLS only');
    } else if (msg.type === 'error') {
      console.error('[sinan-agent] Error:', msg.message);
      if (/Unauthorized|Invalid or expired|already active/i.test(String(msg.message || ''))) {
        authFailed = true;
      }
    } else if (msg.type === 'fs:req') {
      try {
        const data = await handleFs(msg.action, msg);
        ws.sendJson({ type: 'fs:res', reqId: msg.reqId, data });
      } catch (err) {
        ws.sendJson({ type: 'fs:res', reqId: msg.reqId, error: err.message });
      }
    } else if (msg.type === 'exec:req') {
      const cmd = String(msg.command || '');
      const cwd = msg.cwd ? String(msg.cwd) : os.homedir();
      const timeoutMs = Math.max(1000, Math.min(30000, Number(msg.timeoutMs) || 15000));
      const isWin = process.platform === 'win32';
      const shellBin = isWin ? 'cmd.exe' : '/bin/sh';
      const shellArgs = isWin ? ['/c', cmd] : ['-lc', cmd];
      try {
        const child = spawn(shellBin, shellArgs, { cwd, env: process.env });
        let out = '';
        let done = false;
        const t = setTimeout(() => {
          if (done) return;
          done = true;
          try { child.kill('SIGTERM'); } catch {}
          ws.sendJson({ type: 'exec:res', reqId: msg.reqId, data: { exitCode: null, output: out + '\\n[Timed out]' } });
        }, timeoutMs);
        child.stdout.on('data', (d) => {
          out += d.toString('utf8');
          if (out.length > 16000) out = out.slice(-16000);
        });
        child.stderr.on('data', (d) => {
          out += d.toString('utf8');
          if (out.length > 16000) out = out.slice(-16000);
        });
        child.on('error', (err) => {
          clearTimeout(t);
          if (!done) {
            done = true;
            ws.sendJson({ type: 'exec:res', reqId: msg.reqId, error: err.message });
          }
        });
        child.on('close', (code) => {
          clearTimeout(t);
          if (!done) {
            done = true;
            ws.sendJson({ type: 'exec:res', reqId: msg.reqId, data: { exitCode: code, output: out.trim() } });
          }
        });
      } catch (err) {
        ws.sendJson({ type: 'exec:res', reqId: msg.reqId, error: err.message });
      }
    } else if (msg.type === 'agent:req') {
      const binMap = { claude: 'claude', codex: 'codex', gemini: 'gemini', pi: 'pi', kimi: 'kimi', omp: 'omp', opencode: 'opencode', grok: 'grok', copilot: 'copilot', agy: 'agy', mcode: 'mcode', dsh: 'dsh', hermes: 'hermes' };
      const bin = binMap[msg.agentId] || '';
      const binPath = bin ? await detectBin(bin) : null;
      if (!binPath) {
        ws.sendJson({ type: 'agent:res', reqId: msg.reqId, error: 'Agent not installed on this computer' });
        return;
      }
      const cliArgs = bin === 'claude'
        ? ['-p', String(msg.prompt || ''), '--output-format', 'text']
        : [String(msg.prompt || '')];
      const child = spawn(binPath, cliArgs, { cwd: msg.cwd || os.homedir(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      const timer = setTimeout(() => {
        try { child.kill('SIGTERM'); } catch {}
      }, Math.min(Number(msg.timeoutMs) || 180000, 600000));
      child.stdout.on('data', (d) => {
        out += d.toString('utf8');
        if (out.length > 32000) out = out.slice(-32000);
      });
      child.stderr.on('data', (d) => {
        out += d.toString('utf8');
        if (out.length > 32000) out = out.slice(-32000);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        ws.sendJson({ type: 'agent:res', reqId: msg.reqId, data: { output: out.slice(0, 32000), exitCode: code } });
      });
    } else if (msg.type === 'term:open') {
      const id = String(msg.id || '');
      if (!id) return;
      const cols = Math.max(20, Math.min(300, Number(msg.cols) || 80));
      const rows = Math.max(8, Math.min(120, Number(msg.rows) || 24));
      try {
        const env = { ...process.env, TERM: 'xterm-256color', COLUMNS: String(cols), LINES: String(rows) };
        const home = os.homedir();
        let child;
        if (process.platform === 'win32') {
          child = spawn('powershell.exe', ['-NoLogo', '-NoProfile'], { env, cwd: home });
        } else {
          const shell = process.env.SHELL || '/bin/bash';
          const hasScript = fs.existsSync('/usr/bin/script') || fs.existsSync('/bin/script');
          if (hasScript && process.platform === 'darwin') {
            child = spawn('script', ['-q', '/dev/null', shell, '-l'], { env, cwd: home });
          } else if (hasScript) {
            child = spawn('script', ['-qfec', shell + ' -l', '/dev/null'], { env, cwd: home });
          } else {
            child = spawn(shell, ['-l'], { env, cwd: home });
          }
        }
        const decoder = new StringDecoder('utf8');
        const sendOut = (d) => ws.sendJson({ type: 'term:data', id, data: decoder.write(d) });
        child.stdout.on('data', sendOut);
        child.stderr.on('data', sendOut);
        child.on('error', (err) => ws.sendJson({ type: 'term:data', id, data: '\\r\\n' + err.message + '\\r\\n' }));
        child.on('close', () => {
          termSessions.delete(id);
          try { ws.sendJson({ type: 'term:exit', id }); } catch {}
        });
        termSessions.set(id, child);
        ws.sendJson({ type: 'term:ready', id });
      } catch (err) {
        ws.sendJson({ type: 'term:data', id, data: '\\r\\n' + err.message + '\\r\\n' });
        ws.sendJson({ type: 'term:exit', id });
      }
    } else if (msg.type === 'term:input') {
      const child = termSessions.get(String(msg.id || ''));
      if (child && child.stdin.writable && typeof msg.data === 'string') child.stdin.write(msg.data);
    } else if (msg.type === 'term:close') {
      const id = String(msg.id || '');
      const child = termSessions.get(id);
      if (child) { try { child.kill('SIGHUP'); } catch {} }
      termSessions.delete(id);
      try { ws.sendJson({ type: 'term:exit', id }); } catch {}
    } else if (msg.type === 'sinan:exec') {
      const { sessionId, prompt, cwd, agentId, agentTag } = msg;
      const toolId = 't-' + Date.now().toString(36);
      const clean = String(prompt || '').trim();
      const shellCmd = clean.startsWith('/sh ') ? clean.slice(4).trim() : clean.startsWith('!') ? clean.slice(1).trim() : '';

      if (shellCmd) {
        const needsApproval = /\\b(rm|mv|chmod|chown|systemctl|docker\\s+system\\s+prune|kill)\\b/.test(shellCmd);
        if (needsApproval) {
          pendingApprovals.set(toolId, { sessionId, cmd: shellCmd, cwd, tag: agentTag });
          ws.sendJson({
            type: 'sinan:event',
            sessionId,
            kind: 'tool_start',
            toolId,
            name: 'Shell',
            cmd: shellCmd,
            wait: true,
            out: 'Awaiting mobile approval before execution',
          });
        } else {
          ws.sendJson({ type: 'sinan:event', sessionId, kind: 'tool_start', toolId, name: 'Shell', cmd: shellCmd });
          runShellCommand(ws, sessionId, toolId, shellCmd, cwd, agentTag);
        }
        return;
      }

      // Check if selected CLI agent exists locally (claude / codex / gemini / pi)
      const binMap = { claude: 'claude', codex: 'codex', gemini: 'gemini', pi: 'pi', kimi: 'kimi', omp: 'omp', opencode: 'opencode', grok: 'grok', copilot: 'copilot', agy: 'agy', mcode: 'mcode', dsh: 'dsh', hermes: 'hermes' };
      const bin = binMap[agentId] || '';
      const binPath = bin ? await detectBin(bin) : null;
      if (binPath) {
        let cliArgs;
        if (bin === 'claude') {
          cliArgs = ['-p', clean, '--output-format', 'stream-json', '--include-partial-messages', '--verbose'];
          if (msg.resumeId) cliArgs.push('--resume', String(msg.resumeId));
        } else if (bin === 'pi') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('--session', String(msg.resumeId));
        } else if (bin === 'codex') {
          cliArgs = msg.resumeId
            ? ['exec', 'resume', String(msg.resumeId), clean]
            : ['exec', clean];
        } else if (bin === 'gemini') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) {
            const rid = String(msg.resumeId);
            if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rid)) {
              cliArgs.push('--resume', rid);
            } else {
              const idx = await geminiSessionIndex(binPath, msg.cwd || os.homedir(), rid);
              if (!idx) {
                ws.sendJson({
                  type: 'sinan:event',
                  sessionId,
                  kind: 'tool_update',
                  toolId,
                  state: 'fail',
                  out: '在当前项目里找不到这个 Gemini 会话，可能工作目录不对',
                });
                return;
              }
              cliArgs.push('--resume', String(idx));
            }
          }
        } else if (bin === 'kimi') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('--session', String(msg.resumeId));
        } else if (bin === 'omp') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('--resume', String(msg.resumeId));
        } else if (bin === 'opencode') {
          cliArgs = ['run'];
          if (msg.resumeId) cliArgs.push('--session', String(msg.resumeId));
          cliArgs.push(clean);
        } else if (bin === 'grok') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('-r', String(msg.resumeId));
        } else if (bin === 'copilot') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('-r', String(msg.resumeId));
        } else if (bin === 'agy') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('--conversation', String(msg.resumeId));
        } else if (bin === 'mcode') {
          cliArgs = ['exec'];
          if (msg.resumeId) cliArgs.push('--session', String(msg.resumeId));
          cliArgs.push(clean);
        } else if (bin === 'dsh') {
          cliArgs = ['headless'];
          if (msg.resumeId) cliArgs.push('--session-id', String(msg.resumeId));
          cliArgs.push(clean);
        } else if (bin === 'hermes') {
          cliArgs = ['-z', clean];
          if (msg.resumeId) cliArgs.push('--resume', String(msg.resumeId));
        } else {
          cliArgs = [clean];
        }
        ws.sendJson({
          type: 'sinan:event',
          sessionId,
          kind: 'tool_start',
          toolId,
          name: agentTag || bin,
          cmd: bin + ' ' + JSON.stringify(clean),
        });
        const startTs = Date.now();
        const child = spawn(binPath, cliArgs, { cwd: cwd || os.homedir(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
        runningChildren.set(sessionId, child);
        let output = '';
        let streamedText = '';
        let pendingText = '';
        let flushTimer = null;
        let sawPartial = false;
        let reportedSessionId = '';
        const flushText = () => {
          if (!pendingText) return;
          const piece = pendingText;
          pendingText = '';
          streamedText += piece;
          ws.sendJson({ type: 'sinan:event', sessionId, kind: 'agent_chunk', tag: agentTag || bin, text: piece, append: true });
        };
        const queueText = (t) => {
          pendingText += t;
          if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; flushText(); }, 200);
        };
        const handleLine = (line) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          if (bin === 'claude') {
            try {
              const evt = JSON.parse(trimmed);
              if (evt && evt.session_id && !reportedSessionId) {
                reportedSessionId = String(evt.session_id);
                ws.sendJson({ type: 'sinan:event', sessionId, kind: 'session_id', resumeId: reportedSessionId });
              }
              if (evt && evt.type === 'stream_event' && evt.event && evt.event.type === 'content_block_delta' && evt.event.delta && typeof evt.event.delta.text === 'string') {
                sawPartial = true;
                queueText(evt.event.delta.text);
                return;
              }
              if (sawPartial) return;
              if (evt && evt.type === 'assistant' && evt.message && Array.isArray(evt.message.content)) {
                queueText(evt.message.content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join(''));
                return;
              }
              if (evt && evt.type === 'result' && typeof evt.result === 'string') {
                queueText(evt.result);
                return;
              }
              return;
            } catch {
              // not JSON, treat as plain text
            }
          }
          queueText(trimmed + '\\n');
        };
        let stdoutBuf = '';
        child.stdout.on('data', (d) => {
          const chunk = d.toString('utf8');
          output += chunk;
          stdoutBuf += chunk;
          let idx;
          while ((idx = stdoutBuf.indexOf('\\n')) >= 0) {
            handleLine(stdoutBuf.slice(0, idx));
            stdoutBuf = stdoutBuf.slice(idx + 1);
          }
        });
        child.stderr.on('data', (d) => { output += d.toString('utf8'); });
        child.on('close', (code) => {
          if (stdoutBuf.trim()) handleLine(stdoutBuf);
          if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
          flushText();
          runningChildren.delete(sessionId);
          if (!reportedSessionId) {
            const found = latestCliSessionId(bin, msg.cwd || os.homedir(), startTs);
            if (found) {
              reportedSessionId = found;
              ws.sendJson({ type: 'sinan:event', sessionId, kind: 'session_id', resumeId: found });
            }
          }
          const ms = ((Date.now() - startTs) / 1000).toFixed(1) + 's';
          ws.sendJson({
            type: 'sinan:event',
            sessionId,
            kind: 'tool_update',
            toolId,
            state: code === 0 ? 'done' : 'fail',
            ms,
            out: output.slice(0, 8000) || ('(exit ' + code + ')'),
          });
          if (!streamedText) {
            ws.sendJson({
              type: 'sinan:event',
              sessionId,
              kind: 'agent_chunk',
              tag: agentTag || bin,
              text: output.trim() || ('Exited with code ' + code),
            });
          }
        });
      } else {
        // Run directly as command if user typed shell-like command or show hint
        ws.sendJson({ type: 'sinan:event', sessionId, kind: 'tool_start', toolId, name: 'Shell', cmd: clean });
        runShellCommand(ws, sessionId, toolId, clean, cwd, agentTag || 'Shell');
      }
    } else if (msg.type === 'agent:sessions') {
      try {
        let wanted = String(msg.agent || 'claude');
        const out = [];
        const textOf = (c) => {
          if (typeof c === 'string') return c;
          if (Array.isArray(c)) return c.map((x) => (x && (x.text || x.thinking)) || '').join(' ');
          return '';
        };
        const previewOf = (file, agent) => {
          try {
            if (agent === 'gemini') {
              const data = JSON.parse(fs.readFileSync(file, 'utf8'));
              const msgs = Array.isArray(data.messages) ? data.messages : [];
              const first = msgs.find((m) => m && m.type === 'user');
              return String((first && (first.content || first.text)) || '').replace(/\\s+/g, ' ').trim().slice(0, 200);
            }
            const buf = fs.readFileSync(file).subarray(0, 262144).toString('utf8');
            for (const line of buf.split('\\n')) {
              if (!line.trim()) continue;
              let d;
              try { d = JSON.parse(line); } catch { continue; }
              if (agent === 'claude') {
                if (d.type === 'queue-operation' && d.content) return String(d.content).replace(/\\s+/g, ' ').trim().slice(0, 200);
                if (d.type === 'user' && d.message) {
                  const t = textOf(d.message.content);
                  if (t.trim()) return t.replace(/\\s+/g, ' ').trim().slice(0, 200);
                }
              } else if (agent === 'pi') {
                if (d.type === 'message' && d.message && d.message.role === 'user') {
                  const t = textOf(d.message.content);
                  if (t.trim()) return t.replace(/\\s+/g, ' ').trim().slice(0, 200);
                }
              } else if (agent === 'grok') {
                try {
                  const sum = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'summary.json'), 'utf8'));
                  const t = String(sum.title || sum.summary || '');
                  if (t.trim()) return t.replace(/\s+/g, ' ').trim().slice(0, 200);
                } catch {}
              }
              if (agent === 'grok' || agent === 'kimi' || agent === 'copilot' || agent === 'dsh' || agent === 'omp') {
                const cand =
                  (d.message && d.message.content) ||
                  (d.payload && (d.payload.message || d.payload.text)) ||
                  d.text ||
                  d.content;
                const role = (d.message && d.message.role) || (d.payload && d.payload.role) || d.role;
                if (role === 'user' && cand) {
                  const t = textOf(cand);
                  if (t.trim()) return t.replace(/\s+/g, ' ').trim().slice(0, 200);
                }
              } else if (agent === 'codex') {
                if (d.type === 'event_msg' && d.payload && d.payload.type === 'user_message') {
                  return String(d.payload.message || '').replace(/\\s+/g, ' ').trim().slice(0, 200);
                }
                if (d.type === 'response_item' && d.payload && d.payload.role === 'user') {
                  const t = textOf(d.payload.content);
                  if (t.trim()) return t.replace(/\\s+/g, ' ').trim().slice(0, 200);
                }
              }
            }
          } catch {}
          return '';
        };
        const listDir = (dir) => {
          try { return fs.readdirSync(dir); } catch { return []; }
        };
        const cwdOf = (file) => {
          try {
            const fd = fs.openSync(file, 'r');
            const raw = Buffer.alloc(262144);
            const n = fs.readSync(fd, raw, 0, raw.length, 0);
            fs.closeSync(fd);
            const buf = raw.subarray(0, n).toString('utf8');
            for (const line of buf.split('\\n')) {
              if (!line.trim()) continue;
              try {
                const d = JSON.parse(line);
                const cwd = d && typeof d.cwd === 'string' ? d.cwd : '';
                if (cwd && path.isAbsolute(cwd)) return cwd;
              } catch {}
            }
          } catch {}
          return '';
        };
        const resumeFor = (agent, id) => {
          if (agent === 'claude') return 'claude --resume ' + id;
          if (agent === 'pi') return 'pi --session ' + id;
          if (agent === 'codex') return 'codex resume ' + id;
          if (agent === 'opencode') return 'opencode -s ' + id;
          if (agent === 'grok') return 'grok --resume ' + id;
          if (agent === 'copilot') return 'copilot --resume=' + id;
          if (agent === 'kimi') return 'kimi --session ' + id;
          if (agent === 'mcode') return 'mcode --session ' + id;
          if (agent === 'omp') return 'omp --resume ' + id;
          if (agent === 'agy') return 'agy --conversation ' + id;
          if (agent === 'dsh') return 'dsh headless --session-id ' + id;
          if (agent === 'hermes') return 'hermes --resume ' + id;
          if (agent === 'gemini') return 'gemini --resume ' + id;
          return null;
        };
        const add = (file, project, id) => {
          let st = null;
          try { st = fs.statSync(file); } catch { st = null; }
          if (!st) return;
          out.push({
            id,
            agent: wanted,
            project,
            mtime: st.mtimeMs,
            size: st.size,
            preview: previewOf(file, wanted),
            cwd: cwdOf(file),
            resumeCommand: resumeFor(wanted, id),
            sourcePath: file,
          });
        };
        const scanClaude = () => {
          const base = path.join(os.homedir(), '.claude', 'projects');
          for (const proj of listDir(base)) {
            const dir = path.join(base, proj);
            for (const n of listDir(dir)) {
              if (n.endsWith('.jsonl')) add(path.join(dir, n), proj, n.slice(0, -6));
            }
          }
        };
        const scanPi = () => {
          const base = path.join(os.homedir(), '.pi', 'agent', 'sessions');
          for (const proj of listDir(base)) {
            const dir = path.join(base, proj);
            for (const n of listDir(dir)) {
              if (!n.endsWith('.jsonl') || n.endsWith('.acp.json')) continue;
              const full = path.join(dir, n);
              let id = n.replace(/\.jsonl$/, '');
              try {
                const d = JSON.parse(fs.readFileSync(full, 'utf8').split('\\n')[0]);
                if (d && d.id) id = String(d.id);
              } catch {}
              add(full, proj, id);
            }
          }
        };
        const scanCodex = () => {
          const walk = (dir, depth) => {
            if (depth > 4) return;
            let entries = [];
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
            for (const e of entries) {
              const full = path.join(dir, e.name);
              if (e.isDirectory()) walk(full, depth + 1);
              else if (e.name.endsWith('.jsonl')) {
                const m = e.name.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
                add(full, 'codex', m ? m[1] : e.name.replace(/\.jsonl$/, ''));
              }
            }
          };
          walk(path.join(os.homedir(), '.codex', 'sessions'), 0);
          walk(path.join(os.homedir(), '.codex', 'archived_sessions'), 0);
        };
        const scanGemini = () => {
          const base = path.join(os.homedir(), '.gemini', 'tmp');
          for (const proj of listDir(base)) {
            const dir = path.join(base, proj, 'chats');
            for (const n of listDir(dir)) {
              if (!n.endsWith('.json') && !n.endsWith('.jsonl')) continue;
              const m = n.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
              add(path.join(dir, n), proj, m ? m[1] : n.replace(/\.jsonl?$/, ''));
            }
          }
        };
        const scanGrok = () => {
          for (const sub of ['sessions', 'archived_sessions']) {
            const base = path.join(os.homedir(), '.grok', sub);
            for (const proj of listDir(base)) {
              const pdir = path.join(base, proj);
              for (const sid of listDir(pdir)) {
                const f = path.join(pdir, sid, 'updates.jsonl');
                if (fs.existsSync(f)) add(f, proj, sid);
              }
            }
          }
        };
        const scanKimi = () => {
          const base = path.join(os.homedir(), '.kimi-code', 'sessions');
          for (const ws of listDir(base)) {
            const wdir = path.join(base, ws);
            for (const sid of listDir(wdir)) {
              const agentsDir = path.join(wdir, sid, 'agents');
              for (const ag of listDir(agentsDir)) {
                const f = path.join(agentsDir, ag, 'wire.jsonl');
                if (fs.existsSync(f)) { add(f, ws, sid); break; }
              }
            }
          }
        };
        const scanCopilot = () => {
          const base = path.join(os.homedir(), '.copilot', 'session-state');
          for (const sid of listDir(base)) {
            const f = path.join(base, sid, 'events.jsonl');
            if (fs.existsSync(f)) add(f, 'copilot', sid);
          }
        };
        const scanDsh = () => {
          const base = path.join(os.homedir(), '.dsh', 'sessions');
          for (const proj of listDir(base)) {
            const pdir = path.join(base, proj);
            for (const sid of listDir(pdir)) {
              const dir = path.join(pdir, sid);
              const plain = path.join(dir, 'session.v4.jsonl');
              const packed = path.join(dir, 'session.v4.jsonl.zstd');
              if (fs.existsSync(plain)) add(plain, proj, sid);
              else if (fs.existsSync(packed)) add(packed, proj, sid);
            }
          }
        };
        const scanOpenCode = async () => {
          try {
            const dbPath = path.join(os.homedir(), '.local', 'share', 'opencode', 'opencode.db');
            if (!fs.existsSync(dbPath)) return;
            const { DatabaseSync } = await import('node:sqlite');
            const db = new DatabaseSync(dbPath, { readOnly: true });
            const hasV2 = Boolean(
              db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='session_v2'").get(),
            );
            const sql = hasV2
              ? "SELECT id, COALESCE(title,'') AS title, directory, time_created, time_updated FROM session_v2 ORDER BY time_updated DESC"
              : "SELECT id, COALESCE(title,'') AS title, directory, time_created, time_updated FROM session ORDER BY time_updated DESC";
            for (const r of db.prepare(sql).all()) {
              out.push({
                id: String(r.id),
                agent: 'opencode',
                project: String(r.directory || 'opencode'),
                mtime: Number(r.time_updated) || Date.now(),
                size: 0,
                preview: String(r.title || '').slice(0, 200),
                resumeCommand: resumeFor('opencode', String(r.id)),
              });
            }
            db.close();
          } catch {}
        };
        const scanOmp = () => {
          const base = path.join(os.homedir(), '.omp', 'sessions');
          for (const proj of listDir(base)) {
            const dir = path.join(base, proj);
            for (const n of listDir(dir)) {
              if (n.endsWith('.jsonl')) add(path.join(dir, n), proj, n.replace(/\.jsonl$/, ''));
            }
          }
        };
        const scanAgy = () => {
          const base = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'conversations');
          for (const n of listDir(base)) {
            if (n.endsWith('.db')) add(path.join(base, n), 'antigravity', n.replace(/\.db$/, ''));
          }
        };
        const scanMcode = async () => {
          try {
            const dbPath = path.join(os.homedir(), '.minimax-code', 'v2', 'sqlite', 'runtime-state.sqlite');
            if (!fs.existsSync(dbPath)) return;
            const { DatabaseSync } = await import('node:sqlite');
            const db = new DatabaseSync(dbPath, { readOnly: true });
            const rows = db
              .prepare(
                "SELECT session_id,title,workspace_dir,updated_at_ms FROM local_runtime_sessions WHERE visibility <> 'hidden' AND archived = 0 ORDER BY updated_at_ms DESC",
              )
              .all();
            for (const r of rows) {
              out.push({
                id: String(r.session_id),
                agent: 'mcode',
                project: String(r.workspace_dir || 'mcode'),
                mtime: Number(r.updated_at_ms) || Date.now(),
                size: 0,
                preview: String(r.title || '').slice(0, 200),
                resumeCommand: resumeFor('mcode', String(r.session_id)),
              });
            }
            db.close();
          } catch {}
        };
        const scanHermes = async () => {
          try {
            const dbPath = path.join(os.homedir(), '.hermes', 'state.db');
            if (!fs.existsSync(dbPath)) return;
            const { DatabaseSync } = await import('node:sqlite');
            const db = new DatabaseSync(dbPath, { readOnly: true });
            const cols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => String(c.name));
            const pick = (re) => cols.find((n) => re.test(n));
            const idCol = pick(/^id$|session_id/i);
            if (!idCol) {
              db.close();
              return;
            }
            const titleCol = pick(/title|summary|name/i);
            const timeCol = pick(/updated|last_active|time|created/i);
            for (const r of db.prepare('SELECT * FROM sessions ORDER BY rowid DESC LIMIT 500').all()) {
              const raw = timeCol ? r[timeCol] : null;
              const ms = typeof raw === 'number' ? (raw > 1e12 ? raw : raw * 1000) : raw ? Date.parse(String(raw)) : NaN;
              out.push({
                id: String(r[idCol]),
                agent: 'hermes',
                project: 'hermes',
                mtime: Number.isFinite(ms) ? ms : Date.now(),
                size: 0,
                preview: titleCol ? String(r[titleCol] || '').slice(0, 200) : '',
                resumeCommand: null,
              });
            }
            db.close();
          } catch {}
        };
        const scanners = {
          claude: scanClaude,
          pi: scanPi,
          codex: scanCodex,
          gemini: scanGemini,
          grok: scanGrok,
          kimi: scanKimi,
          copilot: scanCopilot,
          dsh: scanDsh,
          opencode: scanOpenCode,
          omp: scanOmp,
          agy: scanAgy,
          mcode: scanMcode,
          hermes: scanHermes,
        };
        const wantedList = wanted === 'all' ? Object.keys(scanners) : [wanted];
        for (const one of wantedList) {
          const fn = scanners[one];
          if (!fn) continue;
          if (one === 'opencode' || one === 'mcode' || one === 'hermes') {
            await fn();
          } else {
            wanted = one;
            await fn();
          }
        }
        wanted = String(msg.agent || 'claude');
        out.sort((a, b) => b.mtime - a.mtime);
        ws.sendJson({ type: 'agent:sessions:res', reqId: msg.reqId, data: out.slice(0, 500) });
      } catch (err) {
        ws.sendJson({ type: 'agent:sessions:res', reqId: msg.reqId, error: err.message });
      }
    } else if (msg.type === 'agent:session') {
      try {
        const file = String(msg.path || '');
        const agent = String(msg.agent || '');
        const limit = Math.min(Number(msg.limit) || 400, 2000);
        if (!file || !fs.existsSync(file)) throw new Error('会话文件不存在');
        const messages = [];
        let dropped = 0;
        let tailCut = false;
        const addMsg = (role, text, extra) => {
          const t = String(text || '').replace(/\\u0000/g, '').trim();
          if (!t) return;
          messages.push({ role, text: t.slice(0, 20000), ...(extra || {}) });
          if (messages.length > limit) { messages.shift(); dropped += 1; }
        };
        const textOfContent = (c) => {
          if (typeof c === 'string') return c;
          if (Array.isArray(c)) {
            return c
              .map((x) => {
                if (!x) return '';
                if (x.type === 'text' || x.type === 'input_text' || x.type === 'output_text') return x.text || '';
                if (x.type === 'tool_use') return '[tool] ' + (x.name || 'tool');
                if (x.type === 'tool_result') return '[tool result] ' + textOfContent(x.content);
                if (x.type === 'thinking') return '';
                return x.text || '';
              })
              .filter(Boolean)
              .join('\\n');
          }
          return '';
        };
        if (agent === 'gemini') {
          const data = JSON.parse(fs.readFileSync(file, 'utf8'));
          const list = Array.isArray(data.messages) ? data.messages : [];
          for (const m of list) {
            const role = m.type === 'user' ? 'user' : m.type === 'model' || m.type === 'assistant' ? 'assistant' : m.role || 'assistant';
            addMsg(role, typeof m.content === 'string' ? m.content : textOfContent(m.content));
          }
        } else {
          let raw = '';
          try {
            const st = fs.statSync(file);
            const maxBytes = 4 * 1024 * 1024;
            if (st.size > maxBytes) {
              tailCut = true;
              const fd = fs.openSync(file, 'r');
              const buf = Buffer.alloc(maxBytes);
              fs.readSync(fd, buf, 0, maxBytes, st.size - maxBytes);
              fs.closeSync(fd);
              raw = buf.toString('utf8');
              const nl = raw.indexOf('\\n');
              if (nl >= 0) raw = raw.slice(nl + 1);
            } else {
              raw = fs.readFileSync(file, 'utf8');
            }
          } catch {}
          for (const line of raw.split('\\n')) {
            if (!line.trim()) continue;
            let d;
            try { d = JSON.parse(line); } catch { continue; }
            if (agent === 'claude') {
              if ((d.type === 'user' || d.type === 'assistant') && d.message) {
                const hasToolResult = Array.isArray(d.message.content) && d.message.content.some((b) => b && b.type === 'tool_result');
                addMsg(hasToolResult ? 'tool' : d.type, textOfContent(d.message.content));
              }
            } else if (agent === 'pi') {
              if (d.type === 'message' && d.message) addMsg(d.message.role === 'user' ? 'user' : d.message.role === 'assistant' ? 'assistant' : 'system', textOfContent(d.message.content));
            } else if (agent === 'codex') {
              if (d.type === 'event_msg' && d.payload && d.payload.type === 'user_message') addMsg('user', d.payload.message);
              else if (d.type === 'event_msg' && d.payload && d.payload.type === 'agent_message') addMsg('assistant', d.payload.message);
              else if (d.type === 'response_item' && d.payload) {
                const p = d.payload;
                if (p.type === 'message' && p.role) addMsg(p.role === 'user' ? 'user' : 'assistant', textOfContent(p.content));
                else if (p.type === 'function_call') addMsg('assistant', '[tool] ' + (p.name || 'tool') + ' ' + String(p.arguments || '').slice(0, 500));
                else if (p.type === 'function_call_output') addMsg('tool', String(p.output || '').slice(0, 2000));
              }
            } else {
              const role =
                (d.message && d.message.role) || (d.payload && d.payload.role) || d.role || (d.type === 'user' ? 'user' : d.type === 'assistant' ? 'assistant' : '');
              const content = (d.message && d.message.content) || (d.payload && (d.payload.message || d.payload.content)) || d.content || d.text;
              if (role && content) addMsg(role === 'user' ? 'user' : role === 'assistant' ? 'assistant' : 'system', textOfContent(content));
            }
          }
        }
        ws.sendJson({
          type: 'agent:session:res',
          reqId: msg.reqId,
          data: { messages, truncated: tailCut || dropped > 0, agent },
        });
      } catch (err) {
        ws.sendJson({ type: 'agent:session:res', reqId: msg.reqId, error: err.message });
      }
    } else if (msg.type === 'sinan:approve') {
      const pending = Array.from(pendingApprovals.entries()).find(([, v]) => v.sessionId === msg.sessionId);
      if (!pending) return;
      const [toolId, info] = pending;
      pendingApprovals.delete(toolId);
      if (!msg.approve) {
        ws.sendJson({ type: 'sinan:event', sessionId: info.sessionId, kind: 'tool_update', toolId, state: 'fail', out: 'Rejected by user' });
        ws.sendJson({ type: 'sinan:event', sessionId: info.sessionId, kind: 'agent_chunk', tag: info.tag, text: 'Action canceled.' });
      } else {
        ws.sendJson({ type: 'sinan:event', sessionId: info.sessionId, kind: 'tool_update', toolId, state: 'running', out: 'Executing…' });
        runShellCommand(ws, info.sessionId, toolId, info.cmd, info.cwd, info.tag);
      }
    } else if (msg.type === 'sinan:stop') {
      const child = runningChildren.get(msg.sessionId);
      if (child) child.kill('SIGTERM');
    }

    if (!hbTimer && (msg.type === 'paired' || msg.type === 'welcome')) {
      hbTimer = setInterval(() => {
        ws.sendJson({
          type: 'heartbeat',
          ts: Date.now(),
          uptime: Math.floor(os.uptime() / 60) + 'm',
        });
      }, 15000);
      // 服务端 45 秒没任何回应（含 heartbeat:ack）就重连
      livenessTimer = setInterval(() => {
        if (Date.now() - lastMsgAt > 45000) {
          console.log('[sinan-agent] hub silent >45s, reconnecting...');
          try { ws.close(); } catch {}
        }
      }, 15000);
    }
  });

  ws.onClose(() => {
    if (hbTimer) clearInterval(hbTimer);
    if (livenessTimer) clearInterval(livenessTimer);
    if (STDIO) process.exit(0);
    if (noCreds || authFailed) {
      if (authFailed) console.error('[sinan-agent] Stopped retrying', hub, '— token/code problem, re-pair or revoke check');
      return;
    }
    console.log('[sinan-agent] Disconnected from', hub, '— retrying in 5s...');
    scheduleRetry(hub, 5000);
  });
}

const BOOT_CFG = loadCfg();
const TARGET_HUBS = HUB_URLS.length ? HUB_URLS : (BOOT_CFG.hubs || []).map((h) => h.hub);
if (STDIO) {
  const hub = TARGET_HUBS[0] || 'stdio://local';
  void startLink(hub).catch((err) => {
    console.error('[sinan-agent] Fatal (stdio):', err.message);
    process.exit(1);
  });
} else {
  if (!TARGET_HUBS.length) {
    console.error('Missing --hub wss://<host>/ws/agent');
    process.exit(1);
  }
  for (const hub of TARGET_HUBS) {
    void startLink(hub).catch((err) => {
      console.error('[sinan-agent] Fatal for', hub, ':', err.message);
      scheduleRetry(hub, 5000);
    });
  }
}
`;
}

export function buildInstallSh(origin: string, code: string): string {
  const wsUrl = origin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:') + '/ws/agent';
  return `#!/usr/bin/env bash
set -euo pipefail
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18+ is required." >&2
  exit 1
fi
mkdir -p "$HOME/.sinan-agent"
curl -fsSL "${origin}/api/agent/agent.mjs" -o "$HOME/.sinan-agent/agent.mjs"
chmod +x "$HOME/.sinan-agent/agent.mjs"
NODE_BIN="$(command -v node)"
SERVICE_OK=0
if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  mkdir -p "$HOME/.config/systemd/user"
  cat > "$HOME/.config/systemd/user/sinan-agent.service" <<UNIT
[Unit]
Description=Sinan Agent
After=network-online.target
[Service]
ExecStart=$NODE_BIN $HOME/.sinan-agent/agent.mjs --hub "${wsUrl}" --code "${code}"
Restart=always
RestartSec=5
[Install]
WantedBy=default.target
UNIT
  if systemctl --user daemon-reload && systemctl --user enable --now sinan-agent; then
    SERVICE_OK=1
  fi
fi
if [ "$SERVICE_OK" = "1" ]; then
  loginctl enable-linger "$USER" >/dev/null 2>&1 || echo "[sinan-agent] tip: run 'sudo loginctl enable-linger $USER' to keep the agent after logout"
  echo "[sinan-agent] installed as a systemd user service"
else
  nohup "$NODE_BIN" "$HOME/.sinan-agent/agent.mjs" --hub "${wsUrl}" --code "${code}" >> "$HOME/.sinan-agent/agent.log" 2>&1 &
  echo "[sinan-agent] started in background; log: $HOME/.sinan-agent/agent.log"
fi
`;
}

export function buildInstallPs1(origin: string, code: string): string {
  const wsUrl = origin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:') + '/ws/agent';
  return `$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js 18+ is required."
}
$dir = Join-Path $env:USERPROFILE ".sinan-agent"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$script = Join-Path $dir "agent.mjs"
Invoke-WebRequest -Uri "${origin}/api/agent/agent.mjs" -OutFile $script
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument ('"' + $script + '" --hub "${wsUrl}" --code "${code}"')
$trigger = New-ScheduledTaskTrigger -AtLogOn
Register-ScheduledTask -TaskName "SinanAgent" -Action $action -Trigger $trigger -Force | Out-Null
Start-ScheduledTask -TaskName "SinanAgent"
Write-Host "[sinan-agent] installed as a logon task; it keeps running after this window closes"
`;
}
