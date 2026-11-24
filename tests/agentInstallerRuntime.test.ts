import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-runtime-'));
const { buildInstallSh } = await import('../server/agentHub.ts');

function writeExecutable(file: string, body: string): void {
  fs.writeFileSync(file, body);
  fs.chmodSync(file, 0o755);
}

test('install script quotes paths and falls back when the service is not active', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan agent home '));
  const bin = path.join(home, 'bin');
  const state = path.join(home, 'state');
  fs.mkdirSync(bin);
  fs.mkdirSync(state);

  writeExecutable(
    path.join(bin, 'curl'),
    `#!/bin/bash\ntarget="\${@: -1}"\nprintf 'stub agent' > "$target"\n`,
  );
  writeExecutable(
    path.join(bin, 'systemctl'),
    `#!/bin/bash\nprintf '%s\\n' "$*" >> ${JSON.stringify(path.join(state, 'systemctl.log'))}\ncase "$*" in\n  *"is-active --quiet"*) exit 1 ;;\nesac\nexit 0\n`,
  );
  writeExecutable(
    path.join(bin, 'node'),
    `#!/bin/bash\nprintf 'nohup started\\n' >> ${JSON.stringify(path.join(state, 'nohup.log'))}\n`,
  );

  const script = buildInstallSh('http://192.0.2.1:3000', 'SN-TEST-0001');
  const result = spawnSync('bash', ['-c', script], {
    env: {
      ...process.env,
      HOME: home,
      USER: 'tester',
      PATH: `${bin}:${process.env.PATH || ''}`,
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);

  const unit = fs.readFileSync(
    path.join(home, '.config', 'systemd', 'user', 'sinan-agent.service'),
    'utf8',
  );
  assert.match(unit, /ExecStart="[^"]+" "[^"]+\.sinan-agent\/agent\.mjs"/);
  const nohupLog = path.join(state, 'nohup.log');
  for (let i = 0; i < 40 && !fs.existsSync(nohupLog); i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(fs.existsSync(nohupLog), true);
  assert.match(fs.readFileSync(path.join(state, 'systemctl.log'), 'utf8'), /is-active --quiet sinan-agent/);
});
