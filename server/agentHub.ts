import { AGENT_MJS_SCRIPT } from './agentScript.ts';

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
  getDbHandle,
} from './db.ts';
import { ensureAgentIdentity, machineExists, resolveDevice } from './machine/identity.ts';
import { recordMachineEvent } from './machine/events.ts';
import { recordAgentSinanEvent } from './machine/agentEvents.ts';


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
const termClients = new Map<string, { ws: WebSocket; deviceId: string; onReady?: () => void }>();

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
  let eventConnectionId = '';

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
        if (eventConnectionId) {
          recordMachineEvent(getDbHandle(), {
            deviceId: dev.id,
            actorType: 'system',
            actorId: 'agent-hub',
            source: 'server',
            kind: 'connection.offline',
            summary: 'Agent connection closed',
            detail: { transport: 'wss', connectionId: eventConnectionId, reason: 'closed' },
            correlationId: eventConnectionId,
            dedupeKey: `conn:${dev.id}:${eventConnectionId}:offline`,
          });
        }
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
      // 连接不能定义机器身份；只沿用已有设备/SSH 条目的绑定，新设备交给 agentNodeId 强身份
      const existingMachineId = sshHost?.machineId || getDevicePublic(hostname)?.machineId || '';
      const machineId =
        existingMachineId && machineExists(getDbHandle(), existingMachineId)
          ? existingMachineId
          : '';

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
        agentVer: String(msg.agentVer || 'sinan-agent-mjs 1.1.0'),
        uptime: String(msg.uptime || '0 分钟'),
        diag: sshHost?.keyPath ? '正常 · SSH + WSS 实时在线' : '正常 · WSS 实时在线',
        heartbeat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2],
        agents,
        sec: { extExec: true, roOutside: true, revoked: false },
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
      eventConnectionId = `conn_${crypto.randomBytes(8).toString('hex')}`;
      // 先落机器身份，再写事件：全新设备首次配对时，事件写入依赖 machine_id
      if (typeof msg.agentNodeId === 'string' && msg.agentNodeId) {
        try {
          ensureAgentIdentity(getDbHandle(), saved.id, msg.agentNodeId);
        } catch {
          // 机器身份失败不能影响 agent 配对
        }
      }
      // 旧版 Agent 没有强身份：清掉历史上“隧道被并入本机”的错误绑定
      try {
        resolveDevice(getDbHandle(), saved.id);
      } catch {
        // 身份修正失败不能影响配对
      }
      recordMachineEvent(getDbHandle(), {
        deviceId: saved.id,
        actorType: 'system',
        actorId: 'agent-hub',
        source: 'server',
        kind: 'identity.paired',
        summary: 'Agent paired',
        detail: { transport: 'wss', agentVer: saved.agentVer, hostname: saved.remoteHostname || saved.name },
        correlationId: eventConnectionId,
        dedupeKey: `pair:${saved.id}:${eventConnectionId}`,
      });
      recordMachineEvent(getDbHandle(), {
        deviceId: saved.id,
        actorType: 'system',
        actorId: 'agent-hub',
        source: 'server',
        kind: 'connection.online',
        summary: 'Agent connection online',
        detail: { transport: 'wss', connectionId: eventConnectionId, reason: 'paired' },
        correlationId: eventConnectionId,
        dedupeKey: `conn:${saved.id}:${eventConnectionId}:online`,
      });
      boundDeviceId = saved.id;
      sessionBinding = tokenHash;
      activeAgents.set(saved.id, {
        deviceId: saved.id,
        ws,
        lastSeen: Date.now(),
        pendingFs: new Map(),
      });
      startWatchdog(saved.id, ws);

      const paired = getDevicePublic(saved.id) || saved;
      send({ type: 'paired', deviceId: saved.id, deviceToken, sid, hubPub });
      broadcast({ type: 'device:paired', payload: paired });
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

      eventConnectionId = `conn_${crypto.randomBytes(8).toString('hex')}`;
      // 先落机器身份，再写在线事件；否则恢复/旧库中的未绑定设备会丢首条 online
      if (typeof msg.agentNodeId === 'string' && msg.agentNodeId) {
        try {
          ensureAgentIdentity(getDbHandle(), updated.id, msg.agentNodeId);
        } catch {
          // 机器身份失败不能影响 agent 重连
        }
      }
      try {
        resolveDevice(getDbHandle(), updated.id);
      } catch {
        // 身份修正失败不能影响重连
      }
      recordMachineEvent(getDbHandle(), {
        deviceId: updated.id,
        actorType: 'system',
        actorId: 'agent-hub',
        source: 'server',
        kind: 'connection.online',
        summary: 'Agent connection online',
        detail: { transport: 'wss', connectionId: eventConnectionId, reason: 'reconnect' },
        correlationId: eventConnectionId,
        dedupeKey: `conn:${updated.id}:${eventConnectionId}:online`,
      });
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
          else if (type === 'term:ready') {
            client.ws.send(JSON.stringify({ type: 'ssh:ready', banner: 'sinan-agent' }));
            client.onReady?.();
            client.onReady = undefined;
          } else client.ws.send(JSON.stringify({ type: 'ssh:exit' }));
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
      // Agent 只能操作自己这台设备上的会话/事件，防止跨机器伪造
      if (boundDeviceId && ses.device !== boundDeviceId) {
        if (eventId) send({ type: 'ack', id: eventId });
        return;
      }

      recordAgentSinanEvent(getDbHandle(), {
        deviceId: ses.device,
        sessionId: sesId,
        agentTag: ses.agent,
        msg,
      });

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
export function attachAgentTerminalSocket(
  ws: WebSocket,
  deviceId: string,
  cols = 80,
  rows = 24,
  onReady?: () => void,
): boolean {
  const conn = activeAgents.get(deviceId);
  if (!conn) return false;
  const id = crypto.randomUUID();
  termClients.set(id, { ws, deviceId, onReady });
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
  return AGENT_MJS_SCRIPT;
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
curl -fsSL "${origin}/api/agent/agent.mjs" -o "$HOME/.sinan-agent/agent.mjs.new"
chmod +x "$HOME/.sinan-agent/agent.mjs.new"
mv -f "$HOME/.sinan-agent/agent.mjs.new" "$HOME/.sinan-agent/agent.mjs"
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
  if systemctl --user daemon-reload && systemctl --user enable sinan-agent && systemctl --user restart sinan-agent; then
    SERVICE_OK=1
  fi
fi
if [ "$SERVICE_OK" = "1" ]; then
  loginctl enable-linger "$USER" >/dev/null 2>&1 || echo "[sinan-agent] tip: run 'sudo loginctl enable-linger $USER' to keep the agent after logout"
  echo "[sinan-agent] installed as a systemd user service"
else
  pkill -f "$HOME/.sinan-agent/agent.mjs" 2>/dev/null || true
  sleep 1
  nohup "$NODE_BIN" "$HOME/.sinan-agent/agent.mjs" --hub "${wsUrl}" --code "${code}" >> "$HOME/.sinan-agent/agent.log" 2>&1 &
  echo "[sinan-agent] started in background; log: $HOME/.sinan-agent/agent.log"
fi
echo "[sinan-agent] existing pairing and machine identity were preserved"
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
Stop-ScheduledTask -TaskName "SinanAgent" -ErrorAction SilentlyContinue
$script = Join-Path $dir "agent.mjs"
$tmp = Join-Path $dir "agent.mjs.new"
Invoke-WebRequest -Uri "${origin}/api/agent/agent.mjs" -OutFile $tmp
Move-Item -Force $tmp $script
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument ('"' + $script + '" --hub "${wsUrl}" --code "${code}"')
$trigger = New-ScheduledTaskTrigger -AtLogOn
Register-ScheduledTask -TaskName "SinanAgent" -Action $action -Trigger $trigger -Force | Out-Null
Start-ScheduledTask -TaskName "SinanAgent"
Write-Host "[sinan-agent] installed as a logon task; existing pairing and machine identity were preserved"
`;
}
