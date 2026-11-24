import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';

// 密钥来源优先级：环境变量 > data/.{name} 文件 > 生成并落盘（600）
// 之前每次启动随机生成，重启后已保存的 API key 全部解不开。
function localSecret(envName: string, fileName: string): Buffer {
  const env = process.env[envName];
  if (env) return crypto.createHash('sha256').update(env).digest();
  const dir = process.env.SINAN_DATA_DIR || path.join(process.cwd(), 'data');
  const file = path.join(dir, fileName);
  try {
    const hex = fs.readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      try {
        fs.chmodSync(file, 0o600);
      } catch {
        // best effort
      }
      return Buffer.from(hex, 'hex');
    }
  } catch {
    // 还没生成过
  }
  const key = crypto.randomBytes(32);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const fd = fs.openSync(file, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, key.toString('hex'));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    return key;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      // 并发启动：另一个进程先创建了密钥，读它的，避免两把 key 互相覆盖
      try {
        const hex = fs.readFileSync(file, 'utf8').trim();
        if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
      } catch {
        // fall through
      }
      console.warn(`[crypto] ${file} exists but is invalid; using an in-memory key`);
      return key;
    }
    // 只读文件系统时退回内存密钥
    return key;
  }
}

const SIGNING_KEY = localSecret('SINAN_SIGNING_SECRET', '.signing-key');
const VAULT_KEY = localSecret('SINAN_VAULT_KEY', '.vault-key');

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}


export interface SessionTokenPayload {
  sub: string;
  iat: number;
  exp: number;
}

export function signSessionToken(sub = 'admin', ttlMs = 12 * 60 * 60 * 1000): string {
  const now = Date.now();
  const payload: SessionTokenPayload = { sub, iat: now, exp: now + ttlMs };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SIGNING_KEY).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.', 2);
  if (!body || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SIGNING_KEY).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(encoded: string): string {
  if (!encoded) return '';
  const parts = encoded.split(':');
  if (parts.length !== 3) return '';
  try {
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      VAULT_KEY,
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

export function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 8) return '••••••';
  return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === '::' || norm === '::1') return true;
    if (norm.startsWith('fc') || norm.startsWith('fd')) return true;
    // NAT64 / 6to4 / 文档地址都可能把私网 IPv4 伪装成 IPv6
    if (norm.startsWith('64:ff9b:') || norm.startsWith('2002:') || norm.startsWith('2001:db8')) {
      return true;
    }
    if (norm.startsWith('fe8') || norm.startsWith('fe9') || norm.startsWith('fea') || norm.startsWith('feb')) {
      return true;
    }
    if (norm.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(norm.slice('::ffff:'.length));
    }
    return false;
  }
  return true;
}

// 校验过的 IP 挂到 URL 上，真正连接时钉住它，防止 DNS rebinding
export const VALIDATED_ADDRESSES = Symbol('validatedAddresses');

/**
 * global fetch 会重新解析域名；这里连到校验过的地址，TLS SNI/Host 仍用原域名。
 * 传入所有已校验地址，让 Node 可以像 happy-eyeballs 一样逐个尝试。
 */
export async function fetchPinnedUrl(url: URL, init: RequestInit): Promise<Response> {
  const addresses = (url as URL & { [VALIDATED_ADDRESSES]?: string[] })[VALIDATED_ADDRESSES];
  if (!addresses?.length || addresses.some((a) => !net.isIP(a))) return fetch(url.toString(), init);
  const transport = url.protocol === 'https:' ? https : http;
  // http.request 不认识 RequestInit.body / Headers 实例，必须显式转成 Node 的选项
  const headers: Record<string, string> = Object.fromEntries(
    new Headers(init.headers as HeadersInit | undefined).entries(),
  );
  const body =
    init.body == null
      ? undefined
      : Buffer.from(
          typeof init.body === 'string'
            ? init.body
            : init.body instanceof Uint8Array
              ? init.body
              : String(init.body),
        );
  if (body && !Object.keys(headers).some((key) => key.toLowerCase() === 'content-length')) {
    headers['content-length'] = String(body.length);
  }
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: init.method || 'GET',
        headers,
        signal: init.signal ?? undefined,
        servername: url.hostname,
        lookup: (_hostname, options, cb) => {
          const entries = addresses.map((address) => ({
            address,
            family: net.isIPv6(address) ? 6 : 4,
          }));
          if (options.all) (cb as (err: null, list: typeof entries) => void)(null, entries);
          else {
            const first = entries[0];
            (cb as (err: null, ip: string, family: number) => void)(null, first.address, first.family);
          }
        },
      } as http.RequestOptions,
      (res) => {
        resolve(
          new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
            status: res.statusCode ?? 0,
            headers: res.headers as unknown as HeadersInit,
          }),
        );
      },
    );
    req.on('error', reject);
    if (body) req.end(body);
    else req.end();
  });
}

export async function assertSafeExternalUrl(
  rawUrl: string,
  lookup: typeof dns.lookup = dns.lookup,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS URLs are allowed');
  }
  // 自建/本地模型端点（Ollama、LM Studio、内网网关）由用户显式放开
  const allowPrivate = process.env.SINAN_ALLOW_PRIVATE_PROVIDERS === '1';
  const host = parsed.hostname.toLowerCase();
  if (
    !allowPrivate &&
    (!host ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal')
  ) {
    throw new Error('Blocked local or internal host');
  }
  if (net.isIP(host)) {
    if (!allowPrivate && isPrivateOrBlockedIp(host)) {
      throw new Error('Blocked private or loopback IP address');
    }
    return parsed;
  }
  let resolved: Array<{ address: string; family: number }> = [];
  try {
    resolved = await lookup(host, { all: true });
  } catch (err) {
    if (!allowPrivate) throw err;
  }
  if (allowPrivate) {
    // 放开私网时解析失败也照旧放行；解析成功则同样钉住
    if (resolved.length) {
      (parsed as URL & { [VALIDATED_ADDRESSES]?: string[] })[VALIDATED_ADDRESSES] = resolved.map(
        (entry) => entry.address,
      );
    }
    return parsed;
  }
  if (!resolved.length) {
    throw new Error('DNS resolution returned no records');
  }
  for (const entry of resolved) {
    if (isPrivateOrBlockedIp(entry.address)) {
      throw new Error('Hostname resolves to a blocked private IP');
    }
  }
  (parsed as URL & { [VALIDATED_ADDRESSES]?: string[] })[VALIDATED_ADDRESSES] = resolved.map(
    (entry) => entry.address,
  );
  return parsed;
}
