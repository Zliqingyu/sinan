import { execFile } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export interface TailscalePeer {
  name: string;
  dnsName?: string;
  ip: string;
  online: boolean;
  os?: string;
  lastSeen?: string;
}

export interface LanHost {
  ip: string;
  sshOpen: boolean;
}

export interface ZeroTierNetwork {
  name: string;
  subnets: string[];
}

export interface NetworkDiscoveryResult {
  localUser: string;
  tailscale: { available: boolean; error?: string; peers: TailscalePeer[] };
  zerotier: { available: boolean; error?: string; networks: ZeroTierNetwork[] };
  lan: { scanned: boolean; hosts: LanHost[] };
}

export function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return -1;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export function isTailscaleIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n < 0) return false;
  const a = n >>> 24;
  const b = (n >>> 16) & 255;
  return a === 100 && b >= 64 && b <= 127;
}

/** 本机可绑定的 tailnet 地址；配对端点只允许监听这里，不能落到 LAN。 */
export function listLocalTailnetAddresses(
  interfaces: ReturnType<typeof os.networkInterfaces> = os.networkInterfaces(),
): string[] {
  const out: string[] = [];
  for (const infos of Object.values(interfaces)) {
    for (const info of infos || []) {
      if (info && info.family === 'IPv4' && !info.internal && isTailscaleIPv4(info.address)) {
        out.push(info.address);
      }
    }
  }
  return [...new Set(out)];
}

export function isPrivateIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n < 0) return false;
  const a = n >>> 24;
  const b = (n >>> 16) & 255;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** 把 /24 或更小的私有网段展开成主机地址，最多 cap 个（防止误扫 /8）。 */
export function cidrTargets(cidr: string, cap = 512): string[] {
  const m = cidr.match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/);
  if (!m) return [];
  const base = ipv4ToInt(m[1]);
  const prefix = Number(m[2]);
  if (base < 0 || prefix < 16 || prefix > 30) return [];
  const size = 2 ** (32 - prefix);
  const network = base - (base % size);
  const first = network + 1;
  const last = network + size - 2;
  const out: string[] = [];
  for (let n = first; n <= last && out.length < cap; n += 1) {
    out.push([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
  }
  return out;
}

export function parseTailscaleStatus(raw: string): TailscalePeer[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const root = data as { Self?: Record<string, unknown>; Peer?: Record<string, Record<string, unknown>> };
  const peers: TailscalePeer[] = [];
  const read = (p: Record<string, unknown>, self: boolean) => {
    const ips = Array.isArray(p.TailscaleIPs) ? (p.TailscaleIPs as string[]) : [];
    const ip = ips.find((x) => typeof x === 'string' && x.includes('.'));
    if (!ip) return;
    peers.push({
      name: String(p.HostName || p.DNSName || ip),
      dnsName: p.DNSName ? String(p.DNSName).replace(/\.$/, '') : undefined,
      ip,
      online: self ? true : Boolean(p.Online),
      os: p.OS ? String(p.OS) : undefined,
      lastSeen: p.LastSeen ? String(p.LastSeen) : undefined,
    });
  };
  // 本机不作为可添加的主机
  for (const p of Object.values(root.Peer || {})) {
    if (p && typeof p === 'object') read(p, false);
  }
  return peers;
}

/** Linux `ip neigh` 或 macOS/Windows `arp -a` 的 IPv4 邻居。 */
export function parseNeighbors(raw: string, platform: NodeJS.Platform): string[] {
  const out = new Set<string>();
  const ipv4 = /\b(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/g;
  if (platform === 'linux') {
    for (const line of raw.split('\n')) {
      const m = line.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+dev\s+/);
      if (m) out.add(m[1]);
    }
  } else {
    for (const line of raw.split('\n')) {
      // Windows: "  192.168.1.1   aa-bb-cc-dd-ee-ff   dynamic"
      // macOS:   "? (192.168.1.1) at aa:bb:cc:dd:ee:ff on en0"
      const win = line.match(/^\s*(\d{1,3}(?:\.\d{1,3}){3})\s+[0-9a-f-]{11,17}\s+\w+/i);
      const mac = line.match(/\((\d{1,3}(?:\.\d{1,3}){3})\)\s+at\s+[0-9a-f:]+/i);
      if (win) out.add(win[1]);
      else if (mac) out.add(mac[1]);
    }
  }
  return [...out].filter((ip) => isPrivateIPv4(ip));
}

export function parseZeroTierNetworks(raw: string): ZeroTierNetwork[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: ZeroTierNetwork[] = [];
  for (const n of data as Record<string, unknown>[]) {
    const assigned = Array.isArray(n.assignedAddresses) ? (n.assignedAddresses as string[]) : [];
    const subnets = assigned
      .map((a) => a.split('/'))
      .filter((p) => p.length === 2 && isPrivateIPv4(p[0]))
      .map((p) => {
        const prefix = Number(p[1]);
        // 常见的是 /24；比 /24 大的网络只扫分配地址所在的那一段
        if (prefix >= 24) return `${p[0]}/${prefix}`;
        return `${p[0].split('.').slice(0, 3).join('.')}.0/24`;
      });
    if (subnets.length) out.push({ name: String(n.name || n.id || 'zerotier'), subnets: [...new Set(subnets)] });
  }
  return out;
}

function binCandidates(kind: 'tailscale' | 'zerotier'): string[] {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pd = process.env.ProgramData || 'C:\\ProgramData';
  if (kind === 'tailscale') {
    if (process.platform === 'win32') {
      return ['tailscale', path.join(pf, 'Tailscale', 'tailscale.exe')];
    }
    if (process.platform === 'darwin') {
      return [
        'tailscale',
        '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
        '/opt/homebrew/bin/tailscale',
        '/usr/local/bin/tailscale',
        '/usr/bin/tailscale',
      ];
    }
    return ['tailscale', '/usr/bin/tailscale', '/usr/local/bin/tailscale', '/snap/bin/tailscale'];
  }
  if (process.platform === 'win32') {
    return ['zerotier-cli', path.join(pd, 'ZeroTier', 'One', 'zerotier-cli.bat')];
  }
  if (process.platform === 'darwin') {
    return [
      'zerotier-cli',
      '/usr/local/bin/zerotier-cli',
      '/Applications/ZeroTier One.app/Contents/MacOS/zerotier-cli',
    ];
  }
  return ['zerotier-cli', '/usr/sbin/zerotier-cli', '/usr/local/sbin/zerotier-cli'];
}

function execOne(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const useShell = process.platform === 'win32' && /\.(bat|cmd)$/i.test(cmd);
    const bin = useShell ? process.env.ComSpec || 'cmd.exe' : cmd;
    const finalArgs = useShell ? ['/c', cmd, ...args] : args;
    execFile(bin, finalArgs, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (err) reject(err);
      else resolve(String(stdout));
    });
  });
}

/** 按平台常见安装位置依次尝试，Windows 的 .bat 也能跑。 */
async function runFirst(kind: 'tailscale' | 'zerotier', args: string[], timeoutMs = 3000): Promise<string> {
  let lastErr: unknown = null;
  for (const bin of binCandidates(kind)) {
    try {
      return await execOne(bin, args, timeoutMs);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`${kind} not installed`);
}

export function probePort(host: string, port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(ok);
    };
    const sock = net.createConnection({ host, port });
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => done(true));
    sock.on('timeout', () => done(false));
    sock.on('error', () => done(false));
  });
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function neighborIps(): Promise<string[]> {
  const platform = os.platform();
  try {
    if (platform === 'linux') {
      for (const bin of ['ip', '/sbin/ip', '/usr/sbin/ip']) {
        try {
          return parseNeighbors(await execOne(bin, ['neigh', 'show'], 3000), platform);
        } catch {
          // try next path
        }
      }
      return [];
    }
    return parseNeighbors(await execOne('arp', ['-a'], 3000), platform);
  } catch {
    return [];
  }
}

function localSubnets(): string[] {
  const out: string[] = [];
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const info of infos || []) {
      if (!info || info.family !== 'IPv4' || info.internal) continue;
      if (!isPrivateIPv4(info.address)) continue;
      const prefix = Math.min(24, info.cidr ? Number(info.cidr.split('/')[1]) : 24);
      out.push(`${info.address}/${prefix}`);
    }
  }
  return [...new Set(out)];
}

export async function tailscaleStatus(): Promise<{
  installed: boolean;
  connected: boolean;
  cli: boolean;
  peers: number;
  error?: string;
}> {
  try {
    const raw = await runFirst('tailscale', ['status', '--json'], 3000);
    let backend = '';
    let selfOnline = false;
    let peers = 0;
    try {
      const data = JSON.parse(raw) as {
        BackendState?: string;
        Self?: { Online?: boolean };
        Peer?: Record<string, { Online?: boolean }>;
      };
      backend = String(data.BackendState || '');
      selfOnline = Boolean(data.Self?.Online);
      peers = Object.values(data.Peer || {}).filter((p) => p?.Online).length;
    } catch {
      // JSON 解析失败就按不可用处理
    }
    return { installed: true, connected: backend === 'Running' || selfOnline || peers > 0, cli: true, peers };
  } catch (err) {
    const hasIface = Object.values(os.networkInterfaces()).some((infos) =>
      (infos || []).some((i) => i && i.family === 'IPv4' && isTailscaleIPv4(i.address)),
    );
    if (hasIface) return { installed: true, connected: true, cli: false, peers: 0 };
    return {
      installed: false,
      connected: false,
      cli: false,
      peers: 0,
      error: err instanceof Error ? err.message.split('\n')[0] : 'unavailable',
    };
  }
}

export async function listTailscalePeers(): Promise<{
  available: boolean;
  peers: TailscalePeer[];
  error?: string;
}> {
  try {
    return {
      available: true,
      peers: parseTailscaleStatus(await runFirst('tailscale', ['status', '--json'], 3000)),
    };
  } catch (err) {
    return {
      available: false,
      peers: [],
      error: err instanceof Error ? err.message.split('\n')[0] : 'unavailable',
    };
  }
}

export async function discoverNetwork(opts: { sweep?: boolean } = {}): Promise<NetworkDiscoveryResult> {
  const localUser = os.userInfo().username;

  const ts = await listTailscalePeers();
  const tailscale: NetworkDiscoveryResult['tailscale'] = {
    available: ts.available,
    peers: ts.peers,
    ...(ts.error ? { error: ts.error } : {}),
  };

  let zerotier: NetworkDiscoveryResult['zerotier'] = { available: false, networks: [] };
  try {
    zerotier = {
      available: true,
      networks: parseZeroTierNetworks(await runFirst('zerotier', ['-j', 'listnetworks'], 3000)).filter(
        (n) => n.subnets.length > 0,
      ),
    };
  } catch (err) {
    zerotier = { available: false, error: err instanceof Error ? err.message.split('\n')[0] : 'unavailable', networks: [] };
  }

  const ips = new Set(await neighborIps());
  if (opts.sweep) {
    const subnets = [...localSubnets()];
    for (const net of zerotier.networks) subnets.push(...net.subnets);
    const selfIps = new Set(Object.values(os.networkInterfaces()).flatMap((infos) => (infos || []).map((i) => i.address)));
    const targets = new Set<string>();
    for (const cidr of [...new Set(subnets)]) {
      for (const ip of cidrTargets(cidr, 256)) {
        if (!selfIps.has(ip)) targets.add(ip);
      }
    }
    // 只保留私有地址，且总量封顶，避免误扫公网
    const list = [...targets].filter((ip) => isPrivateIPv4(ip)).slice(0, 1024);
    const open = await mapLimit(list, 48, (ip) => probePort(ip, 22, 350));
    open.forEach((ok, i) => {
      if (ok) ips.add(list[i]);
    });
  }

  const lanIps = [...ips].filter((ip) => isPrivateIPv4(ip)).slice(0, 128);
  const sshOpen = await mapLimit(lanIps, 32, (ip) => probePort(ip, 22, 400));
  const hosts: LanHost[] = lanIps
    .map((ip, i) => ({ ip, sshOpen: sshOpen[i] }))
    .filter((h) => h.sshOpen || opts.sweep);

  return { localUser, tailscale, zerotier, lan: { scanned: Boolean(opts.sweep), hosts } };
}

export { neighborIps as listNeighborIps };
