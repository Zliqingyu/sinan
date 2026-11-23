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
import { discoverNetwork } from './discovery.ts';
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
    sec: { extExec: false, roOutside: true, revoked: false },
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

/**
 * 把「用现有 SSH 密钥能登录」的主机自动加入设备列表。
 * 只做一次 hostname 探测，不装任何东西，不需要用户在界面上逐个填写。
 */
export async function autoImportDiscoveredHosts(opts: { includeLan?: boolean } = {}): Promise<AutoImportReport> {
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
  for (const peer of net.tailscale.peers) {
    if (!peer.online) continue;
    push({ source: 'tailscale', name: peer.name, host: peer.ip, user: net.localUser, port: 22, keyPath: null });
  }
  if (opts.includeLan) {
    for (const lh of net.lan.hosts) {
      push({ source: 'lan', name: lh.ip, host: lh.ip, user: net.localUser, port: 22, keyPath: null });
    }
  }

  const report: AutoImportReport = { candidates: candidates.length, imported: [], merged: [], skipped: [] };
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
