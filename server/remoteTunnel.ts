import net from 'node:net';
import type { Client } from 'ssh2';
import { getDeviceInternal } from './db.ts';
import { connectSshClient } from './sshManager.ts';

interface Tunnel {
  client: Client;
  remotePort: number;
  hubPort: number;
  deviceId: string;
  stopped: boolean;
}

const tunnels = new Map<string, Tunnel>();

/**
 * 在 B 上监听 127.0.0.1:<remotePort>，通过已建立的 SSH 连接转发回 A 的 hub。
 * 用 ssh2 的 remote forward，不依赖 A 上有没有 ssh 命令行。
 */
export async function ensureRemoteTunnel(deviceId: string, remotePort: number, hubPort: number): Promise<number> {
  const existing = tunnels.get(deviceId);
  if (existing && !existing.stopped) {
    if (existing.hubPort === hubPort && (!remotePort || existing.remotePort === remotePort)) return existing.remotePort;
    closeRemoteTunnel(deviceId);
  }

  const { client } = await connectSshClient(deviceId);
  const tunnel: Tunnel = { client, remotePort, hubPort, deviceId, stopped: false };
  tunnels.set(deviceId, tunnel);

  client.on('tcp connection', (info, accept, reject) => {
    if (info.destPort !== tunnel.remotePort) {
      reject();
      return;
    }
    const channel = accept();
    // 远端转发进来的是 B 上的连接，A 这边直接连本地 hub
    const local = net.connect(hubPort, '127.0.0.1');
    local.on('error', () => {
      try {
        channel.close();
      } catch {
        // ignore
      }
    });
    local.pipe(channel).pipe(local);
  });

  const retry = () => {
    if (tunnel.stopped || tunnels.get(deviceId) !== tunnel) return;
    tunnels.delete(deviceId);
    setTimeout(() => {
      const rec = getDeviceInternal(deviceId);
      if (!rec?.device.tunnelPort) return;
      void ensureRemoteTunnel(deviceId, rec.device.tunnelPort, hubPort).catch(() => {
        // 下一轮重试由调用方或启动时补
      });
    }, 5000).unref();
  };
  client.on('close', retry);
  client.on('error', retry);

  // 指定端口被占用时，SSH 服务器会拒绝；依次让它绑，直到成功
  const candidates = remotePort ? [remotePort] : Array.from({ length: 24 }, (_, i) => 39000 + i);
  let bound = 0;
  for (const port of candidates) {
    const ok = await new Promise<boolean>((resolve) => {
      client.forwardIn('127.0.0.1', port, (err) => resolve(!err));
    });
    if (ok) {
      bound = port;
      break;
    }
  }
  if (!bound) {
    closeRemoteTunnel(deviceId);
    throw new Error('远端没能在 127.0.0.1 上开隧道端口');
  }
  tunnel.remotePort = bound;
  return bound;
}

export function closeRemoteTunnel(deviceId: string): void {
  const tunnel = tunnels.get(deviceId);
  if (!tunnel) return;
  tunnel.stopped = true;
  tunnels.delete(deviceId);
  try {
    tunnel.client.end();
  } catch {
    // ignore
  }
}

export function activeTunnelPort(deviceId: string): number {
  return tunnels.get(deviceId)?.remotePort || 0;
}
