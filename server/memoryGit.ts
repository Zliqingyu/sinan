import { execFile } from 'node:child_process';
import { getKv, setKv } from './db.ts';

export interface MemoryGitConfig {
  enabled: boolean;
  remote: string;
  branch: string;
  lastSyncAt?: string;
}

const KEY = 'memoryGitConfig';
let timer: NodeJS.Timeout | null = null;

export function getMemoryGitConfig(): MemoryGitConfig {
  const cfg = getKv<Partial<MemoryGitConfig>>(KEY);
  return {
    enabled: Boolean(cfg?.enabled),
    remote: (cfg?.remote || '').trim(),
    branch: (cfg?.branch || 'main').trim() || 'main',
    lastSyncAt: cfg?.lastSyncAt,
  };
}

export function setMemoryGitConfig(patch: Partial<MemoryGitConfig>): MemoryGitConfig {
  const next = {
    ...getMemoryGitConfig(),
    ...patch,
    branch: (patch.branch || getMemoryGitConfig().branch || 'main').trim() || 'main',
  };
  setKv(KEY, next);
  return next;
}

function run(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: 30000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message || 'git failed').trim().slice(0, 400)));
      else resolve(stdout.trim());
    });
  });
}

export interface GitSyncResult {
  ok: boolean;
  skipped?: boolean;
  committed?: boolean;
  pushed?: boolean;
  message: string;
}

/** Commit and (optionally) push the memory repo. Never runs unless the user enabled it. */
export async function syncMemoryRepo(home: string): Promise<GitSyncResult> {
  const cfg = getMemoryGitConfig();
  if (!cfg.enabled) return { ok: true, skipped: true, message: 'git sync is disabled' };
  try {
    await run(home, ['rev-parse', '--is-inside-work-tree']);
  } catch {
    return { ok: false, message: '记忆目录不是 git 仓库' };
  }
  try {
    await run(home, ['add', '-A']);
    let committed = false;
    try {
      await run(home, ['commit', '-m', `memory: sinan sync ${new Date().toISOString()}`]);
      committed = true;
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      if (!/nothing to commit|no changes added|working tree clean/i.test(text)) {
        return { ok: false, message: text };
      }
    }
    let pushed = false;
    if (cfg.remote) {
      await run(home, ['push', cfg.remote, `HEAD:${cfg.branch}`]);
      pushed = true;
    }
    setMemoryGitConfig({ lastSyncAt: new Date().toISOString() });
    return {
      ok: true,
      committed,
      pushed,
      message: pushed ? '已提交并推送' : committed ? '已提交（未配置远端）' : '没有新改动',
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'git sync failed' };
  }
}

/** Debounced background sync used after memory writes. No-op unless enabled. */
export function scheduleMemorySync(home: string, delayMs = 10_000): void {
  if (!getMemoryGitConfig().enabled) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void syncMemoryRepo(home);
  }, delayMs);
}
