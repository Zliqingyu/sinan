import crypto from 'node:crypto';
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

/** Linux 的 /proc/<pid>/stat 第 22 项是进程启动 tick，用来识别 PID 复用。 */
function processStartTicks(pid: number): string | null {
  try {
    if (process.platform !== 'linux') return null;
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 1).trim().split(/\s+/);
    return fields[19] || null;
  } catch {
    return null;
  }
}

function writeLock(lockPath: string): void {
  // 先写完整内容到临时文件，再用 link 的独占创建语义原子发布：
  // 并发启动者要么看不到锁，要么看到完整 JSON，不会把空锁当 stale 删掉。
  const tmpPath = `${lockPath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const fd = fs.openSync(tmpPath, 'wx', 0o600);
  try {
    fs.writeFileSync(
      fd,
      JSON.stringify({
        pid: process.pid,
        host: os.hostname(),
        startedAt: new Date().toISOString(),
        startTicks: processStartTicks(process.pid),
      }),
      'utf8',
    );
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.linkSync(tmpPath, lockPath);
  } finally {
    fs.unlinkSync(tmpPath);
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
    let existingStartTicks: string | null = null;
    try {
      const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as {
        pid?: unknown;
        host?: unknown;
        startTicks?: unknown;
      };
      existingPid = Number(raw.pid) || 0;
      existingHost = typeof raw.host === 'string' ? raw.host : '';
      existingStartTicks =
        typeof raw.startTicks === 'string' || typeof raw.startTicks === 'number'
          ? String(raw.startTicks)
          : null;
    } catch {
      existingPid = 0;
      existingStartTicks = null;
    }
    // 从别的机器复制过来的 data 目录，PID 在本机没有意义，直接视为 stale
    const sameHost = !existingHost || existingHost === os.hostname();
    const liveStartTicks = existingPid ? processStartTicks(existingPid) : null;
    const pidReused = Boolean(
      existingStartTicks && liveStartTicks && existingStartTicks !== liveStartTicks,
    );
    if (sameHost && !pidReused && existingPid === process.pid) {
      throw new InstanceLockError(`Sinan data dir is already locked by this process: ${dataDir}`);
    }
    if (sameHost && !pidReused && existingPid && pidAlive(existingPid)) {
      throw new InstanceLockError(
        `Sinan is already running for ${dataDir} (pid ${existingPid}). Stop it first, or use a different SINAN_DATA_DIR.`,
      );
    }
    // 崩溃留下的 stale lock：先用独占创建的 guard 串行化回收，再比对内容决定是否真的回收。
    const guardPath = `${lockPath}.reclaim-guard`;
    const rawText = fs.readFileSync(lockPath, 'utf8');
    let ownsGuard = false;
    let guardFd = -1;
    try {
      try {
        guardFd = fs.openSync(guardPath, 'wx', 0o600);
        ownsGuard = true;
        fs.writeFileSync(guardFd, String(process.pid));
        fs.fsyncSync(guardFd);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        // 上一次回收被 SIGKILL 打断会留下 guard；PID 已死就直接清理再抢一次。
        let guardPid = 0;
        try {
          guardPid = Number(fs.readFileSync(guardPath, 'utf8').trim()) || 0;
        } catch {
          // guard 已消失，按等待逻辑重试
        }
        if (!guardPid || !pidAlive(guardPid)) {
          try {
            fs.unlinkSync(guardPath);
            guardFd = fs.openSync(guardPath, 'wx', 0o600);
            ownsGuard = true;
            fs.writeFileSync(guardFd, String(process.pid));
            fs.fsyncSync(guardFd);
          } catch {
            // 别的进程先抢到了 guard，走下面的等待逻辑
          }
        }
        if (!ownsGuard) {
        const deadline = Date.now() + 2000;
        while (fs.existsSync(guardPath) && Date.now() < deadline) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
        }
        if (fs.existsSync(guardPath)) {
          throw new InstanceLockError(`Could not reclaim stale lock (guard stuck): ${dataDir}`);
        }
        }
      }
      if (ownsGuard) {
        fs.closeSync(guardFd);
        guardFd = -1;
        // 内容变了说明别人已经重建锁，不能把新锁删掉
        if (fs.readFileSync(lockPath, 'utf8') === rawText) fs.unlinkSync(lockPath);
      }
      if (!tryCreate()) {
        throw new InstanceLockError(`Could not acquire Sinan data lock: ${dataDir}`);
      }
    } finally {
      if (guardFd >= 0) fs.closeSync(guardFd);
      if (ownsGuard) {
        try {
          fs.unlinkSync(guardPath);
        } catch {
          // ignore
        }
      }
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
