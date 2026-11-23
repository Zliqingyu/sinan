export type FactSection = 'system' | 'storage' | 'network' | 'services' | 'containers' | 'gpu';
export type FactStatus =
  | 'success'
  | 'unsupported'
  | 'unreachable'
  | 'timeout'
  | 'permission'
  | 'parse_error';

export interface CommandResult {
  status: 'ok' | 'unsupported' | 'unreachable' | 'timeout' | 'permission';
  stdout: string;
  stderr?: string;
}

export interface FactRunner {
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

function parseSystemctl(text: string): string[] {
  const services: string[] = [];
  for (const line of text.split('\n')) {
    const first = line.trim().split(/\s+/)[0];
    if (!first || first === 'UNIT' || first.includes('...')) continue;
    if (first.endsWith('.service')) services.push(first.slice(0, 200));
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

register({
  section: 'system',
  version: '1',
  async collect(runner) {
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
  version: '1',
  async collect(runner) {
    const df = await runner.run('df -P -k');
    if (df.status !== 'ok') return { status: df.status, data: {} };
    const filesystems = parseDf(df.stdout);
    if (!filesystems.length) return { status: 'parse_error', data: {} };
    return { status: 'success', data: { filesystems } };
  },
});

register({
  section: 'network',
  version: '1',
  async collect(runner) {
    const ip = await runner.run('ip -o addr show');
    if (ip.status !== 'ok') return { status: ip.status, data: {} };
    const addresses = parseIpAddr(ip.stdout);
    return { status: 'success', data: { addresses } };
  },
});

register({
  section: 'services',
  version: '1',
  async collect(runner) {
    const systemctl = await runner.run(
      'systemctl list-units --type=service --state=running --no-pager --plain',
    );
    if (systemctl.status !== 'ok') return { status: systemctl.status, data: {} };
    return { status: 'success', data: { running: parseSystemctl(systemctl.stdout) } };
  },
});

register({
  section: 'containers',
  version: '1',
  async collect(runner) {
    const docker = await runner.run('docker ps --format "{{.Names}}\t{{.Image}}\t{{.Status}}"');
    if (docker.status === 'unsupported') return { status: 'unsupported', data: {} };
    if (docker.status !== 'ok') return { status: docker.status, data: {} };
    return { status: 'success', data: { containers: parseDockerPs(docker.stdout) } };
  },
});

register({
  section: 'gpu',
  version: '1',
  async collect(runner) {
    const nvidia = await runner.run(
      'nvidia-smi --query-gpu=name,memory.total,memory.used,utilization.gpu --format=csv,noheader,nounits',
    );
    if (nvidia.status === 'unsupported') return { status: 'unsupported', data: {} };
    if (nvidia.status !== 'ok') return { status: nvidia.status, data: {} };
    return { status: 'success', data: { gpus: parseNvidiaSmi(nvidia.stdout) } };
  },
});
