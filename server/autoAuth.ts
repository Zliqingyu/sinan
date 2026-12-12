import net from 'node:net';

/** 只依赖 Node http 请求里用到的字段，方便单测。 */
export type AutoAuthRequest = {
  socket?: { remoteAddress?: string | null } | null;
  headers: Record<string, string | string[] | undefined>;
};

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function header(req: AutoAuthRequest, name: string): string {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] || '' : value || '';
}

export function normalizeIp(raw: string): string {
  let ip = (raw || '').trim().toLowerCase();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  if (ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  const zone = ip.indexOf('%');
  if (zone > 0) ip = ip.slice(0, zone);
  return ip;
}

export function isLoopbackIp(raw: string): boolean {
  const ip = normalizeIp(raw);
  if (ip === '::1') return true;
  return net.isIPv4(ip) && ip.startsWith('127.');
}

/** Tailscale 的 CGNAT IPv4 100.64.0.0/10 与 IPv6 fd7a:115c:a1e0::/48。 */
export function isTailscaleIp(raw: string): boolean {
  const ip = normalizeIp(raw);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 100 && b >= 64 && b <= 127;
  }
  return ip.startsWith('fd7a:115c:a1e0:');
}

export function hostnameOf(rawHost: string): string {
  let host = (rawHost || '').trim().toLowerCase();
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    host = end > 0 ? host.slice(1, end) : host;
  } else {
    host = host.replace(/:\d+$/, '');
  }
  return host.replace(/\.$/, '');
}

function originHostname(origin: string): string | null {
  try {
    return new URL(origin).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
}

function trustedHost(client: 'loopback' | 'tailscale', host: string): boolean {
  if (!host) return false;
  if (client === 'loopback') return LOOPBACK_HOSTS.has(host);
  return isTailscaleIp(host) || host.endsWith('.ts.net') || host.endsWith('.local');
}

/**
 * 自动登录只信任两种来源：
 * - 本机回环，且 Host/Origin 也是回环（防 DNS rebinding 和本机反向代理）；
 * - Tailscale 地址，或 Tailscale Serve 从回环转发但 Host 是 .ts.net。
 * 局域网、公网和普通反向代理一律不自动登录，仍然需要 SINAN_API_TOKEN。
 */
export function isTrustedAutoAuthRequest(req: AutoAuthRequest): boolean {
  const direct = normalizeIp(req.socket?.remoteAddress || '');
  const forwardedRaw = header(req, 'x-forwarded-for').split(',')[0].trim();
  const realIpRaw = header(req, 'x-real-ip').trim();
  const forwarded = normalizeIp(forwardedRaw || realIpRaw);

  let client: 'loopback' | 'tailscale' | null = null;
  let proxied = false;

  if (isLoopbackIp(direct)) {
    if (!forwarded || isLoopbackIp(forwarded)) {
      client = 'loopback';
    } else if (isTailscaleIp(forwarded)) {
      client = 'tailscale';
      proxied = true;
    } else {
      return false;
    }
  } else if (isTailscaleIp(direct) && !forwarded) {
    client = 'tailscale';
  } else {
    return false;
  }

  const host = hostnameOf(header(req, 'host'));
  if (proxied) {
    // Tailscale Serve 在 127.0.0.1 终止 TLS，再带着 ts.net 的 Host 转发。
    if (!host.endsWith('.ts.net') && !isTailscaleIp(host)) return false;
  } else if (!trustedHost(client, host)) {
    return false;
  }

  const origin = header(req, 'origin').trim();
  if (origin) {
    const originHost = originHostname(origin);
    if (!originHost) return false;
    // Capacitor App 的固定源；桌面端仍按同源处理。
    if (originHost === 'localhost') return true;
    if (originHost !== host) return false;
    if (!trustedHost(client, originHost)) return false;
  }
  return true;
}
