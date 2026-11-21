import type { Device, DirNode, PendingDeviceAction } from '../src/types/sinan.ts';
import { isAgentConnected, requestAgentExec, requestAgentFs, requestAgentPrompt } from './agentHub.ts';
import { appendAudit, getDevicePublic, getKv, listDevices, setKv } from './db.ts';
import { sftpListDir, sftpMkdir, sftpReadTextFile, sftpWriteFile, sshExecCommand } from './sshManager.ts';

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

export function resolveDeviceForChat(preferredDeviceId?: string): Device {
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
  throw new Error('No computers configured in Sinan yet');
}

export function listComputersSummary(): Array<{
  id: string;
  name: string;
  os: string;
  ip: string;
  status: string;
  transport: 'wss-agent' | 'ssh' | 'demo';
  workdirs: string[];
  revoked: boolean;
}> {
  return listDevices().map((d) => ({
    id: d.id,
    name: d.name,
    os: d.os,
    ip: d.ip,
    status: isAgentConnected(d.id) ? 'online' : d.status,
    transport: isAgentConnected(d.id) ? 'wss-agent' : d.isReal ? 'ssh' : 'demo',
    workdirs: d.workdirs,
    revoked: d.sec.revoked,
  }));
}

export async function listComputerFiles(deviceId: string | undefined, targetPath = '.'): Promise<{
  deviceId: string;
  deviceName: string;
  mode: 'wss' | 'sftp';
  path: string;
  node: DirNode;
}> {
  const dev = resolveDeviceForChat(deviceId);
  if (dev.sec.revoked) throw new Error(`Device ${dev.name} is revoked`);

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

export async function readComputerFile(deviceId: string | undefined, filePath: string): Promise<{
  deviceId: string;
  deviceName: string;
  path: string;
  content: string;
  truncated: boolean;
}> {
  const dev = resolveDeviceForChat(deviceId);
  if (dev.sec.revoked) throw new Error(`Device ${dev.name} is revoked`);
  if (!filePath.trim()) throw new Error('Missing file path');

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

export function createPendingDeviceAction(params: {
  deviceId?: string;
  kind: 'command' | 'write_file' | 'mkdir' | 'run_agent';
  command?: string;
  agent?: string;
  cwd?: string;
  path?: string;
  content?: string;
  reason?: string;
}): PendingDeviceAction {
  const dev = resolveDeviceForChat(params.deviceId);
  if (dev.sec.revoked) throw new Error(`Device ${dev.name} is revoked`);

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
  return action;
}

export async function resolvePendingDeviceAction(
  actionId: string,
  approve: boolean,
): Promise<PendingDeviceAction> {
  const map = loadPendingMap();
  const stored = map[actionId];
  if (!stored) {
    throw new Error('Action not found or expired');
  }
  const cur = stored.action;
  if (cur.status !== 'pending') {
    return cur;
  }

  if (!approve) {
    const rejected: PendingDeviceAction = { ...cur, status: 'rejected' };
    map[actionId] = { ...stored, action: rejected };
    savePendingMap(map);
    return rejected;
  }

  const dev = getDevicePublic(cur.deviceId);
  if (!dev || dev.sec.revoked) {
    const failed: PendingDeviceAction = {
      ...cur,
      status: 'failed',
      output: 'Device unavailable or revoked',
    };
    map[actionId] = { ...stored, action: failed };
    savePendingMap(map);
    return failed;
  }

  const hasWss = isAgentConnected(dev.id);
  if (!hasWss && !dev.isReal) {
    const failed: PendingDeviceAction = {
      ...cur,
      status: 'failed',
      output: `Device "${dev.name}" is not connected via WSS Agent or SSH. Pair your computer under Devices first.`,
    };
    map[actionId] = { ...stored, action: failed };
    savePendingMap(map);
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
    map[actionId] = { ...stored, action: done };
    savePendingMap(map);
    return done;
  } catch (err) {
    const failed: PendingDeviceAction = {
      ...cur,
      status: 'failed',
      output: err instanceof Error ? err.message : 'Execution failed',
    };
    map[actionId] = { ...stored, action: failed };
    savePendingMap(map);
    return failed;
  }
}
