import { exec } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Device, DirNode, PendingDeviceAction } from '../src/types/sinan.ts';
import { isAgentConnected, requestAgentExec, requestAgentFs, requestAgentPrompt } from './agentHub.ts';
import { appendAudit, getDbHandle, getDevicePublic, getKv, listDevices, setKv } from './db.ts';
import { classifyActionRisk } from './machine/eventTypes.ts';
import { recordMachineEvent } from './machine/events.ts';
import { getLocalMachineId } from './machine/identity.ts';
import { getLocalHostMeta, runLocalAgentOnce } from './localAgentChat.ts';
import { sftpListDir, sftpMkdir, sftpReadTextFile, sftpWriteFile, sshExecCommand } from './sshManager.ts';

export const LOCAL_HOST_ID = '__local__';

interface StoredPendingAction {
  action: PendingDeviceAction;
  contentBase64?: string;
}

const ACTION_KV_KEY = 'pending_chat_device_actions';

function loadPendingMap(): Record<string, StoredPendingAction> {
  return getKv<Record<string, StoredPendingAction>>(ACTION_KV_KEY) || {};
}

function savePendingMap(map: Record<string, StoredPendingAction>): void {
  const entries = Object.entries(map).slice(-50);
  setKv(ACTION_KV_KEY, Object.fromEntries(entries));
}

/** 只更新当前动作：写前重新读取，避免长任务把并发写入的状态覆盖回旧值。 */
function savePendingAction(actionId: string, stored: StoredPendingAction): void {
  const map = loadPendingMap();
  map[actionId] = stored;
  savePendingMap(map);
}

/** 只读待处理动作，用于在真正执行前记录审批决定。 */
function peekPendingAction(actionId: string): PendingDeviceAction | null {
  return loadPendingMap()[actionId]?.action || null;
}

export function isLocalTargetId(id?: string): boolean {
  const norm = String(id || '').trim().toLowerCase();
  return norm === LOCAL_HOST_ID || norm === 'local' || norm === 'localhost' || norm === '本机';
}

export function buildLocalHostDevice(): Device {
  const meta = getLocalHostMeta();
  return {
    id: LOCAL_HOST_ID,
    machineId: getLocalMachineId(getDbHandle()) || 'local',
    name: `本机 (${meta.hostname})`,
    os: meta.os,
    arch: meta.arch,
    channel: 'LAN',
    latency: 1,
    status: 'online',
    ip: '127.0.0.1',
    lastActive: '刚刚',
    user: 'local',
    port: '',
    keyId: '',
    workdirs: Array.from(new Set([meta.workdir, meta.homedir].filter(Boolean))),
    isReal: true,
    agentConnected: true,
    agentVer: 'local',
    uptime: 'local',
    diag: 'Local Sinan Hub Host',
    heartbeat: Array(24).fill(3),
    agents: [],
    sec: { extExec: true, roOutside: false, revoked: false },
    files: null,
    endpoints: [],
  };
}

function resolveLocalPath(rawPath: string | undefined, fallbackCwd?: string): string {
  const meta = getLocalHostMeta();
  const base = fallbackCwd && fallbackCwd.trim() ? fallbackCwd.trim() : meta.workdir || meta.homedir;
  const trimmed = (rawPath || '.').trim();
  if (!trimmed || trimmed === '.') return base;
  if (trimmed === '~') return meta.homedir;
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(meta.homedir, trimmed.slice(2));
  }
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(base, trimmed);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function resolveDeviceForChat(preferredDeviceId?: string, allowLocalHost = true): Device {
  if (preferredDeviceId && isLocalTargetId(preferredDeviceId)) {
    if (!allowLocalHost) {
      throw new Error('Mobile client cannot target PC local host');
    }
    return buildLocalHostDevice();
  }
  const all = listDevices();
  if (preferredDeviceId) {
    const exact = all.find(
      (d) => d.id === preferredDeviceId || d.name.toLowerCase() === preferredDeviceId.toLowerCase(),
    );
    if (exact) return exact;
  }
  const connected = all.find((d) => isAgentConnected(d.id) && !d.sec.revoked);
  if (connected) return connected;
  const realOnline = all.find((d) => d.isReal && d.status === 'online' && !d.sec.revoked);
  if (realOnline) return realOnline;
  const realAny = all.find((d) => d.isReal && !d.sec.revoked);
  if (realAny) return realAny;
  if (all[0]) return all[0];
  if (allowLocalHost) return buildLocalHostDevice();
  throw new Error('No computers configured in Sinan yet');
}

export function listComputersSummary(includeLocalHost = true): Array<{
  id: string;
  name: string;
  os: string;
  ip: string;
  status: string;
  transport: 'wss-agent' | 'ssh' | 'demo' | 'local-host';
  workdirs: string[];
  revoked: boolean;
}> {
  const remote = listDevices().map((d) => ({
    id: d.id,
    name: d.name,
    os: d.os,
    ip: d.ip,
    status: isAgentConnected(d.id) ? 'online' : d.status,
    transport: (isAgentConnected(d.id) ? 'wss-agent' : d.isReal ? 'ssh' : 'demo') as
      | 'wss-agent'
      | 'ssh'
      | 'demo'
      | 'local-host',
    workdirs: d.workdirs,
    revoked: d.sec.revoked,
  }));
  if (!includeLocalHost) return remote;
  const local = buildLocalHostDevice();
  return [
    {
      id: local.id,
      name: local.name,
      os: local.os,
      ip: local.ip,
      status: 'online',
      transport: 'local-host',
      workdirs: local.workdirs,
      revoked: false,
    },
    ...remote,
  ];
}

export async function listComputerFiles(
  deviceId: string | undefined,
  targetPath = '.',
  allowLocalHost = true,
): Promise<{
  deviceId: string;
  deviceName: string;
  mode: 'wss' | 'sftp' | 'local';
  path: string;
  node: DirNode;
}> {
  const dev = resolveDeviceForChat(deviceId, allowLocalHost);
  if (dev.sec.revoked) throw new Error(`Device ${dev.name} is revoked`);

  if (dev.id === LOCAL_HOST_ID) {
    const resolved = resolveLocalPath(targetPath);
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    const dirs: DirNode[] = [];
    const files: Array<{ name: string; size: string; mtime: string }> = [];
    for (const ent of entries.slice(0, 120)) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue;
      if (ent.isDirectory()) {
        dirs.push({ name: ent.name, dirs: [], files: [] });
      } else if (ent.isFile()) {
        try {
          const st = fs.statSync(path.join(resolved, ent.name));
          files.push({
            name: ent.name,
            size: formatSize(st.size),
            mtime: st.mtime.toISOString().slice(0, 16).replace('T', ' '),
          });
        } catch {
          files.push({ name: ent.name, size: '0 B', mtime: '' });
        }
      }
    }
    return {
      deviceId: dev.id,
      deviceName: dev.name,
      mode: 'local',
      path: resolved,
      node: { name: path.basename(resolved) || resolved, dirs, files },
    };
  }

  if (isAgentConnected(dev.id)) {
    const data = await requestAgentFs<{ path: string; node: DirNode }>(dev.id, 'list', {
      path: targetPath === '.' ? dev.workdirs[0] || '.' : targetPath,
    });
    return { deviceId: dev.id, deviceName: dev.name, mode: 'wss', ...data };
  }

  if (!dev.isReal) {
    throw new Error(
      `Device "${dev.name}" is currently a preview placeholder without live SSH/WSS connection. Pair your real computer in Devices → Add or configure SSH credentials first.`,
    );
  }

  const data = await sftpListDir(dev.id, targetPath);
  return { deviceId: dev.id, deviceName: dev.name, mode: 'sftp', ...data };
}

export async function readComputerFile(
  deviceId: string | undefined,
  filePath: string,
  allowLocalHost = true,
): Promise<{
  deviceId: string;
  deviceName: string;
  path: string;
  content: string;
  truncated: boolean;
}> {
  const dev = resolveDeviceForChat(deviceId, allowLocalHost);
  if (dev.sec.revoked) throw new Error(`Device ${dev.name} is revoked`);
  if (!filePath.trim()) throw new Error('Missing file path');

  if (dev.id === LOCAL_HOST_ID) {
    const resolved = resolveLocalPath(filePath);
    const st = fs.statSync(resolved);
    if (!st.isFile()) throw new Error('Target is not a file');
    const maxBytes = 128 * 1024;
    const truncated = st.size > maxBytes;
    const fd = fs.openSync(resolved, 'r');
    try {
      const len = Math.min(st.size, maxBytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, 0);
      return {
        deviceId: dev.id,
        deviceName: dev.name,
        path: resolved,
        content: buf.toString('utf8'),
        truncated,
      };
    } finally {
      fs.closeSync(fd);
    }
  }

  if (isAgentConnected(dev.id)) {
    const data = await requestAgentFs<{ content: string; truncated: boolean }>(dev.id, 'read', {
      path: filePath,
    });
    return { deviceId: dev.id, deviceName: dev.name, path: filePath, ...data };
  }

  if (!dev.isReal) {
    throw new Error(
      `Device "${dev.name}" has no active WSS Agent or SSH connection. Connect a real computer first.`,
    );
  }

  const data = await sftpReadTextFile(dev.id, filePath);
  return { deviceId: dev.id, deviceName: dev.name, path: filePath, ...data };
}

function actionRisk(
  kind: 'command' | 'write_file' | 'mkdir' | 'run_agent',
  command?: string,
): 'low' | 'medium' | 'high' | 'critical' {
  if (kind === 'command') return classifyActionRisk('command', command);
  if (kind === 'run_agent') return classifyActionRisk('run_agent');
  if (kind === 'write_file') return classifyActionRisk('write_file');
  return classifyActionRisk('mkdir');
}

function requestedEventKind(kind: 'command' | 'write_file' | 'mkdir' | 'run_agent'): string {
  if (kind === 'command') return 'execution.command.requested';
  if (kind === 'run_agent') return 'execution.agent.requested';
  return 'execution.file.requested';
}

function completedEventKind(kind: 'command' | 'write_file' | 'mkdir' | 'run_agent'): string {
  if (kind === 'command') return 'execution.command.completed';
  if (kind === 'run_agent') return 'execution.agent.completed';
  return 'execution.file.completed';
}

function recordActionRequested(action: PendingDeviceAction): void {
  try {
    const detail: Record<string, unknown> = {
      operation: action.kind,
      cwd: action.cwd || '',
    };
    if (action.kind === 'run_agent') detail.agent = action.agent || '';
    if (action.path) detail.path = action.path;
    recordMachineEvent(getDbHandle(), {
      deviceId: action.deviceId,
      actorType: 'agent',
      actorId: 'agent',
      source: 'server',
      kind: requestedEventKind(action.kind),
      riskLevel: action.riskLevel || 'low',
      approvalId: action.id,
      summary:
        action.kind === 'command'
          ? 'Command requested'
          : action.kind === 'run_agent'
            ? 'Agent run requested'
            : 'File write requested',
      detail,
      correlationId: action.id,
      dedupeKey: `action:${action.id}:requested`,
    });
    // 服务端实际创建审批记录后，才产生 verification 的 approval.requested
    recordMachineEvent(getDbHandle(), {
      deviceId: action.deviceId,
      actorType: 'system',
      actorId: 'approval',
      source: 'server',
      kind: 'approval.requested',
      riskLevel: action.riskLevel || 'low',
      approvalId: action.id,
      summary: 'Approval record created',
      detail: {
        operation: action.kind,
        cwd: action.cwd || '',
        path: action.path || '',
      },
      correlationId: action.id,
      dedupeKey: `action:${action.id}:approval-requested`,
    });
  } catch (err) {
    console.warn(
      '[machine-events] action requested hook failed:',
      err instanceof Error ? err.message : err,
    );
  }
}

function recordActionCompleted(action: PendingDeviceAction, approvedBy: string): void {
  if (action.status === 'pending') return;
  try {
    const executionResult =
      action.status === 'done'
        ? 'success'
        : action.status === 'rejected'
          ? 'denied'
          : action.status === 'failed'
            ? 'failed'
            : 'unknown';
    const detail: Record<string, unknown> = {
      operation: action.kind,
      cwd: action.cwd || '',
      exitCode: action.exitCode ?? null,
      durationMs: Math.max(0, Date.now() - Date.parse(action.createdAt)),
    };
    if (action.kind === 'run_agent') detail.agent = action.agent || '';
    if (action.path) detail.path = action.path;
    recordMachineEvent(getDbHandle(), {
      deviceId: action.deviceId,
      actorType: approvedBy === 'user' ? 'user' : 'system',
      actorId: approvedBy,
      source: 'server',
      kind: completedEventKind(action.kind),
      riskLevel: action.riskLevel || 'low',
      approvalId: action.id,
      approvedBy,
      executionResult,
      summary:
        action.kind === 'command'
          ? `Command ${executionResult}`
          : action.kind === 'run_agent'
            ? `Agent run ${executionResult}`
            : `File write ${executionResult}`,
      detail,
      correlationId: action.id,
      dedupeKey: `action:${action.id}:completed`,
    });
  } catch (err) {
    console.warn(
      '[machine-events] action completion hook failed:',
      err instanceof Error ? err.message : err,
    );
  }
}

function isOutsideWorkdirs(dev: Device, target: string): boolean {
  const value = target.trim();
  if (value.split(/[\\/]+/).includes('..')) return true;
  const absolute = value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\');
  if (!absolute) return false;
  const roots = (dev.workdirs || []).filter(
    (w) => w && (w.startsWith('/') || /^[A-Za-z]:[\\/]/.test(w) || w.startsWith('\\\\')),
  );
  if (!roots.length) return true;
  return !roots.some((root) => {
    const clean = root.replace(/[\\/]+$/, '');
    return value === clean || value.startsWith(clean + (clean.includes('\\') ? '\\' : '/'));
  });
}

export function createPendingDeviceAction(
  params: {
    deviceId?: string;
    kind: 'command' | 'write_file' | 'mkdir' | 'run_agent';
    command?: string;
    agent?: string;
    cwd?: string;
    path?: string;
    content?: string;
    reason?: string;
  },
  allowLocalHost = true,
): PendingDeviceAction {
  const dev = resolveDeviceForChat(params.deviceId, allowLocalHost);
  if (dev.sec.revoked) throw new Error(`Device ${dev.name} is revoked`);
  if (!isLocalTargetId(dev.id) && !dev.sec.extExec) {
    throw new Error(`Extended execution is disabled for ${dev.name}. Enable it in Devices → Security.`);
  }
  if (
    !isLocalTargetId(dev.id) &&
    dev.sec.roOutside &&
    (params.kind === 'write_file' || params.kind === 'mkdir') &&
    isOutsideWorkdirs(dev, params.path || '')
  ) {
    throw new Error(`Path is outside the allowed directories for ${dev.name}.`);
  }

  const id = `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const preview =
    params.kind === 'write_file' && typeof params.content === 'string'
      ? params.content.slice(0, 600)
      : undefined;

  const action: PendingDeviceAction = {
    id,
    deviceId: dev.id,
    deviceName: dev.name,
    kind: params.kind,
    agent: params.agent?.trim(),
    command: params.command?.trim(),
    cwd: params.cwd?.trim() || dev.workdirs[0],
    path: params.path?.trim(),
    preview,
    reason: params.reason?.trim(),
    status: 'pending',
    riskLevel: actionRisk(params.kind, params.command),
    createdAt: new Date().toISOString(),
  };

  const map = loadPendingMap();
  map[id] = {
    action,
    contentBase64:
      params.kind === 'write_file' && typeof params.content === 'string'
        ? Buffer.from(params.content, 'utf8').toString('base64')
        : undefined,
  };
  savePendingMap(map);
  recordActionRequested(action);
  return action;
}

function runLocalHostShell(cmd: string, cwd?: string): Promise<{ output: string; exitCode: number | null }> {
  return new Promise((resolve) => {
    const meta = getLocalHostMeta();
    exec(
      cmd,
      {
        cwd: cwd && cwd.trim() ? cwd.trim() : meta.workdir || meta.homedir,
        timeout: 60000,
        maxBuffer: 1024 * 1024,
      },
      (err, stdout, stderr) => {
        const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
        const code = err && typeof err.code === 'number' ? err.code : err ? 1 : 0;
        resolve({
          output: combined || (err ? err.message : '(exit 0)'),
          exitCode: code,
        });
      },
    );
  });
}

async function resolvePendingDeviceActionCore(
  actionId: string,
  approve: boolean,
  allowLocalHost = true,
): Promise<PendingDeviceAction> {
  const stored = loadPendingMap()[actionId];
  if (!stored) {
    throw new Error('Action not found or expired');
  }
  const cur = stored.action;
  if (cur.status !== 'pending') {
    return cur;
  }

  if (!approve) {
    const rejected: PendingDeviceAction = { ...cur, status: 'rejected' };
    savePendingAction(actionId, { ...stored, action: rejected });
    return rejected;
  }

  if (cur.deviceId === LOCAL_HOST_ID) {
    if (!allowLocalHost) {
      const failed: PendingDeviceAction = {
        ...cur,
        status: 'failed',
        output: 'Mobile client cannot execute local host action',
      };
      savePendingAction(actionId, { ...stored, action: failed });
      return failed;
    }

    try {
      let output = '';
      let exitCode: number | null = 0;

      if (cur.kind === 'run_agent') {
        const prompt = cur.command || '';
        if (!prompt) throw new Error('Empty prompt');
        const res = await runLocalAgentOnce(cur.agent || 'claude', prompt, cur.cwd, 180000);
        output = res.output || `(exit ${res.exitCode ?? 0})`;
        exitCode = res.exitCode;
        appendAudit({
          t: '刚刚',
          dev: '本机',
          act: `Chat 运行 ${cur.agent || 'agent'}: ${prompt.slice(0, 50)}`,
          res: exitCode === 0 ? 'ok' : 'err',
        });
      } else if (cur.kind === 'command') {
        const cmd = cur.command || '';
        if (!cmd) throw new Error('Empty command');
        const res = await runLocalHostShell(cmd, cur.cwd);
        output = res.output;
        exitCode = res.exitCode;
        appendAudit({
          t: '刚刚',
          dev: '本机',
          act: `Chat 执行: ${cmd.slice(0, 60)}`,
          res: exitCode === 0 ? 'ok' : 'err',
        });
      } else if (cur.kind === 'write_file') {
        const targetPath = resolveLocalPath(cur.path || '', cur.cwd);
        if (!cur.path) throw new Error('Missing target path');
        const b64 = stored.contentBase64 || '';
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, Buffer.from(b64, 'base64'));
        output = `Written ${targetPath}`;
        appendAudit({
          t: '刚刚',
          dev: '本机',
          act: `Chat 写入文件: ${targetPath}`,
          res: 'ok',
        });
      } else if (cur.kind === 'mkdir') {
        const targetPath = resolveLocalPath(cur.path || '', cur.cwd);
        if (!cur.path) throw new Error('Missing directory path');
        fs.mkdirSync(targetPath, { recursive: true });
        output = `Created directory ${targetPath}`;
        appendAudit({
          t: '刚刚',
          dev: '本机',
          act: `Chat 新建目录: ${targetPath}`,
          res: 'ok',
        });
      }

      const done: PendingDeviceAction = {
        ...cur,
        status: exitCode === 0 || exitCode === null ? 'done' : 'failed',
        output,
        exitCode,
      };
      savePendingAction(actionId, { ...stored, action: done });
      return done;
    } catch (err) {
      const failed: PendingDeviceAction = {
        ...cur,
        status: 'failed',
        output: err instanceof Error ? err.message : 'Execution failed',
      };
      savePendingAction(actionId, { ...stored, action: failed });
      return failed;
    }
  }

  const dev = getDevicePublic(cur.deviceId);
  if (!dev || dev.sec.revoked) {
    const failed: PendingDeviceAction = {
      ...cur,
      status: 'failed',
      output: 'Device unavailable or revoked',
    };
    savePendingAction(actionId, { ...stored, action: failed });
    return failed;
  }
  if (!isLocalTargetId(dev.id) && !dev.sec.extExec) {
    const failed: PendingDeviceAction = {
      ...cur,
      status: 'failed',
      output: `Extended execution is disabled for ${dev.name}. Enable it in Devices → Security.`,
    };
    savePendingAction(actionId, { ...stored, action: failed });
    return failed;
  }

  const hasWss = isAgentConnected(dev.id);
  if (!hasWss && !dev.isReal) {
    const failed: PendingDeviceAction = {
      ...cur,
      status: 'failed',
      output: `Device "${dev.name}" is not connected via WSS Agent or SSH. Pair your computer under Devices first.`,
    };
    savePendingAction(actionId, { ...stored, action: failed });
    return failed;
  }

  try {
    let output = '';
    let exitCode: number | null = 0;

    if (cur.kind === 'run_agent') {
      const prompt = cur.command || '';
      if (!prompt) throw new Error('Empty prompt');
      if (!hasWss) throw new Error('Running an agent requires the WSS agent (SSH fallback not supported)');
      const res = await requestAgentPrompt(dev.id, cur.agent || 'claude', prompt, cur.cwd, 180000);
      output = res.output || `(exit ${res.exitCode ?? 0})`;
      exitCode = res.exitCode;
      appendAudit({
        t: '刚刚',
        dev: dev.name,
        act: `Chat 运行 ${cur.agent || 'agent'}: ${prompt.slice(0, 50)}`,
        res: exitCode === 0 ? 'ok' : 'err',
      });
    } else if (cur.kind === 'command') {
      const cmd = cur.command || '';
      if (!cmd) throw new Error('Empty command');
      const res = hasWss
        ? await requestAgentExec(dev.id, cmd, cur.cwd)
        : await sshExecCommand(dev.id, cmd, cur.cwd);
      output = res.output || `(exit ${res.exitCode ?? 0})`;
      exitCode = res.exitCode;
      appendAudit({
        t: '刚刚',
        dev: dev.name,
        act: `Chat 执行: ${cmd.slice(0, 60)}`,
        res: exitCode === 0 ? 'ok' : 'err',
      });
    } else if (cur.kind === 'write_file') {
      const targetPath = cur.path || '';
      if (!targetPath) throw new Error('Missing target path');
      const b64 = stored.contentBase64 || '';
      if (hasWss) {
        await requestAgentFs(dev.id, 'write', { path: targetPath, contentBase64: b64 });
      } else {
        await sftpWriteFile(dev.id, targetPath, Buffer.from(b64, 'base64'));
      }
      output = `Written ${targetPath}`;
      appendAudit({
        t: '刚刚',
        dev: dev.name,
        act: `Chat 写入文件: ${targetPath}`,
        res: 'ok',
      });
    } else if (cur.kind === 'mkdir') {
      const targetPath = cur.path || '';
      if (!targetPath) throw new Error('Missing directory path');
      if (hasWss) {
        await requestAgentFs(dev.id, 'mkdir', { path: targetPath });
      } else {
        await sftpMkdir(dev.id, targetPath);
      }
      output = `Created directory ${targetPath}`;
      appendAudit({
        t: '刚刚',
        dev: dev.name,
        act: `Chat 新建目录: ${targetPath}`,
        res: 'ok',
      });
    }

    const done: PendingDeviceAction = {
      ...cur,
      status: exitCode === 0 || exitCode === null ? 'done' : 'failed',
      output,
      exitCode,
    };
    savePendingAction(actionId, { ...stored, action: done });
    return done;
  } catch (err) {
    const failed: PendingDeviceAction = {
      ...cur,
      status: 'failed',
      output: err instanceof Error ? err.message : 'Execution failed',
    };
    savePendingAction(actionId, { ...stored, action: failed });
    return failed;
  }
}

function recordActionAnswered(
  action: PendingDeviceAction,
  approve: boolean,
  approvedBy: string,
): void {
  try {
    recordMachineEvent(getDbHandle(), {
      deviceId: action.deviceId,
      actorType: approvedBy === 'user' ? 'user' : 'system',
      actorId: approvedBy,
      source: approvedBy === 'user' ? 'user' : 'server',
      kind: 'approval.answered',
      riskLevel: action.riskLevel || 'low',
      approvalId: action.id,
      approvedBy,
      summary: approve ? 'Approval granted' : 'Approval rejected',
      detail: { approve },
      correlationId: action.id,
      dedupeKey: `action:${action.id}:approval-answered`,
    });
  } catch (err) {
    console.warn(
      '[machine-events] action answered hook failed:',
      err instanceof Error ? err.message : err,
    );
  }
}

const inFlightActions = new Map<string, { approve: boolean; promise: Promise<PendingDeviceAction> }>();

export async function resolvePendingDeviceAction(
  actionId: string,
  approve: boolean,
  allowLocalHost = true,
  approvedBy = 'user',
): Promise<PendingDeviceAction> {
  const existing = inFlightActions.get(actionId);
  if (existing) {
    if (existing.approve === approve) return existing.promise;
    throw new Error('Action decision is already in progress');
  }
  const task = (async () => {
    // 审批决定先落库，再执行：长命令执行中崩溃也不会丢掉“用户已批准/拒绝”这条审计
    const pending = peekPendingAction(actionId);
    if (pending && pending.status === 'pending') {
      recordActionAnswered(pending, approve, approvedBy);
    }
    const result = await resolvePendingDeviceActionCore(actionId, approve, allowLocalHost);
    recordActionCompleted(result, approvedBy);
    return result;
  })();
  inFlightActions.set(actionId, { approve, promise: task });
  try {
    return await task;
  } finally {
    if (inFlightActions.get(actionId)?.promise === task) inFlightActions.delete(actionId);
  }
}
