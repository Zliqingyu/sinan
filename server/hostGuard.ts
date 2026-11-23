import net from 'node:net';

export function trustedHost(rawHost: string): boolean {
  if ((process.env.SINAN_ALLOW_ANY_HOST || '').trim() === '1') return true;
  let hostname = '';
  try {
    hostname = new URL(`http://${rawHost}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (hostname.startsWith('[') && hostname.endsWith(']')) hostname = hostname.slice(1, -1);
  hostname = hostname.replace(/\.$/, '');
  if (!hostname) return false;
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '::1') return true;
  if (net.isIP(hostname)) return true;
  if (hostname.endsWith('.ts.net') || hostname.endsWith('.local')) return true;
  const extra = (process.env.SINAN_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (extra.includes(hostname)) return true;
  try {
    const appUrl = (process.env.APP_URL || '').trim();
    if (appUrl && new URL(appUrl).hostname.toLowerCase() === hostname) return true;
  } catch {
    // ignore invalid APP_URL
  }
  return false;
}
