import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-pending-'));
const db = await import('../server/db.ts');
const { LOCAL_HOST_ID, createPendingDeviceAction, resolvePendingDeviceAction } = await import(
  '../server/computerTools.ts'
);

type StoredMap = Record<string, { action: { id: string; status: string } }>;

function statuses(): Record<string, string> {
  const map = db.getKv<StoredMap>('pending_chat_device_actions') || {};
  return Object.fromEntries(Object.entries(map).map(([id, stored]) => [id, stored.action.status]));
}

async function waitFor(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timeout waiting for ${label}`);
}

test('并发处理两个不同审批动作时，后完成的写入不覆盖另一个的状态', async () => {
  const dir = process.env.SINAN_DATA_DIR!;
  const started = path.join(dir, 'started');
  const release = path.join(dir, 'release');

  const a = createPendingDeviceAction({
    deviceId: LOCAL_HOST_ID,
    kind: 'command',
    command: `printf started > ${started}; while [ ! -f ${release} ]; do sleep 0.01; done; echo ok`,
    cwd: dir,
  });
  const b = createPendingDeviceAction({
    deviceId: LOCAL_HOST_ID,
    kind: 'command',
    command: 'echo b',
  });
  assert.equal(statuses()[a.id], 'pending');
  assert.equal(statuses()[b.id], 'pending');

  const running = resolvePendingDeviceAction(a.id, true);
  await waitFor(() => fs.existsSync(started), 'action A to start');
  const rejected = await resolvePendingDeviceAction(b.id, false);
  assert.equal(rejected.status, 'rejected');
  assert.equal(statuses()[b.id], 'rejected');

  fs.writeFileSync(release, 'go');
  const done = await running;
  assert.equal(done.status, 'done');
  const final = statuses();
  assert.equal(final[a.id], 'done');
  assert.equal(final[b.id], 'rejected', 'B 的拒绝状态不能被 A 完成时的过期 map 覆盖');
});
