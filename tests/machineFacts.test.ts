import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Device } from '../src/types/sinan.ts';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-facts-'));
const dbModule = await import('../server/db.ts');
const migrations = await import('../server/machine/migrations.ts');
const facts = await import('../server/machine/facts/index.ts');
type CommandResult = import('../server/machine/facts/collectors.ts').CommandResult;

function device(id: string): Device {
  return {
    id,
    machineId: 'm_facts1234',
    name: id,
    os: 'Linux',
    arch: 'x86_64',
    channel: 'SSH',
    latency: 10,
    status: 'online',
    ip: '192.0.2.40',
    lastActive: '刚刚',
    user: 'root',
    port: '22',
    keyId: '',
    workdirs: ['/root'],
    manual: true,
    isReal: true,
    agentConnected: false,
    agentVer: '—',
    uptime: '—',
    diag: '',
    heartbeat: Array(24).fill(0),
    agents: [],
    sec: { extExec: false, roOutside: true, revoked: false },
    endpoints: [],
    files: null,
  };
}

function runner(map: Record<string, CommandResult>) {
  return {
    async run(command: string): Promise<CommandResult> {
      return map[command] || { status: 'unsupported', stdout: '', stderr: 'not found' };
    },
  };
}

const handle = dbModule.getDbHandle();
const dev = device('facts-device');
dbModule.upsertDevice(dev, { isReal: true });
const result = migrations.runMachineMigrations(handle);
assert.equal(result.status, 'ok');
assert.equal(result.factsStatus, 'ok');
const { backfillUnboundDevices } = await import('../server/machine/identity.ts');
const backfill = backfillUnboundDevices(handle);
assert.ok(backfill.created + backfill.bound >= 1);
const machineId = (
  handle.prepare('SELECT machine_id FROM devices WHERE id = ?').get(dev.id) as {
    machine_id: string;
  }
).machine_id;
assert.match(machineId, /^m_[0-9a-f]{32}$/);

test('采集成功写入 latest_valid，失败只写 latest_attempt', async () => {
  const ok = await facts.collectSection(
    handle,
    machineId,
    'storage',
    runner({
      'df -P -k': {
        status: 'ok',
        stdout: 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 400 600 40% /\n',
      },
    }),
  );
  assert.equal(ok.status, 'success');
  assert.equal(ok.data.filesystems instanceof Array, true);

  const failed = await facts.collectSection(
    handle,
    machineId,
    'storage',
    runner({ 'df -P -k': { status: 'timeout', stdout: '', stderr: 'timed out' } }),
  );
  assert.equal(failed.status, 'timeout');

  const view = facts.getFact(handle, machineId, 'storage');
  assert.equal(view.latest_valid?.id, ok.id);
  assert.equal(view.latest_valid?.status, 'success');
  assert.equal(view.latest_attempt?.status, 'timeout');
});

test('过期由 expires_ms 动态计算，stale 不写库', async () => {
  const snapshot = await facts.collectSection(
    handle,
    machineId,
    'system',
    runner({
      'uname -srm': { status: 'ok', stdout: 'Linux 5.15.0 x86_64' },
      'cat /etc/os-release': { status: 'ok', stdout: 'ID=ubuntu\nVERSION_ID="22.04"\n' },
    }),
  );
  assert.equal(snapshot.status, 'success');
  handle
    .prepare('UPDATE machine_facts SET expires_ms = ? WHERE id = ?')
    .run(Date.now() - 1000, snapshot.id);
  const view = facts.getFact(handle, machineId, 'system');
  assert.equal(view.latest_valid?.stale, true);
});

test('不支持的命令归类为 unsupported，不伪造数据', async () => {
  const snapshot = await facts.collectSection(
    handle,
    machineId,
    'gpu',
    runner({
      'nvidia-smi --query-gpu=name,memory.total,memory.used,utilization.gpu --format=csv,noheader,nounits':
        { status: 'unsupported', stdout: '', stderr: 'not found' },
    }),
  );
  assert.equal(snapshot.status, 'unsupported');
  assert.deepEqual(snapshot.data, {});
});

test('每个 section 只保留最近 20 份', async () => {
  for (let i = 0; i < 25; i++) {
    await facts.collectSection(
      handle,
      machineId,
      'storage',
      runner({
        'df -P -k': {
          status: 'ok',
          stdout: `Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 ${i} 600 40% /\n`,
        },
      }),
    );
  }
  const count = handle
    .prepare("SELECT COUNT(*) as c FROM machine_facts WHERE machine_id = ? AND section = 'storage'")
    .get(machineId) as { c: number };
  assert.equal(Number(count.c), 20);
});

test('连续失败不会把最后一次成功快照挤出保留窗口', async () => {
  for (let i = 0; i < 25; i++) {
    await facts.collectSection(
      handle,
      machineId,
      'storage',
      runner({ 'df -P -k': { status: 'timeout', stdout: '', stderr: 'timeout' } }),
    );
  }
  const view = facts.getFact(handle, machineId, 'storage');
  assert.equal(view.latest_valid?.status, 'success');
  assert.equal(view.latest_attempt?.status, 'timeout');
});

test('Facts 历史接口按时间倒序返回快照', async () => {
  const history = facts.getFactHistory(handle, machineId, 'storage', 10);
  assert.ok(history.length >= 1);
  for (let i = 1; i < history.length; i += 1) {
    assert.ok(history[i - 1].observedMs >= history[i].observedMs);
  }
});

test('本机 machine 走本地只读采集，不依赖 devices 行', async () => {
  const { getLocalMachineId } = await import('../server/machine/identity.ts');
  const localId = getLocalMachineId(handle);
  assert.ok(localId);
  const snapshot = await facts.collectSection(handle, localId!, 'system');
  assert.equal(snapshot.status, 'success');
  assert.match(String(snapshot.data.uname || ''), /Linux/);
});

test('Windows collectors parse PowerShell JSON', async () => {
  const win = (stdout: string): import('../server/machine/facts/collectors.ts').FactRunner => ({
    platform: 'win32',
    async run() {
      return { status: 'ok', stdout };
    },
  });
  const system = await facts.collectSection(
    handle,
    machineId,
    'system',
    win(JSON.stringify({ Caption: 'Microsoft Windows 11 Pro', Version: '10.0.22631', BuildNumber: '22631', OSArchitecture: '64-bit' })),
  );
  assert.equal(system.status, 'success');
  assert.match(String(system.data.uname), /Windows 11/);

  const storage = await facts.collectSection(
    handle,
    machineId,
    'storage',
    win(JSON.stringify({ DeviceID: 'C:', Size: 1000000, FreeSpace: 400000, FileSystem: 'NTFS' })),
  );
  assert.equal(storage.status, 'success');
  assert.equal((storage.data.filesystems as Array<Record<string, unknown>>)[0].mount, 'C:');

  const network = await facts.collectSection(
    handle,
    machineId,
    'network',
    win(JSON.stringify({ InterfaceAlias: 'Ethernet', IPAddress: '192.0.2.10', PrefixLength: 24, AddressFamily: 'IPv4' })),
  );
  assert.equal(network.status, 'success');
  assert.equal((network.data.addresses as Array<Record<string, unknown>>)[0].address, '192.0.2.10');

  const services = await facts.collectSection(
    handle,
    machineId,
    'services',
    win(JSON.stringify(['Spooler', 'W32Time'])),
  );
  assert.deepEqual(services.data.running, ['Spooler', 'W32Time']);

  const gpu = await facts.collectSection(
    handle,
    machineId,
    'gpu',
    win(JSON.stringify({ Name: 'NVIDIA RTX', AdapterRAM: 8589934592, DriverVersion: '1.2.3' })),
  );
  assert.equal((gpu.data.gpus as Array<Record<string, unknown>>)[0].name, 'NVIDIA RTX');
});

test('macOS collectors parse sw_vers / ifconfig / launchctl / system_profiler', async () => {
  const outputs: Record<string, string> = {
    'sw_vers': 'ProductName:\tmacOS\nProductVersion:\t14.5\nBuildVersion:\t23F79\n',
    'uname -m': 'arm64\n',
    'sysctl -n hw.memsize': '17179869184\n',
    'sysctl -n hw.ncpu': '8\n',
    'ifconfig -a': 'en0: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500\n\tinet 192.168.1.20 netmask 0xffffff00 broadcast 192.168.1.255\n\tinet6 fe80::1%en0 prefixlen 64 secured scopeid 0x4\n',
    'launchctl list': 'PID\tStatus\tLabel\n123\t0\tcom.example.agent\n-\t0\tcom.example.idle\n',
    'system_profiler SPDisplaysDataType -json': JSON.stringify({ SPDisplaysDataType: [{ sppci_model: 'Apple M2', spdisplays_vram: '8 GB' }] }),
  };
  const mac: import('../server/machine/facts/collectors.ts').FactRunner = {
    platform: 'darwin',
    async run(command) {
      const stdout = outputs[command.trim()];
      return stdout ? { status: 'ok', stdout } : { status: 'unsupported', stdout: '' };
    },
  };
  const system = await facts.collectSection(handle, machineId, 'system', mac);
  assert.equal(system.status, 'success');
  assert.equal(system.data.cpuCount, 8);
  const network = await facts.collectSection(handle, machineId, 'network', mac);
  assert.equal((network.data.addresses as Array<Record<string, unknown>>)[0].prefix, 24);
  const services = await facts.collectSection(handle, machineId, 'services', mac);
  assert.deepEqual(services.data.running, ['com.example.agent']);
  const gpu = await facts.collectSection(handle, machineId, 'gpu', mac);
  assert.equal((gpu.data.gpus as Array<Record<string, unknown>>)[0].memory_total_mb, 8192);
});

test('未标记平台的 SSH 设备会先探测 Windows/macOS 再采集', async () => {
  const runner: import('../server/machine/facts/collectors.ts').FactRunner = {
    async run(command) {
      if (command === 'uname -s') return { status: 'unsupported', stdout: '' };
      if (command.includes('$env:OS')) return { status: 'ok', stdout: 'Windows_NT\n' };
      return {
        status: 'ok',
        stdout: JSON.stringify({
          Caption: 'Microsoft Windows Server',
          Version: '10.0',
          BuildNumber: '20348',
          OSArchitecture: '64-bit',
        }),
      };
    },
  };
  const system = await facts.collectSection(handle, machineId, 'system', runner);
  assert.equal(system.status, 'success');
  assert.match(String(system.data.uname), /Windows Server/);
});

test('facts 表不可用时拒绝采集和读取', async () => {
  handle.exec('DROP TABLE machine_facts');
  await assert.rejects(
    () => facts.collectSection(handle, machineId, 'storage', runner({})),
    /facts_unavailable/,
  );
  assert.throws(() => facts.getFact(handle, machineId, 'storage'), /facts_unavailable/);
});
