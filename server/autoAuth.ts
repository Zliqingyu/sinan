import os from 'node:os';
import { isLoopbackIp, isTailscaleIp, localIpAddresses, normalizeIp } from './netUtils.ts';

export { isLoopbackIp, isTailscaleIp, normalizeIp } from './netUtils.ts';

/** 只依赖 Node http 请求里用到的字段，方便单测。 */
export type AutoAuthRequest = {
  socket?: { remoteAddress?: string | null } | null;
  headers: Record<string, string | string[] | undefined>;
};

const HOSTNAME = os.hostname().toLowerCase();
const LOOPBACK_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  HOSTNAME,
  `${HOSTNAME}.local`,
]);

function header(req: AutoAuthRequest, name: string): string {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] || '' : value || '';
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

function isLocalAddress(ip: string): boolean {
  return localIpAddresses().has(normalizeIp(ip));
}

function trustedHost(client: 'loopback' | 'tailscale', host: string): boolean {
  if (!host) return false;
  if (client === 'loopback') {
    // 本机用 127/localhost/主机名/本机网卡 IP 打开都算本机；
    // 外部域名仍不放行，挡住 DNS rebinding。
    return LOOPBACK_HOSTS.has(host) || localIpAddresses().has(host);
  }
  return isTailscaleIp(host) || host.endsWith('.ts.net') || host.endsWith('.local');
}

/**
 * 自动登录只信任两种来源：
 * - 本机回环，且 Host/Origin 也是回环（防 DNS rebinding 和本机反向代理）；
 * - Tailscale 地址，或 Tailscale Serve 从回环转发但 Host 是 .ts.net。
 * 局域网、公网和普通反向代理一律不自动登录，需要输入配对码换会话。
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
  } else if (isLocalAddress(direct)) {
    // 本机浏览器通过自己的局域网 IP 打开时，来源就是这块网卡本身。
    if (forwarded) return false;
    client = 'loopback';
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
