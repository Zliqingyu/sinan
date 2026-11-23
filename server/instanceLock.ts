import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LOCK_NAME = '.sinan.lock';
const activeReleases = new Set<() => void>();
let signalsInstalled = false;

function installSignalCleanup(): void {
  if (signalsInstalled) return;
  signalsInstalled = true;
  const cleanup = () => {
    for (const release of activeReleases) release();
    activeReleases.clear();
  };
  process.once('exit', cleanup);
  process.once('SIGINT', () => {
    cleanup();
    process.exit(130);
  });
  process.once('SIGTERM', () => {
    cleanup();
    process.exit(143);
  });
}

export class InstanceLockError extends Error {}

function writeLock(lockPath: string): void {
  const fd = fs.openSync(lockPath, 'wx', 0o600);
  try {
    fs.writeFileSync(
      fd,
      JSON.stringify({
        pid: process.pid,
        host: os.hostname(),
        startedAt: new Date().toISOString(),
      }),
      'utf8',
    );
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * 一个 data 目录只允许一个 Hub 进程。SQLite 能处理并发写，但 Knowledge 是
 * “文件 + 索引”，两个进程同时改同一文件会变成 last-write-wins。
 * 不同 SINAN_DATA_DIR 可以并行（开发/生产分开）。
 */
export function acquireDataDirLock(dataDir: string): () => void {
  fs.mkdirSync(dataDir, { recursive: true });
  const lockPath = path.join(dataDir, LOCK_NAME);

  const tryCreate = (): boolean => {
    try {
      writeLock(lockPath);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      return false;
    }
  };

  if (!tryCreate()) {
    let existingPid = 0;
    let existingHost = '';
    try {
      const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as {
        pid?: unknown;
        host?: unknown;
      };
      existingPid = Number(raw.pid) || 0;
      existingHost = typeof raw.host === 'string' ? raw.host : '';
    } catch {
      existingPid = 0;
    }
    // 从别的机器复制过来的 data 目录，PID 在本机没有意义，直接视为 stale
    const sameHost = !existingHost || existingHost === os.hostname();
    if (sameHost && existingPid === process.pid) {
      throw new InstanceLockError(`Sinan data dir is already locked by this process: ${dataDir}`);
    }
    if (sameHost && existingPid && pidAlive(existingPid)) {
      throw new InstanceLockError(
        `Sinan is already running for ${dataDir} (pid ${existingPid}). Stop it first, or use a different SINAN_DATA_DIR.`,
      );
    }
    // 崩溃留下的 stale lock：确认 pid 不存在后回收
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore
    }
    if (!tryCreate()) {
      throw new InstanceLockError(`Could not acquire Sinan data lock: ${dataDir}`);
    }
  }

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeReleases.delete(release);
    try {
      const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: unknown };
      if (Number(raw.pid) === process.pid) fs.unlinkSync(lockPath);
    } catch {
      // lock already gone / unreadable
    }
  };
  activeReleases.add(release);
  installSignalCleanup();
  return release;
}
