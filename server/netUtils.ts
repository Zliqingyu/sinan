import net from 'node:net';
import os from 'node:os';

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

export function isPrivateIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n < 0) return false;
  const a = n >>> 24;
  const b = (n >>> 16) & 255;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** 本机所有网卡地址（规范化，去重）。 */
export function localIpAddresses(): Set<string> {
  const out = new Set<string>();
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const info of infos || []) {
      if (info?.address) out.add(normalizeIp(info.address));
    }
  }
  return out;
}
