import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireDataDirLock, InstanceLockError } from '../server/instanceLock.ts';

test('同一 data 目录第二次启动被拒绝', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-'));
  const release = acquireDataDirLock(dir);
  assert.throws(
    () => acquireDataDirLock(dir),
    (err: unknown) =>
      err instanceof InstanceLockError && /already locked|already running/.test(err.message),
  );
  release();
  const release2 = acquireDataDirLock(dir);
  release2();
});

test('不同 data 目录可以并行', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-a-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-b-'));
  const releaseA = acquireDataDirLock(a);
  const releaseB = acquireDataDirLock(b);
  releaseA();
  releaseB();
});

test('从别的机器复制来的 lock 不会误锁', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-other-host-'));
  fs.writeFileSync(
    path.join(dir, '.sinan.lock'),
    JSON.stringify({
      pid: process.pid,
      host: 'some-other-host',
      startedAt: new Date(0).toISOString(),
    }),
  );
  const release = acquireDataDirLock(dir);
  release();
});

test('崩溃留下的 stale lock 会被回收', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-stale-'));
  fs.writeFileSync(
    path.join(dir, '.sinan.lock'),
    JSON.stringify({ pid: 99999999, host: os.hostname(), startedAt: new Date(0).toISOString() }),
  );
  const release = acquireDataDirLock(dir);
  release();
});

test('并发启动时，另一个进程不会读到只创建了一半的锁文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-race-'));
  const lockPath = path.join(dir, '.sinan.lock');
  const original = fs.writeFileSync;
  let sawIncompleteLock = false;
  (fs as unknown as { writeFileSync: typeof fs.writeFileSync }).writeFileSync = ((
    target: Parameters<typeof fs.writeFileSync>[0],
    ...rest: unknown[]
  ) => {
    if (typeof target === 'number') {
      let fdPath = '';
      try {
        fdPath = fs.readlinkSync(`/proc/self/fd/${target}`);
      } catch {
        // 非 Linux 上跳过探测
      }
      if (fdPath === lockPath && fs.existsSync(lockPath)) {
        sawIncompleteLock = fs.readFileSync(lockPath, 'utf8').length === 0;
      }
    }
    return (original as (...args: unknown[]) => void)(target, ...rest);
  }) as typeof fs.writeFileSync;
  try {
    const release = acquireDataDirLock(dir);
    release();
  } finally {
    fs.writeFileSync = original;
  }
  assert.equal(sawIncompleteLock, false, '锁文件必须在 JSON 完整写入后才对并发进程可见');
});

test('多个进程同时启动时只有一个拿到锁', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-concurrent-'));
  const moduleUrl = new URL('../server/instanceLock.ts', import.meta.url).href;
  const code = `
    import fs from 'node:fs';
    const { acquireDataDirLock } = await import(${JSON.stringify(moduleUrl)});
    const [dir, result, releaseFile] = process.argv.slice(1);
    try {
      const release = acquireDataDirLock(dir);
      fs.writeFileSync(result, 'acquired');
      while (!fs.existsSync(releaseFile)) await new Promise((r) => setTimeout(r, 20));
      release();
    } catch (err) {
      fs.writeFileSync(result, 'blocked:' + (err?.message || err));
    }
  `;
  const results = Array.from({ length: 4 }, (_, i) => path.join(dir, `result-${i}`));
  const releaseFile = path.join(dir, 'release');
  const children = results.map(
    (result) =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ['--import', 'tsx', '--input-type=module', '-e', code, dir, result, releaseFile],
          { stdio: ['ignore', 'ignore', 'pipe'] },
        );
        let stderr = '';
        child.stderr.on('data', (chunk) => {
          stderr += String(chunk);
        });
        child.on('error', reject);
        child.on('close', (code) =>
          code === 0 ? resolve() : reject(new Error(`child exited ${code}: ${stderr}`)),
        );
      }),
  );
  try {
    for (let i = 0; i < 500 && results.some((r) => !fs.existsSync(r)); i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(results.every((r) => fs.existsSync(r)), '所有并发启动进程都应完成决策');
    const outcomes = results.map((r) => fs.readFileSync(r, 'utf8'));
    assert.equal(outcomes.filter((o) => o === 'acquired').length, 1, '并发启动只能有一个成功者');
    assert.equal(
      outcomes.filter((o) => o.startsWith('blocked:')).length,
      3,
      '其余进程必须被现有锁拒绝',
    );
  } finally {
    fs.writeFileSync(releaseFile, 'go');
    await Promise.all(children);
  }
});

test('并发回收过期锁时只有一个进程拿到锁', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-stale-race-'));
  const lockPath = path.join(dir, '.sinan.lock');
  fs.writeFileSync(
    lockPath,
    JSON.stringify({ pid: 999999, host: os.hostname(), startedAt: new Date(0).toISOString(), startTicks: '0' }),
  );

  let reentered = false;
  let second = 'not-run';
  let secondRelease: (() => void) | null = () => {};
  const originalOpen = fs.openSync;
  const interleave = () => {
    if (reentered) return;
    reentered = true;
    try {
      secondRelease = acquireDataDirLock(dir);
      second = 'acquired';
    } catch {
      second = 'blocked';
    }
  };
  (fs as unknown as { openSync: typeof fs.openSync }).openSync = ((
    target: string,
    flags: string | number,
    ...rest: unknown[]
  ) => {
    if (String(target) === `${lockPath}.reclaim-guard` && String(flags).includes('x')) interleave();
    return (originalOpen as (...args: unknown[]) => number)(target, flags, ...rest);
  }) as typeof fs.openSync;

  let firstRelease: (() => void) | null = () => {};
  try {
    const first = (() => {
      try {
        firstRelease = acquireDataDirLock(dir);
        return 'acquired';
      } catch {
        return 'blocked';
      }
    })();
    assert.equal([first, second].filter((o) => o === 'acquired').length, 1, `${first}/${second}`);
  } finally {
    firstRelease?.();
    secondRelease?.();
    fs.openSync = originalOpen;
  }
});

test('崩溃残留的回收 guard 不会永久挡住启动', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-guard-'));
  fs.writeFileSync(
    path.join(dir, '.sinan.lock'),
    JSON.stringify({ pid: 999999, host: os.hostname(), startedAt: new Date(0).toISOString(), startTicks: '0' }),
  );
  fs.writeFileSync(path.join(dir, '.sinan.lock.reclaim-guard'), '999999');
  const release = acquireDataDirLock(dir);
  release();
  assert.equal(fs.existsSync(path.join(dir, '.sinan.lock.reclaim-guard')), false);
});

test('PID 被复用后旧锁不再误挡新进程', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-lock-reuse-'));
  fs.writeFileSync(
    path.join(dir, '.sinan.lock'),
    JSON.stringify({
      pid: process.pid,
      host: os.hostname(),
      startedAt: new Date(0).toISOString(),
      startTicks: '1',
    }),
  );
  const release = acquireDataDirLock(dir);
  release();
});
