import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceSlug, normalizeHostName } from '../server/hostNames.ts';

test('normalizeHostName maps agent names to SSH aliases', () => {
  assert.equal(normalizeHostName('example-host.local.'), 'example-host');
  assert.equal(normalizeHostName('Example-Host.local'), 'example-host');
  assert.equal(normalizeHostName('jp'), 'jp');
});

test('deviceSlug is stable for auto-import and dismissal', () => {
  assert.equal(deviceSlug('_prod'), 'prod');
  assert.equal(deviceSlug('prod.'), 'prod');
  assert.equal(deviceSlug('My Box'), 'my-box');
  // 建 ID 和删设备时用同一个 slug，删掉后不会被重新加回来
  const id = `auto-ssh-config-${deviceSlug('_prod')}`;
  assert.equal(id, 'auto-ssh-config-prod');
});
