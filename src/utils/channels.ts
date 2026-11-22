import type { DeviceChannel, NetworkChannelKind } from '../types/sinan';

/**
 * 设备上记录的是历史标签（LAN / Tunnel / Tailscale / 公网 / Relay / SSH），
 * 通道配置只有三种"怎么找到电脑"的方式，这里做一次归并。
 */
export function deviceChannelToKind(ch: DeviceChannel | string): NetworkChannelKind {
  switch (ch) {
    case 'direct':
    case 'mesh':
    case 'reverse':
      return ch;
    case 'Tailscale':
    case 'Tunnel':
      return 'mesh';
    case 'Relay':
      return 'reverse';
    default:
      return 'direct';
  }
}

export function matchesKind(ch: DeviceChannel | string, kind: NetworkChannelKind): boolean {
  return deviceChannelToKind(ch) === kind;
}
