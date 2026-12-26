import http from 'node:http';
import { mapLimit } from './concurrency.ts';
import { listNeighborIps, listTailscalePeers, type TailscalePeer } from './discovery.ts';
import { localIpAddresses, normalizeIp } from './netUtils.ts';

/** 常见本地 hub 端口（桌面版 8420+、服务器版 3000、备用端口）*/
export const DEFAULT_HUB_PORTS = [3000, 8420, 8421, 8422, 3001];

export interface HubProbeStatus {
  name?: string;
  configured?: boolean;
  version?: string;
}

export interface ConnectCandidate {
  url: string;
  host: string;
  port: number;
  name: string;
  source: 'tailscale' | 'lan';
  configured?: boolean;
  version?: string;
}

export interface ConnectDiscoveryResult {
  candidates: ConnectCandidate[];
  scannedAt: number;
  tailscale: { available: boolean; online: number };
}

/** 探测一个 http://host:port 是否是 Sinan hub（/api/auth/status 200 JSON）。 */
export function probeHubStatus(
  host: string,
  port: number,
  timeoutMs = 900,
): Promise<HubProbeStatus | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: HubProbeStatus | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    let req: http.ClientRequest;
    try {
      req = http.get(
        { host, port, path: '/api/auth/status', timeout: timeoutMs },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            done(null);
            return;
          }
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            body += chunk;
            if (body.length > 4096) req.destroy();
          });
          res.on('end', () => {
            try {
              const data = JSON.parse(body) as Record<string, unknown>;
              if (!data || typeof data !== 'object') {
                done(null);
                return;
              }
              done({
                name:
                  typeof data.name === 'string' && data.name.trim()
                    ? data.name.trim()
                    : undefined,
                configured:
                  typeof data.configured === 'boolean' ? data.configured : undefined,
                version: typeof data.version === 'string' ? data.version : undefined,
              });
            } catch {
              done(null);
            }
          });
        },
      );
    } catch {
      done(null);
      return;
    }
    req.on('timeout', () => {
      req.destroy();
      done(null);
    });
    req.on('error', () => done(null));
  });
}


export interface ConnectDiscoveryOptions {
  selfPort?: number;
  ports?: number[];
  probeTimeoutMs?: number;
  /** 测试注入：直接给出 peer 列表，不调用 tailscale CLI */
  tailscalePeers?: TailscalePeer[];
  /** 测试注入：直接给出局域网邻居 IP */
  lanIps?: string[];
  tailscaleAvailable?: boolean;
  probe?: (host: string, port: number, timeoutMs?: number) => Promise<HubProbeStatus | null>;
}

/**
 * 自动发现「可连接的 Sinan hub」：
 * - tailnet 在线 peer（走 Tailscale 地址）
 * - 局域网邻居（ip neigh / arp）
 * 对每个地址探测常见 hub 端口，只保留 /api/auth/status 返回 200 的 hub。
 * 仅用于给「连接到另一台 Sinan」列出候选地址，用户只需再填配对码。
 */
export async function discoverConnectableHubs(
  opts: ConnectDiscoveryOptions = {},
): Promise<ConnectDiscoveryResult> {
  const ports = opts.ports || DEFAULT_HUB_PORTS;
  const timeoutMs = opts.probeTimeoutMs ?? 900;
  const probe = opts.probe || probeHubStatus;

  let tsAvailable = opts.tailscaleAvailable ?? false;
  let peers: TailscalePeer[] = opts.tailscalePeers || [];
  if (!opts.tailscalePeers) {
    const ts = await listTailscalePeers();
    tsAvailable = ts.available;
    peers = ts.peers;
  } else {
    tsAvailable = opts.tailscaleAvailable ?? true;
  }

  let lanIps: string[] = opts.lanIps || [];
  if (!opts.lanIps) {
    try {
      lanIps = await listNeighborIps();
    } catch {
      lanIps = [];
    }
  }

  const selfIps = localIpAddresses();
  const hosts: Array<{ ip: string; source: 'tailscale' | 'lan'; name: string }> = [];
  const seen = new Set<string>();
  const pushHost = (ip: string, source: 'tailscale' | 'lan', name: string) => {
    const clean = normalizeIp(ip);
    if (!clean || selfIps.has(clean) || seen.has(clean)) return;
    seen.add(clean);
    hosts.push({ ip: clean, source, name });
  };

  for (const peer of peers) {
    if (!peer.online) continue;
    pushHost(peer.ip, 'tailscale', peer.name || peer.ip);
  }
  for (const ip of lanIps) pushHost(ip, 'lan', ip);

  const targets = hosts.flatMap((h) => ports.map((port) => ({ h, port })));
  const probed = await mapLimit(targets, 24, async ({ h, port }) => {
    const status = await probe(h.ip, port, timeoutMs);
    if (!status) return null;
    const candidate: ConnectCandidate = {
      url: `http://${h.ip}:${port}`,
      host: h.ip,
      port,
      name: status.name || h.name,
      source: h.source,
      configured: status.configured,
      version: status.version,
    };
    return candidate;
  });

  const candidates = probed
    .filter((c): c is ConnectCandidate => Boolean(c))
    .sort((a, b) => {
      if (a.source !== b.source) return a.source === 'tailscale' ? -1 : 1;
      if (a.name !== b.name) return a.name.localeCompare(b.name);
      if (a.host !== b.host) return a.host.localeCompare(b.host);
      return a.port - b.port;
    });

  return {
    candidates,
    scannedAt: Date.now(),
    tailscale: { available: tsAvailable, online: peers.filter((p) => p.online).length },
  };
}
