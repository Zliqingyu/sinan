// 按需控制解锁：只在用户真正操作设备时校验 B 侧配对口令。
// 明文口令只用于校验，不进日志、不进错误响应；记住时只落 KV 中的密文。
import { encryptSecret } from './crypto.ts';
import { getDbHandle, getDevicePublic, getKv, setKv } from './db.ts';
import { normalizeHostName } from './hostNames.ts';
import { verifyPairingPassword } from './pairingPassword.ts';
import { sshExecCommand } from './sshManager.ts';

/** agentHub 的 pending pair_request 列表（含 salt/hash，不下发浏览器）。 */
const PAIR_REQUESTS_KEY = 'pairingV2Pending';
export const REMEMBERED_KEY_PREFIX = 'deviceUnlock:remembered:';
export const ATTEMPTS_KEY_PREFIX = 'deviceUnlock:attempts:';
export const COOLDOWN_KEY_PREFIX = 'deviceUnlock:cooldown:';
const REMOTE_PAIRING_COMMAND = 'cat "${SINAN_AGENT_CONFIG_DIR:-$HOME/.sinan-agent}/pairing.json"';
const MAX_ATTEMPTS = 5;
const COOLDOWN_MS = 5 * 60_000;

export interface UnlockStatus {
  unlocked: boolean;
  remembered: boolean;
}

export interface UnlockResult {
  ok: boolean;
  error?: string;
  attemptsLeft?: number;
  remembered?: boolean;
}

interface PairingRecord {
  salt: string;
  hash: string;
}

/** 测试可替换校验器、SSH、KV 与时钟；默认实现走真实的 scrypt/SSH/数据库。 */
export interface DeviceUnlockDeps {
  hasAgentToken(deviceId: string): boolean;
  getKv<T>(key: string): T | null;
  setKv(key: string, value: unknown): void;
  getDeviceHostname(deviceId: string): string;
  sshExec(
    deviceId: string,
    command: string,
  ): Promise<{ exitCode: number | null; output: string }>;
  verify(hash: string, salt: string, input: string): boolean;
  encrypt(plaintext: string): string;
  now(): number;
}

export interface DeviceUnlockApi {
  getUnlockStatus(deviceId: string): UnlockStatus;
  unlockDevice(deviceId: string, password: string, remember: boolean): Promise<UnlockResult>;
}

function defaultDeviceHostname(deviceId: string): string {
  const device = getDevicePublic(deviceId);
  return device?.remoteHostname || device?.name || '';
}

function defaultHasAgentToken(deviceId: string): boolean {
  try {
    const row = getDbHandle()
      .prepare('SELECT agent_token_hash FROM devices WHERE id = ?')
      .get(deviceId) as { agent_token_hash?: string } | undefined;
    return Boolean(row?.agent_token_hash);
  } catch {
    return false;
  }
}

function pendingRecord(
  deps: DeviceUnlockDeps,
  deviceId: string,
): PairingRecord | null {
  const rows = deps.getKv<Array<Record<string, unknown>>>(PAIR_REQUESTS_KEY);
  if (!Array.isArray(rows)) return null;
  const hostname = normalizeHostName(deps.getDeviceHostname(deviceId));
  for (const row of rows) {
    if (!row || typeof row.salt !== 'string' || typeof row.hash !== 'string') continue;
    const candidate = normalizeHostName(String(row.hostname || row.name || ''));
    if ((hostname && candidate === hostname) || row.id === deviceId) {
      return { salt: row.salt, hash: row.hash };
    }
  }
  return null;
}

async function remoteRecord(
  deps: DeviceUnlockDeps,
  deviceId: string,
): Promise<PairingRecord | null> {
  const result = await deps.sshExec(deviceId, REMOTE_PAIRING_COMMAND);
  if (result.exitCode !== 0 || typeof result.output !== 'string') return null;
  try {
    const parsed = JSON.parse(result.output) as Partial<PairingRecord>;
    if (typeof parsed.salt === 'string' && parsed.salt && typeof parsed.hash === 'string' && parsed.hash) {
      return { salt: parsed.salt, hash: parsed.hash };
    }
  } catch {
    // 远端 pairing.json 缺失/损坏：当作无法校验，不当作口令猜错
  }
  return null;
}

export function createDeviceUnlock(overrides: Partial<DeviceUnlockDeps> = {}): DeviceUnlockApi {
  const deps: DeviceUnlockDeps = {
    hasAgentToken: defaultHasAgentToken,
    getKv,
    setKv,
    getDeviceHostname: defaultDeviceHostname,
    sshExec: (id, command) => sshExecCommand(id, command),
    verify: verifyPairingPassword,
    encrypt: encryptSecret,
    now: () => Date.now(),
    ...overrides,
  };
  // 解锁状态只在本进程有效；重启后由 agent token 或「记住密码」决定。
  const unlockedInProcess = new Set<string>();

  function getUnlockStatus(deviceId: string): UnlockStatus {
    const saved = deps.getKv<string>(REMEMBERED_KEY_PREFIX + deviceId);
    const remembered = typeof saved === 'string' && saved.length > 0;
    return {
      unlocked: deps.hasAgentToken(deviceId) || unlockedInProcess.has(deviceId) || remembered,
      remembered,
    };
  }

  async function unlockDevice(deviceId: string, password: string, remember: boolean): Promise<UnlockResult> {
    const now = deps.now();
    const cooldownUntil = Number(deps.getKv<number>(COOLDOWN_KEY_PREFIX + deviceId) || 0);
    if (Number.isFinite(cooldownUntil) && cooldownUntil > now) {
      return {
        ok: false,
        error: 'Too many failed unlock attempts; try again in 5 minutes',
        attemptsLeft: 0,
      };
    }

    // pending pair_request 优先（无 SSH 可达时 B 主动外连的路径），否则 SSH 读 pairing.json。
    const record = pendingRecord(deps, deviceId) || (await remoteRecord(deps, deviceId));
    if (!record) {
      return { ok: false, error: 'Cannot read the pairing password from this device' };
    }

    const input = typeof password === 'string' ? password : '';
    if (!deps.verify(record.hash, record.salt, input)) {
      const attempts = Number(deps.getKv<number>(ATTEMPTS_KEY_PREFIX + deviceId) || 0) + 1;
      if (attempts >= MAX_ATTEMPTS) {
        deps.setKv(ATTEMPTS_KEY_PREFIX + deviceId, 0);
        deps.setKv(COOLDOWN_KEY_PREFIX + deviceId, now + COOLDOWN_MS);
        return {
          ok: false,
          error: 'Wrong pairing password 5 times; device unlock is locked for 5 minutes',
          attemptsLeft: 0,
        };
      }
      deps.setKv(ATTEMPTS_KEY_PREFIX + deviceId, attempts);
      return {
        ok: false,
        error: `Wrong pairing password (${MAX_ATTEMPTS - attempts} attempts left)`,
        attemptsLeft: MAX_ATTEMPTS - attempts,
      };
    }

    deps.setKv(ATTEMPTS_KEY_PREFIX + deviceId, 0);
    deps.setKv(COOLDOWN_KEY_PREFIX + deviceId, 0);
    unlockedInProcess.add(deviceId);
    let remembered = false;
    if (remember) {
      deps.setKv(REMEMBERED_KEY_PREFIX + deviceId, deps.encrypt(input));
      remembered = true;
    }
    return { ok: true, remembered };
  }

  return { getUnlockStatus, unlockDevice };
}

const defaultApi = createDeviceUnlock();

export function getUnlockStatus(deviceId: string): UnlockStatus {
  return defaultApi.getUnlockStatus(deviceId);
}

export function unlockDevice(deviceId: string, password: string, remember: boolean): Promise<UnlockResult> {
  return defaultApi.unlockDevice(deviceId, password, remember);
}
