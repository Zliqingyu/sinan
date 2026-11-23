import { execFile } from 'node:child_process';
import type { DatabaseSync } from 'node:sqlite';
import { getDevicePublic, listDevices } from '../../db.ts';
import { requestAgentExec } from '../../agentHub.ts';
import { sshExecCommand } from '../../sshManager.ts';
import { isMachineLayerEnabled } from '../migrations.ts';
import { getLocalMachineId, machineExists } from '../identity.ts';
import {
  getCollector,
  type CollectorResult,
  type CommandResult,
  type FactPlatform,
  type FactRunner,
  type FactSection,
  type FactStatus,
} from './collectors.ts';

export type { FactPlatform, FactSection, FactStatus } from './collectors.ts';

export interface FactSnapshot {
  id: number;
  machineId: string;
  section: FactSection;
  observedMs: number;
  source: string;
  status: FactStatus;
  expiresMs: number | null;
  collectorVersion: string;
  data: Record<string, unknown>;
  stale: boolean;
}

export interface FactView {
  section: FactSection;
  latest_valid: FactSnapshot | null;
  latest_attempt: FactSnapshot | null;
}

const SECTION_LIST = [
  'system',
  'storage',
  'network',
  'services',
  'containers',
  'gpu',
] as FactSection[];

const FACTS_TTL_MS = 6 * 3600_000;
const FACTS_RETAIN_PER_SECTION = 20;
const inFlightCollections = new Map<string, Promise<FactSnapshot[]>>();

export function factsLayerReady(db: DatabaseSync): boolean {
  if (!isMachineLayerEnabled(db)) return false;
  try {
    const failed = db
      .prepare("SELECT value FROM kv_store WHERE key IN ('machineLayerInit','machineFactsInit')")
      .all() as Array<{ value: string }>;
    for (const row of failed) {
      try {
        if ((JSON.parse(row.value) as { status?: string }).status === 'failed') return false;
      } catch {
        // ignore malformed status
      }
    }
    const table = db
      .prepare("SELECT 1 as ok FROM sqlite_master WHERE name = 'machine_facts'")
      .get() as { ok: number } | undefined;
    return Boolean(table?.ok);
  } catch {
    return false;
  }
}

function classifyExec(result: { exitCode: number | null; output: string }): CommandResult {
  const output = String(result.output || '');
  if (/\[Timed out after \d+ms\]/.test(output) || result.exitCode === null) {
    return { status: 'timeout', stdout: '', stderr: output };
  }
  if (result.exitCode === 0) return { status: 'ok', stdout: output };
  if (
    /command not found|not found in \$PATH|No such file or directory|is not recognized as an internal|The term .* is not recognized/i.test(
      output,
    )
  ) {
    return { status: 'unsupported', stdout: '', stderr: output };
  }
  if (/permission denied|operation not permitted/i.test(output)) {
    return { status: 'permission', stdout: '', stderr: output };
  }
  return { status: 'unreachable', stdout: '', stderr: output };
}

const platformCache = new WeakMap<FactRunner, Promise<FactPlatform>>();

async function detectPlatform(runner: FactRunner): Promise<FactPlatform> {
  const declared = runner.platform;
  if (declared === 'win32' || declared === 'darwin') return declared;
  const cached = platformCache.get(runner);
  if (cached) return cached;
  const task = (async (): Promise<FactPlatform> => {
    const uname = await runner.run('uname -s');
    if (uname.status === 'ok') {
      const text = uname.stdout.toLowerCase();
      if (text.includes('darwin')) return 'darwin';
      if (text.includes('linux')) return 'linux';
      if (/mingw|cygwin|msys/.test(text)) return 'win32';
    }
    const ps = await runner.run('powershell -NoProfile -NonInteractive -Command "$env:OS"');
    if (ps.status === 'ok' && /windows/i.test(ps.stdout)) return 'win32';
    const ver = await runner.run('cmd /c ver');
    if (ver.status === 'ok' && /windows/i.test(ver.stdout)) return 'win32';
    return declared || 'linux';
  })();
  platformCache.set(runner, task);
  return task;
}

function withPlatform(runner: FactRunner, platform: FactPlatform): FactRunner {
  if (runner.platform === platform) return runner;
  return { ...runner, platform };
}

function agentRunner(deviceId: string, platform: FactPlatform): FactRunner {
  return {
    platform,
    async run(command) {
      try {
        return classifyExec(await requestAgentExec(deviceId, command, undefined, 5000));
      } catch (err) {
        const message = err instanceof Error ? err.message : 'agent unavailable';
        return {
          status: /timeout/i.test(message) ? 'timeout' : 'unreachable',
          stdout: '',
          stderr: message,
        };
      }
    },
  };
}

function sshRunner(deviceId: string, platform: FactPlatform): FactRunner {
  return {
    platform,
    async run(command) {
      try {
        return classifyExec(await sshExecCommand(deviceId, command, undefined, 5000));
      } catch (err) {
        const message = err instanceof Error ? err.message : 'ssh unavailable';
        return {
          status: /timeout/i.test(message) ? 'timeout' : 'unreachable',
          stdout: '',
          stderr: message,
        };
      }
    },
  };
}

function runnerForDevice(deviceId: string): FactRunner | null {
  const device = getDevicePublic(deviceId);
  if (!device) return null;
  const platform: FactPlatform =
    device.os === 'Windows' ? 'win32' : device.os === 'macOS' ? 'darwin' : 'linux';
  const ssh = device.keyPath ? sshRunner(device.id, platform) : null;
  if (!device.agentConnected) return ssh;
  const agent = agentRunner(device.id, platform);
  if (!ssh) return agent;
  return {
    platform,
    async run(command) {
      const result = await agent.run(command);
      // Agent 通道不可达时回退 SSH；命令本身的 unsupported/permission 不重试
      return result.status === 'unreachable' ? ssh.run(command) : result;
    },
  };
}

function localRunner(platform: FactPlatform): FactRunner {
  const executable = platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : '/bin/sh';
  return {
    platform,
    run(command) {
      const args = platform === 'win32' ? ['/d', '/s', '/c', command] : ['-c', command];
      return new Promise<CommandResult>((resolve) => {
        execFile(
          executable,
          args,
          { timeout: 5000, maxBuffer: 1024 * 1024 },
          (err, stdout, stderr) => {
            if (!err) {
              resolve({ status: 'ok', stdout: String(stdout || '') });
              return;
            }
            const code = (err as NodeJS.ErrnoException & { code?: string | number }).code;
            const message = String(stderr || err.message || '');
            if (code === 'ENOENT') {
              resolve({ status: 'unsupported', stdout: '', stderr: message });
            } else if (err.killed || err.signal) {
              resolve({ status: 'timeout', stdout: '', stderr: message });
            } else if (/permission denied|operation not permitted/i.test(message)) {
              resolve({ status: 'permission', stdout: '', stderr: message });
            } else if (
              String(code) === '127' ||
              /not found|is not recognized as an internal|The term .* is not recognized/i.test(message)
            ) {
              resolve({ status: 'unsupported', stdout: '', stderr: message });
            } else {
              resolve({ status: 'unreachable', stdout: '', stderr: message });
            }
          },
        );
      });
    },
  };
}

function runnerForMachine(db: DatabaseSync, machineId: string): FactRunner | null {
  if (machineId === getLocalMachineId(db)) {
    return localRunner(
      process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux',
    );
  }
  const devices = listDevices().filter((d) => d.machineId === machineId && !d.sec?.revoked);
  const runners = devices
    .map((d) => runnerForDevice(d.id))
    .filter((r): r is FactRunner => Boolean(r));
  if (!runners.length) return null;
  if (runners.length === 1) return runners[0];
  // 同一台机器可能有多条连接：一条不可达时换下一条
  return {
    platform: runners[0]?.platform || 'linux',
    async run(command) {
      let last: CommandResult = { status: 'unreachable', stdout: '', stderr: 'no connection' };
      for (const runner of runners) {
        const result = await runner.run(command);
        if (result.status !== 'unreachable' && result.status !== 'timeout') return result;
        last = result;
      }
      return last;
    },
  };
}

function machineDevices(machineId: string): string[] {
  return listDevices()
    .filter((d) => d.machineId === machineId && !d.sec?.revoked)
    .map((d) => d.id);
}

function rowToSnapshot(row: Record<string, unknown>, now: number): FactSnapshot {
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(String(row.data_json || '{}')) as Record<string, unknown>;
  } catch {
    data = {};
  }
  const expiresMs = row.expires_ms == null ? null : Number(row.expires_ms);
  return {
    id: Number(row.id),
    machineId: String(row.machine_id),
    section: String(row.section) as FactSection,
    observedMs: Number(row.observed_ms),
    source: String(row.source),
    status: String(row.status) as FactStatus,
    expiresMs: Number.isFinite(expiresMs as number) ? expiresMs : null,
    collectorVersion: String(row.collector_version || ''),
    data,
    stale: expiresMs != null && Number(expiresMs) < now,
  };
}

function insertFact(
  db: DatabaseSync,
  machineId: string,
  section: FactSection,
  result: CollectorResult,
  version: string,
): FactSnapshot {
  const now = Date.now();
  const expiresMs = result.status === 'success' ? now + FACTS_TTL_MS : null;
  let id = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const info = db
      .prepare(
        `INSERT INTO machine_facts
          (machine_id, section, observed_ms, source, status, expires_ms, collector_version, data_json)
         VALUES (?, ?, ?, 'collector', ?, ?, ?, ?)`,
      )
      .run(
        machineId,
        section,
        now,
        result.status,
        expiresMs,
        version,
        JSON.stringify(result.data || {}),
      );
    db.prepare(
      `DELETE FROM machine_facts
       WHERE machine_id = ? AND section = ?
         AND id NOT IN (
           SELECT id FROM machine_facts
           WHERE machine_id = ? AND section = ?
           ORDER BY observed_ms DESC, id DESC LIMIT ?
         )
         AND id NOT IN (
           SELECT id FROM machine_facts
           WHERE machine_id = ? AND section = ? AND status = 'success'
           ORDER BY observed_ms DESC, id DESC LIMIT 1
         )`,
    ).run(
      machineId,
      section,
      machineId,
      section,
      FACTS_RETAIN_PER_SECTION,
      machineId,
      section,
    );
    db.exec('COMMIT');
    id = Number(info.lastInsertRowid);
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
  return {
    id,
    machineId,
    section,
    observedMs: now,
    source: 'collector',
    status: result.status,
    expiresMs,
    collectorVersion: version,
    data: result.data || {},
    stale: false,
  };
}

function assertReady(db: DatabaseSync): void {
  if (!factsLayerReady(db)) throw new Error('facts_unavailable');
}

export async function collectSection(
  db: DatabaseSync,
  machineId: string,
  section: FactSection,
  runner?: FactRunner,
): Promise<FactSnapshot> {
  assertReady(db);
  if (!machineExists(db, machineId)) throw new Error('machine_not_found');
  const collector = getCollector(section);
  if (!collector) throw new Error('unsupported_section');
  const baseRunner =
    runner ||
    runnerForMachine(db, machineId) || {
      async run(): Promise<CommandResult> {
        return { status: 'unreachable', stdout: '', stderr: 'no connection' };
      },
    };
  const effectiveRunner = withPlatform(baseRunner, await detectPlatform(baseRunner));
  let result: CollectorResult;
  try {
    result = await collector.collect(effectiveRunner);
  } catch (err) {
    result = {
      status: 'parse_error',
      data: { error: err instanceof Error ? err.message.slice(0, 300) : 'collector failed' },
    };
  }
  return insertFact(db, machineId, section, result, collector.version);
}

export async function collectFacts(
  db: DatabaseSync,
  machineId: string,
  sections?: FactSection[],
  runner?: FactRunner,
): Promise<FactSnapshot[]> {
  assertReady(db);
  if (!machineExists(db, machineId)) throw new Error('machine_not_found');
  const wanted = (sections?.length ? sections : SECTION_LIST).filter((s) =>
    SECTION_LIST.includes(s),
  );
  const baseRunner =
    runner ||
    runnerForMachine(db, machineId) || {
      async run(): Promise<CommandResult> {
        return { status: 'unreachable', stdout: '', stderr: 'no connection' };
      },
    };
  if (runner) {
    return Promise.all(wanted.map((section) => collectSection(db, machineId, section, baseRunner)));
  }
  const key = `${machineId}|${wanted.join(',')}`;
  const existing = inFlightCollections.get(key);
  if (existing) return existing;
  const task = Promise.all(wanted.map((section) => collectSection(db, machineId, section, baseRunner))).finally(
    () => {
      if (inFlightCollections.get(key) === task) inFlightCollections.delete(key);
    },
  );
  inFlightCollections.set(key, task);
  return task;
}

function latestRow(
  db: DatabaseSync,
  machineId: string,
  section: FactSection,
  onlySuccess: boolean,
): Record<string, unknown> | undefined {
  return db
    .prepare(
      `SELECT * FROM machine_facts
       WHERE machine_id = ? AND section = ?${onlySuccess ? " AND status = 'success'" : ''}
       ORDER BY observed_ms DESC, id DESC LIMIT 1`,
    )
    .get(machineId, section) as Record<string, unknown> | undefined;
}

export function getFact(
  db: DatabaseSync,
  machineId: string,
  section: FactSection,
): FactView {
  assertReady(db);
  if (!machineExists(db, machineId)) throw new Error('machine_not_found');
  const now = Date.now();
  const valid = latestRow(db, machineId, section, true);
  const attempt = latestRow(db, machineId, section, false);
  return {
    section,
    latest_valid: valid ? rowToSnapshot(valid, now) : null,
    latest_attempt: attempt ? rowToSnapshot(attempt, now) : null,
  };
}

export function getFactHistory(
  db: DatabaseSync,
  machineId: string,
  section: FactSection,
  limit = 20,
): FactSnapshot[] {
  assertReady(db);
  if (!machineExists(db, machineId)) throw new Error('machine_not_found');
  const rows = db
    .prepare(
      `SELECT * FROM machine_facts
       WHERE machine_id = ? AND section = ?
       ORDER BY observed_ms DESC, id DESC LIMIT ?`,
    )
    .all(machineId, section, Math.min(100, Math.max(1, Math.round(limit)))) as Array<
    Record<string, unknown>
  >;
  const now = Date.now();
  return rows.map((row) => rowToSnapshot(row, now));
}

export function listFacts(db: DatabaseSync, machineId: string): FactView[] {
  assertReady(db);
  if (!machineExists(db, machineId)) throw new Error('machine_not_found');
  return SECTION_LIST.map((section) => getFact(db, machineId, section));
}

export function allSections(): FactSection[] {
  return [...SECTION_LIST];
}

let schedulerRunning = false;

/** 每 6 小时采集一次；只有存在可用连接（Agent 或 SSH）的机器才采。 */
export function startFactsScheduler(
  db: DatabaseSync,
  intervalMs = 6 * 3600_000,
): () => void {
  const run = async () => {
    if (schedulerRunning || !factsLayerReady(db)) return;
    schedulerRunning = true;
    try {
      const machines = new Set(
        listDevices()
          .map((d) => d.machineId)
          .filter((id): id is string => Boolean(id)),
      );
      const localMachineId = getLocalMachineId(db);
      if (localMachineId) machines.add(localMachineId);
      for (const machineId of machines) {
        if (!machineExists(db, machineId)) continue;
        const hasTransport =
          machineId === localMachineId ||
          machineDevices(machineId).some((id) => {
            const device = getDevicePublic(id);
            return Boolean(device && (device.agentConnected || device.keyPath));
          });
        if (!hasTransport) continue;
        try {
          await collectFacts(db, machineId);
        } catch (err) {
          console.warn(
            '[machine-facts] collect failed:',
            machineId,
            err instanceof Error ? err.message : err,
          );
        }
      }
    } finally {
      schedulerRunning = false;
    }
  };
  const initial = setTimeout(() => void run(), 30_000);
  initial.unref?.();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref?.();
  return () => {
    clearTimeout(initial);
    clearInterval(timer);
  };
}
