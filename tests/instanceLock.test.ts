import { test } from 'node:test';
import assert from 'node:assert/strict';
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
