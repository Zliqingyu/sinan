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
export async function ensureRemoteTunnel(deviceId: string, remotePort: number, hubPort: number): Promise<void> {
  const existing = tunnels.get(deviceId);
  if (existing && !existing.stopped) {
    if (existing.remotePort === remotePort && existing.hubPort === hubPort) return;
    closeRemoteTunnel(deviceId);
  }

  const { client } = await connectSshClient(deviceId);
  const tunnel: Tunnel = { client, remotePort, hubPort, deviceId, stopped: false };
  tunnels.set(deviceId, tunnel);

  client.on('tcp connection', (info, accept, reject) => {
    if (info.destPort !== remotePort) {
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

  await new Promise<void>((resolve, reject) => {
    client.forwardIn('127.0.0.1', remotePort, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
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
