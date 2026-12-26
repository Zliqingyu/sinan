import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

function stagedScript(name: string, envFile: string, envName = '.env'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `sinan-install-${name}-`));
  fs.copyFileSync(path.join(root, 'packaging', 'server', name), path.join(dir, name));
  fs.writeFileSync(path.join(dir, 'VERSION'), '0.7.0-beta.8');
  fs.writeFileSync(path.join(dir, envName), envFile);
  return dir;
}

function dryRun(dir: string, name: string): string {
  const result = spawnSync('bash', [path.join(dir, name)], {
    env: { ...process.env, SINAN_INSTALL_DRY_RUN: '1' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('linux unit uses non-empty .env values and ignores empty ones', () => {
  const custom = stagedScript('install-service.sh', 'PORT=8420\nSINAN_DATA_DIR=/tmp/custom-data\n');
  const customUnit = dryRun(custom, 'install-service.sh');
  assert.match(customUnit, /Environment=PORT=8420/);
  assert.match(customUnit, /Environment="SINAN_DATA_DIR=\/tmp\/custom-data"/);

  const legacy = stagedScript('install-service.sh', 'PORT=\nSINAN_DATA_DIR=\n');
  const legacyUnit = dryRun(legacy, 'install-service.sh');
  assert.match(legacyUnit, /Environment=PORT=3000/);
  assert.match(legacyUnit, new RegExp(`Environment="SINAN_DATA_DIR=${os.homedir()}/sinan-data"`));
});

test('linux unit loads server.env and keeps its values authoritative', () => {
  const dir = stagedScript(
    'install-service.sh',
    'PORT=8420\nSINAN_DATA_DIR=/tmp/custom-data\nSINAN_AGENT_HOME=/tmp/agent-home\n',
    'server.env',
  );
  const unit = dryRun(dir, 'install-service.sh');
  assert.match(unit, /EnvironmentFile=-\S+\/server\.env/);
  assert.match(unit, /Environment=PORT=8420/);
  assert.match(unit, /Environment="SINAN_DATA_DIR=\/tmp\/custom-data"/);
  assert.ok(unit.indexOf('EnvironmentFile=') < unit.indexOf('Environment=PORT='));
});

test('env example leaves data dir and port commented to avoid empty overrides', () => {
  const example = fs.readFileSync(path.join(root, 'packaging', 'server', 'env.example'), 'utf8');
  assert.doesNotMatch(example, /^SINAN_DATA_DIR=\s*$/m);
  assert.doesNotMatch(example, /^PORT=\s*$/m);
});

test('macOS LaunchAgent prefers server.env when present', () => {
  const dir = stagedScript(
    'install-service-macos.sh',
    'PORT=8420\nSINAN_DATA_DIR=/tmp/custom-sinan\n',
    'server.env',
  );
  const plist = dryRun(dir, 'install-service-macos.sh');
  assert.match(plist, /<key>PORT<\/key><string>8420<\/string>/);
  assert.match(plist, /<key>SINAN_DATA_DIR<\/key><string>\/tmp\/custom-sinan<\/string>/);
});

test('macOS LaunchAgent reads PORT and data dir from .env', () => {
  const dir = stagedScript('install-service-macos.sh', 'PORT=8420\nSINAN_DATA_DIR=/tmp/custom-sinan\n');
  const plist = dryRun(dir, 'install-service-macos.sh');
  assert.match(plist, /<key>PORT<\/key><string>8420<\/string>/);
  assert.match(plist, /<key>SINAN_DATA_DIR<\/key><string>\/tmp\/custom-sinan<\/string>/);
});
