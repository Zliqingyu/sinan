import type { DeviceChannel, HostAuthType, HostProtocol } from '../../types/sinan';

export interface ManualHostInput {
  name: string;
  addr: string;
  port: string;
  user: string;
  keyId: string;
  keyPath?: string;
  protocol: HostProtocol;
  group?: string;
  tags?: string[];
  authType: HostAuthType;
  password?: string;
  totpSecret?: string;
  jumpHost?: string;
  agentForwarding?: boolean;
  keepAliveSec?: number;
  startupSnippet?: string;
  envVars?: string;
  charset?: string;
  channel?: DeviceChannel;
}

export const PROTOCOLS: HostProtocol[] = ['SSH', 'Mosh', 'Telnet', 'Serial'];

export interface NetworkDiscovery {
  localUser: string;
  tailscale: {
    available: boolean;
    error?: string;
    peers: Array<{ name: string; dnsName?: string; ip: string; online: boolean; os?: string }>;
  };
  zerotier: { available: boolean; error?: string; networks: Array<{ name: string; subnets: string[] }> };
  lan: { scanned: boolean; hosts: Array<{ ip: string; sshOpen: boolean }> };
}
