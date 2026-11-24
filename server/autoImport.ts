import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client as SshClient } from 'ssh2';
import type { Device } from '../src/types/sinan.ts';
import {
  addKnownHostIfMissing,
  getDbHandle,
  getKnownHost,
  getKv,
  listDevices,
  setKv,
  upsertDevice,
} from './db.ts';
import { backfillUnboundDevices } from './machine/identity.ts';
import { collectSshFingerprint } from './machine/fingerprints.ts';
import { recordMachineEvent } from './machine/events.ts';
import { getMachineInitStatus, isMachineLayerEnabled } from './machine/migrations.ts';
import { discoverNetwork, listTailscalePeers, probePort, type TailscalePeer } from './discovery.ts';
import { discoverSshConfig } from './sshConfig.ts';
import { deviceSlug, normalizeHostName } from './hostNames.ts';

interface Candidate {
  source: 'ssh-config' | 'tailscale' | 'lan';
  name: string;
  host: string;
  user: string;
  port: number;
  keyPath: string | null;
}

export interface AutoImportReport {
  candidates: number;
  imported: string[];
  merged: string[];
  skipped: string[];
  tailscale?: { added: string[]; updated: string[]; total: number; available: boolean };
}

const DISMISS_KEY = 'autoImportDismissed';
const MAX_ATTEMPTS = 48;


function defaultKeys(): string[] {
  const dir = path.join(os.homedir(), '.ssh');
  return ['id_ed25519', 'id_ecdsa', 'id_rsa'].map((k) => path.join(dir, k)).filter((p) => fs.existsSync(p));
}

function probeIdentity(host: string, port: number, user: string, keyPath: string | null): Promise<{ hostname: string; key: string } | null> {
  const keys = [...new Set([...(keyPath ? [keyPath] : []), ...defaultKeys()])];
  return new Promise((resolve) => {
    let index = 0;
    const attempt = () => {
      const key = keys[index];
      index += 1;
      if (!key) {
        resolve(null);
        return;
      }
      let keyData: Buffer;
      try {
        keyData = fs.readFileSync(key);
      } catch {
        attempt();
        return;
      }
      const client = new SshClient();
      let settled = false;
      const finish = (result: { hostname: string; key: string } | null) => {
        if (settled) return;
        settled = true;
        try {
          client.end();
        } catch {
          // ignore
        }
        if (result) resolve(result);
        else attempt();
      };
      client.on('ready', () => {
        client.exec('hostname', (err, stream) => {
          if (err) {
            finish(null);
            return;
          }
          let out = '';
          stream.on('data', (chunk: Buffer) => {
            out += String(chunk);
          });
          stream.stderr.on('data', () => {});
          stream.on('close', () => {
            const hostname = out.trim().split('\n')[0].trim();
            finish(hostname ? { hostname, key } : null);
          });
        });
      });
      client.on('error', () => finish(null));
      client.connect({
        host,
        port,
        username: user,
        privateKey: keyData,
        readyTimeout: 6000,
        hostHash: 'sha256',
        hostVerifier: (hashed: string) => {
          const fp = `SHA256:${hashed}`;
          const addr = `${host}:${port}`;
          const known = getKnownHost(addr);
          if (!known) {
            addKnownHostIfMissing(addr, fp);
            return true;
          }
          return known.fp === fp;
        },
      });
    };
    attempt();
  });
}

function buildDevice(c: Candidate, keyPath: string, latencyMs: number): Device {
  const slug = deviceSlug(c.name);
  return {
    id: `auto-${c.source}-${slug}`,
    machineId: '',
    name: c.name,
    os: 'Linux',
    arch: 'x86_64',
    channel: 'SSH',
    latency: latencyMs,
    status: 'online',
    ip: c.host,
    lastActive: '刚刚',
    user: c.user,
    port: String(c.port),
    keyId: '',
    keyPath,
    workdirs: [c.user === 'root' ? '/root' : `/home/${c.user}`],
    manual: true,
    isReal: true,
    agentConnected: false,
    agentVer: '—',
    uptime: '—',
    diag: c.source === 'ssh-config' ? 'SSH 配置自动发现' : c.source === 'tailscale' ? 'Tailscale 自动发现' : '局域网自动发现',
    heartbeat: Array(24).fill(0),
    agents: [],
    sec: { extExec: true, roOutside: true, revoked: false },
    endpoints: [
      { label: 'SSH', url: `ssh://${c.host}:${c.port}`, channel: 'SSH', active: true, latencyMs },
    ],
    files: null,
    protocol: 'SSH',
    authType: 'key',
    keepAliveSec: 30,
    tags: [c.source],
  };
}

export function dismissAutoDevice(id: string): void {
  const list = getKv<string[]>(DISMISS_KEY) || [];
  if (!list.includes(id)) setKv(DISMISS_KEY, [...list, id].slice(-200));
}

const TAILSCALE_TAG = 'tailscale';

function tailscaleDeviceId(name: string): string {
  return `auto-tailscale-${deviceSlug(name)}`;
}

function tailscaleOsLabel(raw?: string): 'Windows' | 'Linux' | 'macOS' {
  const v = String(raw || '').toLowerCase();
  if (v.includes('win')) return 'Windows';
  if (v.includes('darwin') || v.includes('mac') || v.includes('ios')) return 'macOS';
  return 'Linux';
}

function relativeSeen(iso?: string): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
}

async function guessSshPort(ip: string): Promise<string> {
  for (const port of [22, 18402, 2222]) {
    if (await probePort(ip, port, 400)) return String(port);
  }
  return '22';
}

function buildTailscaleDevice(
  peer: TailscalePeer,
  id: string,
  user: string,
  port: string,
  status: 'online' | 'offline',
  diag: string,
): Device {
  return {
    id,
    machineId: '',
    name: peer.name,
    os: tailscaleOsLabel(peer.os),
    arch: '—',
    channel: 'Tailscale',
    latency: null,
    status,
    ip: peer.ip,
    lastActive: peer.online ? '刚刚' : '离线',
    user,
    port,
    keyId: '',
    workdirs: [user ? (user === 'root' ? '/root' : `/home/${user}`) : '/'],
    manual: true,
    isReal: true,
    agentConnected: false,
    agentVer: '—',
    uptime: '—',
    diag,
    heartbeat: Array(24).fill(0),
    agents: [],
    sec: { extExec: true, roOutside: true, revoked: false },
    endpoints: [{ label: 'Tailscale', url: `ssh://${peer.ip}:${port}`, channel: 'Tailscale', active: true }],
    files: null,
    protocol: 'SSH',
    authType: 'key',
    keepAliveSec: 30,
    tags: [TAILSCALE_TAG],
  };
}

/**
 * 把所有 Tailscale 机器（在线和离线）同步进设备列表。
 * Tailscale 是独立的一条线：不要求 SSH 能登录，离线机器也保留，
 * 后续用户再单独补 SSH 凭据即可。
 */
export async function syncTailscaleDevices(): Promise<{
  added: string[];
  updated: string[];
  total: number;
  available: boolean;
}> {
  const ts = await listTailscalePeers();
  if (!ts.available) return { added: [], updated: [], total: 0, available: false };

  const dismissed = new Set(getKv<string[]>(DISMISS_KEY) || []);
  const devices = listDevices();
  const added: string[] = [];
  const updated: string[] = [];

  for (const peer of ts.peers) {
    const id = tailscaleDeviceId(peer.name);
    if (dismissed.has(id)) continue;
    const existing = devices.find(
      (d) =>
        (d.ip && d.ip === peer.ip) ||
        normalizeHostName(d.name) === normalizeHostName(peer.name),
    );
    const status: 'online' | 'offline' = peer.online ? 'online' : 'offline';
    const seen = relativeSeen(peer.lastSeen);
    const diag = peer.online ? 'Tailscale · 在线' : `Tailscale · 离线${seen ? `（${seen}）` : ''}`;
    const lastActive = peer.online ? '刚刚' : seen || '离线';

    if (existing) {
      // 只更新自动导入的 Tailscale 条目，不碰用户手动配置的 SSH 主机。
      const owned = existing.id === id || (existing.tags || []).includes(TAILSCALE_TAG);
      if (!owned) continue;

      const patch: Partial<Device> = { status, diag, lastActive };
      if (peer.ip && peer.ip !== existing.ip) patch.ip = peer.ip;
      if (!existing.os) patch.os = tailscaleOsLabel(peer.os);

      // beta.5 及更早版本把 hub 本机用户名写进了远程设备，在线/离线都迁移掉。
      if (existing.user && existing.user === os.userInfo().username) patch.user = '';
      if (peer.online) {
        // 端口仍是默认 22 时顺带探测常见 SSH 端口（如 SG 的 18402）。
        if (String(existing.port || '22') === '22') {
          const guessed = await guessSshPort(peer.ip);
          if (guessed !== '22') {
            patch.port = guessed;
            patch.endpoints = (existing.endpoints || []).map((ep) =>
              ep.channel === 'Tailscale' ? { ...ep, url: `ssh://${peer.ip}:${guessed}` } : ep,
            );
          }
        }
      }

      const changed =
        (patch.status && patch.status !== existing.status) ||
        (patch.diag && patch.diag !== existing.diag) ||
        (patch.lastActive && patch.lastActive !== existing.lastActive) ||
        patch.user !== undefined ||
        patch.port !== undefined ||
        patch.ip !== undefined ||
        patch.os !== undefined;
      if (!changed) continue;
      upsertDevice({ ...existing, ...patch }, { isReal: true });
      updated.push(existing.name);
      continue;
    }

    // SSH 用户名无法从 Tailscale 推断，留空等用户补；同时探测常见 SSH 端口，避免默认 22 直接失败。
    const port = peer.online ? await guessSshPort(peer.ip) : '22';
    const device = buildTailscaleDevice(peer, id, '', port, status, diag);
    upsertDevice(device, { isReal: true });
    devices.push(device);
    added.push(device.name);
  }

  return { added, updated, total: ts.peers.length, available: true };
}

/**
 * 把「用现有 SSH 密钥能登录」的主机自动加入设备列表。
 * 只做一次 hostname 探测，不装任何东西，不需要用户在界面上逐个填写。
 */
export async function autoImportDiscoveredHosts(opts: { includeLan?: boolean } = {}): Promise<AutoImportReport> {
  const tailscale = await syncTailscaleDevices();
  const dismissed = new Set(getKv<string[]>(DISMISS_KEY) || []);
  const devices = listDevices();
  const existingNames = new Set(devices.map((d) => normalizeHostName(d.name)));
  const existingIps = new Set(devices.map((d) => d.ip).filter((ip) => ip && ip !== '127.0.0.1'));

  const candidates: Candidate[] = [];
  const seen = new Set<string>();

  const push = (c: Candidate) => {
    const key = `${c.host}:${c.port}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };

  const config = discoverSshConfig();
  for (const h of config.hosts) {
    push({ source: 'ssh-config', name: h.alias, host: h.host, user: h.user, port: h.port, keyPath: h.identityFile });
  }

  const net = await discoverNetwork({ sweep: Boolean(opts.includeLan) });
  if (opts.includeLan) {
    for (const lh of net.lan.hosts) {
      push({ source: 'lan', name: lh.ip, host: lh.ip, user: net.localUser, port: 22, keyPath: null });
    }
  }

  const report: AutoImportReport = { candidates: candidates.length, imported: [...tailscale.added], merged: [], skipped: [], tailscale };
  let attempts = 0;
  for (const c of candidates) {
    if (attempts >= MAX_ATTEMPTS) break;
    if (existingNames.has(normalizeHostName(c.name)) || existingIps.has(c.host)) {
      report.skipped.push(c.name);
      continue;
    }
    const id = `auto-${c.source}-${deviceSlug(c.name)}`;
    if (dismissed.has(id)) {
      report.skipped.push(c.name);
      continue;
    }
    attempts += 1;
    const started = Date.now();
    const probe = await probeIdentity(c.host, c.port, c.user, c.keyPath);
    if (!probe) {
      report.skipped.push(c.name);
      continue;
    }
    const remoteName = normalizeHostName(probe.hostname);
    if (existingIps.has(c.host)) {
      report.skipped.push(c.name);
      continue;
    }
    // 这台机器已经有 agent 时，不新增重复条目，而是把 SSH 端点合并进原设备，
    // 这样一个条目上既有 agent 功能，也能开 SSH 终端。
    const agentDevice = devices.find(
      (d) =>
        d.agentConnected &&
        (normalizeHostName(d.name) === remoteName || normalizeHostName(d.remoteHostname || '') === remoteName),
    );
    if (agentDevice) {
      upsertDevice(
        {
          ...agentDevice,
          ip: c.host,
          port: String(c.port),
          user: c.user,
          keyPath: probe.key,
          authType: 'key',
          manual: true,
          remoteHostname: probe.hostname,
          diag: '正常 · SSH + WSS 实时在线',
        },
        { isReal: true },
      );
      report.merged.push(agentDevice.name);
      existingIps.add(c.host);
      continue;
    }
    if (remoteName && existingNames.has(remoteName)) {
      report.skipped.push(c.name);
      continue;
    }
    const device = buildDevice(c, probe.key, Math.max(1, Date.now() - started));
    device.remoteHostname = probe.hostname;
    upsertDevice(device, { isReal: true });
    try {
      await collectSshFingerprint(device.id);
    } catch {
      // 指纹采集失败不影响自动导入
    }
    devices.push(device);
    existingNames.add(normalizeHostName(c.name));
    existingNames.add(remoteName);
    existingIps.add(c.host);
    report.imported.push(device.name);
  }

  // auto-import 之后补一次身份回填：只处理 machine_id 为空的设备，幂等、不覆盖已有绑定
  try {
    const db = getDbHandle();
    if (getMachineInitStatus().status === 'ok' && isMachineLayerEnabled(db)) {
      backfillUnboundDevices(db);
      const linkedNames = new Set([...report.imported, ...report.merged]);
      if (linkedNames.size) {
        for (const d of listDevices()) {
          if (!linkedNames.has(d.name)) continue;
          recordMachineEvent(db, {
            deviceId: d.id,
            actorType: 'system',
            actorId: 'auto-import',
            source: 'server',
            kind: 'identity.connection_linked',
            summary: 'Connection linked by auto-import',
            detail: { linkSource: 'auto-import', hostname: d.remoteHostname || d.name },
            dedupeKey: `link:${d.id}:auto-import`,
          });
        }
      }
    }
  } catch (err) {
    console.warn(
      '[machine] post-import backfill failed:',
      err instanceof Error ? err.message : err,
    );
  }
  return report;
}
