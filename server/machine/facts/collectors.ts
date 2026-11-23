export type FactSection = 'system' | 'storage' | 'network' | 'services' | 'containers' | 'gpu';
export type FactStatus =
  | 'success'
  | 'unsupported'
  | 'unreachable'
  | 'timeout'
  | 'permission'
  | 'parse_error';
export type FactPlatform = 'linux' | 'darwin' | 'win32';

export interface CommandResult {
  status: 'ok' | 'unsupported' | 'unreachable' | 'timeout' | 'permission';
  stdout: string;
  stderr?: string;
}

export interface FactRunner {
  platform?: FactPlatform;
  run(command: string): Promise<CommandResult>;
}

export interface CollectorResult {
  status: FactStatus;
  data: Record<string, unknown>;
}

export interface FactCollector {
  section: FactSection;
  version: string;
  collect(runner: FactRunner): Promise<CollectorResult>;
}

const COLLECTORS: FactCollector[] = [];

function register(collector: FactCollector): void {
  COLLECTORS.push(collector);
}

export function getCollector(section: FactSection): FactCollector | undefined {
  return COLLECTORS.find((c) => c.section === section);
}

function platformOf(runner: FactRunner): FactPlatform {
  return runner.platform || 'linux';
}

function ps(script: string): string {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`;
}

function parseJson(text: string): unknown {
  const cleaned = text.replace(/^﻿/, '').trim();
  const start = cleaned.search(/[[{]/);
  if (start < 0) return null;
  try {
    return JSON.parse(cleaned.slice(start)) as unknown;
  } catch {
    return null;
  }
}

function asArray(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
  if (value && typeof value === 'object') return [value as Record<string, unknown>];
  return [];
}

function parseOsRelease(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx);
    let value = trimmed.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value.slice(0, 300);
  }
  return out;
}

function parseDf(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 6 || parts[0] === 'Filesystem') continue;
    const blocks = Number(parts[1]);
    const used = Number(parts[2]);
    const available = Number(parts[3]);
    if (![blocks, used, available].every(Number.isFinite)) continue;
    rows.push({
      filesystem: parts[0].slice(0, 200),
      blocks,
      used,
      available,
      capacity: parts[4].slice(0, 20),
      mount: parts.slice(5).join(' ').slice(0, 300),
    });
  }
  return rows.slice(0, 100);
}

function parseIpAddr(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split('\n')) {
    const match = line.match(/^\d+:\s+(\S+)\s+(inet6?)\s+([0-9a-fA-F:.]+)\/(\d+)/);
    if (!match) continue;
    rows.push({
      iface: match[1].slice(0, 80),
      family: match[2],
      address: match[3].slice(0, 80),
      prefix: Number(match[4]),
    });
  }
  return rows.slice(0, 200);
}

function parseIfconfig(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  let iface = '';
  for (const line of text.split('\n')) {
    const head = line.match(/^([a-zA-Z0-9_.-]+):\s+flags=/);
    if (head) {
      iface = head[1];
      continue;
    }
    const v4 = line.match(/^\s+inet\s+([0-9.]+)\s+netmask\s+(0x[0-9a-fA-F]+)/);
    if (v4 && iface) {
      const mask = Number.parseInt(v4[2], 16) >>> 0;
      let prefix = 0;
      while (prefix < 32 && (mask & (1 << (31 - prefix))) !== 0) prefix += 1;
      rows.push({ iface, family: 'inet', address: v4[1], prefix });
      continue;
    }
    const v6 = line.match(/^\s+inet6\s+([0-9a-fA-F:%.]+)\s+prefixlen\s+(\d+)/);
    if (v6 && iface) {
      rows.push({
        iface,
        family: 'inet6',
        address: v6[1].split('%')[0],
        prefix: Number(v6[2]),
      });
    }
  }
  return rows.slice(0, 200);
}

function parseSystemctl(text: string): string[] {
  const services: string[] = [];
  for (const line of text.split('\n')) {
    const first = line.trim().split(/\s+/)[0];
    if (!first || first === 'UNIT' || first.includes('...')) continue;
    if (first.endsWith('.service')) services.push(first.slice(0, 200));
  }
  return [...new Set(services)].slice(0, 300);
}

function parseLaunchctl(text: string): string[] {
  const services: string[] = [];
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3 || parts[0] === 'PID') continue;
    if (/^\d+$/.test(parts[0])) services.push(parts.slice(2).join(' ').slice(0, 200));
  }
  return [...new Set(services)].slice(0, 300);
}

function parseDockerPs(text: string): Array<Record<string, string>> {
  const rows: Array<Record<string, string>> = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [name, image, status] = trimmed.split('\t');
    if (!name) continue;
    rows.push({
      name: name.slice(0, 120),
      image: (image || '').slice(0, 200),
      status: (status || '').slice(0, 120),
    });
  }
  return rows.slice(0, 100);
}

function parseNvidiaSmi(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split('\n')) {
    const parts = line.split(',').map((p) => p.trim());
    if (parts.length < 4 || !parts[0]) continue;
    rows.push({
      name: parts[0].slice(0, 160),
      memory_total_mb: Number(parts[1]) || 0,
      memory_used_mb: Number(parts[2]) || 0,
      utilization_gpu: Number(parts[3]) || 0,
    });
  }
  return rows.slice(0, 32);
}

function parseWinSystem(text: string): Record<string, unknown> {
  const item = asArray(parseJson(text))[0];
  if (!item) return {};
  const caption = String(item.Caption || 'Windows');
  const version = String(item.Version || '');
  const build = String(item.BuildNumber || '');
  return {
    uname: `${caption} ${version} ${build}`.trim().slice(0, 300),
    osRelease: {
      Caption: caption.slice(0, 300),
      Version: version.slice(0, 100),
      BuildNumber: build.slice(0, 100),
      OSArchitecture: String(item.OSArchitecture || '').slice(0, 100),
    },
  };
}

function parseWinDisks(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const item of asArray(parseJson(text))) {
    const total = Number(item.Size);
    const free = Number(item.FreeSpace);
    if (!Number.isFinite(total) || !Number.isFinite(free)) continue;
    const used = Math.max(0, total - free);
    const mount = String(item.DeviceID || '');
    rows.push({
      filesystem: `${mount} ${String(item.FileSystem || '')}`.trim().slice(0, 200),
      blocks: Math.round(total / 1024),
      used: Math.round(used / 1024),
      available: Math.round(free / 1024),
      capacity: `${total > 0 ? Math.round((used / total) * 100) : 0}%`,
      mount: mount.slice(0, 300),
    });
  }
  return rows.slice(0, 100);
}

function parseWinNet(text: string): Array<Record<string, unknown>> {
  return asArray(parseJson(text))
    .map((item) => ({
      iface: String(item.InterfaceAlias || '').slice(0, 80),
      family: String(item.AddressFamily || '').toLowerCase().includes('v6') ? 'inet6' : 'inet',
      address: String(item.IPAddress || '').slice(0, 80),
      prefix: Number(item.PrefixLength) || 0,
    }))
    .filter((x) => x.address)
    .slice(0, 200);
}

function parseWinServices(text: string): string[] {
  const value = parseJson(text);
  const arr = Array.isArray(value) ? value : value ? [value] : [];
  return arr
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .slice(0, 300);
}

function parseWinGpu(text: string): Array<Record<string, unknown>> {
  return asArray(parseJson(text))
    .map((item) => ({
      name: String(item.Name || '').slice(0, 160),
      memory_total_mb: Math.round((Number(item.AdapterRAM) || 0) / 1048576),
      driver: String(item.DriverVersion || '').slice(0, 80),
    }))
    .filter((x) => x.name)
    .slice(0, 32);
}

function parseMacGpu(text: string): Array<Record<string, unknown>> {
  const parsed = parseJson(text) as { SPDisplaysDataType?: Array<Record<string, unknown>> } | null;
  return (parsed?.SPDisplaysDataType || []).slice(0, 32).map((item) => {
    const rawVram = String(item.spdisplays_vram || '');
    const value = Number(rawVram.replace(/[^\d.]/g, '')) || 0;
    const memory = /gb/i.test(rawVram) ? Math.round(value * 1024) : Math.round(value);
    return {
      name: String(item.sppci_model || item._name || 'GPU').slice(0, 160),
      memory_total_mb: memory,
      vendor: String(item.spdisplays_vendor || '').slice(0, 120),
    };
  });
}

const WINDOWS_SYSTEM = ps(
  'Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,OSArchitecture | ConvertTo-Json -Compress',
);
const WINDOWS_DISKS = ps(
  'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,VolumeName,Size,FreeSpace,FileSystem | ConvertTo-Json -Compress',
);
const WINDOWS_NET = ps(
  'Get-NetIPAddress | Select-Object InterfaceAlias,IPAddress,PrefixLength,AddressFamily | ConvertTo-Json -Compress',
);
const WINDOWS_SERVICES = ps(
  "Get-Service | Where-Object {$_.Status -eq 'Running'} | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress",
);
const WINDOWS_GPU = ps(
  'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress',
);

register({
  section: 'system',
  version: '2',
  async collect(runner) {
    const platform = platformOf(runner);
    if (platform === 'win32') {
      const res = await runner.run(WINDOWS_SYSTEM);
      if (res.status !== 'ok') return { status: res.status, data: {} };
      const data = parseWinSystem(res.stdout);
      return Object.keys(data).length
        ? { status: 'success', data }
        : { status: 'parse_error', data: {} };
    }
    if (platform === 'darwin') {
      const sw = await runner.run('sw_vers');
      if (sw.status !== 'ok') return { status: sw.status, data: {} };
      const arch = await runner.run('uname -m');
      const mem = await runner.run('sysctl -n hw.memsize');
      const cpu = await runner.run('sysctl -n hw.ncpu');
      const release = parseOsRelease(sw.stdout.replace(/:\s*/g, '='));
      return {
        status: 'success',
        data: {
          uname: `Darwin ${arch.status === 'ok' ? arch.stdout.trim() : ''}`.trim().slice(0, 300),
          osRelease: release,
          memoryBytes: mem.status === 'ok' ? Number(mem.stdout.trim()) || 0 : 0,
          cpuCount: cpu.status === 'ok' ? Number(cpu.stdout.trim()) || 0 : 0,
        },
      };
    }
    const uname = await runner.run('uname -srm');
    if (uname.status !== 'ok') return { status: uname.status, data: {} };
    const osRelease = await runner.run('cat /etc/os-release');
    return {
      status: 'success',
      data: {
        uname: uname.stdout.trim().slice(0, 300),
        osRelease: osRelease.status === 'ok' ? parseOsRelease(osRelease.stdout) : {},
      },
    };
  },
});

register({
  section: 'storage',
  version: '2',
  async collect(runner) {
    const platform = platformOf(runner);
    if (platform === 'win32') {
      const res = await runner.run(WINDOWS_DISKS);
      if (res.status !== 'ok') return { status: res.status, data: {} };
      const filesystems = parseWinDisks(res.stdout);
      if (!filesystems.length) return { status: 'parse_error', data: {} };
      return { status: 'success', data: { filesystems } };
    }
    const df = await runner.run('df -P -k');
    if (df.status !== 'ok') return { status: df.status, data: {} };
    const filesystems = parseDf(df.stdout);
    if (!filesystems.length) return { status: 'parse_error', data: {} };
    return { status: 'success', data: { filesystems } };
  },
});

register({
  section: 'network',
  version: '2',
  async collect(runner) {
    const platform = platformOf(runner);
    if (platform === 'win32') {
      const res = await runner.run(WINDOWS_NET);
      if (res.status !== 'ok') return { status: res.status, data: {} };
      return { status: 'success', data: { addresses: parseWinNet(res.stdout) } };
    }
    if (platform === 'darwin') {
      const res = await runner.run('ifconfig -a');
      if (res.status !== 'ok') return { status: res.status, data: {} };
      return { status: 'success', data: { addresses: parseIfconfig(res.stdout) } };
    }
    const ip = await runner.run('ip -o addr show');
    if (ip.status !== 'ok') return { status: ip.status, data: {} };
    return { status: 'success', data: { addresses: parseIpAddr(ip.stdout) } };
  },
});

register({
  section: 'services',
  version: '2',
  async collect(runner) {
    const platform = platformOf(runner);
    if (platform === 'win32') {
      const res = await runner.run(WINDOWS_SERVICES);
      if (res.status !== 'ok') return { status: res.status, data: {} };
      return { status: 'success', data: { running: parseWinServices(res.stdout) } };
    }
    if (platform === 'darwin') {
      const res = await runner.run('launchctl list');
      if (res.status !== 'ok') return { status: res.status, data: {} };
      return { status: 'success', data: { running: parseLaunchctl(res.stdout) } };
    }
    const systemctl = await runner.run(
      'systemctl list-units --type=service --state=running --no-pager --plain',
    );
    if (systemctl.status !== 'ok') return { status: systemctl.status, data: {} };
    return { status: 'success', data: { running: parseSystemctl(systemctl.stdout) } };
  },
});

register({
  section: 'containers',
  version: '2',
  async collect(runner) {
    const docker = await runner.run('docker ps --format "{{.Names}}\t{{.Image}}\t{{.Status}}"');
    if (docker.status === 'unsupported') return { status: 'unsupported', data: {} };
    if (docker.status !== 'ok') return { status: docker.status, data: {} };
    return { status: 'success', data: { containers: parseDockerPs(docker.stdout) } };
  },
});

register({
  section: 'gpu',
  version: '2',
  async collect(runner) {
    const platform = platformOf(runner);
    if (platform === 'win32') {
      const res = await runner.run(WINDOWS_GPU);
      if (res.status !== 'ok') return { status: res.status, data: {} };
      return { status: 'success', data: { gpus: parseWinGpu(res.stdout) } };
    }
    if (platform === 'darwin') {
      const res = await runner.run('system_profiler SPDisplaysDataType -json');
      if (res.status !== 'ok') return { status: res.status, data: {} };
      return { status: 'success', data: { gpus: parseMacGpu(res.stdout) } };
    }
    const nvidia = await runner.run(
      'nvidia-smi --query-gpu=name,memory.total,memory.used,utilization.gpu --format=csv,noheader,nounits',
    );
    if (nvidia.status === 'unsupported') return { status: 'unsupported', data: {} };
    if (nvidia.status !== 'ok') return { status: nvidia.status, data: {} };
    return { status: 'success', data: { gpus: parseNvidiaSmi(nvidia.stdout) } };
  },
});
