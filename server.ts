import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { trustedHost } from './server/hostGuard.ts';
import { isTrustedAutoAuthRequest } from './server/autoAuth.ts';
import { ClientAccessStore } from './server/clientAccess.ts';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  approvePendingPairRequest,
  attachAgentSocket,
  attachAgentTerminalSocket,
  buildAgentMjsScript,
  buildInstallPs1,
  buildInstallSh,
  disconnectAgent,
  dispatchSinanToAgent,
  isAgentConnected,
  listPendingPairRequests,
  PairRequestError,
  requestAgentFs,
  requestAgentExec,
  requestAgentSessions,
  requestAgentSession,
} from './server/agentHub.ts';
import {
  signSessionToken,
  verifySessionToken,
} from './server/crypto.ts';
import { discoverSshConfig } from './server/sshConfig.ts';
import { discoverNetwork, tailscaleStatus } from './server/discovery.ts';
import { autoImportDiscoveredHosts, dismissAutoDevice, syncTailscaleDevices } from './server/autoImport.ts';
import { installCommandFor, scanAgentsForDevice } from './server/agentCliScan.ts';
import { installAgentOverSsh } from './server/agentInstall.ts';
import { loadOrCreateIdentity } from './server/agentIdentity.ts';
import { readPairingPassword, setPairingPassword } from './server/pairingPassword.ts';
import { getUnlockStatus, unlockDevice } from './server/deviceUnlock.ts';
import {
  buildControlledPairingString,
  buildHubInvite,
  getOrCreateHubSigningKey,
  parseControlledPairingString,
  verifyControlledPairing,
} from './server/pairingV2.ts';
import { closeRemoteTunnel, ensureRemoteTunnel } from './server/remoteTunnel.ts';
import { startStdioAgent, stopStdioAgent } from './server/stdioAgent.ts';
import { generateSshKey, inspectPrivateKey } from './server/sshKeys.ts';
import { getLocalHostMeta, handleLocalAgentStream, listLocalAgents } from './server/localAgentChat.ts';
import {
  addKeychainItem,
  appendAudit,
  appendConnLog,
  deleteDevice,
  deleteKeychainByIndex,
  deletePreset,
  deleteProvider,
  deleteStandaloneSession,
  getBootstrapState,
  getDevicePublic,
  getKv,
  getProviderInternal,
  getSinanSession,
  issuePairingCode,
  redeemPairingCode,
  listDevices,
  listNetworkChannels,
  listPresets,
  listProvidersMasked,
  setKv,
  upsertDevice,
  exportBackup,
  importBackup,
  upsertPreset,
  upsertProvider,
  upsertSinanSession,
  deleteSinanSession,
  upsertStandaloneSession,
  getDbHandle,
  getDataDir,
} from './server/db.ts';
import { backfillUnboundDevices, getLocalMachineId, keepSeparate, machineExists, resolveDevice } from './server/machine/identity.ts';
import { collectSshFingerprint } from './server/machine/fingerprints.ts';
import { getMachineInitStatus, isMachineLayerEnabled } from './server/machine/migrations.ts';
import { buildMachineBrief } from './server/machine/context.ts';
import {
  getMachineDossier,
  getMachineInbox,
  listMachineConflicts,
  listMachines,
  purgeMachine,
  updateMachine,
} from './server/machine/registry.ts';
import {
  KnowledgeError,
  KnowledgePathError,
  approveKnowledge,
  archiveKnowledge,
  deleteKnowledge,
  knowledgeErrorStatus,
  listKnowledge,
  readKnowledge,
  rebuildKnowledgeIndex,
  startKnowledgeMaintenance,
  writeKnowledge,
} from './server/machine/knowledge.ts';
import {
  allSections,
  collectFacts,
  factsLayerReady,
  getFact,
  getFactHistory,
  listFacts,
  startFactsScheduler,
  type FactSection,
} from './server/machine/facts/index.ts';
import {
  clearMachineEvents,
  createSingleOutcomeTracker,
  listMachineEvents,
  recordMachineEvent,
  startEventMaintenance,
} from './server/machine/events.ts';
import { resolvePendingDeviceAction } from './server/computerTools.ts';
import { listForwards, startForward, stopForward } from './server/portForward.ts';
import { callMcpTool, listMcpTools } from './server/mcpClient.ts';
import { getMemoryGitConfig, setMemoryGitConfig, syncMemoryRepo } from './server/memoryGit.ts';
import type { MemoryGitConfig } from './server/memoryGit.ts';
import type { McpServerConfig } from './server/mcpClient.ts';
import {
  deleteMcpServer,
  discoverLocalMcpPreviews,
  importDiscoveredMcpServers,
  importMcpCandidates,
  listMcpServers,
  maskMcpServers,
  parseMcpImportPayload,
  upsertMcpServer,
} from './server/mcpServers.ts';
import {
  commitSkillImport,
  deleteCustomSkill,
  listSkills,
  parseSkillTextImport,
  patchSkill,
  previewGitHubSkillImport,
  upsertCustomSkill,
  type SkillImportCandidate,
} from './server/skills.ts';
import {
  agentHome,
  applyMemoryProposal,
  getLivingConfig,
  getLivingMemoryOverview,
  updateMemoryLongterm,
  updateMemoryToday,
  initLivingMemory,
  noteToday,
  recallMemory,
  rejectMemoryProposal,
  runNightlyDream,
  updateLivingMemoryProfile,
} from './server/livingMemory.ts';
import { handleChatStreamRoute } from './server/llmProxy.ts';
import { handleCompanionPreviewRoute } from './server/companionPreview.ts';
import { testProviderConnection } from './server/providerTest.ts';
import { attachRun, getRun, stopRun } from './server/chatRuns.ts';
import {
  attachSshTerminalSocket,
  probeTcpHost,
  sftpChmod,
  sftpDownloadStream,
  sftpListDir,
  sftpMkdir,
  sftpRemove,
  sftpRename,
  sftpStatSize,
  sftpUploadStream,
  sftpReadTextFile,
  sftpWriteFile,
  sshExecCommand,
} from './server/sshManager.ts';
import type {
  ApiProtocol,
  ApiProviderConfig,
  AppPrefs,
  AuditEntry,
  Device,
  DirNode,
  KeychainItem,
  NetworkChannelConfig,
  PromptPreset,
  PortForwardRule,
  SinanSession,
  StandaloneSession,
} from './src/types/sinan.ts';

function recordFileEvent(
  deviceId: string,
  kind: string,
  detail: Record<string, unknown>,
  result: 'success' | 'failed' = 'success',
): void {
  try {
    const riskLevel = kind === 'file.deleted' ? 'medium' : kind === 'file.chmod' ? 'medium' : 'low';
    recordMachineEvent(getDbHandle(), {
      deviceId,
      actorType: 'user',
      actorId: 'owner',
      source: 'user',
      kind,
      riskLevel,
      executionResult: result,
      severity: result === 'failed' ? 'warning' : 'info',
      summary:
        result === 'failed'
          ? 'File operation failed'
          : `File operation ${kind.replace('file.', '')}`,
      detail,
    });
  } catch (err) {
    console.warn('[machine-events] file hook failed:', err instanceof Error ? err.message : err);
  }
}

const app = express();
// 默认只信任本机反代；部署在 Caddy/Nginx 后面时用 SINAN_TRUST_PROXY 显式放行
const trustProxyEnv = (process.env.SINAN_TRUST_PROXY || '').trim();
app.set(
  'trust proxy',
  !trustProxyEnv
    ? 'loopback'
    : /^\d+$/.test(trustProxyEnv)
      ? Number(trustProxyEnv)
      : trustProxyEnv === 'true'
        ? true
        : trustProxyEnv,
);
// 公开 JSON 端点不需要 32MB body；在解析前挡住超大请求
app.use((req, res, next) => {
  const publicJson = req.path === '/api/auth/auto';
  const length = Number(req.headers['content-length'] || 0);
  if (publicJson && Number.isFinite(length) && length > 16 * 1024) {
    res.status(413).json({ error: 'Payload too large' });
    return;
  }
  next();
});

// 长消息 + base64 附件都可能很大；真正的文件走 /api/chat/attachments 流式上传
app.use(express.json({ limit: '32mb' }));

// 安全响应头（本地自用也加上，公网暴露前少踩一个坑）
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// 打包后的 App（Capacitor / Tauri）来自 capacitor:// / https://localhost 等源，
// 跨源访问 hub 必须放行这些固定源；Web 版同源不需要。
const APP_ORIGIN_RE = [
  /^capacitor:\/\/localhost$/,
  /^https?:\/\/localhost(:\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
  /^https?:\/\/tauri\.localhost(:\d+)?$/,
  /^tauri:\/\/localhost$/,
];

app.use((req, res, next) => {
  const origin = req.headers.origin || '';
  // DNS rebinding：浏览器同源请求的 Host 必须是 IP/localhost/Tailscale/.local 或显式白名单。
  // 非浏览器 CLI（无 Origin）不受影响；打包 App 的 capacitor:// 源也不受影响。
  if (origin && !origin.startsWith('capacitor://') && !origin.startsWith('tauri://')) {
    try {
      const originHost = new URL(origin).hostname.toLowerCase();
      const requestHost = String(req.headers.host || '');
      if (originHost === new URL(`http://${requestHost}`).hostname.toLowerCase() && !trustedHost(requestHost)) {
        res.status(403).json({ error: 'Untrusted Host' });
        return;
      }
    } catch {
      // malformed Origin/Host: let normal auth/CORS handle it
    }
  }
  // 只放行固定 App 源；同源 Web 不需要 CORS。不能反射任意 Host，否则 DNS rebinding 可绕过
  if (origin && APP_ORIGIN_RE.some((re) => re.test(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-sinan-platform');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

const clientSockets = new Set<WebSocket>();

function broadcast(evt: { type: string; payload: unknown }) {
  const msg = JSON.stringify(evt);
  for (const ws of clientSockets) {
    if (ws.readyState === ws.OPEN) {
      ws.send(msg);
    }
  }
}

function getRequestOrigin(req: Request): string {
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
    .split(',')[0]
    .trim();
  const safeHost = /^[a-zA-Z0-9.-]+(:\d+)?$/.test(hostHeader) ? hostHeader : 'localhost:3000';
  const safeProto = protoHeader === 'https' ? 'https' : 'http';
  const requestOrigin = `${safeProto}://${safeHost}`;
  const host = hostHeader.split(':')[0].toLowerCase();
  if (host && host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') {
    return requestOrigin;
  }
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return envUrl.replace(/\/$/, '');
  }
  return requestOrigin;
}

/* ---------------- Desktop Agent link ---------------- */
// 桌面版显式传入 userData/agent；服务器版默认落在数据目录，安装包自带同一套 agent。
// 显式设成空字符串可禁用内置 Agent；不设置则用默认目录。
const DESKTOP_AGENT_DIR = (
  process.env.SINAN_DESKTOP_AGENT_DIR !== undefined
    ? process.env.SINAN_DESKTOP_AGENT_DIR
    : path.resolve(process.env.SINAN_DATA_DIR || path.join(process.cwd(), 'data'), 'agent')
).trim();
const DESKTOP_AGENT_FILE = DESKTOP_AGENT_DIR ? path.join(DESKTOP_AGENT_DIR, 'agent.mjs') : '';
// 被控端身份与 hub 连接配置与生成的 agent.mjs 共用同一目录。
const AGENT_CONFIG_DIR = (
  process.env.SINAN_AGENT_CONFIG_DIR || path.join(os.homedir(), '.sinan-agent')
).trim();

interface DesktopAgentState {
  hub: string;
  pid: number;
  at: number;
}

function agentPidAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function desktopAgentState(): DesktopAgentState | null {
  return getKv<DesktopAgentState>('desktopAgent');
}

function desktopAgentStatus() {
  const state = desktopAgentState();
  return {
    available: Boolean(DESKTOP_AGENT_DIR),
    connected: Boolean(state?.hub && agentPidAlive(Number(state.pid))),
    hub: state?.hub || '',
    pid: state?.pid || 0,
  };
}

function normalizeAgentHub(raw: string): string | null {
  try {
    const u = new URL(String(raw || '').trim());
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return null;
    const proto = u.protocol === 'https:' || u.protocol === 'wss:' ? 'wss' : 'ws';
    return `${proto}://${u.host}/ws/agent`;
  } catch {
    return null;
  }
}

function stopDesktopAgent(): void {
  const state = desktopAgentState();
  if (!state) return;
  if (agentPidAlive(Number(state.pid))) {
    try {
      process.kill(Number(state.pid));
    } catch {
      // ignore
    }
  }
  setKv('desktopAgent', null);
}

function startDesktopAgent(hub: string, code?: string): { hub: string; pid: number } {
  if (!DESKTOP_AGENT_DIR || !DESKTOP_AGENT_FILE) throw new Error('Desktop agent is unavailable');
  const wsUrl = normalizeAgentHub(hub);
  if (!wsUrl) throw new Error('Hub address is invalid');
  const cleanCode = String(code || '').trim().toUpperCase();
  if (cleanCode && !/^[A-Z0-9-]{4,32}$/.test(cleanCode)) throw new Error('Pairing code is invalid');
  fs.mkdirSync(DESKTOP_AGENT_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(DESKTOP_AGENT_FILE, buildAgentMjsScript(), { mode: 0o600 });
  stopDesktopAgent();
  const args = [DESKTOP_AGENT_FILE, '--hub', wsUrl];
  if (cleanCode) args.push('--code', cleanCode);
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
  child.unref();
  const state = { hub: wsUrl, pid: child.pid || 0, at: Date.now() };
  setKv('desktopAgent', state);
  return { hub: state.hub, pid: state.pid };
}

function lanAddressRank(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n))) return -1;
  const [a, b] = parts;
  if (a === 169 && b === 254) return -1; // link-local, 手机连不上
  if (a === 127) return -1;
  if (a === 100 && b >= 64 && b <= 127) return 0; // Tailscale 优先：手机外出也能连
  if (a === 192 && b === 168) return 1;
  if (a === 10) return 2;
  if (a === 172 && b >= 16 && b <= 31) return 3;
  return 5;
}

function lanAddresses(): string[] {
  const seen = new Set<string>();
  const list: Array<{ ip: string; rank: number }> = [];
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const info of infos || []) {
      if (!info || info.family !== 'IPv4' || info.internal) continue;
      const rank = lanAddressRank(info.address);
      if (rank < 0 || seen.has(info.address)) continue;
      seen.add(info.address);
      list.push({ ip: info.address, rank });
    }
  }
  return list.sort((a, b) => a.rank - b.rank).map((x) => x.ip);
}

/** 配对命令给别的电脑用；请求来自 localhost 时换成局域网/Tailscale 地址。 */
function getAdvertisedOrigin(req: Request): string {
  const origin = getRequestOrigin(req);
  try {
    const host = new URL(origin).hostname;
    if (host && host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== '[::1]') return origin;
  } catch {
    // fall through
  }
  const best = lanAddresses()[0];
  return best ? `http://${best}:${listeningPort}` : origin;
}

function timingSafeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/** 给 AI/脚本用的长期令牌：hub 启动时设置 SINAN_API_TOKEN，请求带 Bearer 即可。 */
function matchesApiToken(token: string): boolean {
  const expected = (process.env.SINAN_API_TOKEN || '').trim();
  if (!expected || !token) return false;
  return timingSafeEqual(token, expected);
}

function apiTokenConfigured(): boolean {
  return Boolean((process.env.SINAN_API_TOKEN || '').trim());
}

/** 免密登录只用于明确开启的本地开发环境；配置长期令牌后一律关闭。 */
function autoAuthAllowed(): boolean {
  return !apiTokenConfigured() && (process.env.SINAN_ALLOW_AUTO_AUTH || '').trim() === '1';
}

const clientAccess = new ClientAccessStore(getDataDir());

/** API token、后台会话和已批准的设备密钥都算已登录。 */
function verifyClientToken(token: string, ip = ''): boolean {
  if (!token) return false;
  if (matchesApiToken(token) || verifySessionToken(token)) return true;
  const hit = clientAccess.verify(token);
  if (!hit) return false;
  clientAccess.touch(hit.id, ip);
  return true;
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (verifyClientToken(token, req.ip || req.socket.remoteAddress || '')) {
    next();
    return;
  }
  res.status(401).json({ error: 'Unauthorized' });
}

/* ---------------- Public Auth & Agent Installer Endpoints ---------------- */
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/auth/status', (req, res) => {
  res.json({
    configured: apiTokenConfigured(),
    envManaged: false,
    autoAuth: autoAuthAllowed() && isTrustedAutoAuthRequest(req),
  });
});

app.post('/api/auth/auto', (req, res) => {
  if (!autoAuthAllowed() || !isTrustedAutoAuthRequest(req)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ token: signSessionToken('admin'), testMode: true });
});

app.get('/api/agent/agent.mjs', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.send(buildAgentMjsScript());
});

app.get('/api/agent/install.sh', (req, res) => {
  const rawCode = typeof req.query.code === 'string' ? req.query.code.trim().toUpperCase() : '';
  const safeCode = /^[A-Z0-9-]{4,32}$/.test(rawCode) ? rawCode : 'SN-INVALID';
  res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
  res.send(buildInstallSh(getRequestOrigin(req), safeCode));
});

app.get('/api/agent/install.ps1', (req, res) => {
  const rawCode = typeof req.query.code === 'string' ? req.query.code.trim().toUpperCase() : '';
  const safeCode = /^[A-Z0-9-]{4,32}$/.test(rawCode) ? rawCode : 'SN-INVALID';
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(buildInstallPs1(getRequestOrigin(req), safeCode));
});

/* ---------------- Device client pairing (public) ---------------- */
const pairAttempts = new Map<string, { count: number; reset: number }>();
function pairRateLimited(ip: string): boolean {
  const now = Date.now();
  const current = pairAttempts.get(ip);
  if (!current || current.reset < now) {
    pairAttempts.set(ip, { count: 1, reset: now + 10 * 60_000 });
    return false;
  }
  current.count += 1;
  return current.count > 20;
}

// 设备自己生成密钥，只把 hash 和验证码发过来；hub 端永远不保存明文密钥。
app.post('/api/client-pair/request', (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || '';
  if (pairRateLimited(ip)) {
    res.status(429).json({ error: '请求过多，请稍后再试' });
    return;
  }
  try {
    const request = clientAccess.createRequest({
      deviceId: String(req.body?.deviceId || ''),
      name: req.body?.name,
      secret: String(req.body?.secret || ''),
      code: String(req.body?.code || ''),
      ip,
    });
    res.status(201).json({ request });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '请求失败' });
  }
});

app.get('/api/client-pair/status/:id', (req, res) => {
  res.json({ status: clientAccess.status(String(req.params.id || '')) });
});

/* ---------------- Protected Console API ---------------- */
app.get('/api/client-pair/pending', requireAuth, (_req, res) => {
  res.json({ requests: clientAccess.listPending() });
});

app.post('/api/client-pair/approve', requireAuth, (req, res) => {
  const client = clientAccess.approve(String(req.body?.requestId || ''));
  if (!client) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ client });
});

app.post('/api/client-pair/reject', requireAuth, (req, res) => {
  if (!clientAccess.reject(String(req.body?.requestId || ''))) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/client-pair/clients', requireAuth, (_req, res) => {
  res.json({ clients: clientAccess.listClients() });
});

app.delete('/api/client-pair/clients/:id', requireAuth, (req, res) => {
  if (!clientAccess.revoke(String(req.params.id || ''))) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ ok: true });
});

// 手机上要填的地址：这台电脑的局域网 IP + 当前端口（Tailscale 的地址也在这张网卡列表里）
let listeningPort = Number(process.env.PORT) || 3000;
app.post('/api/system/port', requireAuth, (req, res) => {
  const port = Number(req.body?.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    res.status(400).json({ error: '端口需在 1024-65535 之间' });
    return;
  }
  if (typeof process.send !== 'function') {
    res.status(400).json({ error: '服务版请在 systemd 里改 PORT 后重启' });
    return;
  }
  process.send({ type: 'sinan:set-port', port });
  res.json({ ok: true, port });
});

app.get('/api/system/addresses', requireAuth, (_req, res) => {
  const entries = lanAddresses().map((ip) => {
    const [a, b] = ip.split('.').map(Number);
    const kind =
      a === 100 && b >= 64 && b <= 127
        ? 'tailscale'
        : a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
          ? 'lan'
          : 'public';
    return { url: `http://${ip}:${listeningPort}`, kind };
  });
  res.json({ port: listeningPort, urls: entries.map((e) => e.url), entries });
});

// 一键自检：给人、给 agent、给 CI 看的健康检查。不需要登录，只返回布尔和计数。
const SINAN_VERSION = process.env.SINAN_VERSION || process.env.SINAN_BUILD_VERSION || (() => {
  try {
    return String(JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0.0.0');
  } catch {
    return '0.0.0';
  }
})();
app.post('/api/system/auto-import', requireAuth, async (req, res) => {
  try {
    const report = await autoImportDiscoveredHosts({ includeLan: Boolean(req.body?.lan) });
    broadcast({ type: 'devices:updated', payload: listDevices() });
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'auto import failed' });
  }
});

app.get('/api/system/tailscale', requireAuth, async (_req, res) => {
  try {
    res.json(await tailscaleStatus());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'tailscale check failed' });
  }
});

app.get('/api/system/discover-hosts', requireAuth, async (req, res) => {
  const sweep = req.query.lan === '1' || req.query.lan === 'true';
  try {
    res.json(await discoverNetwork({ sweep }));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'discovery failed' });
  }
});

let updateCache: { at: number; data: Record<string, unknown> } | null = null;

app.get('/api/backup/export', requireAuth, (req, res) => {
  const secrets = req.query.secrets === '1' || req.query.secrets === 'true';
  const bundle = exportBackup(secrets);
  const mcpServers = listMcpServers().map((s) =>
    secrets ? s : { ...s, env: {}, headers: {} },
  );
  res.json({ ...bundle, mcpServers });
});

app.post('/api/backup/import', requireAuth, (req, res) => {
  try {
    const summary = importBackup(req.body);
    const servers = Array.isArray(req.body?.mcpServers) ? req.body.mcpServers : [];
    let mcp = 0;
    for (const s of servers) {
      if (!s?.id) continue;
      upsertMcpServer(s);
      mcp += 1;
    }
    broadcast({ type: 'devices:updated', payload: listDevices() });
    res.json({ ok: true, ...summary, mcp });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'import failed' });
  }
});

app.get('/api/system/update-check', requireAuth, async (_req, res) => {
  if (updateCache && Date.now() - updateCache.at < 10 * 60 * 1000) {
    res.json(updateCache.data);
    return;
  }
  const repo = process.env.SINAN_UPDATE_REPO || 'Zliqingyu/sinan-pub';
  const fallback = { current: SINAN_VERSION, latest: null, url: `https://github.com/${repo}/releases`, error: '' };
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 6000);
    const resp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { 'User-Agent': 'sinan-hub', Accept: 'application/vnd.github+json' },
      signal: ac.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      const data = { ...fallback, error: resp.status === 404 ? '' : `HTTP ${resp.status}` };
      updateCache = { at: Date.now(), data };
      res.json(data);
      return;
    }
    const json = (await resp.json()) as { tag_name?: string; html_url?: string };
    const data = {
      current: SINAN_VERSION,
      latest: String(json.tag_name || '').replace(/^v/, '') || null,
      url: json.html_url || fallback.url,
      error: '',
    };
    updateCache = { at: Date.now(), data };
    res.json(data);
  } catch (err) {
    const data = { ...fallback, error: err instanceof Error ? err.message : 'check failed' };
    res.json(data);
  }
});

app.get('/api/system/ssh-config', requireAuth, (_req, res) => {
  res.json(discoverSshConfig());
});

app.get('/api/system/doctor', (_req, res) => {
  type Check = { id: string; ok: boolean; detail: string; hint?: string };
  const checks: Check[] = [];

  checks.push({ id: 'hub', ok: true, detail: `hub 在跑（端口 ${listeningPort}）` });

  let dbOk = true;
  try {
    listDevices();
  } catch {
    dbOk = false;
  }
  checks.push({
    id: 'database',
    ok: dbOk,
    detail: dbOk ? 'SQLite 可读写' : 'SQLite 打不开',
    hint: dbOk ? undefined : '检查 data/ 目录权限和磁盘空间',
  });

  const providers = listProvidersMasked();
  const ready = providers.filter((p) => p.enabled && p.hasKey);
  checks.push({
    id: 'providers',
    ok: ready.length > 0,
    detail: ready.length ? `${ready.length} 个供应商可用` : '没有可用的模型 API',
    hint: ready.length ? undefined : '设置 → API 与模型 里加一个 key',
  });

  const devices = listDevices();
  const online = devices.filter((d) => isAgentConnected(d.id)).length;
  checks.push({
    id: 'agents',
    ok: online > 0,
    detail: online ? `${online}/${devices.length} 台电脑在线` : '还没有电脑连上来',
    hint: online ? undefined : '用配对码在那台电脑上跑一次安装命令',
  });

  let memoryOk = true;
  try {
    fs.mkdirSync(agentHome(), { recursive: true });
    fs.accessSync(agentHome(), fs.constants.W_OK);
  } catch {
    memoryOk = false;
  }
  checks.push({
    id: 'memory',
    ok: memoryOk,
    detail: memoryOk ? '记忆目录可写' : '记忆目录不可写',
    hint: memoryOk ? undefined : agentHome(),
  });

  res.json({ ok: checks.every((c) => c.ok), version: SINAN_VERSION, checks });
});

app.get('/api/bootstrap', requireAuth, (req, res) => {
  res.json({ ...getBootstrapState(getAdvertisedOrigin(req)), version: SINAN_VERSION });
});

app.put('/api/prefs', requireAuth, (req, res) => {
  const cur = getKv<AppPrefs>('prefs') || {
    theme: 'dark',
    font: 'm',
    density: 'cozy',
    memFilters: true,
    lang: 'zh',
  };
  const next = { ...cur, ...(req.body as Partial<AppPrefs>) };
  setKv('prefs', next);
  res.json(next);
});

app.put('/api/chat-tab', requireAuth, (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  setKv('chatTabEnabled', enabled);
  res.json({ enabled });
});

// B 侧本地设置页：只设置/清除口令，返回值只有状态，salt/hash 不下发到浏览器。
app.get('/api/pairing/password', requireAuth, (_req, res) => {
  res.json({ configured: Boolean(readPairingPassword(AGENT_CONFIG_DIR)) });
});

app.post('/api/pairing/password', requireAuth, (req, res) => {
  const password = String(req.body?.password ?? '');
  try {
    setPairingPassword(AGENT_CONFIG_DIR, password);
    res.json({ configured: Boolean(readPairingPassword(AGENT_CONFIG_DIR)) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not set pairing password' });
  }
});

// A 侧口令配对：pending 列表只暴露展示字段；审批使用 B 上报的 salt/hash 做恒定时间比对。
app.get('/api/pairing/v2/pending', requireAuth, (_req, res) => {
  res.json({ pending: listPendingPairRequests() });
});

app.post('/api/pairing/v2/approve', requireAuth, (req, res) => {
  const id = String(req.body?.id || '').trim();
  const password = String(req.body?.password || '');
  if (!id || !password) {
    res.status(400).json({ error: 'Missing pairing request id or password' });
    return;
  }
  try {
    const result = approvePendingPairRequest(id, password);
    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof PairRequestError) {
      res.status(err.status).json({
        error: err.message,
        code: err.code,
        ...(err.attemptsLeft > 0 ? { attemptsLeft: err.attemptsLeft } : {}),
      });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not approve pairing' });
  }
});

const PAIR_HUB_PREFIX = 'sinan-hub://v1?';
const PAIR_TTL_MS = 10 * 60_000;

function canonicalV2(payload: Record<string, unknown>): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(payload).sort(([a], [b]) => a.localeCompare(b))),
  );
}

// B 侧本地 hub：浏览器不能碰 node:crypto，配对串必须在这里签名。
app.post('/api/pairing/v2/create', requireAuth, (req, res) => {
  try {
    const identity = loadOrCreateIdentity(AGENT_CONFIG_DIR);
    const host = String(req.body?.host || getAdvertisedOrigin(req)).trim().replace(/\/$/, '');
    const shortCode = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = Date.now() + PAIR_TTL_MS;
    const pairing = buildControlledPairingString(
      host,
      identity.publicKey,
      shortCode,
      expiresAt,
      identity,
    );
    res.json({
      pairing,
      host,
      publicKey: identity.publicKey,
      fingerprint: identity.fingerprint,
      shortCode,
      expiresAt,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not create pairing string' });
  }
});

// A 侧：验签 + 短码带外核对 + 过期检查全部硬失败，通过后签发一次性邀请令牌。
app.post('/api/pairing/v2/accept', requireAuth, (req, res) => {
  let pairing;
  try {
    pairing = parseControlledPairingString(String(req.body?.pairing || ''));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid pairing string' });
    return;
  }
  const shownCode = String(req.body?.shortCode || '').trim();
  if (!/^\d{6}$/.test(shownCode) || shownCode !== pairing.shortCode) {
    res.status(400).json({ error: '短码不匹配，配对被拒绝' });
    return;
  }
  const verdict = verifyControlledPairing(pairing, Date.now());
  if (verdict !== 'ok') {
    res.status(400).json({ error: verdict === 'expired' ? '配对串已过期' : '配对串签名无效' });
    return;
  }
  const hub = getAdvertisedOrigin(req).replace(/\/$/, '');
  const code = issuePairingCode(hub, { ttlMinutes: 10, reusable: false, replace: false });
  const key = getOrCreateHubSigningKey(
    path.resolve(process.env.SINAN_DATA_DIR || path.join(process.cwd(), 'data')),
  );
  try {
    const bFingerprint = crypto
      .createHash('sha256')
      .update(Buffer.from(pairing.publicKey, 'base64'))
      .digest('hex');
    getDbHandle()
      .prepare("UPDATE pairing_codes SET issuer = 'v2', pubkey_fingerprint = ? WHERE code = ?")
      .run(bFingerprint, code.code);
  } catch (err) {
    console.warn('[pairing-v2] could not store pairing metadata:', err instanceof Error ? err.message : err);
  }
  const expiresAt = Date.now() + PAIR_TTL_MS;
  res.json({
    invite: buildHubInvite(hub, code.code, key, expiresAt),
    hubFingerprint: key.fingerprint,
    hub,
    expiresAt,
  });
});

// B 侧：用户核对 A 的公钥指纹后，才把邀请串里的 hub 地址与一次性令牌写入 agent 配置。
app.post('/api/pairing/v2/invite', requireAuth, (req, res) => {
  const raw = String(req.body?.invite || '').trim();
  if (!raw.startsWith(PAIR_HUB_PREFIX)) {
    res.status(400).json({ error: '无效的 hub 邀请串' });
    return;
  }
  const params = new URLSearchParams(raw.slice(PAIR_HUB_PREFIX.length));
  const hubUrl = params.get('hub') || '';
  const publicKey = params.get('pub') || '';
  const fingerprint = params.get('fp') || '';
  const token = params.get('token') || '';
  const exp = params.get('exp') || '';
  const signature = params.get('sig') || '';
  if (
    !hubUrl ||
    !publicKey ||
    !/^[0-9a-f]{64}$/.test(fingerprint) ||
    !/^[A-Z0-9-]{4,32}$/.test(token) ||
    !/^\d+$/.test(exp) ||
    !signature
  ) {
    res.status(400).json({ error: 'hub 邀请串字段不完整' });
    return;
  }
  const shownFingerprint = String(req.body?.fingerprint || '').trim();
  if (shownFingerprint !== fingerprint) {
    res.status(400).json({ error: 'Hub 指纹不匹配，未保存邀请串' });
    return;
  }
  const expiresAt = Number(exp);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
    res.status(400).json({ error: 'hub 邀请串已过期' });
    return;
  }
  try {
    const der = Buffer.from(publicKey, 'base64');
    const computed = crypto.createHash('sha256').update(der).digest('hex');
    if (computed !== fingerprint) {
      res.status(400).json({ error: 'Hub 公钥指纹不匹配' });
      return;
    }
    const pub = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    const payload = canonicalV2({ hubUrl, token, publicKey, fingerprint, expiresAt });
    if (!crypto.verify(null, Buffer.from(payload), pub, Buffer.from(signature, 'base64'))) {
      res.status(400).json({ error: 'hub 邀请串签名无效' });
      return;
    }
    const wsHub = normalizeAgentHub(hubUrl);
    if (!wsHub) {
      res.status(400).json({ error: 'Hub address is invalid' });
      return;
    }
    fs.mkdirSync(AGENT_CONFIG_DIR, { recursive: true, mode: 0o700 });
    const cfgFile = path.join(AGENT_CONFIG_DIR, 'config.json');
    let cfg: { hubs: Array<Record<string, unknown>> } = { hubs: [] };
    try {
      const saved = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) as { hubs?: Array<Record<string, unknown>> };
      if (saved && Array.isArray(saved.hubs)) cfg = { hubs: saved.hubs };
    } catch {}
    cfg.hubs = cfg.hubs.filter((h) => h.hub !== wsHub);
    cfg.hubs.push({ hub: wsHub, deviceId: '', deviceToken: '', pairCode: token });
    fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    res.json({ ok: true, hub: wsHub, hubFingerprint: fingerprint });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid invite' });
  }
});

app.post('/api/pairing/refresh', requireAuth, (req, res) => {
  const ttlDays = Number(req.body?.ttlDays) || undefined;
  const ttlMinutes = req.body?.ttlMinutes !== undefined ? Number(req.body.ttlMinutes) : undefined;
  const reusable = req.body?.reusable !== false;
  const permanent = req.body?.permanent === true;
  const next = issuePairingCode(getAdvertisedOrigin(req), { ttlDays, ttlMinutes, reusable, permanent });
  res.json(next);
});

app.get('/api/desktop/agent', requireAuth, (_req, res) => {
  res.json(desktopAgentStatus());
});

app.post('/api/desktop/agent', requireAuth, (req, res) => {
  if (!DESKTOP_AGENT_DIR) {
    res.status(404).json({ error: 'Desktop agent unavailable' });
    return;
  }
  try {
    const hub = String(req.body?.hub || '').trim();
    const code = String(req.body?.code || '').trim();
    if (!hub) {
      res.status(400).json({ error: 'Missing hub address' });
      return;
    }
    const started = startDesktopAgent(hub, code);
    res.json({ ok: true, ...desktopAgentStatus(), ...started });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Connect failed' });
  }
});

app.delete('/api/desktop/agent', requireAuth, (_req, res) => {
  stopDesktopAgent();
  res.json(desktopAgentStatus());
});

/* ---------------- Devices & Real Probes ---------------- */
app.post('/api/devices', requireAuth, (req, res) => {
  const body = req.body as Device;
  if (!body || !body.id || !body.name) {
    res.status(400).json({ error: 'Missing device id/name' });
    return;
  }
  const saved = upsertDevice(body, {
    password: body.password,
    isReal: body.isReal ?? true,
  });
  try {
    backfillUnboundDevices(getDbHandle());
  } catch (err) {
    console.warn('[machine-events] device link backfill failed:', err instanceof Error ? err.message : err);
  }
  const updated = getDevicePublic(saved.id) || saved;
  recordMachineEvent(getDbHandle(), {
    deviceId: saved.id,
    actorType: 'user',
    actorId: 'owner',
    source: 'server',
    kind: 'identity.connection_linked',
    summary: 'Device connection added',
    detail: { linkSource: 'manual', hostname: saved.remoteHostname || saved.name },
    dedupeKey: `link:${saved.id}:manual`,
  });
  res.json(updated);
});

app.put('/api/devices/:id', requireAuth, (req, res) => {
  const existing = getDevicePublic(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }
  const patch = req.body as Partial<Device>;
  const merged = { ...existing, ...patch, id: existing.id };
  const saved = upsertDevice(merged, { password: patch.password });
  res.json(saved);
});

app.delete('/api/devices/:id', requireAuth, (req, res) => {
  recordMachineEvent(getDbHandle(), {
    deviceId: req.params.id,
    actorType: 'user',
    actorId: 'owner',
    source: 'user',
    kind: 'identity.revoked',
    summary: 'Device removed',
    detail: { reason: 'removed' },
    dedupeKey: `revoked:${req.params.id}:removed:${Date.now()}`,
  });
  if (req.params.id.startsWith('auto-')) dismissAutoDevice(req.params.id);
  closeRemoteTunnel(req.params.id);
  stopStdioAgent(req.params.id);
  disconnectAgent(req.params.id);
  deleteDevice(req.params.id);
  res.json({ ok: true });
});

app.post('/api/devices/:id/machine', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  const device = getDevicePublic(req.params.id);
  if (!device) {
    res.status(404).json({ error: 'device_not_found' });
    return;
  }
  const machineId = String(req.body?.machineId || '').trim();
  if (!machineId || !machineExists(getDbHandle(), machineId)) {
    res.status(400).json({ error: 'machine_not_found' });
    return;
  }
  if (device.machineId && machineExists(getDbHandle(), device.machineId)) {
    res.status(409).json({ error: 'device_already_bound' });
    return;
  }
  getDbHandle()
    .prepare('UPDATE devices SET machine_id = ? WHERE id = ?')
    .run(machineId, device.id);
  const updated = getDevicePublic(device.id);
  recordMachineEvent(getDbHandle(), {
    deviceId: device.id,
    actorType: 'user',
    actorId: 'owner',
    source: 'user',
    kind: 'identity.connection_linked',
    summary: 'Device manually bound to machine',
    detail: { linkSource: 'manual', machineId },
    dedupeKey: `link:${device.id}:manual:${machineId}`,
  });
  if (updated) broadcast({ type: 'device:updated', payload: updated });
  res.json({ ok: true, device: updated });
});

app.post('/api/devices/:id/revoke', requireAuth, (req, res) => {
  const existing = getDevicePublic(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }
  disconnectAgent(req.params.id);
  const updated = upsertDevice(
    {
      ...existing,
      status: 'offline',
      agentConnected: false,
      channel: '离线',
      latency: null,
      lastActive: '刚刚',
      diag: '离线 · 令牌已吊销',
      sec: { ...existing.sec, revoked: true },
    },
    { agentTokenHash: '' },
  );
  recordMachineEvent(getDbHandle(), {
    deviceId: updated.id,
    actorType: 'user',
    actorId: 'owner',
    source: 'user',
    kind: 'identity.revoked',
    summary: 'Device token revoked',
    detail: { reason: 'revoked' },
    dedupeKey: `revoked:${updated.id}:revoked:${Date.now()}`,
  });
  broadcast({ type: 'device:updated', payload: updated });
  res.json(updated);
});

// 按需解锁：前端在用户真正操作设备前查状态，未解锁才弹口令框。
app.get('/api/devices/:id/unlock-status', requireAuth, (req, res) => {
  if (!getDevicePublic(req.params.id)) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }
  res.json(getUnlockStatus(req.params.id));
});

app.post('/api/devices/:id/unlock', requireAuth, async (req, res) => {
  if (!getDevicePublic(req.params.id)) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) {
    res.status(400).json({ error: 'Missing pairing password' });
    return;
  }
  try {
    const result = await unlockDevice(req.params.id, password, Boolean(req.body?.remember));
    if (!result.ok) {
      const status = result.attemptsLeft === 0
        ? 429
        : result.attemptsLeft === undefined
          ? 502
          : 403;
      res.status(status).json(result);
      return;
    }
    res.json(result);
  } catch {
    // SSH 错误对象可能带命令上下文；不回显，避免泄露远端信息。
    res.status(502).json({ error: 'Cannot reach device to verify its pairing password' });
  }
});

app.post('/api/devices/:id/run', requireAuth, async (req, res) => {
  const deviceId = req.params.id;
  const command = typeof req.body?.command === 'string' ? req.body.command : '';
  const cwd = typeof req.body?.cwd === 'string' ? req.body.cwd : undefined;
  const timeoutMs = Math.min(Math.max(Number(req.body?.timeoutMs) || 30000, 1000), 300000);
  if (!command.trim()) {
    res.status(400).json({ error: 'Missing command' });
    return;
  }
  const device = getDevicePublic(deviceId);
  if (!device) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }
  try {
    const result = isAgentConnected(deviceId)
      ? await requestAgentExec(deviceId, command, cwd, timeoutMs)
      : await sshExecCommand(deviceId, command, cwd, timeoutMs);
    broadcast({
      type: 'audits:updated',
      payload: appendAudit({
        t: '刚刚',
        dev: device.name,
        act: `远程执行：${command.slice(0, 80)}`,
        res: result.exitCode ? 'warn' : 'ok',
      }),
    });
    res.json({ device: device.name, ...result });
  } catch (err) {
    broadcast({
      type: 'audits:updated',
      payload: appendAudit({
        t: '刚刚',
        dev: device.name,
        act: `远程执行失败：${command.slice(0, 80)}`,
        res: 'err',
      }),
    });
    res.status(502).json({ error: err instanceof Error ? err.message : 'Run failed' });
  }
});

app.get('/api/devices/:id/agent-sessions', requireAuth, async (req, res) => {
  const agent = typeof req.query.agent === 'string' ? req.query.agent : 'claude';
  if (!['claude', 'pi', 'codex', 'gemini', 'grok', 'kimi', 'copilot', 'dsh', 'opencode', 'omp', 'agy', 'mcode', 'hermes', 'all'].includes(agent)) {
    res.status(400).json({ error: 'Unknown agent' });
    return;
  }
  try {
    res.json({ sessions: await requestAgentSessions(req.params.id, agent) });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'List failed' });
  }
});

app.get('/api/devices/:id/agent-session', requireAuth, async (req, res) => {
  const agent = typeof req.query.agent === 'string' ? req.query.agent : '';
  const file = typeof req.query.path === 'string' ? req.query.path : '';
  if (!agent || !file) {
    res.status(400).json({ error: 'Missing agent or path' });
    return;
  }
  try {
    res.json(await requestAgentSession(req.params.id, agent, file));
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Read failed' });
  }
});

app.post('/api/devices/:id/join-agent', requireAuth, async (req, res) => {
  try {
    const result = await installAgentOverSsh(req.params.id, listeningPort, getRequestOrigin(req));
    if (result.already) {
      res.json(result);
      return;
    }
    if (result.mode === 'stdio') {
      closeRemoteTunnel(req.params.id);
      await startStdioAgent(req.params.id, broadcast);
    } else {
      stopStdioAgent(req.params.id);
    }
    const updated = getDevicePublic(req.params.id);
    if (updated) broadcast({ type: 'device:updated', payload: updated });
    appendAudit({ t: '刚刚', dev: updated?.name || req.params.id, act: 'SSH 接入远程智能体', res: 'ok' });
    res.json(result);
  } catch (err) {
    closeRemoteTunnel(req.params.id);
    res.status(502).json({ error: err instanceof Error ? err.message : '接入失败' });
  }
});

app.post('/api/devices/:id/scan-agents', requireAuth, async (req, res) => {
  try {
    const agents = await scanAgentsForDevice(req.params.id);
    try {
      await collectSshFingerprint(req.params.id);
    } catch {
      // 指纹采集失败不影响扫描结果
    }
    const updated = getDevicePublic(req.params.id);
    if (updated) broadcast({ type: 'device:updated', payload: updated });
    res.json({ agents });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Scan failed' });
  }
});

app.post('/api/devices/:id/install-cli', requireAuth, async (req, res) => {
  const agentId = typeof req.body?.agent === 'string' ? req.body.agent : '';
  const command = installCommandFor(agentId);
  if (!command) {
    res.status(400).json({ error: 'No install command for this agent' });
    return;
  }
  const device = getDevicePublic(req.params.id);
  if (!device) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }
  if (device.agentConnected || !device.manual) {
    res.status(400).json({ error: 'Only SSH-connected hosts can be installed from here' });
    return;
  }
  try {
    const result = await sshExecCommand(req.params.id, `bash -lc ${JSON.stringify(command)}`, undefined, 300000);
    const agents = await scanAgentsForDevice(req.params.id);
    const updated = getDevicePublic(req.params.id);
    if (updated) broadcast({ type: 'device:updated', payload: updated });
    const audits = appendAudit({ t: '刚刚', dev: device.name, act: `安装 ${agentId}`, res: result.exitCode ? 'warn' : 'ok' });
    broadcast({ type: 'audits:updated', payload: audits });
    res.json({ ...result, agents });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Install failed' });
  }
});

app.post('/api/devices/:id/probe', requireAuth, async (req, res) => {
  const dev = getDevicePublic(req.params.id);
  if (!dev) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }

  if (isAgentConnected(dev.id)) {
    const updated = upsertDevice({
      ...dev,
      status: 'online',
      agentConnected: true,
      lastActive: '刚刚',
      diag: '正常 · WSS 实时在线',
    });
    res.json({ ok: true, latencyMs: dev.latency ?? 18, mode: 'wss', device: updated });
    return;
  }

  const port = Math.max(1, Math.min(65535, Number(dev.port) || 22));
  const probe = await probeTcpHost(dev.ip, port);
  const nowStr = new Date().toLocaleTimeString('en-GB', { hour12: false });
  const logs = appendConnLog({
    t: nowStr,
    line: probe.ok
      ? `probe  ${dev.ip}:${port} reachable (${probe.latencyMs}ms)`
      : `probe  ${dev.ip}:${port} unreachable (${probe.error})`,
  });
  broadcast({ type: 'connlogs:updated', payload: logs });

  if (probe.ok) {
    const updated = upsertDevice({
      ...dev,
      status: 'online',
      latency: probe.latencyMs,
      lastActive: '刚刚',
      diag: `正常 · TCP ${probe.latencyMs}ms`,
    });
    res.json({ ok: true, latencyMs: probe.latencyMs, mode: 'tcp', device: updated });
  } else {
    res.json({ ok: false, latencyMs: probe.latencyMs, error: probe.error, mode: 'tcp', device: dev });
  }
});

/* ---------------- Remote Files (WSS Agent FS or Real SFTP) ---------------- */
app.get('/api/devices/:id/files/list', requireAuth, async (req, res) => {
  const dev = getDevicePublic(req.params.id);
  if (!dev) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }
  const targetPath = typeof req.query.path === 'string' && req.query.path ? req.query.path : '.';

  try {
    if (isAgentConnected(dev.id)) {
      const data = await requestAgentFs<{ path: string; node: DirNode }>(dev.id, 'list', {
        path: targetPath === '.' ? dev.workdirs[0] || '.' : targetPath,
      });
      res.json({ mode: 'wss', ...data });
      return;
    }
    const data = await sftpListDir(dev.id, targetPath);
    res.json({ mode: 'sftp', ...data });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Remote filesystem unavailable',
    });
  }
});

app.get('/api/devices/:id/files/read', requireAuth, async (req, res) => {
  const filePath = typeof req.query.path === 'string' ? req.query.path : '';
  if (!filePath) {
    res.status(400).json({ error: 'Missing path' });
    return;
  }
  try {
    if (isAgentConnected(req.params.id)) {
      const data = await requestAgentFs<{ content: string; truncated: boolean }>(
        req.params.id,
        'read',
        { path: filePath },
      );
      res.json(data);
      return;
    }
    const data = await sftpReadTextFile(req.params.id, filePath);
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Read failed' });
  }
});

// 手机 App / WebView 里 blob 下载经常没反应：发一个 5 分钟有效的下载链接，交给系统浏览器下载
const downloadTokens = new Map<string, { deviceId: string; path: string; exp: number }>();

function pruneDownloadTokens() {
  const now = Date.now();
  for (const [k, v] of downloadTokens) {
    if (v.exp < now) downloadTokens.delete(k);
  }
}

app.post('/api/devices/:id/files/download-token', requireAuth, (req, res) => {
  const filePath = typeof req.body?.path === 'string' ? req.body.path : '';
  if (!filePath) {
    res.status(400).json({ error: 'Missing path' });
    return;
  }
  pruneDownloadTokens();
  const token = crypto.randomBytes(18).toString('hex');
  downloadTokens.set(token, { deviceId: req.params.id, path: filePath, exp: Date.now() + 5 * 60_000 });
  const url = `/api/devices/${encodeURIComponent(req.params.id)}/files/download?path=${encodeURIComponent(filePath)}&token=${token}`;
  res.json({ url });
});

function downloadTokenOk(req: Request): boolean {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!token) return false;
  pruneDownloadTokens();
  const entry = downloadTokens.get(token);
  return Boolean(entry && entry.deviceId === req.params.id && entry.path === req.query.path && entry.exp > Date.now());
}

app.get(
  '/api/devices/:id/files/download',
  (req, res, next) => {
    if (downloadTokenOk(req)) return next();
    return requireAuth(req, res, next);
  },
  async (req, res) => {
    const filePath = typeof req.query.path === 'string' ? req.query.path : '';
    if (!filePath) {
      res.status(400).json({ error: 'Missing path' });
      return;
    }
    let downloadSize: number | undefined;
    let downloadTransport = isAgentConnected(req.params.id) ? 'wss' : 'sftp';
    const downloadOutcome = createSingleOutcomeTracker((ok) => {
      recordFileEvent(
        req.params.id,
        'file.downloaded',
        { path: filePath, size: downloadSize, transport: downloadTransport },
        ok ? 'success' : 'failed',
      );
    });
    try {
      const filename = path.posix.basename(filePath.replace(/\\/g, '/')) || 'file.txt';
      const asciiName = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      );
      res.setHeader('Content-Type', 'application/octet-stream');
      res.once('finish', () => downloadOutcome.success());
      res.once('close', () => {
        if (!res.writableFinished) downloadOutcome.fail();
      });
      if (isAgentConnected(req.params.id)) {
        const data = await requestAgentFs<{
          content?: string;
          contentBase64?: string;
          size?: number;
          truncated?: boolean;
        }>(req.params.id, 'read', { path: filePath, encoding: 'base64' });
        if (typeof data.contentBase64 === 'string') {
          const buf = Buffer.from(data.contentBase64, 'base64');
          downloadSize = buf.length;
          res.setHeader('Content-Length', String(buf.length));
          if (data.truncated) res.setHeader('X-Truncated', '1');
          res.end(buf);
          return;
        }
        // 旧版 agent 不认识 encoding，只能退回文本
        downloadTransport = 'wss-text';
        res.send(data.content || '');
        return;
      }
      const size = await sftpStatSize(req.params.id, filePath);
      downloadSize = size;
      res.setHeader('Content-Length', String(size));
      await sftpDownloadStream(req.params.id, filePath, res);
    } catch (err) {
      downloadOutcome.fail();
      if (!res.headersSent) res.status(502).json({ error: err instanceof Error ? err.message : 'Download failed' });
      else res.end();
    }
  },
);

app.post('/api/devices/:id/files/mkdir', requireAuth, async (req, res) => {
  const dirPath = typeof req.body?.path === 'string' ? req.body.path : '';
  if (!dirPath) {
    res.status(400).json({ error: 'Missing path' });
    return;
  }
  try {
    if (isAgentConnected(req.params.id)) {
      await requestAgentFs(req.params.id, 'mkdir', { path: dirPath });
    } else {
      await sftpMkdir(req.params.id, dirPath);
    }
    recordFileEvent(req.params.id, 'file.mkdir', {
      path: dirPath,
      transport: isAgentConnected(req.params.id) ? 'wss' : 'sftp',
    });
    res.json({ ok: true });
  } catch (err) {
    recordFileEvent(req.params.id, 'file.mkdir', { path: dirPath, transport: 'unknown' }, 'failed');
    res.status(502).json({ error: err instanceof Error ? err.message : 'Mkdir failed' });
  }
});

app.post('/api/devices/:id/files/op', requireAuth, async (req, res) => {
  const op = String(req.body?.op || '');
  const target = typeof req.body?.path === 'string' ? req.body.path : '';
  const to = typeof req.body?.to === 'string' ? req.body.to : '';
  const mode = Number(req.body?.mode);
  if (!target || !['rename', 'remove', 'chmod'].includes(op)) {
    res.status(400).json({ error: 'Invalid file operation' });
    return;
  }
  if (op === 'rename' && !to) {
    res.status(400).json({ error: 'Missing target path' });
    return;
  }
  try {
    const fileOp = op as 'rename' | 'remove' | 'chmod';
    if (isAgentConnected(req.params.id)) {
      await requestAgentFs(req.params.id, fileOp, { path: target, to, mode });
    } else if (op === 'rename') {
      await sftpRename(req.params.id, target, to);
    } else if (op === 'remove') {
      await sftpRemove(req.params.id, target);
    } else {
      await sftpChmod(req.params.id, target, Number.isInteger(mode) ? mode : 0o644);
    }
    const transport = isAgentConnected(req.params.id) ? 'wss' : 'sftp';
    if (op === 'rename') {
      recordFileEvent(req.params.id, 'file.renamed', { from: target, to, transport });
    } else if (op === 'remove') {
      recordFileEvent(req.params.id, 'file.deleted', { path: target, transport });
    } else {
      recordFileEvent(req.params.id, 'file.chmod', { path: target, mode, transport });
    }
    res.json({ ok: true });
  } catch (err) {
    if (op === 'rename') {
      recordFileEvent(req.params.id, 'file.renamed', { from: target, to, transport: 'unknown' }, 'failed');
    } else {
      recordFileEvent(
        req.params.id,
        op === 'remove' ? 'file.deleted' : 'file.chmod',
        { path: target, transport: 'unknown' },
        'failed',
      );
    }
    res.status(502).json({ error: err instanceof Error ? err.message : 'File operation failed' });
  }
});

app.post('/api/devices/:id/files/upload-stream', requireAuth, async (req, res) => {
  const target = typeof req.query.path === 'string' ? req.query.path : '';
  if (!target) {
    res.status(400).json({ error: 'Missing path' });
    return;
  }
  if (isAgentConnected(req.params.id)) {
    res.status(501).json({ error: 'Stream upload is only available over SFTP' });
    return;
  }
  try {
    await sftpUploadStream(req.params.id, target, req);
    recordFileEvent(req.params.id, 'file.uploaded', { path: target, transport: 'sftp-stream' });
    res.json({ ok: true });
  } catch (err) {
    recordFileEvent(req.params.id, 'file.uploaded', { path: target, transport: 'sftp-stream' }, 'failed');
    if (!res.headersSent) res.status(502).json({ error: err instanceof Error ? err.message : 'Upload failed' });
  }
});

app.post('/api/devices/:id/files/upload', requireAuth, async (req, res) => {
  const filePath = typeof req.body?.path === 'string' ? req.body.path : '';
  const contentBase64 = typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : '';
  if (!filePath) {
    res.status(400).json({ error: 'Missing path' });
    return;
  }
  try {
    if (isAgentConnected(req.params.id)) {
      await requestAgentFs(req.params.id, 'write', { path: filePath, contentBase64 });
    } else {
      await sftpWriteFile(req.params.id, filePath, Buffer.from(contentBase64, 'base64'));
    }
    recordFileEvent(req.params.id, 'file.uploaded', {
      path: filePath,
      size: contentBase64 ? Math.floor((contentBase64.length * 3) / 4) : 0,
      transport: isAgentConnected(req.params.id) ? 'wss' : 'sftp',
    });
    res.json({ ok: true });
  } catch (err) {
    recordFileEvent(req.params.id, 'file.uploaded', { path: filePath, transport: 'unknown' }, 'failed');
    res.status(502).json({ error: err instanceof Error ? err.message : 'Upload failed' });
  }
});

/* ---------------- LLM Providers, Presets & Chat ---------------- */
app.post('/api/providers', requireAuth, (req, res) => {
  const body = req.body as ApiProviderConfig;
  if (!body || !body.id) {
    res.status(400).json({ error: 'Invalid provider' });
    return;
  }
  res.json(upsertProvider(body));
});

app.put('/api/providers/:id', requireAuth, (req, res) => {
  const patch = req.body as Partial<ApiProviderConfig>;
  res.json(upsertProvider({ ...patch, id: req.params.id }));
});

app.delete('/api/providers/:id', requireAuth, (req, res) => {
  deleteProvider(req.params.id);
  res.json({ ok: true, providers: listProvidersMasked() });
});

app.post('/api/providers/models', requireAuth, async (req, res) => {
  const body = (req.body || {}) as {
    protocol?: ApiProtocol;
    baseUrl?: string;
    apiKey?: string;
    providerId?: string;
  };
  if (!body.protocol || !body.baseUrl) {
    res.status(400).json({ error: 'Missing protocol or baseUrl' });
    return;
  }
  let key = (body.apiKey || '').trim();
  if (!key && body.providerId) {
    key = getProviderInternal(body.providerId)?.apiKey?.trim() || '';
  }
  try {
    const { listProviderModels } = await import('./server/providerModels.ts');
    const models = await listProviderModels({
      protocol: body.protocol,
      baseUrl: body.baseUrl,
      apiKey: key,
    });
    res.json({ models });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to list models' });
  }
});

/* ---------------- Machines (Step 1: identity resolve only) ---------------- */
app.get('/api/machines/resolve', requireAuth, (req, res) => {
  const db = getDbHandle();
  const init = getMachineInitStatus();
  if (init.status !== 'ok') {
    res.status(503).json({ error: 'machine_layer_unavailable', detail: init.error || init.status });
    return;
  }
  if (!isMachineLayerEnabled(db)) {
    res.status(404).json({ error: 'machine_layer_disabled' });
    return;
  }
  const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId.trim() : '';
  if (!deviceId) {
    res.status(400).json({ error: 'Missing deviceId' });
    return;
  }
  res.json(resolveDevice(db, deviceId));
});

function machineApiPrecondition(res: Response): boolean {
  if (getMachineInitStatus().status !== 'ok') {
    res.status(503).json({ error: 'machine_layer_unavailable' });
    return false;
  }
  if (!isMachineLayerEnabled(getDbHandle())) {
    res.status(404).json({ error: 'machine_layer_disabled' });
    return false;
  }
  return true;
}

app.get('/api/machines', requireAuth, (_req, res) => {
  if (!machineApiPrecondition(res)) return;
  res.json({ machines: listMachines(getDbHandle()) });
});

app.get('/api/machines/inbox', requireAuth, (_req, res) => {
  if (!machineApiPrecondition(res)) return;
  res.json(getMachineInbox(getDbHandle()));
});

app.get('/api/machines/conflicts', requireAuth, (_req, res) => {
  if (!machineApiPrecondition(res)) return;
  res.json({ conflicts: listMachineConflicts(getDbHandle()) });
});

app.post('/api/machines/conflicts/:id/resolve', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  const resolution = String(req.body?.resolution || 'keep_separate');
  if (resolution !== 'keep_separate') {
    res.status(400).json({ error: 'unsupported_resolution' });
    return;
  }
  const ok = keepSeparate(getDbHandle(), req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'conflict_not_found_or_resolved' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/machines/:id/purge', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  if (req.body?.confirm !== true) {
    res.status(400).json({ error: 'Missing confirm:true' });
    return;
  }
  if (req.params.id === getLocalMachineId(getDbHandle())) {
    res.status(400).json({ error: 'Cannot purge the local hub machine' });
    return;
  }
  try {
    const result = purgeMachine(getDbHandle(), req.params.id, req.body?.deleteDevices === true);
    broadcast({ type: 'devices:updated', payload: listDevices() });
    res.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'purge_failed';
    res.status(message === 'machine_not_found' ? 404 : 500).json({ error: message });
  }
});

app.get('/api/machines/:id/brief', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  const query = typeof req.query.q === 'string' ? req.query.q : '';
  const lang = req.query.lang === 'en' ? 'en' : 'zh';
  res.json({ text: buildMachineBrief(getDbHandle(), req.params.id, query, lang) });
});

app.get('/api/machines/:id/dossier', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  const dossier = getMachineDossier(getDbHandle(), req.params.id);
  if (!dossier) {
    res.status(404).json({ error: 'machine_not_found' });
    return;
  }
  res.json(dossier);
});

app.patch('/api/machines/:id', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  const patch = req.body as Record<string, unknown>;
  if (patch.policy && (typeof patch.policy !== 'object' || Array.isArray(patch.policy))) {
    res.status(400).json({ error: 'invalid_policy' });
    return;
  }
  if (
    patch.policy &&
    typeof patch.policy === 'object' &&
    JSON.stringify(patch.policy).length > 16 * 1024
  ) {
    res.status(400).json({ error: 'policy_too_large' });
    return;
  }
  const ok = updateMachine(getDbHandle(), req.params.id, {
    role: typeof patch.role === 'string' ? patch.role : undefined,
    tags: Array.isArray(patch.tags)
      ? patch.tags.filter((t): t is string => typeof t === 'string')
      : undefined,
    env: typeof patch.env === 'string' ? patch.env : undefined,
    policy:
      patch.policy && typeof patch.policy === 'object'
        ? (patch.policy as Record<string, unknown>)
        : undefined,
  });
  if (!ok) {
    res.status(404).json({ error: 'machine_not_found' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/machines/:id/events', requireAuth, (req, res) => {
  const db = getDbHandle();
  const init = getMachineInitStatus();
  if (init.status !== 'ok') {
    res.status(503).json({ error: 'machine_layer_unavailable', detail: init.error || init.status });
    return;
  }
  if (!isMachineLayerEnabled(db)) {
    res.status(404).json({ error: 'machine_layer_disabled' });
    return;
  }
  const numberParam = (value: unknown): number | undefined => {
    if (typeof value !== 'string' || !value.trim()) return undefined;
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  };
  try {
    const result = listMachineEvents(db, req.params.id, {
      limit: numberParam(req.query.limit),
      beforeTs: numberParam(req.query.beforeTs),
      beforeId: typeof req.query.beforeId === 'string' ? req.query.beforeId : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      kind: typeof req.query.kind === 'string' ? req.query.kind : undefined,
      actorType: typeof req.query.actorType === 'string' ? req.query.actorType : undefined,
      sinceMs: numberParam(req.query.sinceMs),
      untilMs: numberParam(req.query.untilMs),
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'query_failed';
    if (message === 'events_unavailable') {
      res.status(503).json({ error: message });
    } else if (message === 'machine_not_found') {
      res.status(404).json({ error: message });
    } else {
      res.status(400).json({ error: message });
    }
  }
});

app.post('/api/machines/:id/events/clear', requireAuth, (req, res) => {
  const db = getDbHandle();
  const init = getMachineInitStatus();
  if (init.status !== 'ok') {
    res.status(503).json({ error: 'machine_layer_unavailable', detail: init.error || init.status });
    return;
  }
  if (!isMachineLayerEnabled(db)) {
    res.status(404).json({ error: 'machine_layer_disabled' });
    return;
  }
  if (clientPlatformFromReq(req) === 'mobile') {
    res.status(403).json({ error: '仅 PC 端允许清理机器事件' });
    return;
  }
  if (req.body?.confirm !== true) {
    res.status(400).json({ error: 'Missing confirm:true' });
    return;
  }
  const beforeMs = Number(req.body?.beforeMs);
  try {
    const deleted = clearMachineEvents(
      db,
      req.params.id,
      Number.isFinite(beforeMs) ? beforeMs : undefined,
    );
    res.json({ deleted });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'clear_failed';
    const status =
      message === 'machine_not_found'
        ? 404
        : message === 'events_unavailable'
          ? 503
          : message === 'clear_failed'
            ? 500
            : 400;
    res.status(status).json({ error: message });
  }
});

function sendKnowledgeFailure(res: Response, err: unknown): void {
  const code =
    err instanceof KnowledgeError || err instanceof KnowledgePathError
      ? err.code
      : 'knowledge_failed';
  res
    .status(knowledgeErrorStatus(code))
    .json({ error: code, detail: err instanceof Error ? err.message : undefined });
}

app.get('/api/machines/:id/knowledge', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  const db = getDbHandle();
  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) ? rawLimit : undefined;
  try {
    const docs = listKnowledge(db, req.params.id, {
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      limit,
    });
    res.json({ docs });
  } catch (err) {
    sendKnowledgeFailure(res, err);
  }
});

app.get('/api/machines/:id/knowledge/content', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  try {
    const doc = readKnowledge(getDbHandle(), req.params.id, req.query.path);
    res.json(doc);
  } catch (err) {
    sendKnowledgeFailure(res, err);
  }
});

app.post('/api/machines/:id/knowledge', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  const db = getDbHandle();
  try {
    const doc = writeKnowledge(db, req.params.id, {
      path: req.body?.path,
      content: String(req.body?.content ?? ''),
      title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      origin: req.body?.origin,
      risk: req.body?.risk,
      baseHash: typeof req.body?.baseHash === 'string' ? req.body.baseHash : undefined,
      actor: 'user',
    });
    res.status(201).json(doc);
  } catch (err) {
    sendKnowledgeFailure(res, err);
  }
});

app.post('/api/machines/:id/knowledge/:path(*)/approve', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  const db = getDbHandle();
  try {
    const doc = approveKnowledge(
      db,
      req.params.id,
      req.params.path || req.body?.path,
      'owner',
      typeof req.body?.baseHash === 'string' ? req.body.baseHash : undefined,
    );
    res.json(doc);
  } catch (err) {
    sendKnowledgeFailure(res, err);
  }
});

app.post('/api/machines/:id/knowledge/:path(*)/archive', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  try {
    const doc = archiveKnowledge(
      getDbHandle(),
      req.params.id,
      req.params.path || req.body?.path,
      typeof req.body?.baseHash === 'string' ? req.body.baseHash : undefined,
    );
    res.json(doc);
  } catch (err) {
    sendKnowledgeFailure(res, err);
  }
});

app.delete('/api/machines/:id/knowledge/:path(*)', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  try {
    res.json(deleteKnowledge(getDbHandle(), req.params.id, req.params.path));
  } catch (err) {
    sendKnowledgeFailure(res, err);
  }
});

app.post('/api/machines/:id/knowledge/rebuild', requireAuth, (req, res) => {
  if (!machineApiPrecondition(res)) return;
  const db = getDbHandle();
  try {
    res.json(rebuildKnowledgeIndex(db, req.params.id));
  } catch (err) {
    sendKnowledgeFailure(res, err);
  }
});

function sendFactsFailure(res: Response, err: unknown): void {
  const message = err instanceof Error ? err.message : 'facts_failed';
  const status =
    message === 'facts_unavailable'
      ? 503
      : message === 'machine_not_found'
        ? 404
        : message === 'unsupported_section' ||
            message === 'machine_layer_disabled' ||
            message === 'machine_layer_unavailable'
          ? 400
          : 500;
  res.status(status).json({ error: message });
}

function factsPrecondition(res: Response): boolean {
  if (!machineApiPrecondition(res)) return false;
  if (!factsLayerReady(getDbHandle())) {
    res.status(503).json({ error: 'facts_unavailable' });
    return false;
  }
  return true;
}

app.get('/api/machines/:id/facts', requireAuth, (req, res) => {
  if (!factsPrecondition(res)) return;
  try {
    const section = typeof req.query.section === 'string' ? req.query.section : '';
    if (section) {
      if (!allSections().includes(section as FactSection)) {
        res.status(400).json({ error: 'unsupported_section' });
        return;
      }
      if (req.query.history === '1' || req.query.history === 'true') {
        const rawLimit = Number(req.query.limit);
        res.json({
          history: getFactHistory(
            getDbHandle(),
            req.params.id,
            section as FactSection,
            Number.isFinite(rawLimit) ? rawLimit : 20,
          ),
        });
        return;
      }
      res.json(getFact(getDbHandle(), req.params.id, section as FactSection));
      return;
    }
    res.json({ sections: listFacts(getDbHandle(), req.params.id) });
  } catch (err) {
    sendFactsFailure(res, err);
  }
});

app.post('/api/machines/:id/collect', requireAuth, async (req, res) => {
  if (!factsPrecondition(res)) return;
  const section = typeof req.body?.section === 'string' ? req.body.section : '';
  if (section && !allSections().includes(section as FactSection)) {
    res.status(400).json({ error: 'unsupported_section' });
    return;
  }
  try {
    const snapshots = await collectFacts(
      getDbHandle(),
      req.params.id,
      section ? [section as FactSection] : undefined,
    );
    res.json({ collected: snapshots });
  } catch (err) {
    sendFactsFailure(res, err);
  }
});

/* ---------------- MCP servers & Skills ---------------- */
/** 手机端只能碰远程 MCP / 对话技能；本机 stdio 和本地目录只在 PC 端开放 */
function clientPlatformFromReq(req: Request): 'pc' | 'mobile' {
  return String(req.headers['x-sinan-platform'] || '').toLowerCase() === 'mobile' ? 'mobile' : 'pc';
}

app.get('/api/mcp/servers', requireAuth, (_req, res) => {
  res.json({ servers: maskMcpServers(listMcpServers()) });
});

app.post('/api/mcp/servers', requireAuth, (req, res) => {
  const clientPlatform = clientPlatformFromReq(req);
  const body = (req.body || {}) as Partial<McpServerConfig> & { id?: string };
  const remote = body.transport === 'http' || body.transport === 'sse';
  if (clientPlatform === 'mobile' && !remote) {
    res.status(403).json({ error: '手机端仅支持远程 HTTP / SSE MCP' });
    return;
  }
  if (!body.id || (remote ? !body.url : !body.command)) {
    res.status(400).json({ error: 'Missing id, command or url' });
    return;
  }
  const saved = upsertMcpServer({ ...body, id: body.id });
  res.json({ server: maskMcpServers([saved])[0] });
});

app.post('/api/mcp/import', requireAuth, (req, res) => {
  const clientPlatform = clientPlatformFromReq(req);
  const body = (req.body || {}) as { raw?: string; dryRun?: boolean; selectedIndices?: number[] };
  if (typeof body.raw !== 'string' || !body.raw.trim()) {
    res.status(400).json({ error: 'Missing import content' });
    return;
  }
  try {
    const candidates = parseMcpImportPayload(body.raw);
    if (!candidates.length) {
      res.status(400).json({ error: 'No valid MCP server found in input' });
      return;
    }
    if (body.dryRun) {
      res.json({
        candidates: candidates.map((c) => ({
          ...c,
          env: Object.fromEntries(Object.keys(c.env).map((k) => [k, '***'])),
          headers: Object.fromEntries(Object.keys(c.headers).map((k) => [k, '***'])),
          blockedOnMobile: clientPlatform === 'mobile' && c.transport === 'stdio',
        })),
      });
      return;
    }
    const chosen = Array.isArray(body.selectedIndices)
      ? candidates.filter((_, idx) => body.selectedIndices!.includes(idx))
      : candidates;
    const { imported, skippedLocal } = importMcpCandidates(chosen, clientPlatform);
    res.json({ servers: maskMcpServers(imported), skippedLocal });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Import failed' });
  }
});

// 扫描本机已有客户端的 MCP 配置（Claude Code / Cursor / Gemini CLI / Codex / Magpie）
app.get('/api/mcp/discover', requireAuth, (req, res) => {
  if (clientPlatformFromReq(req) === 'mobile') {
    res.status(403).json({ error: '仅 PC 端支持扫描本机 MCP 配置' });
    return;
  }
  res.json({ discovered: discoverLocalMcpPreviews() });
});

app.post('/api/mcp/discover/import', requireAuth, (req, res) => {
  if (clientPlatformFromReq(req) === 'mobile') {
    res.status(403).json({ error: '仅 PC 端支持导入本机 MCP 配置' });
    return;
  }
  const keys = Array.isArray(req.body?.keys) ? (req.body.keys as unknown[]).map(String) : [];
  if (!keys.length) {
    res.status(400).json({ error: 'No items selected' });
    return;
  }
  const { imported } = importDiscoveredMcpServers(keys);
  res.json({ servers: maskMcpServers(imported) });
});

app.delete('/api/mcp/servers/:id', requireAuth, (req, res) => {
  deleteMcpServer(req.params.id);
  res.json({ ok: true });
});

app.post('/api/mcp/servers/:id/tools', requireAuth, async (req, res) => {
  const clientPlatform = clientPlatformFromReq(req);
  const cfg = listMcpServers().find((s) => s.id === req.params.id);
  if (!cfg) {
    res.status(404).json({ error: 'Server not found' });
    return;
  }
  if (clientPlatform === 'mobile' && cfg.transport !== 'http' && cfg.transport !== 'sse') {
    res.status(403).json({ error: '手机端不支持测试或运行本地 stdio MCP' });
    return;
  }
  try {
    res.json({ tools: await listMcpTools(cfg) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Connection failed' });
  }
});

app.post('/api/mcp/servers/:id/call', requireAuth, async (req, res) => {
  const clientPlatform = clientPlatformFromReq(req);
  const cfg = listMcpServers().find((s) => s.id === req.params.id);
  if (!cfg) {
    res.status(404).json({ error: 'Server not found' });
    return;
  }
  if (clientPlatform === 'mobile' && cfg.transport !== 'http' && cfg.transport !== 'sse') {
    res.status(403).json({ error: '手机端不支持调用本地 stdio MCP' });
    return;
  }
  const { tool, arguments: args } = (req.body || {}) as { tool?: string; arguments?: Record<string, unknown> };
  if (!tool) {
    res.status(400).json({ error: 'Missing tool name' });
    return;
  }
  try {
    res.json({ result: await callMcpTool(cfg, tool, args || {}) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Call failed' });
  }
});

/* ---------------- Skills ---------------- */
app.get('/api/skills', requireAuth, (_req, res) => {
  res.json({ skills: listSkills() });
});

app.post('/api/skills', requireAuth, (req, res) => {
  const body = (req.body || {}) as {
    id?: string;
    name?: string;
    description?: string;
    content?: string;
    enabled?: boolean;
  };
  if (!body.name?.trim() || !body.content?.trim()) {
    res.status(400).json({ error: 'Name and content are required' });
    return;
  }
  const skill = upsertCustomSkill({
    id: typeof body.id === 'string' ? body.id : undefined,
    name: body.name,
    description: typeof body.description === 'string' ? body.description : '',
    content: body.content,
    enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
  });
  res.json({ skill });
});

app.post('/api/skills/import/preview', requireAuth, async (req, res) => {
  const body = (req.body || {}) as { kind?: 'github' | 'text'; input?: string; fileName?: string };
  if (typeof body.input !== 'string' || !body.input.trim()) {
    res.status(400).json({ error: 'Missing import source' });
    return;
  }
  try {
    const candidates =
      body.kind === 'github'
        ? await previewGitHubSkillImport(body.input)
        : parseSkillTextImport(body.input, body.fileName);
    if (!candidates.length) {
      res.status(404).json({ error: 'No SKILL.md found' });
      return;
    }
    res.json({ candidates });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Preview failed' });
  }
});

app.post('/api/skills/import', requireAuth, (req, res) => {
  const clientPlatform = clientPlatformFromReq(req);
  const body = (req.body || {}) as {
    items?: SkillImportCandidate[];
    target?: 'custom' | 'local';
  };
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) {
    res.status(400).json({ error: 'No skills selected' });
    return;
  }
  const target = body.target === 'local' ? 'local' : 'custom';
  if (target === 'local' && clientPlatform === 'mobile') {
    res.status(403).json({ error: '手机端仅支持导入为对话技能，不支持写入 PC 本地目录' });
    return;
  }
  try {
    const result = commitSkillImport({ items, target, platform: clientPlatform });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Import failed' });
  }
});

app.patch('/api/skills/:id', requireAuth, (req, res) => {
  const clientPlatform = clientPlatformFromReq(req);
  if (clientPlatform === 'mobile' && req.params.id.startsWith('local:')) {
    res.status(403).json({ error: '手机端无法启用或修改 PC 本地目录 Skill' });
    return;
  }
  const body = (req.body || {}) as {
    enabled?: boolean;
    name?: string;
    description?: string;
    content?: string;
  };
  const updated = patchSkill(req.params.id, body);
  if (!updated) {
    res.status(404).json({ error: 'Skill not found' });
    return;
  }
  res.json({ skill: updated });
});

app.delete('/api/skills/:id', requireAuth, (req, res) => {
  if (!deleteCustomSkill(req.params.id)) {
    res.status(404).json({ error: 'Skill not found or read-only' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/providers/test', requireAuth, async (req, res) => {
  const { provider, lang = 'zh' } = req.body as {
    provider: ApiProviderConfig;
    lang?: 'zh' | 'en';
  };
  if (!provider) {
    res.status(400).json({ error: 'Missing provider' });
    return;
  }
  const result = await testProviderConnection(provider, lang);
  res.json({ ...result, providers: listProvidersMasked() });
});

app.post('/api/presets', requireAuth, (req, res) => {
  const pr = req.body as PromptPreset;
  if (!pr || !pr.name || !pr.prompt) {
    res.status(400).json({ error: 'Invalid preset' });
    return;
  }
  res.json(upsertPreset({ id: pr.id || `preset-${Date.now().toString(36)}`, name: pr.name, prompt: pr.prompt }));
});

app.put('/api/presets/:id', requireAuth, (req, res) => {
  const existing = listPresets().find((p) => p.id === req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Preset not found' });
    return;
  }
  const patch = req.body as Partial<PromptPreset>;
  res.json(upsertPreset({ ...existing, ...patch, id: req.params.id }));
});

app.delete('/api/presets/:id', requireAuth, (req, res) => {
  deletePreset(req.params.id);
  res.json({ ok: true, presets: listPresets() });
});

app.post('/api/chat/sessions', requireAuth, (req, res) => {
  const ses = req.body as StandaloneSession;
  if (!ses || !ses.id) {
    res.status(400).json({ error: 'Invalid session' });
    return;
  }
  upsertStandaloneSession(ses);
  res.json(ses);
});

app.put('/api/chat/sessions/:id', requireAuth, (req, res) => {
  const ses = req.body as StandaloneSession;
  upsertStandaloneSession({ ...ses, id: req.params.id });
  res.json({ ok: true });
});

app.delete('/api/chat/sessions/:id', requireAuth, (req, res) => {
  deleteStandaloneSession(req.params.id);
  res.json({ ok: true });
});

app.get('/api/system/local-agents', requireAuth, async (_req, res) => {
  try {
    res.json({ agents: await listLocalAgents() });
  } catch {
    res.json({ agents: [] });
  }
});

app.get('/api/system/local-host', requireAuth, async (_req, res) => {
  const host = { ...getLocalHostMeta(), machineId: getLocalMachineId(getDbHandle()) || '' };
  try {
    res.json({ host, agents: await listLocalAgents() });
  } catch {
    res.json({ host, agents: [] });
  }
});

const chatUploadRaw = express.raw({ type: '*/*', limit: '64mb' });
const CHAT_UPLOAD_DIR = path.resolve(
  process.env.SINAN_DATA_DIR || path.join(process.cwd(), 'data'),
  'chat-uploads',
);

/** Chat 附件真正落盘：本机 Agent 和电脑操作工具都按路径读，不再只传 1.5KB 摘要 */
app.post('/api/chat/attachments', requireAuth, chatUploadRaw, (req, res) => {
  const rawName = typeof req.query.name === 'string' ? req.query.name : 'file';
  const cleanName =
    path.basename(rawName.replace(/[\\/]+/g, '/')).replace(/^[.]+/, '').slice(0, 120) || 'file';
  const body = req.body;
  const buf = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
  if (!buf.length) {
    res.status(400).json({ error: 'Empty file' });
    return;
  }
  try {
    const day = new Date().toISOString().slice(0, 10);
    const dir = path.join(CHAT_UPLOAD_DIR, day);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const filePath = path.join(
      dir,
      `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}-${cleanName}`,
    );
    fs.writeFileSync(filePath, buf, { mode: 0o600 });
    res.json({ path: filePath, name: cleanName, size: buf.length });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Upload failed' });
  }
});

app.post('/api/local-agent/stream', requireAuth, (req, res) => {
  void handleLocalAgentStream(req, res);
});

app.post('/api/chat/stream', requireAuth, handleChatStreamRoute);
// 断线续传：带上 runId 和已经收到的事件 id（Last-Event-ID 头或 ?after=）重连
app.get('/api/chat/stream/:runId', requireAuth, (req, res) => {
  const run = getRun(String(req.params.runId || ''));
  if (!run) {
    res.status(404).json({ error: 'Run not found or expired' });
    return;
  }
  attachRun(run, req, res);
});
// 用户主动停止（断线不算停止，只有这里才算）
app.post('/api/chat/runs/:runId/stop', requireAuth, (req, res) => {
  const ok = stopRun(String(req.params.runId || ''));
  res.json({ ok });
});
app.post('/api/chat/companion-preview', requireAuth, handleCompanionPreviewRoute);

app.post('/api/chat/device-action', requireAuth, async (req, res) => {
  const actionId = typeof req.body?.actionId === 'string' ? req.body.actionId : '';
  const approve = Boolean(req.body?.approve);
  if (!actionId) {
    res.status(400).json({ error: 'Missing actionId' });
    return;
  }
  const hdrPlatform = String(req.headers['x-sinan-platform'] || '').toLowerCase();
  const bodyPlatform = String(req.body?.clientPlatform || '').toLowerCase();
  const allowLocalHost = hdrPlatform !== 'mobile' && bodyPlatform !== 'mobile';
  try {
    const updated = await resolvePendingDeviceAction(actionId, approve, allowLocalHost);
    res.json(updated);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Action failed';
    res
      .status(/already in progress/i.test(message) ? 409 : 404)
      .json({ error: message });
  }
});

/* ---------------- Living-Agent-OS Memory Workspace ---------------- */
app.get('/api/memory/overview', requireAuth, (_req, res) => {
  res.json(getLivingMemoryOverview());
});

app.put('/api/memory/profile', requireAuth, (req, res) => {
  const overview = updateLivingMemoryProfile(req.body || {});
  res.json(overview);
});

app.put('/api/memory/today', requireAuth, (req, res) => {
  const content = typeof req.body?.content === 'string' ? req.body.content : '';
  res.json(updateMemoryToday(content));
});

app.put('/api/memory/longterm', requireAuth, (req, res) => {
  const content = typeof req.body?.content === 'string' ? req.body.content : '';
  res.json(updateMemoryLongterm(content));
});

app.post('/api/memory/note', requireAuth, (req, res) => {
  const note = typeof req.body?.note === 'string' ? req.body.note : '';
  if (!note.trim()) {
    res.status(400).json({ error: 'Missing note' });
    return;
  }
  const result = noteToday(note);
  res.json({ ...result, overview: getLivingMemoryOverview() });
});

app.get('/api/memory/recall', requireAuth, (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const limit = Number(req.query.limit) || 10;
  res.json({ hits: recallMemory(q, limit) });
});

app.post('/api/memory/proposals/:id/apply', requireAuth, (req, res) => {
  try {
    const proposal = applyMemoryProposal(req.params.id);
    res.json({ proposal, overview: getLivingMemoryOverview() });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Proposal not found' });
  }
});

app.post('/api/memory/proposals/:id/reject', requireAuth, (req, res) => {
  try {
    const proposal = rejectMemoryProposal(req.params.id);
    res.json({ proposal, overview: getLivingMemoryOverview() });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Proposal not found' });
  }
});

app.get('/api/memory/git', requireAuth, (_req, res) => {
  res.json(getMemoryGitConfig());
});

app.put('/api/memory/git', requireAuth, (req, res) => {
  res.json(setMemoryGitConfig((req.body || {}) as Partial<MemoryGitConfig>));
});

app.post('/api/memory/git/sync', requireAuth, async (_req, res) => {
  res.json(await syncMemoryRepo(agentHome()));
});

app.post('/api/memory/dream', requireAuth, async (req, res) => {
  const providerId = typeof req.body?.providerId === 'string' ? req.body.providerId : '';
  const providerList = listProvidersMasked();
  const target = providerList.find((p) => p.id === providerId && p.hasKey) || providerList.find((p) => p.hasKey);
  const { getProviderInternal } = await import('./server/db.ts');
  const fullProvider = target ? getProviderInternal(target.id) : null;
  const result = await runNightlyDream(fullProvider);
  res.json({ ...result, overview: getLivingMemoryOverview() });
});

/* ---------------- Sinan Sessions ---------------- */
app.post('/api/sinan/sessions', requireAuth, (req, res) => {
  const ses = req.body as SinanSession;
  if (!ses || !ses.id) {
    res.status(400).json({ error: 'Invalid session' });
    return;
  }
  upsertSinanSession(ses);
  recordMachineEvent(getDbHandle(), {
    deviceId: ses.device,
    actorType: 'user',
    actorId: 'owner',
    source: 'user',
    kind: 'session.created',
    summary: 'Agent session created',
    detail: { sessionId: ses.id, agent: ses.agent, cwd: ses.cwd || '' },
    correlationId: ses.id,
    dedupeKey: `session:${ses.id}:created`,
  });
  res.json(ses);
});

app.put('/api/sinan/sessions/:id', requireAuth, (req, res) => {
  const ses = req.body as SinanSession;
  upsertSinanSession({ ...ses, id: req.params.id });
  res.json({ ok: true });
});

app.delete('/api/sinan/sessions/:id', requireAuth, (req, res) => {
  deleteSinanSession(req.params.id);
  res.json({ ok: true });
});

app.post('/api/sinan/sessions/:id/exec', requireAuth, (req, res) => {
  const ses = getSinanSession(req.params.id);
  if (!ses) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const { prompt, agentTag } = req.body as { prompt: string; agentTag?: string };
  const dispatched = dispatchSinanToAgent(ses.device, {
    type: 'sinan:exec',
    sessionId: ses.id,
    prompt,
    cwd: ses.cwd,
    agentId: ses.agent,
    agentTag: agentTag || ses.agent,
    resumeId: ses.resumeId,
  });
  if (dispatched) {
    recordMachineEvent(getDbHandle(), {
      deviceId: ses.device,
      actorType: 'user',
      actorId: 'owner',
      source: 'user',
      kind: 'session.started',
      summary: 'Agent session started',
      detail: { sessionId: ses.id, agent: ses.agent, cwd: ses.cwd || '' },
      correlationId: ses.id,
      // 一个会话只记一次真正启动；后续 prompt 复用同一 dedupe key
      dedupeKey: `session:${ses.id}:started`,
    });
  }
  res.json({ dispatched });
});

app.post('/api/sinan/sessions/:id/approve', requireAuth, (req, res) => {
  const ses = getSinanSession(req.params.id);
  if (!ses) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const approve = Boolean(req.body?.approve);
  const dispatched = dispatchSinanToAgent(ses.device, {
    type: 'sinan:approve',
    sessionId: ses.id,
    approve,
  });
  if (dispatched) {
    recordMachineEvent(getDbHandle(), {
      deviceId: ses.device,
      actorType: 'user',
      actorId: 'owner',
      source: 'user',
      kind: 'approval.answered',
      summary: approve ? 'Agent approval granted' : 'Agent approval rejected',
      detail: { approve },
      correlationId: ses.id,
      dedupeKey: `approval:${ses.id}:${approve}:${Date.now()}`,
    });
  }
  res.json({ dispatched });
});

app.post('/api/sinan/sessions/:id/stop', requireAuth, (req, res) => {
  const ses = getSinanSession(req.params.id);
  if (!ses) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const dispatched = dispatchSinanToAgent(ses.device, {
    type: 'sinan:stop',
    sessionId: ses.id,
  });
  if (dispatched) {
    recordMachineEvent(getDbHandle(), {
      deviceId: ses.device,
      actorType: 'user',
      actorId: 'owner',
      source: 'user',
      kind: 'session.stop_requested',
      summary: 'Agent session stop requested',
      detail: { sessionId: ses.id, reason: 'user' },
      correlationId: ses.id,
      dedupeKey: `session:${ses.id}:stop-requested:${Date.now()}`,
    });
  }
  res.json({ dispatched });
});

/* ---------------- Vault, Channels, Audits & Logs ---------------- */
app.post('/api/keychain', requireAuth, (req, res) => {
  const item = { ...(req.body as Record<string, unknown>) } as unknown as KeychainItem;
  if (typeof item.privateKey === 'string' && item.privateKey.trim()) {
    const info = inspectPrivateKey(item.privateKey, item.passphrase);
    if (info) {
      item.publicKey = item.publicKey || info.publicKey;
      item.fp = info.fp;
    } else {
      item.fp = '';
    }
  } else if (!item.fp) {
    item.fp = '';
  }
  const saved = addKeychainItem(item);
  res.json(saved);
});

app.post('/api/keys/generate', requireAuth, (req, res) => {
  try {
    const type = req.body?.type === 'rsa' ? 'rsa' : 'ed25519';
    const comment = typeof req.body?.comment === 'string' ? req.body.comment : 'sinan';
    res.json(generateSshKey(type, comment));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'generate failed' });
  }
});

app.delete('/api/keychain/:idx', requireAuth, (req, res) => {
  deleteKeychainByIndex(Number(req.params.idx));
  res.json({ ok: true });
});

app.put('/api/pf-rules', requireAuth, (req, res) => {
  setKv('pfRules', req.body);
  res.json({ ok: true });
});

app.get('/api/pf/status', requireAuth, (_req, res) => {
  res.json({ forwards: listForwards() });
});

app.post('/api/pf/start', requireAuth, async (req, res) => {
  const { deviceId, rule } = (req.body || {}) as { deviceId?: string; rule?: PortForwardRule };
  if (!deviceId || !rule) {
    res.status(400).json({ error: 'Missing deviceId or rule' });
    return;
  }
  try {
    // 只有真正新建转发时才写 started；重复 start 已存在规则不应产生重复事件
    const status = await startForward(deviceId, rule, () => {
      recordMachineEvent(getDbHandle(), {
        deviceId,
        actorType: 'user',
        actorId: 'owner',
        source: 'user',
        kind: 'tunnel.forward.started',
        riskLevel: 'medium',
        summary: 'Port forward started',
        detail: {
          kind: rule.kind,
          bindHost: rule.bindHost,
          bindPort: rule.bindPort,
          destHost: rule.destHost,
          destPort: rule.destPort,
          via: rule.via || '',
        },
      });
    });
    res.json(status);
  } catch (err) {
    recordMachineEvent(getDbHandle(), {
      deviceId,
      actorType: 'user',
      actorId: 'owner',
      source: 'user',
      kind: 'tunnel.forward.error',
      summary: 'Port forward failed',
      detail: {
        kind: rule.kind,
        bindHost: rule.bindHost,
        bindPort: rule.bindPort,
        destHost: rule.destHost,
        destPort: rule.destPort,
        error: err instanceof Error ? err.message : 'Start failed',
      },
    });
    res.status(400).json({ error: err instanceof Error ? err.message : 'Start failed' });
  }
});

app.post('/api/pf/stop', requireAuth, (req, res) => {
  const { deviceId, rule } = (req.body || {}) as { deviceId?: string; rule?: PortForwardRule };
  if (!deviceId || !rule) {
    res.status(400).json({ error: 'Missing deviceId or rule' });
    return;
  }
  const stopped = stopForward(deviceId, rule);
  if (stopped) {
    recordMachineEvent(getDbHandle(), {
      deviceId,
      actorType: 'user',
      actorId: 'owner',
      source: 'user',
      kind: 'tunnel.forward.stopped',
      summary: 'Port forward stopped',
      detail: {
        kind: rule.kind,
        bindHost: rule.bindHost,
        bindPort: rule.bindPort,
        destHost: rule.destHost,
        destPort: rule.destPort,
        via: rule.via || '',
      },
    });
  }
  res.json({ ok: stopped });
});

app.put('/api/snippets', requireAuth, (req, res) => {
  setKv('snippets', req.body);
  res.json({ ok: true });
});

app.put('/api/known-hosts', requireAuth, (req, res) => {
  setKv('knownHosts', req.body);
  res.json({ ok: true });
});

app.delete('/api/conn-logs', requireAuth, (_req, res) => {
  setKv('connLogs', []);
  res.json({ ok: true });
});

app.post('/api/conn-logs', requireAuth, (req, res) => {
  const next = appendConnLog(req.body);
  res.json(next);
});

app.post('/api/audits', requireAuth, (req, res) => {
  const next = appendAudit(req.body as AuditEntry);
  res.json(next);
});

app.put('/api/channels', requireAuth, (req, res) => {
  setKv('channels', req.body);
  res.json({ ok: true });
});

app.post('/api/channels/:id/probe', requireAuth, async (req, res) => {
  const channels = listNetworkChannels();
  const ch = channels.find((c) => c.id === req.params.id);
  if (!ch) {
    res.status(404).json({ error: 'Channel not found' });
    return;
  }

  let latencyMs: number | undefined;
  let status: NetworkChannelConfig['status'] = ch.enabled ? 'connected' : 'disconnected';
  try {
    const cleaned = ch.endpoint.replace(/^[a-z]+:\/\//i, '').split('/')[0];
    const [host, portStr] = cleaned.split(':');
    if (host && !host.startsWith('_')) {
      const port = Number(portStr) || (ch.endpoint.startsWith('https') || ch.endpoint.startsWith('wss') ? 443 : 22);
      const r = await probeTcpHost(host, port, 3500);
      latencyMs = r.latencyMs;
      if (!r.ok && ch.enabled) status = 'degraded';
    }
  } catch {
    // keep status
  }

  if (latencyMs === undefined) {
    latencyMs = ch.kind === 'direct' ? 3 : ch.kind === 'mesh' ? 30 : 70;
  }

  const next = channels.map((c) =>
    c.id === ch.id ? { ...c, latencyMs, status: c.enabled ? status : 'disconnected' } : c,
  );
  setKv('channels', next);
  res.json({ latencyMs, channels: next });
});

/* ---------------- HTTP + WebSocket Server + Vite Integration ---------------- */
async function startServer() {
  try {
    initLivingMemory();
  } catch (err) {
    console.warn('[living-memory] init failed:', err instanceof Error ? err.message : err);
  }
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const pathname = reqUrl.pathname;
    if (pathname !== '/ws/client' && pathname !== '/ws/ssh' && pathname !== '/ws/agent') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      if (pathname === '/ws/agent') {
        const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
        attachAgentSocket(ws, ip, broadcast);
        return;
      }

      if (pathname === '/ws/client') {
        let authed = false;
        const authTimer = setTimeout(() => {
          if (!authed) ws.close(4001, 'Auth timeout');
        }, 5000);
        ws.on('message', (raw) => {
          if (authed) return;
          try {
            const msg = JSON.parse(raw.toString('utf8')) as { type?: string; token?: string };
            if (msg.type === 'auth' && msg.token && verifyClientToken(msg.token, String(req.socket.remoteAddress || ''))) {
              authed = true;
              clearTimeout(authTimer);
              clientSockets.add(ws);
              ws.send(JSON.stringify({ type: 'client:ready', devices: listDevices() }));
            } else {
              ws.close(4003, 'Unauthorized');
            }
          } catch {
            ws.close(4003, 'Unauthorized');
          }
        });
        ws.on('close', () => {
          clearTimeout(authTimer);
          clientSockets.delete(ws);
        });
        return;
      }

      if (pathname === '/ws/ssh') {
        let initialized = false;
        const authTimer = setTimeout(() => {
          if (!initialized) ws.close(4001, 'Auth timeout');
        }, 5000);
        ws.once('message', (raw) => {
          clearTimeout(authTimer);
          try {
            const msg = JSON.parse(raw.toString('utf8')) as {
              type?: string;
              token?: string;
              deviceId?: string;
              cols?: number;
              rows?: number;
            };
            if (msg.type !== 'auth' || !msg.token || !verifyClientToken(msg.token, String(req.socket.remoteAddress || '')) || !msg.deviceId) {
              ws.send(JSON.stringify({ type: 'ssh:error', message: 'Unauthorized' }));
              ws.close(4003, 'Unauthorized');
              return;
            }
            initialized = true;
            const cols = Math.max(20, Math.min(300, Number(msg.cols) || 80));
            const rows = Math.max(8, Math.min(120, Number(msg.rows) || 24));
            const dev = getDevicePublic(msg.deviceId);
            const termId = `term_${crypto.randomBytes(6).toString('hex')}`;
            const termStarted = Date.now();
            let termOpened = false;
            const markTerminalOpened = (transport: 'agent' | 'ssh') => {
              if (termOpened || ws.readyState !== ws.OPEN) return;
              termOpened = true;
              recordMachineEvent(getDbHandle(), {
                deviceId: msg.deviceId,
                actorType: 'user',
                actorId: 'owner',
                source: 'user',
                kind: 'terminal.opened',
                summary: 'Terminal opened',
                detail: { transport, connectionId: termId, cols, rows },
                correlationId: termId,
              });
            };
            // 终端优先走已连接的 Agent（Tailscale/公网都行，不需要 sshd）；
            // 没有 Agent 再回退 SSH。两条路都不可用时给出明确提示。
            const agentReady = Boolean(dev && isAgentConnected(dev.id));
            const agentAttached =
              agentReady &&
              attachAgentTerminalSocket(ws, msg.deviceId, cols, rows, () =>
                markTerminalOpened('agent'),
              );
            if (!agentAttached) {
              if (dev && dev.ip) {
                // SSH 连接成功并分配 PTY 后才算真正 opened；连接失败只有 ssh:error
                attachSshTerminalSocket(ws, msg.deviceId, cols, rows, broadcast, () =>
                  markTerminalOpened('ssh'),
                );
              } else {
                ws.send(JSON.stringify({
                  type: 'ssh:error',
                  message: '此设备没有可用终端：Agent 未连接，SSH 地址也未配置',
                }));
              }
            }
            ws.once('close', () => {
              if (!termOpened) return;
              recordMachineEvent(getDbHandle(), {
                deviceId: msg.deviceId,
                actorType: 'system',
                actorId: 'terminal',
                source: 'server',
                kind: 'terminal.closed',
                summary: 'Terminal closed',
                detail: { connectionId: termId, durationMs: Date.now() - termStarted },
                correlationId: termId,
                dedupeKey: `terminal:${msg.deviceId}:${termId}:closed`,
              });
            });
          } catch {
            ws.close(4003, 'Bad handshake');
          }
        });
      }
    });
    } catch {
      socket.destroy();
    }
  });

  // 未匹配的 /api/* 返回 JSON 404，不能被 SPA 的 index.html 吞掉
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.env.SINAN_DIST_DIR || path.join(process.cwd(), 'dist'));
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = listeningPort;
  server.listen(port, '0.0.0.0', () => {
    console.log(`Sinan full-stack server running on http://0.0.0.0:${listeningPort}`);
    // Tailscale 是独立于 SSH 的一条线：定期同步所有机器（含离线），状态变化时刷新界面。
    const runTailscaleSync = () => {
      void syncTailscaleDevices()
        .then((report) => {
          if (report.added.length || report.updated.length) {
            broadcast({ type: 'devices:updated', payload: listDevices() });
          }
        })
        .catch(() => {});
    };
    setInterval(runTailscaleSync, 120_000).unref?.();

    // 启动后把「现有 SSH 配置 / Tailscale 里能直接登录的机器」补进设备列表
    const runAutoImport = () => {
      void autoImportDiscoveredHosts()
        .then((report) => {
          if (report.imported.length) {
            console.log(`[auto-import] added: ${report.imported.join(', ')}`);
            broadcast({ type: 'devices:updated', payload: listDevices() });
            // 顺带读一下这些机器上装了哪些 CLI（只读 command -v，不安装）
            const fresh = listDevices()
              .filter((d) => d.id.startsWith('auto-') && !d.agentConnected && !(d.agents || []).length)
              .slice(0, 8);
            void (async () => {
              for (const d of fresh) {
                try {
                  await scanAgentsForDevice(d.id);
                } catch {
                  // 单台失败不影响其它机器
                }
              }
              if (fresh.length) broadcast({ type: 'devices:updated', payload: listDevices() });
            })();
          }
        })
        .catch((err) => console.warn('[auto-import] failed:', err instanceof Error ? err.message : err));
    };
    if (process.env.SINAN_DISABLE_AUTO_IMPORT !== '1') setTimeout(runAutoImport, 1500);
    startEventMaintenance(getDbHandle());
    startFactsScheduler(getDbHandle());
    startKnowledgeMaintenance(getDbHandle());
    // hub 重启后重新拉起走 SSH stdio 的 agent
    setTimeout(() => {
      for (const d of listDevices()) {
        if (d.stdioAgent) {
          void startStdioAgent(d.id, broadcast).catch(() => {
            // 下一轮由设备重试
          });
        }
      }
    }, 2000);
    // 桌面版重启后，把上次配置的 Agent 连接补回来
    setTimeout(() => {
      const state = desktopAgentState();
      if (state?.hub && !agentPidAlive(Number(state.pid))) {
        try {
          startDesktopAgent(state.hub);
        } catch {
          // agent 配置无效时保持离线，用户可在设置里重连
        }
      }
    }, 3000);
    // hub 重启后把上次接入时建的反向隧道补回来
    setTimeout(() => {
      for (const d of listDevices()) {
        if (d.tunnelPort) {
          void ensureRemoteTunnel(d.id, d.tunnelPort, listeningPort).catch(() => {
            // agent 自己会重试连接，隧道下次启动再补
          });
        }
      }
    }, 2500);
  });
}

/* ---------------- Nightly dream (local scheduler) ---------------- */
function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function runScheduledDream(): Promise<void> {
  try {
    const cfg = getLivingConfig();
    if (!cfg.enabled || !cfg.dreamEnabled) return;
    if (new Date().getHours() < (cfg.dreamHour ?? 3)) return; // 到设定的小时后才做
    if (cfg.lastDreamDate === todayLocal()) return; // 今天已经做过
    const candidates = listProvidersMasked().filter((p) => p.hasKey);
    if (!candidates.length) return; // 没有可用 key 就不花钱
    const provider = getProviderInternal(candidates[0].id);
    const result = await runNightlyDream(provider);
    console.log(`[dream] ${result.summary}`);
  } catch (err) {
    console.error('[dream] failed:', err instanceof Error ? err.message : err);
  }
}

// 启动 1 分钟后补做当天漏掉的梦；之后每 30 分钟检查一次（测试时可用环境变量缩短）
setTimeout(() => { void runScheduledDream(); }, Number(process.env.SINAN_DREAM_FIRST_MS) || 60_000);
setInterval(() => { void runScheduledDream(); }, Number(process.env.SINAN_DREAM_TICK_MS) || 30 * 60_000);

void startServer();
