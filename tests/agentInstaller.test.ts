import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-install-'));
const { buildInstallSh, buildInstallPs1 } = await import('../server/agentHub.ts');

test('Linux 重装会原子覆盖并重启旧 Agent，保留配对', () => {
  const script = buildInstallSh('http://192.0.2.1:3000', 'SN-TEST-0001');
  assert.match(script, /agent\.mjs\.new/);
  assert.match(script, /mv -f .*agent\.mjs\.new/);
  assert.match(script, /systemctl --user restart sinan-agent/);
  assert.match(script, /existing pairing and machine identity were preserved/);
});

test('Windows 重装会先停任务、覆盖脚本再启动', () => {
  const script = buildInstallPs1('http://192.0.2.1:3000', 'SN-TEST-0001');
  assert.match(script, /Stop-ScheduledTask -TaskName "SinanAgent"/);
  assert.match(script, /Move-Item -Force \$tmp \$script/);
  assert.match(script, /existing pairing and machine identity were preserved/);
});
