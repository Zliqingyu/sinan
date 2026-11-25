import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createDeviceUnlock,
  COOLDOWN_KEY_PREFIX,
  REMEMBERED_KEY_PREFIX,
  type DeviceUnlockDeps,
} from '../server/deviceUnlock.ts';
import { readPairingPassword, setPairingPassword, verifyPairingPassword } from '../server/pairingPassword.ts';

const PAIR_REQUESTS_KEY = 'pairingV2Pending';
const REMOTE_COMMAND = 'cat "${SINAN_AGENT_CONFIG_DIR:-$HOME/.sinan-agent}/pairing.json"';
const PASSWORD = 'correct-horse-battery';
const FAKE_SALT = 'salt-abc';
const FAKE_HASH = 'hash-of-correct-horse-battery';

interface Harness {
  deps: DeviceUnlockDeps;
  kv: Map<string, unknown>;
  calls: {
    ssh: Array<{ deviceId: string; command: string }>;
    verify: Array<{ hash: string; salt: string; input: string }>;
    encrypt: string[];
    tokenDevices: Set<string>;
    now: number;
  };
  remote: { salt: string; hash: string } | null;
  acceptPassword: boolean;
}

function harness(overrides: Partial<DeviceUnlockDeps> = {}): Harness {
  const kv = new Map<string, unknown>();
  const calls = {
    ssh: [] as Array<{ deviceId: string; command: string }>,
    verify: [] as Array<{ hash: string; salt: string; input: string }>,
    encrypt: [] as string[],
    tokenDevices: new Set<string>(),
    now: 1_800_000_000_000,
  };
  const state: Harness = {
    calls,
    kv,
    remote: { salt: FAKE_SALT, hash: FAKE_HASH },
    acceptPassword: true,
    deps: {
      hasAgentToken: (id) => calls.tokenDevices.has(id),
      getKv: <T>(key: string) => (kv.has(key) ? (kv.get(key) as T) : null),
      setKv: (key, value) => {
        kv.set(key, value);
      },
      getDeviceHostname: (id) => `host-${id}`,
      sshExec: async (id, command) => {
        calls.ssh.push({ deviceId: id, command });
        return {
          exitCode: state.remote ? 0 : 1,
          output: state.remote ? JSON.stringify(state.remote) : 'no pairing.json',
        };
      },
      verify: (hash, salt, input) => {
        calls.verify.push({ hash, salt, input });
        return state.acceptPassword && hash === `hash-of-${input}` && salt === FAKE_SALT;
      },
      encrypt: (value) => {
        calls.encrypt.push(value);
        return `enc(${value})`;
      },
      now: () => calls.now,
      ...overrides,
    },
  };
  return state;
}

test('getUnlockStatus is locked initially and becomes unlocked after a successful in-process unlock', async () => {
  const h = harness();
  const api = createDeviceUnlock(h.deps);
  assert.deepEqual(api.getUnlockStatus('dev-a'), { unlocked: false, remembered: false });

  const result = await api.unlockDevice('dev-a', PASSWORD, false);
  assert.deepEqual(result, { ok: true, remembered: false });
  assert.deepEqual(api.getUnlockStatus('dev-a'), { unlocked: true, remembered: false });
});

test('getUnlockStatus counts an issued agent token as unlocked', () => {
  const h = harness();
  h.calls.tokenDevices.add('dev-token');
  const api = createDeviceUnlock(h.deps);
  assert.deepEqual(api.getUnlockStatus('dev-token'), { unlocked: true, remembered: false });
});

test('getUnlockStatus counts a remembered encrypted password in KV as unlocked and remembered', () => {
  const h = harness();
  h.kv.set(`${REMEMBERED_KEY_PREFIX}dev-kv`, 'enc(ciphertext)');
  const api = createDeviceUnlock(h.deps);
  assert.deepEqual(api.getUnlockStatus('dev-kv'), { unlocked: true, remembered: true });
  assert.equal(h.kv.get(`${REMEMBERED_KEY_PREFIX}dev-kv`), 'enc(ciphertext)');
});

test('unlockDevice uses a pending pair_request salt/hash by hostname and skips SSH', async () => {
  const h = harness();
  h.kv.set(PAIR_REQUESTS_KEY, [
    {
      id: 'pending-1',
      hostname: 'HOST-DEV-A.local.',
      salt: FAKE_SALT,
      hash: FAKE_HASH,
      attempts: 0,
    },
  ]);
  const api = createDeviceUnlock(h.deps);

  const result = await api.unlockDevice('dev-a', PASSWORD, false);
  assert.equal(result.ok, true);
  assert.deepEqual(h.calls.ssh, []);
  assert.deepEqual(h.calls.verify, [{ hash: FAKE_HASH, salt: FAKE_SALT, input: PASSWORD }]);
});

test('unlockDevice falls back to SSH cat of pairing.json and verifies the returned salt/hash', async () => {
  const h = harness();
  const api = createDeviceUnlock(h.deps);

  const result = await api.unlockDevice('dev-b', PASSWORD, false);
  assert.equal(result.ok, true);
  assert.deepEqual(h.calls.ssh, [{ deviceId: 'dev-b', command: REMOTE_COMMAND }]);
  assert.deepEqual(h.calls.verify, [{ hash: FAKE_HASH, salt: FAKE_SALT, input: PASSWORD }]);
});

test('unlockDevice reports attemptsLeft and locks for five minutes after five wrong passwords', async () => {
  const h = harness();
  h.acceptPassword = false;
  const api = createDeviceUnlock(h.deps);

  for (let expected = 4; expected >= 0; expected -= 1) {
    const result = await api.unlockDevice('dev-c', 'wrong-password', false);
    assert.equal(result.ok, false);
    assert.equal(result.attemptsLeft, expected);
    if (expected === 0) assert.match(String(result.error), /5 minutes|cooldown/i);
  }
  assert.equal(h.kv.get(COOLDOWN_KEY_PREFIX + 'dev-c') === h.calls.now + 5 * 60_000, true);

  h.acceptPassword = true;
  const blocked = await api.unlockDevice('dev-c', PASSWORD, false);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.attemptsLeft, 0);
  assert.equal(h.calls.ssh.length, 5); // no SSH attempt while cooling down

  h.calls.now += 5 * 60_000 + 1;
  const allowed = await api.unlockDevice('dev-c', PASSWORD, false);
  assert.equal(allowed.ok, true);
  assert.deepEqual(api.getUnlockStatus('dev-c'), { unlocked: true, remembered: false });
});

test('unlockDevice rejects unreadable or malformed remote pairing data without consuming guesses', async () => {
  const h = harness();
  const api = createDeviceUnlock(h.deps);

  h.remote = null;
  const unreadable = await api.unlockDevice('dev-d', PASSWORD, false);
  assert.equal(unreadable.ok, false);
  assert.match(String(unreadable.error), /pairing password/i);
  assert.deepEqual(h.calls.verify, []);

  h.remote = { salt: FAKE_SALT, hash: 'not-a-real-hash' };
  const malformed = await api.unlockDevice('dev-d', PASSWORD, false);
  assert.equal(malformed.ok, false);
  assert.match(String(malformed.error), /pairing password/i);
  assert.equal(h.kv.has(COOLDOWN_KEY_PREFIX + 'dev-d'), false);

  h.remote = { salt: FAKE_SALT, hash: FAKE_HASH };
  assert.equal((await api.unlockDevice('dev-d', PASSWORD, false)).ok, true);
});

test('unlockDevice with remember stores only the encrypted password and never exposes it', async () => {
  const h = harness();
  const api = createDeviceUnlock(h.deps);

  const result = await api.unlockDevice('dev-e', PASSWORD, true);
  assert.equal(result.ok, true);
  assert.equal(result.remembered, true);
  assert.deepEqual(h.calls.encrypt, [PASSWORD]);
  assert.equal(h.kv.get(`${REMEMBERED_KEY_PREFIX}dev-e`), `enc(${PASSWORD})`);
  assert.deepEqual(api.getUnlockStatus('dev-e'), { unlocked: true, remembered: true });

  const serialized = JSON.stringify(result) + JSON.stringify(h.kv.get(`${REMEMBERED_KEY_PREFIX}dev-e`));
  assert.equal(serialized.includes(FAKE_HASH), false);
  assert.equal(serialized.includes(FAKE_SALT), false);
});

test('unlockDevice uses injected verifyPairingPassword against a real scrypt pairing record', async () => {
  const h = harness({ verify: verifyPairingPassword });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-unlock-'));
  const record = setPairingPassword(dir, PASSWORD);
  const saved = readPairingPassword(dir);
  assert.ok(saved);
  h.remote = { salt: saved.salt, hash: saved.hash };
  const api = createDeviceUnlock(h.deps);

  assert.equal((await api.unlockDevice('dev-f', PASSWORD, false)).ok, true);
  const wrong = await api.unlockDevice('dev-g', 'wrong-password', false);
  assert.equal(wrong.ok, false);
  assert.equal(wrong.attemptsLeft, 4);
  assert.equal(JSON.stringify(wrong).includes(record.hash), false);
  assert.equal(JSON.stringify(wrong).includes(PASSWORD), false);
  fs.rmSync(dir, { recursive: true, force: true });
});
