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
  getKv,
  getSinanSession,
  listDevices,
  redeemPairingCode,
  setKv,
  upsertDevice,
  upsertSinanSession,
  getDbHandle,
} from './db.ts';
import { verifyPairingPassword } from './pairingPassword.ts';
import { ensureAgentIdentity, machineExists, resolveDevice } from './machine/identity.ts';
import { resolveAgentIdentityFields } from './agentIdentityVerify.ts';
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

// 口令配对：A 侧只保存 B 上报的 salt/hash，pending 记录放 KV；明文口令从不经过这里。
const PAIR_REQUESTS_KEY = 'pairingV2Pending';
const PAIR_COOLDOWN_KEY = 'pairingV2CooldownUntil';
const MAX_PAIR_ATTEMPTS = 5;
const PAIR_COOLDOWN_MS = 5 * 60_000;
const pendingPairSockets = new Map<string, WebSocket>();
let hubBroadcast: ((evt: { type: string; payload: unknown }) => void) | null = null;

interface PendingPairRequest {
  id: string;
  name: string;
  hostname: string;
  os: string;
  arch: string;
  user: string;
  agentNodeId: string;
  identityPublicKey: string;
  identityFingerprint: string;
  identitySignature: string;
  salt: string;
  hash: string;
  nonce: string;
  workdirs: string[];
  agents: DetectedAgent[];
  agentVer: string;
  uptime: string;
  requestedAt: string;
  attempts: number;
  remoteIp: string;
  hubHost: string;
}

export class PairRequestError extends Error {
  readonly code: string;
  readonly status: number;
  readonly attemptsLeft: number;
  constructor(code: string, status: number, message: string, attemptsLeft = 0) {
    super(message);
    this.code = code;
    this.status = status;
    this.attemptsLeft = attemptsLeft;
  }
}

function readPairRequests(): PendingPairRequest[] {
  const rows = getKv<PendingPairRequest[]>(PAIR_REQUESTS_KEY);
  return Array.isArray(rows) ? rows : [];
}

function writePairRequests(rows: PendingPairRequest[]): void {
  setKv(PAIR_REQUESTS_KEY, rows.slice(-20));
}

function pairCooldownRemaining(): number {
  const until = Number(getKv<number>(PAIR_COOLDOWN_KEY) || 0);
  return Number.isFinite(until) ? Math.max(0, until - Date.now()) : 0;
}

function notifyHub(evt: { type: string; payload: unknown }): void {
  if (hubBroadcast) hubBroadcast(evt);
}

/** 设备页只需展示名字/指纹/时间；salt、hash、签名不下发到浏览器。 */
export function listPendingPairRequests(): Array<Record<string, unknown>> {
  return readPairRequests().map((r) => ({
    id: r.id,
    name: r.name,
    hostname: r.hostname,
    os: r.os,
    arch: r.arch,
    agentNodeId: r.agentNodeId,
    identityFingerprint: r.identityFingerprint,
    fingerprint: r.identityFingerprint,
    requestedAt: r.requestedAt,
    attempts: r.attempts,
  }));
}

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

/** 配对码与口令配对共用：建设备、落机器身份、记事件，但不绑定当前 socket。 */
function createPairedDevice(
  fields: Record<string, unknown>,
  remoteIp: string,
  hubHost: string,
): { saved: Device; deviceToken: string; tokenHash: string } {
  const hostname = String(fields.hostname || 'agent-node').replace(/[^a-zA-Z0-9._-]/g, '-');
  const osName = String(fields.os) === 'win32' ? 'Windows' : String(fields.os) === 'darwin' ? 'macOS' : 'Linux';
  const arch = String(fields.arch || 'amd64');
  const workdirs = Array.isArray(fields.workdirs)
    ? fields.workdirs.map((w) => String(w)).slice(0, 8)
    : ['~'];
  const agents = Array.isArray(fields.agents) ? (fields.agents as DetectedAgent[]) : [];
  const user = String(fields.user || 'agent');
  const { raw: deviceToken, hash: tokenHash } = createDeviceToken();

  // 配对不认证 SSH 条目：同名设备只能提供机器绑定线索，不能被接管
  const normHost = normalizeHostName(hostname);
  const sshHost = listDevices().find(
    (d) =>
      d.manual &&
      !d.agentConnected &&
      (normalizeHostName(d.remoteHostname || '') === normHost || normalizeHostName(d.name) === normHost),
  );
  const devId = `${hostname}-${crypto.randomBytes(4).toString('hex')}`;
  const existingMachineId = sshHost?.machineId || getDevicePublic(hostname)?.machineId || '';
  const machineId =
    existingMachineId && machineExists(getDbHandle(), existingMachineId) ? existingMachineId : '';

  const device: Device = {
    id: devId,
    machineId,
    name: hostname,
    os: osName,
    arch,
    channel: 'Relay',
    latency: 18,
    status: 'online',
    isReal: true,
    agentConnected: true,
    ip: remoteIp || 'wss-tunnel',
    lastActive: '刚刚',
    user,
    port: '22',
    keyId: 'sinan-wss',
    remoteHostname: hostname,
    workdirs,
    agentVer: String(fields.agentVer || 'sinan-agent-mjs 1.1.0'),
    uptime: String(fields.uptime || '0 分钟'),
    diag: '正常 · WSS 实时在线',
    heartbeat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2],
    agents,
    sec: { extExec: true, roOutside: true, revoked: false },
    endpoints: [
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
  const eventConnectionId = `conn_${crypto.randomBytes(8).toString('hex')}`;
  if (typeof fields.agentNodeId === 'string' && fields.agentNodeId) {
    try {
      const fingerprint = resolveAgentIdentityFields(fields as Record<string, unknown>, hubHost);
      ensureAgentIdentity(getDbHandle(), saved.id, fields.agentNodeId, fingerprint || undefined);
    } catch {
      // 机器身份失败不能影响配对
    }
  }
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
  return { saved, deviceToken, tokenHash };
}

/** A 侧审批：错误口令限次，验证通过才签 token 并用原 WSS 回复 paired。 */
export function approvePendingPairRequest(id: string, password: string): { deviceId: string; name: string } {
  const remaining = pairCooldownRemaining();
  if (remaining > 0) {
    throw new PairRequestError('cooldown', 429, 'Too many failed pairing attempts; try again in 5 minutes');
  }
  const rows = readPairRequests();
  const idx = rows.findIndex((r) => r.id === id);
  if (idx < 0) throw new PairRequestError('not_found', 404, 'Pairing request is no longer pending');
  const req = rows[idx];
  if (typeof password !== 'string' || !verifyPairingPassword(req.hash, req.salt, password)) {
    const attempts = (req.attempts || 0) + 1;
    if (attempts >= MAX_PAIR_ATTEMPTS) {
      writePairRequests(rows.filter((r) => r.id !== id));
      pendingPairSockets.delete(id);
      setKv(PAIR_COOLDOWN_KEY, Date.now() + PAIR_COOLDOWN_MS);
      notifyHub({ type: 'pairing:pending', payload: listPendingPairRequests() });
      throw new PairRequestError('limit', 429, 'Wrong password 5 times; request invalidated, cooldown 5 minutes');
    }
    req.attempts = attempts;
    rows[idx] = req;
    writePairRequests(rows);
    notifyHub({ type: 'pairing:pending', payload: listPendingPairRequests() });
    const left = MAX_PAIR_ATTEMPTS - attempts;
    throw new PairRequestError('mismatch', 403, `Pairing password is incorrect (${left} attempts left)`, left);
  }

  const ws = pendingPairSockets.get(id);
  if (!ws || ws.readyState !== ws.OPEN) {
    writePairRequests(rows.filter((r) => r.id !== id));
    pendingPairSockets.delete(id);
    notifyHub({ type: 'pairing:pending', payload: listPendingPairRequests() });
    throw new PairRequestError('unavailable', 410, 'The controlled agent is no longer connected');
  }

  const { saved, deviceToken } = createPairedDevice({ ...req }, req.remoteIp, req.hubHost);
  writePairRequests(rows.filter((r) => r.id !== id));
  pendingPairSockets.delete(id);
  // 不在此绑定 socket：B 收到 token 后写回 config.json，再用 hello 正式上线。
  ws.send(JSON.stringify({ type: 'paired', deviceId: saved.id, deviceToken }));
  notifyHub({ type: 'pairing:pending', payload: listPendingPairRequests() });
  const paired = getDevicePublic(saved.id) || saved;
  notifyHub({ type: 'device:paired', payload: paired });
  notifyHub({ type: 'audits:updated', payload: appendAudit({ t: '刚刚', dev: saved.name, act: '口令配对', res: 'ok' }) });
  notifyHub({ type: 'connlogs:updated', payload: appendConnLog({ t: nowTime(), line: `wss    password paired · ${saved.name}` }) });
  return { deviceId: saved.id, name: saved.name };
}

export function attachAgentSocket(
  ws: WebSocket,
  remoteIp: string,
  broadcast: (evt: { type: string; payload: unknown }) => void,
) {
  hubBroadcast = broadcast;
  const upgradeReq = (ws as unknown as { _req?: { headers?: Record<string, unknown> } })._req;
  const hubHost = String(upgradeReq?.headers?.host || process.env.APP_URL || '').replace(/^https?:\/\//, '');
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
    // B 批准前断开：清掉它的 pending 申请，避免设备页留下无法批准的旧记录。
    const rows = readPairRequests();
    const stale = rows.filter((r) => pendingPairSockets.get(r.id) === ws);
    if (stale.length) {
      writePairRequests(rows.filter((r) => !stale.includes(r)));
      for (const r of stale) pendingPairSockets.delete(r.id);
      notifyHub({ type: 'pairing:pending', payload: listPendingPairRequests() });
    }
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

      const { saved, deviceToken, tokenHash } = createPairedDevice(msg, remoteIp, hubHost);
      eventConnectionId = `conn_${crypto.randomBytes(8).toString('hex')}`;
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

    if (type === 'pair_request') {
      if (pairCooldownRemaining() > 0) {
        send({ type: 'error', message: 'Too many failed pairing attempts; try again in 5 minutes' });
        return;
      }
      const salt = String(msg.salt || '');
      const hash = String(msg.hash || '');
      if (!/^[0-9a-f]{32}$/.test(salt) || !/^[0-9a-f]{64}$/.test(hash)) {
        send({ type: 'error', message: 'Pairing password is not configured on the controlled device' });
        return;
      }
      const id = crypto.randomBytes(8).toString('hex');
      const fingerprint = String(msg.identityFingerprint || '');
      const rows = readPairRequests().filter((r) => r.identityFingerprint !== fingerprint);
      for (const old of rows) pendingPairSockets.delete(old.id);
      const hostname = String(msg.hostname || 'agent-node').replace(/[^a-zA-Z0-9._-]/g, '-');
      rows.push({
        id,
        name: String(msg.deviceName || hostname).slice(0, 80),
        hostname,
        os: String(msg.os || ''),
        arch: String(msg.arch || ''),
        user: String(msg.user || 'agent'),
        agentNodeId: String(msg.agentNodeId || ''),
        identityPublicKey: String(msg.identityPublicKey || ''),
        identityFingerprint: fingerprint,
        identitySignature: String(msg.identitySignature || ''),
        salt,
        hash,
        nonce: String(msg.nonce || ''),
        workdirs: Array.isArray(msg.workdirs) ? msg.workdirs.map((w) => String(w)).slice(0, 8) : ['~'],
        agents: Array.isArray(msg.agents) ? (msg.agents as DetectedAgent[]) : [],
        agentVer: String(msg.agentVer || ''),
        uptime: String(msg.uptime || ''),
        requestedAt: new Date().toISOString(),
        attempts: 0,
        remoteIp,
        hubHost,
      });
      writePairRequests(rows);
      pendingPairSockets.set(id, ws);
      send({ type: 'pair_pending', requestId: id, message: 'Waiting for password approval on the controlling machine' });
      notifyHub({ type: 'pairing:pending', payload: listPendingPairRequests() });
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
          const fingerprint = resolveAgentIdentityFields(msg, hubHost);
          ensureAgentIdentity(getDbHandle(), updated.id, msg.agentNodeId, fingerprint || undefined);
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
ExecStart="$NODE_BIN" "$HOME/.sinan-agent/agent.mjs" --hub "${wsUrl}" --code "${code}"
Restart=always
RestartSec=5
[Install]
WantedBy=default.target
UNIT
  if systemctl --user daemon-reload && systemctl --user enable sinan-agent && systemctl --user restart sinan-agent && systemctl --user is-active --quiet sinan-agent; then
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
