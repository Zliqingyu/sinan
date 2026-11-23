import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENT_MJS_SCRIPT } from '../server/agentScript.ts';

const scriptPath = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-script-')),
  'agent.mjs',
);
fs.writeFileSync(scriptPath, AGENT_MJS_SCRIPT);

const hookPath = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-hook-')),
  'fault.cjs',
);
fs.writeFileSync(
  hookPath,
  `const fs = require('node:fs');
const mode = process.env.SINAN_TEST_FS_FAULT;
if (mode === 'link') {
  fs.linkSync = function () {
    const err = new Error('simulated EPERM');
    err.code = 'EPERM';
    throw err;
  };
} else if (mode === 'open') {
  const orig = fs.openSync;
  fs.openSync = function (p, ...rest) {
    if (String(p).includes('.tmp-')) {
      const err = new Error('simulated EACCES');
      err.code = 'EACCES';
      throw err;
    }
    return orig.call(fs, p, ...rest);
  };
}
`,
);

type AgentMode = 'pair' | 'hello';
type FaultMode = 'link' | 'open';

interface AgentRun {
  type: AgentMode;
  nodeId: string;
  hasNodeId: boolean;
  hasMachineId: boolean;
  stderr: string;
}

function writeAgentConfig(home: string): void {
  const dir = path.join(home, '.sinan-agent');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({
      hubs: [{ hub: 'stdio://local', deviceId: 'dev-test', deviceToken: 'sn_dev_test' }],
    }),
  );
}

function runAgent(home: string, mode: AgentMode, fault?: FaultMode): Promise<AgentRun> {
  if (mode === 'hello') writeAgentConfig(home);
  const args = mode === 'pair' ? [scriptPath, '--stdio', '--code', 'TEST'] : [scriptPath, '--stdio'];
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  if (fault) env.NODE_OPTIONS = `--require=${hookPath}`;
  env.SINAN_TEST_FS_FAULT = fault || '';
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`agent timeout; stderr=${err}`));
    }, 8000);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      const line = out.split('\n').find((l) => l.includes(`"type":"${mode}"`));
      if (!line) return;
      clearTimeout(timer);
      try {
        const msg = JSON.parse(line) as { agentNodeId?: string; machineId?: unknown };
        const nodeId = String(msg.agentNodeId || '');
        child.kill('SIGKILL');
        resolve({
          type: mode,
          nodeId,
          hasNodeId: Object.prototype.hasOwnProperty.call(msg, 'agentNodeId'),
          hasMachineId: Object.prototype.hasOwnProperty.call(msg, 'machineId'),
          stderr: err,
        });
      } catch (e) {
        child.kill('SIGKILL');
        reject(e);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

test('machine-id 首次创建后持久化，pair 与 hello 都携带稳定 agentNodeId', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-home-'));
  const first = await runAgent(home, 'pair');
  assert.equal(first.hasNodeId, true);
  assert.equal(first.hasMachineId, false, '连接不得上报 machineId');
  assert.match(first.nodeId, /^m_[0-9a-f]{32}$/);
  const file = path.join(home, '.sinan-agent', 'machine-id');
  assert.equal(fs.readFileSync(file, 'utf8').trim(), first.nodeId);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const second = await runAgent(home, 'pair');
  assert.equal(second.hasNodeId, true);
  assert.equal(second.nodeId, first.nodeId, '重启后 pair 身份不变');

  const hello = await runAgent(home, 'hello');
  assert.equal(hello.hasNodeId, true);
  assert.equal(hello.hasMachineId, false, 'hello 也不得上报 machineId');
  assert.equal(hello.nodeId, first.nodeId, 'hello 使用同一持久身份');
});

test('machine-id 文件损坏：pair 不发送 agentNodeId、不覆盖文件', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-home-'));
  const dir = path.join(home, '.sinan-agent');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'machine-id');
  fs.writeFileSync(file, 'garbage');

  const run = await runAgent(home, 'pair');
  assert.equal(run.hasNodeId, false, 'legacy fallback 不得作为强身份上报');
  assert.equal(run.nodeId, '');
  assert.match(run.stderr, /machine-id invalid/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'garbage', '损坏文件不被覆盖');
});

test('machine-id 文件损坏：hello 也不发送 agentNodeId', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-home-'));
  const dir = path.join(home, '.sinan-agent');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'machine-id');
  fs.writeFileSync(file, 'garbage');

  const run = await runAgent(home, 'hello');
  assert.equal(run.hasNodeId, false, 'hello 的 legacy fallback 同样不能上报强身份');
  assert.equal(run.nodeId, '');
  assert.match(run.stderr, /machine-id invalid/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'garbage');
});

test('并发启动：最终采用文件里实际持久化的同一个身份', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-home-'));
  const [a, b] = await Promise.all([runAgent(home, 'pair'), runAgent(home, 'pair')]);
  assert.equal(a.hasNodeId, true);
  assert.equal(b.hasNodeId, true);
  assert.match(a.nodeId, /^m_[0-9a-f]{32}$/);
  assert.equal(b.nodeId, a.nodeId);
  const file = path.join(home, '.sinan-agent', 'machine-id');
  assert.equal(fs.readFileSync(file, 'utf8').trim(), a.nodeId);
});

test('硬链接不支持：fail closed，不创建最终文件，不上报强身份', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-home-'));
  const run = await runAgent(home, 'pair', 'link');
  assert.equal(run.hasNodeId, false);
  assert.equal(run.nodeId, '');
  assert.match(run.stderr, /hardlink unsupported/);
  const file = path.join(home, '.sinan-agent', 'machine-id');
  assert.equal(fs.existsSync(file), false, '不能绕过持久化检查直接创建最终文件');
});

test('临时文件写入失败：输出告警、不上报强身份、不留文件', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-agent-home-'));
  const run = await runAgent(home, 'pair', 'open');
  assert.equal(run.hasNodeId, false);
  assert.equal(run.nodeId, '');
  assert.match(run.stderr, /machine-id write failed/);
  const file = path.join(home, '.sinan-agent', 'machine-id');
  assert.equal(fs.existsSync(file), false);
});
