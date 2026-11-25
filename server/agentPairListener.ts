// 被控端在 Tailscale 地址上临时开的配对端点：只暴露身份信息和一次确认，没有文件/终端/agent 通道。
import http from 'node:http';
import { isTailscaleIPv4 } from './discovery.ts';
import { verifyControlledPairing, type ControlledPairing } from './pairingV2.ts';

export const TAILSCALE_PAIR_TIMEOUT_MS = 10 * 60_000;

export interface BoundPairServer {
  port: number;
  close(): Promise<void>;
}

export type PairListenerBind = (
  host: string,
  port: number,
  handler: http.RequestListener,
) => Promise<BoundPairServer>;

export interface TailscalePairInfo {
  name: string;
  host: string;
  publicKey: string;
  fingerprint: string;
  shortCode: string;
  expiresAt: number;
}

export interface TailscalePairListenerOptions {
  /** 必须是 100.64.0.0/10 内的本机 tailnet 地址。 */
  host: string;
  port?: number;
  name?: string;
  publicKey: string;
  fingerprint: string;
  shortCode?: string;
  expiresAt?: number;
  timeoutMs?: number;
  pairing?: ControlledPairing;
  onConfirm?: (info: TailscalePairInfo) => void | Promise<void>;
  /** 测试接缝：默认用 node:http 绑定，测试可把 handler 挂到回环端口取证。 */
  listen?: PairListenerBind;
}

function defaultBind(host: string, port: number, handler: http.RequestListener): Promise<BoundPairServer> {
  const server = http.createServer(handler);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve({
        port: (server.address() as { port: number }).port,
        close: () =>
          new Promise<void>((done) => {
            if (!server.listening) return done();
            server.close(() => done());
          }),
      });
    });
  });
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      raw += chunk;
      if (raw.length > 4096) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        const parsed: unknown = raw ? JSON.parse(raw) : {};
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

export async function startTailscalePairListener(
  options: TailscalePairListenerOptions,
): Promise<() => void> {
  if (!isTailscaleIPv4(options.host)) {
    throw new Error('Tailscale pairing endpoint must bind a 100.64.0.0/10 address');
  }
  const timeoutMs = options.timeoutMs ?? TAILSCALE_PAIR_TIMEOUT_MS;
  const expiresAt = options.expiresAt ?? options.pairing?.expiresAt ?? Date.now() + timeoutMs;
  const shortCode = options.shortCode ?? options.pairing?.shortCode ?? '';
  const info: TailscalePairInfo = {
    name: options.name || 'controlled-device',
    host: options.host,
    publicKey: options.publicKey,
    fingerprint: options.fingerprint,
    shortCode,
    expiresAt,
  };

  let release: () => void = () => {};
  let confirmed = false;
  const handler: http.RequestListener = async (req, res) => {
    const path = (req.url || '/').split('?')[0];
    if (req.method === 'GET' && path === '/api/pairing/v2/info') {
      json(res, 200, { ...info, channels: [], endpoints: [] });
      return;
    }
    if (req.method === 'POST' && path === '/api/pairing/v2/confirm') {
      if (confirmed) {
        json(res, 409, { error: 'Pairing already confirmed' });
        return;
      }
      let body: Record<string, unknown>;
      try {
        body = await readBody(req);
      } catch {
        json(res, 400, { error: 'Invalid confirmation body' });
        return;
      }
      if (
        typeof body.shortCode !== 'string' ||
        !/^\d{6}$/.test(body.shortCode) ||
        body.shortCode !== shortCode
      ) {
        json(res, 400, { error: '短码不匹配，确认失败' });
        return;
      }
      if (body.fingerprint !== undefined && body.fingerprint !== options.fingerprint) {
        json(res, 400, { error: '公钥指纹不匹配，确认失败' });
        return;
      }
      if (expiresAt <= Date.now()) {
        json(res, 400, { error: '配对串已过期' });
        return;
      }
      if (options.pairing && verifyControlledPairing(options.pairing, Date.now()) !== 'ok') {
        json(res, 400, { error: '配对串签名无效或已过期' });
        return;
      }
      confirmed = true;
      try {
        await options.onConfirm?.(info);
        json(res, 200, { ok: true, fingerprint: options.fingerprint, shortCode });
        res.once('finish', () => release());
      } catch (err) {
        confirmed = false;
        json(res, 500, { error: err instanceof Error ? err.message : 'confirmation failed' });
      }
      return;
    }
    json(res, 404, { error: 'Not found' });
  };

  const bound = await (options.listen || defaultBind)(options.host, options.port ?? 0, handler);
  let released = false;
  const timer = setTimeout(() => release(), timeoutMs);
  timer.unref?.();
  release = () => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    void bound.close().catch(() => {});
  };
  return release;
}
