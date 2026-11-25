import crypto from 'node:crypto';
import { totpCode } from './totp.ts';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Client as SshClient, type ConnectConfig, type FileEntryWithStats, type SFTPWrapper } from 'ssh2';
import type { WebSocket } from 'ws';
import type { Device, DirNode, FileEntry } from '../src/types/sinan.ts';
import {
  addKnownHostIfMissing,
  appendAudit,
  appendConnLog,
  getDbHandle,
  getDeviceInternal,
  getKeychainInternal,
  getKnownHost,
  listDevices,
} from './db.ts';
import { recordMachineEvent } from './machine/events.ts';
import {
  ensureSshHostKeyFingerprint,
  recordIdentityReview,
  SSH_HOST_KEY_IDENTIFIER,
} from './machine/identity.ts';

function nowLogTime(): string {
  return new Date().toLocaleTimeString('en-GB', { hour12: false });
}

function recordSshError(device: Device, code: string, message: string): void {
  try {
    recordMachineEvent(getDbHandle(), {
      deviceId: device.id,
      actorType: 'system',
      actorId: 'ssh',
      source: 'server',
      kind: 'connection.error',
      summary: `SSH ${code}`,
      detail: { transport: 'ssh', code, message },
      dedupeKey: `ssh-error:${device.id}:${code}:${Math.floor(Date.now() / 60000)}`,
    });
  } catch (err) {
    console.warn('[machine-events] ssh hook failed:', err instanceof Error ? err.message : err);
  }
}

/**
 * SSH host key 校验：首次 TOFU 并把指纹写入设备所属机器；
 * 同一地址指纹变化只进 needs_review，仍然拒绝连接，绝不静默接受。
 */
export function verifyHostKeyForDevice(
  device: Device,
  fp: string,
  addr: string,
  db: Parameters<typeof ensureSshHostKeyFingerprint>[0] = getDbHandle(),
): boolean {
  const known = getKnownHost(addr);
  if (!known) {
    addKnownHostIfMissing(addr, fp);
    try {
      ensureSshHostKeyFingerprint(db, device.id, fp);
    } catch (err) {
      console.warn('[ssh-host-binding] register failed:', err instanceof Error ? err.message : err);
    }
    return true;
  }
  if (known.fp === fp) {
    try {
      // 旧库里 known_hosts 有记录但机器层还没绑定：补登记，不改变已有归属
      ensureSshHostKeyFingerprint(db, device.id, fp);
    } catch (err) {
      console.warn('[ssh-host-binding] backfill failed:', err instanceof Error ? err.message : err);
    }
    return true;
  }
  appendConnLog({ t: nowLogTime(), line: `ssh    host key mismatch · ${addr}` });
  appendAudit({ t: '刚刚', dev: device.name, act: `主机指纹不匹配 (${addr})`, res: 'err' });
  recordSshError(device, 'host_key_mismatch', `Host key mismatch for ${addr}`);
  try {
    recordIdentityReview(db, device.id, SSH_HOST_KEY_IDENTIFIER, fp, 'host_key_mismatch');
  } catch (err) {
    console.warn('[ssh-host-binding] review failed:', err instanceof Error ? err.message : err);
  }
  return false;
}

export function probeTcpHost(host: string, port: number, timeoutMs = 4500): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  return new Promise((resolve) => {
    const start = performance.now();
    let settled = false;
    const sock = net.createConnection({ host, port });

    const done = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve({
        ok,
        latencyMs: Math.max(1, Math.round(performance.now() - start)),
        error,
      });
    };

    sock.setTimeout(timeoutMs);
    sock.on('connect', () => done(true));
    sock.on('timeout', () => done(false, `Timeout after ${timeoutMs}ms`));
    sock.on('error', (err) => done(false, err.message));
  });
}

function buildConnectConfig(deviceId: string): {
  config: ConnectConfig;
  device: Device;
  totpSecret: string;
} {
  const rec = getDeviceInternal(deviceId);
  if (!rec) {
    throw new Error('Device not found');
  }
  const { device, password } = rec;
  const port = Math.max(1, Math.min(65535, Number(device.port) || 22));
  const keyItem = device.keyId ? getKeychainInternal(device.keyId) : null;
  const username = device.user || keyItem?.username || 'root';

  const config: ConnectConfig = {
    host: device.ip,
    port,
    username,
    readyTimeout: 10000,
    keepaliveInterval: (device.keepAliveSec || 30) * 1000,
    hostHash: 'sha256',
    hostVerifier: (hashedKey: string) =>
      verifyHostKeyForDevice(device, `SHA256:${hashedKey}`, `${device.ip}:${port}`),
  };

  config.tryKeyboard = true;
  if (device.agentForwarding) {
    if (process.platform === 'win32') {
      config.agent = 'pageant';
    } else if (process.env.SSH_AUTH_SOCK) {
      config.agent = process.env.SSH_AUTH_SOCK;
    } else {
      throw new Error('本机没有运行 ssh-agent（SSH_AUTH_SOCK 为空），无法做 Agent Forwarding');
    }
    config.agentForward = true;
  }

  if (device.authType === 'password' && password) {
    config.password = password;
  } else if (keyItem?.privateKey) {
    config.privateKey = keyItem.privateKey;
    if (keyItem.passphrase) config.passphrase = keyItem.passphrase;
  } else if (device.keyPath) {
    // 从 ~/.ssh/config 导入的主机：直接用 IdentityFile，不复制私钥进数据库
    config.privateKey = fs.readFileSync(device.keyPath);
  } else if (password) {
    config.password = password;
  }

  return { config, device, totpSecret: rec.totpSecret || '' };
}

export function connectSshClient(
  deviceId: string,
  depth = 0,
): Promise<{ client: SshClient; device: Device }> {
  return new Promise((resolve, reject) => {
    let built: { config: ConnectConfig; device: Device; totpSecret: string };
    try {
      built = buildConnectConfig(deviceId);
    } catch (err) {
      reject(err);
      return;
    }

    const start = (jumpClient: SshClient | null, sock?: NodeJS.ReadWriteStream) => {
      const client = new SshClient();
      let settled = false;

      client.on('ready', () => {
        if (settled) return;
        settled = true;
        appendConnLog({
          t: nowLogTime(),
          line: `ssh    connected · ${built.device.user}@${built.device.ip}:${built.device.port || '22'}${built.device.jumpHost ? ` via ${built.device.jumpHost}` : ''}`,
        });
        resolve({ client, device: built.device });
      });

      client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
        const secret = String(built.config.password || built.config.passphrase || '');
        let otp = '';
        if (built.totpSecret) {
          try {
            otp = totpCode(built.totpSecret);
          } catch {
            otp = '';
          }
        }
        finish(
          prompts.map((p) => {
            const wantsOtp = /code|otp|verification|token/i.test(p.prompt || '');
            if (!wantsOtp) return secret;
            if (otp) return otp;
            appendConnLog({ t: nowLogTime(), line: `ssh    需要一次性验证码（未配置 TOTP）· ${built.device.ip}` });
            recordSshError(built.device, 'totp_missing', 'One-time code required but TOTP is not configured');
            return '';
          }),
        );
      });

      client.on('error', (err) => {
        if (settled) return;
        settled = true;
        appendConnLog({
          t: nowLogTime(),
          line: `ssh    error · ${built.device.ip} · ${err.message}`,
        });
        recordSshError(built.device, 'connect_failed', err.message);
        try {
          jumpClient?.end();
        } catch {
          // ignore
        }
        reject(err);
      });

      if (jumpClient) client.on('close', () => {
        try {
          jumpClient.end();
        } catch {
          // ignore
        }
      });

      const cfg: ConnectConfig = sock ? { ...built.config, sock: sock as unknown as ConnectConfig['sock'] } : built.config;
      client.connect(cfg);
    };

    const jumpName = String(built.device.jumpHost || '').trim();
    if (!jumpName) {
      start(null);
      return;
    }
    if (depth >= 3) {
      reject(new Error('跳板机层级过深'));
      return;
    }
    const jump = listDevices().find((d) => d.name === jumpName);
    if (!jump) {
      reject(new Error(`找不到跳板机 ${jumpName}`));
      return;
    }
    connectSshClient(jump.id, depth + 1)
      .then(({ client: jumpClient }) => {
        jumpClient.forwardOut(
          '127.0.0.1',
          0,
          built.device.ip,
          Math.max(1, Math.min(65535, Number(built.device.port) || 22)),
          (err, stream) => {
            if (err) {
              jumpClient.end();
              reject(err);
              return;
            }
            start(jumpClient, stream);
          },
        );
      })
      .catch(reject);
  });
}

export function attachSshTerminalSocket(
  ws: WebSocket,
  deviceId: string,
  cols = 80,
  rows = 24,
  onBroadcast?: (evt: { type: string; payload: unknown }) => void,
  onReady?: () => void,
) {
  let closed = false;
  let sshClient: SshClient | null = null;
  let shellStream: NodeJS.ReadWriteStream & { setWindow?: (r: number, c: number, h: number, w: number) => void } | null = null;

  const sendJson = (obj: unknown) => {
    if (!closed && ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    try {
      shellStream?.end();
    } catch {
      // ignore
    }
    try {
      sshClient?.end();
    } catch {
      // ignore
    }
    shellStream = null;
    sshClient = null;
  };

  ws.on('close', cleanup);

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8')) as {
        type?: string;
        data?: string;
        cols?: number;
        rows?: number;
      };
      if (msg.type === 'ssh:input' && typeof msg.data === 'string' && shellStream) {
        shellStream.write(msg.data);
      } else if (
        msg.type === 'ssh:resize' &&
        typeof msg.cols === 'number' &&
        typeof msg.rows === 'number' &&
        shellStream?.setWindow
      ) {
        shellStream.setWindow(msg.rows, msg.cols, 0, 0);
      } else if (msg.type === 'ssh:close') {
        cleanup();
      }
    } catch {
      // ignore malformed messages
    }
  });

  void connectSshClient(deviceId)
    .then(({ client, device }) => {
      if (closed) {
        client.end();
        return;
      }
      sshClient = client;
      const audits = appendAudit({
        t: '刚刚',
        dev: device.name,
        act: `SSH 终端建连 (${device.ip})`,
        res: 'ok',
      });
      onBroadcast?.({ type: 'audits:updated', payload: audits });

      client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
        if (err || !stream) {
          sendJson({ type: 'ssh:error', message: err?.message || 'Failed to allocate PTY' });
          cleanup();
          return;
        }
        shellStream = stream;
        sendJson({
          type: 'ssh:ready',
          banner: `${device.user || 'root'}@${device.ip}:${device.port || '22'}`,
        });
        onReady?.();

        if (device.startupSnippet?.trim()) {
          stream.write(`${device.startupSnippet.trim()}\n`);
        }

        stream.on('data', (chunk: Buffer) => {
          sendJson({ type: 'ssh:data', data: chunk.toString('utf8') });
        });
        stream.stderr?.on('data', (chunk: Buffer) => {
          sendJson({ type: 'ssh:data', data: chunk.toString('utf8') });
        });
        stream.on('close', () => {
          sendJson({ type: 'ssh:exit' });
          cleanup();
        });
      });
    })
    .catch((err) => {
      sendJson({
        type: 'ssh:error',
        message: err instanceof Error ? err.message : 'SSH connection failed',
      });
      cleanup();
    });
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMtime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

function openSftp(client: SshClient): Promise<SFTPWrapper> {
  return new Promise((resolve, reject) => {
    client.sftp((err, sftp) => {
      if (err || !sftp) reject(err || new Error('SFTP subsystem unavailable'));
      else resolve(sftp);
    });
  });
}

export async function sftpListDir(
  deviceId: string,
  targetPath = '.',
): Promise<{ path: string; node: DirNode }> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    const resolvedPath = await new Promise<string>((resolve, reject) => {
      sftp.realpath(targetPath || '.', (err, absPath) => {
        if (err) reject(err);
        else resolve(absPath);
      });
    });

    const entries = await new Promise<FileEntryWithStats[]>((resolve, reject) => {
      sftp.readdir(resolvedPath, (err, list) => {
        if (err) reject(err);
        else resolve(list);
      });
    });

    const dirs: DirNode[] = [];
    const files: FileEntry[] = [];

    for (const item of entries) {
      if (item.filename === '.' || item.filename === '..') continue;
      const isDir = (item.attrs.mode & 0o170000) === 0o040000;
      if (isDir) {
        dirs.push({ name: item.filename, dirs: [], files: [] });
      } else {
        files.push({
          name: item.filename,
          size: formatSize(item.attrs.size),
          mtime: formatMtime(item.attrs.mtime),
        });
      }
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a.name.localeCompare(b.name));

    return {
      path: resolvedPath,
      node: { name: path.posix.basename(resolvedPath) || '/', dirs, files },
    };
  } finally {
    client.end();
  }
}

export async function sftpReadTextFile(
  deviceId: string,
  filePath: string,
  maxBytes = 512 * 1024,
): Promise<{ content: string; truncated: boolean }> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    const buf = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      const stream = sftp.createReadStream(filePath, { start: 0, end: maxBytes });
      stream.on('data', (chunk: Buffer) => {
        total += chunk.length;
        chunks.push(chunk);
      });
      stream.on('error', reject);
      stream.on('end', () => resolve(Buffer.concat(chunks)));
    });
    const truncated = buf.length > maxBytes;
    const sliced = truncated ? buf.subarray(0, maxBytes) : buf;
    return { content: sliced.toString('utf8'), truncated };
  } finally {
    client.end();
  }
}

export async function sftpMkdir(deviceId: string, dirPath: string): Promise<void> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    await new Promise<void>((resolve, reject) => {
      sftp.mkdir(dirPath, (err) => (err ? reject(err) : resolve()));
    });
  } finally {
    client.end();
  }
}

export async function sftpWriteFile(
  deviceId: string,
  filePath: string,
  data: Buffer,
): Promise<void> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    await new Promise<void>((resolve, reject) => {
      const stream = sftp.createWriteStream(filePath);
      stream.on('error', reject);
      stream.on('close', () => resolve());
      stream.end(data);
    });
  } finally {
    client.end();
  }
}

export async function sftpRename(deviceId: string, from: string, to: string): Promise<void> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    await new Promise<void>((resolve, reject) => {
      sftp.rename(from, to, (err) => (err ? reject(err) : resolve()));
    });
  } finally {
    client.end();
  }
}

export async function sftpRemove(deviceId: string, target: string): Promise<void> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    await new Promise<void>((resolve, reject) => {
      sftp.unlink(target, (err) => {
        if (!err) {
          resolve();
          return;
        }
        sftp.rmdir(target, (err2) => (err2 ? reject(err2) : resolve()));
      });
    });
  } finally {
    client.end();
  }
}

export async function sftpChmod(deviceId: string, target: string, mode: number): Promise<void> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    await new Promise<void>((resolve, reject) => {
      sftp.chmod(target, mode, (err) => (err ? reject(err) : resolve()));
    });
  } finally {
    client.end();
  }
}

export async function sftpStatSize(deviceId: string, target: string): Promise<number> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    return await new Promise<number>((resolve, reject) => {
      sftp.stat(target, (err, stats) => (err ? reject(err) : resolve(Number(stats.size) || 0)));
    });
  } finally {
    client.end();
  }
}

export async function sftpDownloadStream(
  deviceId: string,
  target: string,
  dest: NodeJS.WritableStream,
): Promise<void> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    await new Promise<void>((resolve, reject) => {
      const src = sftp.createReadStream(target);
      let settled = false;
      let finished = false;
      const done = () => {
        finished = true;
        if (settled) return;
        settled = true;
        resolve();
      };
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      src.on('error', fail);
      dest.on('error', fail);
      dest.on('finish', done);
      dest.on('close', () => {
        if (!finished) fail(new Error('download aborted'));
      });
      src.pipe(dest);
    });
  } finally {
    client.end();
  }
}

export async function sftpUploadStream(
  deviceId: string,
  target: string,
  source: NodeJS.ReadableStream,
): Promise<void> {
  const { client } = await connectSshClient(deviceId);
  try {
    const sftp = await openSftp(client);
    await new Promise<void>((resolve, reject) => {
      const out = sftp.createWriteStream(target);
      out.on('error', reject);
      out.on('close', () => resolve());
      source.on('error', reject);
      source.pipe(out);
    });
  } finally {
    client.end();
  }
}

export async function sshExecCommand(
  deviceId: string,
  command: string,
  cwd?: string,
  timeoutMs = 15000,
): Promise<{ exitCode: number | null; output: string }> {
  const { client } = await connectSshClient(deviceId);
  try {
    const fullCmd = cwd && cwd.trim()
      ? `cd ${JSON.stringify(cwd.trim())} && ${command}`
      : command;
    return await new Promise<{ exitCode: number | null; output: string }>((resolve, reject) => {
      let out = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        client.end();
        resolve({ exitCode: null, output: `${out}\n[Timed out after ${timeoutMs}ms]`.trim() });
      }, timeoutMs);

      client.exec(fullCmd, (err, stream) => {
        if (err || !stream) {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            reject(err || new Error('Failed to start SSH exec'));
          }
          return;
        }
        stream.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
          if (out.length > 16000) out = out.slice(-16000);
        });
        stream.stderr.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
          if (out.length > 16000) out = out.slice(-16000);
        });
        stream.on('close', (code: number | null) => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve({ exitCode: typeof code === 'number' ? code : 0, output: out.trim() });
          }
        });
      });
    });
  } finally {
    client.end();
  }
}

export async function computeEndpointFingerprint(host: string, port: number): Promise<string | null> {
  return new Promise((resolve) => {
    const client = new SshClient();
    let fp: string | null = null;
    client.on('error', () => resolve(fp));
    client.connect({
      host,
      port,
      username: 'probe',
      readyTimeout: 4000,
      hostHash: 'sha256',
      hostVerifier: (hash: string) => {
        fp = `SHA256:${hash}`;
        return false; // disconnect right after inspecting host key
      },
    });
    setTimeout(() => {
      client.end();
      resolve(fp);
    }, 4200);
  });
}

export function sha256Fingerprint(text: string): string {
  const h = crypto.createHash('sha256').update(text).digest('base64').replace(/=+$/, '');
  return `SHA256:${h}`;
}
