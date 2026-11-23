import net from 'node:net';
import type { Client } from 'ssh2';
import { connectSshClient } from './sshManager.ts';
import type { PortForwardRule } from '../src/types/sinan.ts';

/**
 * 端口转发：本地监听 → 经 SSH 主机 → 目标地址。
 * Local:   127.0.0.1:8080 → 10.8.0.34:5000（经那台电脑）
 * SOCKS5:  127.0.0.1:1080 本地 SOCKS5 代理，走那台电脑出去
 * Remote:  在那台电脑上监听 127.0.0.1:9000 → 经 SSH 回到目标地址
 */

interface ActiveForward {
  key: string;
  name: string;
  kind: PortForwardRule['kind'];
  listening: string;
  server: net.Server | null;
  client: Client;
}

const active = new Map<string, ActiveForward>();

export interface ForwardStatus {
  key: string;
  name: string;
  kind: PortForwardRule['kind'];
  listening: string;
}

export function forwardKey(deviceId: string, rule: PortForwardRule): string {
  return [
    deviceId,
    rule.kind,
    rule.bindHost || '127.0.0.1',
    rule.bindPort || '',
    rule.destHost || '',
    rule.destPort || '',
  ].join('|');
}

export function listForwards(): ForwardStatus[] {
  return [...active.values()].map((f) => ({
    key: f.key,
    name: f.name,
    kind: f.kind,
    listening: f.listening,
  }));
}

function statusOf(f: ActiveForward): ForwardStatus {
  return { key: f.key, name: f.name, kind: f.kind, listening: f.listening };
}

function listen(server: net.Server, host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

/** 读一个 SOCKS5 握手/请求，拿到目标地址；失败回 -1。 */
function readSocksTarget(sock: net.Socket, first: Buffer, client: Client): void {
  let buf = first;
  let stage: 'greeting' | 'request' = 'greeting';

  const onData = (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    if (stage === 'greeting') {
      if (buf.length < 2) return;
      const n = buf[1];
      if (buf.length < 2 + n) return;
      sock.write(Buffer.from([0x05, 0x00]));
      buf = buf.subarray(2 + n);
      stage = 'request';
    }
    if (stage === 'request') {
      if (buf.length < 4) return;
      const cmd = buf[1];
      const atyp = buf[3];
      let addrLen = 0;
      if (atyp === 0x01) addrLen = 4;
      else if (atyp === 0x04) addrLen = 16;
      else if (atyp === 0x03) {
        if (buf.length < 5) return;
        addrLen = 1 + buf[4];
      } else {
        sock.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        return;
      }
      const need = 4 + addrLen + 2;
      if (buf.length < need) return;
      let host = '';
      if (atyp === 0x01) host = [...buf.subarray(4, 8)].join('.');
      else if (atyp === 0x04) host = buf.subarray(4, 20).toString('hex').match(/.{4}/g)!.join(':');
      else host = buf.subarray(5, 5 + buf[4]).toString('utf8');
      const port = buf.readUInt16BE(4 + addrLen);
      sock.off('data', onData);

      if (cmd !== 0x01) {
        sock.end(Buffer.from([0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        return;
      }
      openTunnel(sock, host, port, true, client);
    }
  };
  sock.on('data', onData);
  sock.on('error', () => sock.destroy());
  onData(Buffer.alloc(0));
}

function openTunnel(
  sock: net.Socket,
  destHost: string,
  destPort: number,
  socks: boolean,
  ssh: Client,
): void {
  ssh.forwardOut(sock.remoteAddress || '127.0.0.1', sock.remotePort || 0, destHost, destPort, (err, stream) => {
    if (err) {
      if (socks) sock.end(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
      else sock.destroy();
      return;
    }
    if (socks) sock.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
    sock.pipe(stream).pipe(sock);
    const bye = () => {
      sock.destroy();
      stream.destroy();
    };
    stream.on('close', bye);
    stream.on('error', bye);
    sock.on('close', () => stream.destroy());
    sock.on('error', () => stream.destroy());
  });
}

export async function startForward(
  deviceId: string,
  rule: PortForwardRule,
  onCreated?: () => void,
): Promise<ForwardStatus> {
  const key = forwardKey(deviceId, rule);
  const existing = active.get(key);
  if (existing) return statusOf(existing);

  const bindHost = (rule.bindHost || '127.0.0.1').trim();
  const bindPort = Number(rule.bindPort);
  if (!Number.isInteger(bindPort) || bindPort < 1 || bindPort > 65535) {
    throw new Error('监听端口无效');
  }
  const isSocks = rule.kind === 'Dynamic';
  const destHost = (rule.destHost || '').trim();
  const destPort = Number(rule.destPort);
  if (!isSocks && (!destHost || !Number.isInteger(destPort) || destPort < 1 || destPort > 65535)) {
    throw new Error('目标地址或端口无效');
  }

  const { client } = await connectSshClient(deviceId);

  if (rule.kind === 'Remote') {
    // 在那台电脑上开监听，连进来后经 SSH 转到目标
    const remoteHost = (rule.bindHost || '127.0.0.1').trim();
    const targetHost = (rule.destHost || '127.0.0.1').trim();
    const targetPort = Number(rule.destPort);
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      client.end();
      throw new Error('目标端口无效');
    }
    client.on('tcp connection', (info, accept, reject) => {
      if (info.destPort !== bindPort) {
        reject();
        return;
      }
      const channel = accept();
      const sock = net.connect(targetPort, targetHost);
      sock.on('error', () => {
        try {
          channel.close();
        } catch {
          // ignore
        }
      });
      sock.pipe(channel).pipe(sock);
      channel.on('close', () => sock.destroy());
      sock.on('close', () => {
        try {
          channel.close();
        } catch {
          // ignore
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      client.forwardIn(remoteHost, bindPort, (err) => (err ? reject(err) : resolve()));
    }).catch((err) => {
      client.end();
      throw err;
    });
    const forward: ActiveForward = {
      key,
      name: rule.name || `${remoteHost}:${bindPort}`,
      kind: 'Remote',
      listening: `${remoteHost}:${bindPort} (remote)`,
      server: null,
      client,
    };
    active.set(key, forward);
    onCreated?.();
    client.on('close', () => {
      if (active.get(key) === forward) active.delete(key);
    });
    return statusOf(forward);
  }

  const forward: ActiveForward = {
    key,
    name: rule.name || `${bindHost}:${bindPort}`,
    kind: rule.kind,
    listening: `${bindHost}:${bindPort}`,
    server: net.createServer(),
    client,
  };

  forward.server = net.createServer((sock) => {
    sock.on('error', () => sock.destroy());
    if (isSocks) {
      readSocksTarget(sock, Buffer.alloc(0), client);
    } else {
      openTunnel(sock, destHost, destPort, false, client);
    }
  });

  try {
    await listen(forward.server, bindHost, bindPort);
  } catch (err) {
    client.end();
    throw err;
  }

  active.set(key, forward);
  onCreated?.();
  client.on('close', () => {
    if (active.get(key) === forward) {
      active.delete(key);
      try {
        forward.server?.close();
      } catch {
        // already closed
      }
    }
  });
  return statusOf(forward);
}

export function stopForward(deviceId: string, rule: PortForwardRule): boolean {
  const key = forwardKey(deviceId, rule);
  const forward = active.get(key);
  if (!forward) return false;
  active.delete(key);
  try {
    forward.server?.close();
  } catch {
    // already closed
  }
  try {
    forward.client.end();
  } catch {
    // already closed
  }
  return true;
}
