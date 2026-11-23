import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  ArrowLeftRight,
  Check,
  ChevronRight,
  Copy,
  Cpu,
  Globe,
  KeyRound,
  Languages,
  Lock,
  Network,
  Plus,
  RefreshCw,
  Shield,
  Sliders,
  ScrollText,
  Terminal,
  Trash2,
} from 'lucide-react';
import { BottomSheet, ConfirmDialog } from '../components/ModalSheets';
import { McpServersSheet } from '../components/McpServersSheet';
import { AppHeader, ToggleSwitch, channelBadgeStyle } from '../components/UiPrimitives';
import { chLabel, lz, type Lang } from '../i18n/translations';
import type {
  ApiProviderConfig,
  AppPrefs,
  AuditEntry,
  ConnLog,
  Device,
  DeviceChannel,
  DeviceEndpoint,
  HostAuthType,
  HostProtocol,
  KeychainItem,
  KnownHost,
  NetworkChannelConfig,
  NetworkChannelKind,
  PortForwardRule,
  PromptPreset,
  RouteState,
  SinanSession,
  SnippetItem,
  VaultKind,
} from '../types/sinan';
import { ProvidersManager } from './ProvidersManager';
import { apiFetch, getHubBase, openExternal } from '../utils/apiClient';
import { matchesKind } from '../utils/channels';
import { CLI_AGENTS, DEFAULT_ENABLED_AGENTS } from '../data/cliAgents';

function isNewerVersion(latest: string | null | undefined, current: string | null | undefined): boolean {
  if (!latest) return false;
  const a = latest.split('.').map((n) => Number(n) || 0);
  const b = String(current || '')
    .split('.')
    .map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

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

interface NetworkDiscovery {
  localUser: string;
  tailscale: {
    available: boolean;
    error?: string;
    peers: Array<{ name: string; dnsName?: string; ip: string; online: boolean; os?: string }>;
  };
  zerotier: { available: boolean; error?: string; networks: Array<{ name: string; subnets: string[] }> };
  lan: { scanned: boolean; hosts: Array<{ ip: string; sshOpen: boolean }> };
}

interface SettingsTabProps {
  appVersion?: string;
  lang: Lang;
  route: Extract<RouteState, { tab: 'settings' }>;
  devices: Device[];
  sessions: SinanSession[];
  audits: AuditEntry[];
  keychain: KeychainItem[];
  pfRules: PortForwardRule[];
  snippets: SnippetItem[];
  knownHosts: KnownHost[];
  connLogs: ConnLog[];
  chatTabEnabled: boolean;
  providers: ApiProviderConfig[];
  presets: PromptPreset[];
  prefs: AppPrefs;
  onNavigate: (r: RouteState) => void;
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  onCopy: (text: string, msg?: string) => void;
  onToggleChatTab: (next: boolean) => void;
  onUpdatePrefs: (patch: Partial<AppPrefs>) => void;
  onAddProvider: (p: ApiProviderConfig) => void;
  onUpdateProvider: (id: string, patch: Partial<ApiProviderConfig>) => void;
  onDeleteProvider: (id: string) => void;
  onAddPreset: (name: string, prompt: string) => PromptPreset;
  onUpdatePreset: (id: string, patch: Partial<PromptPreset>) => void;
  onDeletePreset: (id: string) => void;
  onSaveHost: (devId: string, patch: Partial<Device>) => void;
  onAddManualHost: (host: ManualHostInput) => void;
  onDeleteHost: (devId: string) => void;
  onConnectSsh: (devId: string) => void;
  networkChannels: NetworkChannelConfig[];
  onAddNetworkChannel: (ch: Omit<NetworkChannelConfig, 'id' | 'status'>) => void;
  onToggleNetworkChannel: (id: string, enabled: boolean) => void;
  onProbeNetworkChannel: (id: string) => void;
  onDeleteNetworkChannel: (id: string) => void;
  onAddEndpoint: (devId: string, endpoint: DeviceEndpoint) => void;
  onSelectEndpoint: (devId: string, epIdx: number) => void;
  onProbeEndpoint: (devId: string, epIdx: number) => void;
  onDeleteEndpoint: (devId: string, epIdx: number) => void;
  onAddKeychain: (item: KeychainItem) => void;
  onDeleteKeychain: (idx: number) => void;
  onAddPf: (rule: PortForwardRule) => void;
  onTogglePf: (idx: number) => void;
  onDeletePf: (idx: number) => void;
  onAddSnippet: (item: SnippetItem) => void;
  onDeleteSnippet: (idx: number) => void;
  onAddKnown: (item: KnownHost) => void;
  onDeleteKnown: (idx: number) => void;
  onClearLogs: () => void;
  onStopSession: (sesId: string) => void;
}

const PROTOCOLS: HostProtocol[] = ['SSH', 'Mosh', 'Telnet', 'Serial'];



/** hub 所在的局域网地址：手机第一次连接要填这个。 */
const HubPortRow: React.FC<{ en: boolean; onToast: (m: string, k?: 'ok' | 'err') => void }> = ({ en, onToast }) => {
  const [current, setCurrent] = React.useState<number | null>(null);
  const [draft, setDraft] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    void apiFetch<{ port: number }>('/api/system/addresses')
      .then((r) => {
        setCurrent(r.port);
        setDraft(String(r.port));
      })
      .catch(() => {});
  }, []);
  if (getHubBase() || !current) return null;
  return (
    <div className="min-h-[52px] px-4 py-2.5 flex items-center gap-3">
      <Sliders className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
      <div className="flex-1 min-w-0">
        <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
          {en ? 'Local port' : '本地端口'}
        </div>
        <div className="text-[10.5px]" style={{ color: 'var(--fg-3)' }}>
          {en ? 'Restarts the local hub' : '修改后自动重启本机 hub'}
        </div>
      </div>
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 5))}
        inputMode="numeric"
        className="w-[72px] min-h-[32px] px-2 rounded-lg border font-mono-tabular text-[12px] outline-none"
        style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
      />
      <button
        type="button"
        disabled={busy || !draft || Number(draft) === current}
        onClick={async () => {
          setBusy(true);
          try {
            await apiFetch('/api/system/port', { method: 'POST', body: JSON.stringify({ port: Number(draft) }) });
            onToast(en ? `Port ${draft}, restarting…` : `端口改为 ${draft}，正在重启…`, 'ok');
          } catch (err) {
            onToast(err instanceof Error ? err.message : 'failed', 'err');
          } finally {
            setBusy(false);
          }
        }}
        className="min-h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold shrink-0 cursor-pointer disabled:opacity-40"
        style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
      >
        {busy ? '…' : en ? 'Save' : '保存'}
      </button>
    </div>
  );
};

const HubAddressRow: React.FC<{ en: boolean; onToast: (m: string) => void }> = ({ en, onToast }) => {
  const [urls, setUrls] = React.useState<string[]>([]);
  React.useEffect(() => {
    let active = true;
    void apiFetch<{ urls: string[] }>('/api/system/addresses')
      .then((r) => {
        if (active) setUrls(r.urls || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (!urls.length) return null;
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(urls[0]);
        onToast(en ? 'Address copied' : '地址已复制');
      }}
      className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
    >
      <Globe className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
      <div className="flex-1 min-w-0">
        <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
          {en ? 'Phone address' : '手机填这个地址'}
        </div>
        <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
          {urls[0]}
        </div>
        <div className="text-[10.5px] truncate" style={{ color: 'var(--fg-3)' }}>
          {en ? 'LAN or Tailscale' : '同一局域网或 Tailscale'}
        </div>
      </div>
      <span className="text-[12px]" style={{ color: 'var(--fg-3)' }}>
        {en ? 'Copy' : '复制'}
      </span>
      <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
    </button>
  );
};

export const SettingsTab: React.FC<SettingsTabProps> = ({
  appVersion = '0.0.0',
  lang,
  route,
  devices,
  sessions,
  audits,
  keychain,
  pfRules,
  snippets,
  knownHosts,
  connLogs,
  chatTabEnabled,
  providers,
  presets,
  prefs,
  onNavigate,
  onBack,
  onToast,
  onCopy,
  onToggleChatTab,
  onUpdatePrefs,
  onAddProvider,
  onUpdateProvider,
  onDeleteProvider,
  onAddPreset,
  onUpdatePreset,
  onDeletePreset,
  onSaveHost,
  onAddManualHost,
  onDeleteHost,
  onConnectSsh,
  networkChannels,
  onAddNetworkChannel,
  onToggleNetworkChannel,
  onProbeNetworkChannel,
  onDeleteNetworkChannel,
  onAddEndpoint,
  onSelectEndpoint,
  onProbeEndpoint,
  onDeleteEndpoint,
  onAddKeychain,
  onDeleteKeychain,
  onAddPf,
  onTogglePf,
  onDeletePf,
  onAddSnippet,
  onDeleteSnippet,
  onAddKnown,
  onDeleteKnown,
  onClearLogs,
  onStopSession,
}) => {
  const en = lang === 'en';
  const vaultTitle = (kind: VaultKind): string => {
    const map: Record<VaultKind, string> = {
      hosts: 'Hosts',
      keychain: 'Keychain',
      pf: 'Port Forwarding',
      snippets: 'Snippets',
      known: 'Known Hosts',
      logs: en ? 'Connection Logs' : '连接日志',
    };
    return map[kind];
  };

  const [prefsSheetOpen, setPrefsSheetOpen] = useState(false);
  const [activeSessSheetOpen, setActiveSessSheetOpen] = useState(false);
  const [presetsSheetOpen, setPresetsSheetOpen] = useState(false);
  const [mcpSheetOpen, setMcpSheetOpen] = useState(false);
  const [presetEditOpen, setPresetEditOpen] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetPromptDraft, setPresetPromptDraft] = useState('');

  // Vault Hosts state (Termius-style Host sheet for both Add and Edit)
  const [hostGroupFilter, setHostGroupFilter] = useState('all');
  const [hostSheetMode, setHostSheetMode] = useState<'add' | 'edit' | null>(null);
  const [editingHostId, setEditingHostId] = useState<string | null>(null);
  const [hostLabel, setHostLabel] = useState('');
  const [hostIp, setHostIp] = useState('');
  const [hostProtocol, setHostProtocol] = useState<HostProtocol>('SSH');
  const [hostPort, setHostPort] = useState('22');
  const [hostGroup, setHostGroup] = useState('');
  const [hostTags, setHostTags] = useState('');
  const [hostAuthType, setHostAuthType] = useState<HostAuthType>('key');
  const [hostUser, setHostUser] = useState('root');
  const [hostKeyId, setHostKeyId] = useState('sinan-ed25519');
  const [hostKeyPath, setHostKeyPath] = useState('');
  const [sshHosts, setSshHosts] = useState<
    Array<{ alias: string; host: string; user: string; port: number; identityFile: string | null; keyExists: boolean }>
  >([]);
  const [sshHostsBusy, setSshHostsBusy] = useState(false);
  const [sshHostsLoaded, setSshHostsLoaded] = useState(false);
  const [sshHostsError, setSshHostsError] = useState('');
  const [netDiscovery, setNetDiscovery] = useState<NetworkDiscovery | null>(null);
  const [netScanBusy, setNetScanBusy] = useState(false);
  const [netScanError, setNetScanError] = useState('');
  const [joinSheetOpen, setJoinSheetOpen] = useState(false);
  const [joinHubDraft, setJoinHubDraft] = useState('');
  const [joinCodeDraft, setJoinCodeDraft] = useState('');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinErr, setJoinErr] = useState('');
  const [joinStatus, setJoinStatus] = useState<{ joined: boolean; hub: string }>({ joined: false, hub: '' });
  const [tsInfo, setTsInfo] = useState<{ installed: boolean; connected: boolean; cli: boolean; peers: number } | null>(null);
  const [updateInfo, setUpdateInfo] = useState<{ current: string; latest: string | null; url?: string; error?: string } | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [confirmSecretsOpen, setConfirmSecretsOpen] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupErr, setBackupErr] = useState('');
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [hostPassword, setHostPassword] = useState('');
  const [hostTotp, setHostTotp] = useState('');
  const [hostJump, setHostJump] = useState('');
  const [hostAgentFwd, setHostAgentFwd] = useState(false);
  const [hostKeepAlive, setHostKeepAlive] = useState('30');
  const [hostStartupSnippet, setHostStartupSnippet] = useState('');
  const [hostEnvVars, setHostEnvVars] = useState('');
  const [hostCharset, setHostCharset] = useState('UTF-8');
  const [hostChan, setHostChan] = useState<Device['channel']>('SSH');
  const [hostErr, setHostErr] = useState('');
  const [delHostTarget, setDelHostTarget] = useState<Device | null>(null);

  // Other Vault modals
  const [vaultAddOpen, setVaultAddOpen] = useState<Exclude<VaultKind, 'hosts' | 'logs'> | null>(null);
  const [vField1, setVField1] = useState('');
  const [vField2, setVField2] = useState('');
  const [vField3, setVField3] = useState('');
  const [vField4, setVField4] = useState('');
  const [pfKind, setPfKind] = useState<PortForwardRule['kind']>('Local');
  const [pfName, setPfName] = useState('');
  const [pfBindHost, setPfBindHost] = useState('127.0.0.1');
  const [pfBindPort, setPfBindPort] = useState('');
  const [pfDestHost, setPfDestHost] = useState('127.0.0.1');
  const [pfDestPort, setPfDestPort] = useState('');
  const [pfVia, setPfVia] = useState('');
  const [pfViaId, setPfViaId] = useState('');
  const [kcKind, setKcKind] = useState<'key' | 'identity'>('key');
  const [kcPrivKey, setKcPrivKey] = useState('');
  const [kcPassphrase, setKcPassphrase] = useState('');
  const [vErr, setVErr] = useState('');

  // Layer-1 Network Channel modal state
  const [netAddOpen, setNetAddOpen] = useState(false);
  const [netKind, setNetKind] = useState<NetworkChannelKind>('direct');
  const [netName, setNetName] = useState('');
  const [netEndpoint, setNetEndpoint] = useState('');
  const [netAuthToken, setNetAuthToken] = useState('');
  const [netEnabled, setNetEnabled] = useState(true);
  const [netErr, setNetErr] = useState('');

  // Layer-2 Device Endpoint modal state
  const [epAddOpen, setEpAddOpen] = useState(false);
  const [epDevId, setEpDevId] = useState('');
  const [epChannel, setEpChannel] = useState<DeviceChannel>('direct');
  const [epLabel, setEpLabel] = useState('');
  const [epUrl, setEpUrl] = useState('');
  const [epMakeActive, setEpMakeActive] = useState(true);
  const [epErr, setEpErr] = useState('');

  const hostGroups = useMemo(() => {
    const set = new Set<string>();
    devices.forEach((d) => {
      if (d.group?.trim()) set.add(d.group.trim());
    });
    return Array.from(set);
  }, [devices]);

  const openEditHost = (d: Device) => {
    setHostSheetMode('edit');
    setEditingHostId(d.id);
    setHostLabel(d.name);
    setHostIp(d.ip);
    setHostProtocol(d.protocol || 'SSH');
    setHostPort(d.port || '22');
    setHostGroup(d.group || '');
    setHostTags((d.tags || []).join(', '));
    setHostAuthType(d.authType || 'key');
    setHostUser(d.user || 'root');
    setHostKeyId(d.keyId || keychain[0]?.name || '');
    setHostKeyPath(d.keyPath || '');
    setHostPassword(d.password || '');
    setHostTotp('');
    setHostJump(d.jumpHost || '');
    setHostAgentFwd(Boolean(d.agentForwarding));
    setHostKeepAlive(String(d.keepAliveSec ?? 30));
    setHostStartupSnippet(d.startupSnippet || '');
    setHostEnvVars(d.envVars || '');
    setHostCharset(d.charset || 'UTF-8');
    setHostChan(d.channel);
    setHostErr('');
  };

  const exportBackupFile = async (includeSecrets: boolean) => {
    setBackupBusy(true);
    setBackupErr('');
    try {
      const data = await apiFetch<Record<string, unknown>>(
        `/api/backup/export${includeSecrets ? '?secrets=1' : ''}`,
      );
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sinan-backup-${new Date().toISOString().slice(0, 10)}${includeSecrets ? '-with-keys' : ''}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast(en ? 'Backup downloaded' : '备份已下载');
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'export failed');
    } finally {
      setBackupBusy(false);
    }
  };

  const importBackupFile = async (file: File) => {
    setBackupBusy(true);
    setBackupErr('');
    try {
      const data = JSON.parse(await file.text());
      const res = await apiFetch<{ devices: number; keys: number; providers: number }>('/api/backup/import', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      onToast(
        en
          ? `Imported ${res.devices} hosts, ${res.keys} keys, ${res.providers} providers`
          : `已导入 ${res.devices} 台主机、${res.keys} 个密钥、${res.providers} 个提供商`,
      );
      setTimeout(() => window.location.reload(), 600);
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'import failed');
    } finally {
      setBackupBusy(false);
    }
  };

  const checkUpdate = async () => {
    setUpdateBusy(true);
    try {
      const info = await apiFetch<{ current: string; latest: string | null; url?: string; error?: string }>(
        '/api/system/update-check',
      );
      setUpdateInfo(info);
    } catch (err) {
      setUpdateInfo({ current: appVersion || '', latest: null, error: err instanceof Error ? err.message : 'failed' });
    } finally {
      setUpdateBusy(false);
    }
  };

  const loadJoinStatus = async () => {
    try {
      const st = await apiFetch<{ joined: boolean; hub: string }>('/api/agent/join');
      setJoinStatus({ joined: Boolean(st.joined), hub: st.hub || '' });
    } catch {
      // 未登录等情况下忽略
    }
  };

  const joinOtherHub = async () => {
    setJoinBusy(true);
    setJoinErr('');
    try {
      const res = await apiFetch<{ ok: boolean; hub: string }>('/api/agent/join', {
        method: 'POST',
        body: JSON.stringify({ hub: joinHubDraft.trim(), code: joinCodeDraft.trim() }),
      });
      setJoinStatus({ joined: true, hub: res.hub });
      setJoinCodeDraft('');
      onToast(en ? 'Joining that hub…' : '正在接入…', 'ok');
    } catch (err) {
      setJoinErr(err instanceof Error ? err.message : 'join failed');
    } finally {
      setJoinBusy(false);
    }
  };

  const openAddHost = () => {
    setHostSheetMode('add');
    setEditingHostId(null);
    setHostLabel('');
    setHostIp('');
    setHostProtocol('SSH');
    setHostPort('22');
    setHostGroup('Production');
    setHostTags('');
    setHostAuthType('key');
    setHostUser('root');
    setHostKeyId(keychain[0]?.name || 'sinan-ed25519');
    setHostKeyPath('');
    setHostPassword('');
    setHostTotp('');
    setHostJump('');
    setHostAgentFwd(false);
    setHostKeepAlive('30');
    setHostStartupSnippet('');
    setHostEnvVars('');
    setHostCharset('UTF-8');
    setHostChan('SSH');
    setHostErr('');
    void loadSshDiscovery();
    void loadNetwork(false);
  };

  async function loadSshDiscovery() {
    setSshHostsBusy(true);
    setSshHostsError('');
    try {
      const res = await apiFetch<{
        hosts: Array<{ alias: string; host: string; user: string; port: number; identityFile: string | null; keyExists: boolean }>;
        error?: string;
      }>('/api/system/ssh-config');
      setSshHosts(res.hosts || []);
      setSshHostsError(res.error || '');
    } catch (err) {
      setSshHosts([]);
      setSshHostsError(err instanceof Error ? err.message : 'failed');
    } finally {
      setSshHostsBusy(false);
      setSshHostsLoaded(true);
    }
  }

  async function loadNetwork(lan: boolean) {
    setNetScanBusy(true);
    setNetScanError('');
    try {
      const res = await apiFetch<NetworkDiscovery>(`/api/system/discover-hosts${lan ? '?lan=1' : ''}`);
      setNetDiscovery(res);
    } catch (err) {
      setNetScanError(err instanceof Error ? err.message : 'failed');
    } finally {
      setNetScanBusy(false);
    }
  }

  async function rescanAllHosts() {
    setNetScanError('');
    try {
      await apiFetch('/api/system/auto-import', { method: 'POST', body: JSON.stringify({}) });
    } catch {
      // 自动导入失败不影响下面的列表刷新
    }
    await Promise.all([loadSshDiscovery(), loadNetwork(false)]);
  }

  const applyNetworkHost = (name: string, ip: string) => {
    setHostLabel(name);
    setHostIp(ip);
    setHostUser(netDiscovery?.localUser || 'root');
    setHostPort('22');
    setHostAuthType('key');
    setHostKeyId(keychain[0]?.name || 'sinan-ed25519');
    setHostKeyPath('');
    setHostErr('');
  };

  const applyDiscoveredHost = (h: (typeof sshHosts)[number]) => {
    setHostLabel(h.alias);
    setHostIp(h.host);
    setHostUser(h.user);
    setHostPort(String(h.port));
    setHostAuthType('key');
    setHostKeyId('');
    setHostKeyPath(h.identityFile && h.keyExists ? h.identityFile : '');
    setHostErr('');
  };

  useEffect(() => {
    void apiFetch<{ installed: boolean; connected: boolean; cli: boolean; peers: number }>('/api/system/tailscale')
      .then(setTsInfo)
      .catch(() => setTsInfo({ installed: false, connected: false, cli: false, peers: 0 }));
  }, []);

  /* ---------------- 1. API & Models ---------------- */
  if (route.view === 'providers') {
    return (
      <ProvidersManager
        lang={lang}
        providers={providers}
        onBack={onBack}
        onAddProvider={onAddProvider}
        onUpdateProvider={onUpdateProvider}
        onDeleteProvider={onDeleteProvider}
        onToast={onToast}
      />
    );
  }

  /* ---------------- 1.5 Channels & Device Endpoints ---------------- */
  if (route.view === 'channels') {
    const openAddNet = () => {
      setNetKind('direct');
      setNetName('');
      setNetEndpoint('');
      setNetAuthToken('');
      setNetEnabled(true);
      setNetErr('');
      setNetAddOpen(true);
    };

    const openAddEp = (presetDevId?: string) => {
      setEpDevId(presetDevId || devices[0]?.id || '');
      setEpChannel('direct');
      setEpLabel('');
      setEpUrl('');
      setEpMakeActive(true);
      setEpErr('');
      setEpAddOpen(true);
    };

    const netEndpointLabel: Record<NetworkChannelKind, string> = {
      direct: en ? 'Address' : '地址',
      mesh: en ? 'Address (MagicDNS)' : '地址（MagicDNS）',
      reverse: en ? 'Public entry' : '公网入口',
    };

    const netEndpointPlaceholder: Record<NetworkChannelKind, string> = {
      direct: 'http://192.168.1.10:3000',
      mesh: 'http://my-pc.tailnet-name.ts.net:3000',
      reverse: en
        ? 'https://hub.example.com (frp / cloudflared / ngrok / ssh -R)'
        : 'https://hub.example.com（frp / cloudflared / ngrok / ssh -R）',
    };

    const statusText = (ch: NetworkChannelConfig, peerCount: number) => {
      if (!ch.enabled) return en ? 'Off' : '已关闭';
      if (ch.kind === 'direct') {
        return peerCount
          ? en ? `Direct · ${peerCount} devices` : `直连 · ${peerCount} 台`
          : en ? 'Direct' : '直连';
      }
      if (ch.kind === 'mesh') {
        return peerCount
          ? en ? `Mesh · ${peerCount} nodes` : `组网 · ${peerCount} 个节点`
          : en ? 'On the mesh' : '已组网';
      }
      return peerCount
        ? en ? `Tunnel · ${peerCount} devices` : `隧道 · ${peerCount} 台`
        : en ? 'Tunnel up' : '隧道在线';
    };

    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader
          title={en ? 'Channels' : '通道管理'}
          lang={lang}
          onBack={onBack}
          right={
            <button
              type="button"
              onClick={openAddNet}
              aria-label={en ? 'Add channel' : '添加通道'}
              className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
              style={{ color: 'var(--accent)' }}
            >
              <Plus className="w-[22px] h-[22px]" />
            </button>
          }
        />

        <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
          <div className="max-w-3xl mx-auto w-full space-y-3">
          <div className="text-[12px] font-semibold px-1" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Networks' : '网络'}
          </div>

          <div
            className="rounded-2xl border overflow-hidden divide-y"
            style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
          >
            {networkChannels.map((ch) => {
              const badge = channelBadgeStyle(ch.kind);
              const peerCount = ch.enabled
                ? devices.filter(
                    (d) =>
                      d.status === 'online' &&
                      (matchesKind(d.channel, ch.kind) ||
                        d.endpoints.some(
                          (ep) => matchesKind(ep.channel, ch.kind) && (ep.active || ep.latencyMs !== undefined),
                        )),
                  ).length
                : 0;
              return (
                <div key={ch.id} className="px-3.5 py-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          background: !ch.enabled
                            ? 'var(--offline)'
                            : ch.status === 'connected'
                              ? 'var(--ok)'
                              : 'var(--warn)',
                        }}
                      />
                      <span
                        className="px-1.5 py-0.5 rounded font-mono-tabular text-[10.5px] font-semibold shrink-0"
                        style={{ background: badge.bg, color: badge.fg }}
                      >
                        {chLabel(lang, ch.kind)}
                      </span>
                      <span className="text-[13.5px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                        {lz(lang, ch.name)}
                      </span>
                    </div>

                    <ToggleSwitch
                      checked={ch.enabled}
                      label={en ? `Enable ${ch.name}` : `启用 ${ch.name}`}
                      onChange={(next) => onToggleNetworkChannel(ch.id, next)}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 pl-4">
                    <div className="min-w-0 flex-1">
                      <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                        {ch.endpoint}
                      </div>
                      <div className="font-mono-tabular text-[11px] mt-0.5" style={{ color: 'var(--fg-2)' }}>
                        {statusText(ch, peerCount)}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onProbeNetworkChannel(ch.id)}
                        aria-label={en ? `Probe ${ch.name}` : `测速 ${ch.name}`}
                        className="px-2 py-1 rounded-lg border font-mono-tabular text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        style={{
                          background: 'var(--input)',
                          borderColor: 'var(--divider)',
                          color: ch.enabled && ch.latencyMs ? 'var(--ok)' : 'var(--fg-2)',
                        }}
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>{ch.enabled && ch.latencyMs ? `${ch.latencyMs}ms` : (en ? 'Probe' : '测速')}</span>
                      </button>

                      {!ch.builtin && (
                        <button
                          type="button"
                          onClick={() => onDeleteNetworkChannel(ch.id)}
                          aria-label={en ? `Delete ${ch.name}` : `删除 ${ch.name}`}
                          className="w-8 h-8 inline-flex items-center justify-center rounded-lg cursor-pointer"
                          style={{ color: 'var(--fg-3)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {networkChannels.length === 0 && (
              <div className="px-4 py-7 text-center space-y-2">
                <div className="text-[13.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {en ? 'No channels yet' : '还没有通道'}
                </div>
                <div className="text-[11.5px] leading-4 max-w-sm mx-auto" style={{ color: 'var(--fg-3)' }}>
                  {en
                    ? 'Three ways to reach this computer: direct (LAN or public address), mesh (Tailscale), or a reverse tunnel (frp / cloudflared / ngrok).'
                    : '手机找到这台电脑只有三种方式：直连（局域网或公网地址）、组网（Tailscale）、反向隧道（frp / cloudflared / ngrok）。'}
                </div>
                <button
                  type="button"
                  onClick={openAddNet}
                  className="min-h-[36px] px-3.5 rounded-xl text-[12.5px] font-semibold cursor-pointer"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  {en ? 'Add channel' : '添加通道'}
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between px-1 pt-2">
            <span className="text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
              {en ? 'Device Endpoints' : '设备端点'}
            </span>
            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
              {en ? `${devices.length} devices` : `${devices.length} 台`}
            </span>
          </div>

          {devices.map((d) => {
            const off = d.status === 'offline';
            return (
              <div
                key={d.id}
                className="rounded-2xl border overflow-hidden"
                style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
              >
                <div
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b"
                  style={{ borderColor: 'var(--divider)' }}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: off ? 'var(--offline)' : 'var(--ok)' }}
                    />
                    <span className="font-mono-tabular text-[13.5px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                      {d.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openAddEp(d.id)}
                    className="px-2 py-1 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{en ? 'Add endpoint' : '添加端点'}</span>
                  </button>
                </div>

                <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                  {d.endpoints.length ? (
                    d.endpoints.map((ep, idx) => {
                      const badge = channelBadgeStyle(ep.channel);
                      return (
                        <div key={`${ep.label}-${idx}`} className="px-3.5 py-2.5 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectEndpoint(d.id, idx)}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                          >
                            <span
                              className="w-5 h-5 rounded-full border grid place-items-center shrink-0"
                              style={{
                                borderColor: ep.active ? 'var(--accent)' : 'var(--divider)',
                                background: ep.active ? 'var(--accent-weak)' : 'transparent',
                              }}
                            >
                              {ep.active && <Check className="w-3 h-3" style={{ color: 'var(--accent)' }} />}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="px-1.5 py-0.5 rounded font-mono-tabular text-[10.5px] font-semibold shrink-0"
                                  style={{ background: badge.bg, color: badge.fg }}
                                >
                                  {chLabel(lang, ep.channel)}
                                </span>
                                <span className="text-[13px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                                  {lz(lang, ep.label)}
                                </span>
                              </div>
                              <div className="font-mono-tabular text-[11px] truncate mt-0.5" style={{ color: 'var(--fg-3)' }}>
                                {ep.url}
                              </div>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => onProbeEndpoint(d.id, idx)}
                            aria-label={en ? `Probe ${ep.label}` : `测速 ${ep.label}`}
                            className="px-2 py-1 rounded-lg border font-mono-tabular text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                            style={{
                              background: 'var(--input)',
                              borderColor: 'var(--divider)',
                              color: ep.latencyMs ? 'var(--ok)' : 'var(--fg-2)',
                            }}
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>{ep.latencyMs ? `${ep.latencyMs}ms` : (en ? 'Probe' : '测速')}</span>
                          </button>

                          {d.endpoints.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onDeleteEndpoint(d.id, idx)}
                              aria-label={en ? `Delete ${ep.label}` : `删除 ${ep.label}`}
                              className="w-8 h-8 inline-flex items-center justify-center rounded-lg shrink-0 cursor-pointer"
                              style={{ color: 'var(--fg-3)' }}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <div className="px-3.5 py-4 text-[12px]" style={{ color: 'var(--fg-3)' }}>
                      {en ? 'No endpoints' : '暂无端点'}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          </div>
        </div>

        <BottomSheet open={netAddOpen} title={en ? 'Add Channel' : '添加通道'} lang={lang} onClose={() => setNetAddOpen(false)}>
          <div className="space-y-3">
            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Type' : '类型'}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['direct', 'mesh', 'reverse'] as const).map((k) => {
                  const active = netKind === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setNetKind(k);
                        setNetErr('');
                      }}
                      className="min-h-[34px] rounded-xl border text-[12px] font-medium cursor-pointer"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--divider)',
                        background: active ? 'var(--accent-weak)' : 'var(--input)',
                        color: active ? 'var(--accent)' : 'var(--fg-2)',
                      }}
                    >
                      {chLabel(lang, k)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Name' : '名称'}
              </label>
              <input
                value={netName}
                onChange={(e) => {
                  setNetName(e.target.value);
                  setNetErr('');
                }}
                placeholder={
                  netKind === 'direct'
                    ? (en ? 'e.g. Home LAN' : '如 家里局域网')
                    : netKind === 'mesh'
                      ? (en ? 'e.g. Tailscale' : '如 Tailscale')
                      : (en ? 'e.g. frp tunnel' : '如 frp 隧道')
                }
                className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {netEndpointLabel[netKind]}
              </label>
              <input
                value={netEndpoint}
                onChange={(e) => {
                  setNetEndpoint(e.target.value);
                  setNetErr('');
                }}
                placeholder={netEndpointPlaceholder[netKind]}
                className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            {netKind === 'reverse' && (
              <div>
                <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'Token (optional)' : 'Token（可选）'}
                </label>
                <input
                  value={netAuthToken}
                  onChange={(e) => {
                    setNetAuthToken(e.target.value);
                    setNetErr('');
                  }}
                  placeholder={en ? 'relay token, if any' : '中继要求的 token，没有就留空'}
                  className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              </div>
            )}
            {netKind === 'mesh' && (
              <p className="text-[11px] leading-4 px-1" style={{ color: 'var(--fg-3)' }}>
                {en
                  ? 'Tailscale is installed and signed in on the computer itself; here you only record its address.'
                  : 'Tailscale 是装在那台电脑上的，这里只记录它的地址。'}
              </p>
            )}

            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-[13.5px]" style={{ color: 'var(--fg)' }}>
                {en ? 'Enable now' : '立即启用'}
              </span>
              <ToggleSwitch checked={netEnabled} label={en ? 'Enable now' : '立即启用'} onChange={setNetEnabled} />
            </div>

            {netErr && (
              <div className="text-[12px]" style={{ color: 'var(--err)' }}>
                {netErr}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const endpoint = netEndpoint.trim();
                if (!endpoint) {
                  setNetErr(en ? 'Address is required' : '请填写地址');
                  return;
                }
                onAddNetworkChannel({
                  name: netName.trim() || chLabel(lang, netKind),
                  kind: netKind,
                  endpoint,
                  authToken: netAuthToken.trim() || undefined,
                  enabled: netEnabled,
                });
                setNetAddOpen(false);
              }}
              className="w-full min-h-[44px] rounded-xl font-semibold text-[14px] cursor-pointer"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              {en ? 'Save' : '保存'}
            </button>
          </div>
        </BottomSheet>

        {/* Bind device endpoint */}
        <BottomSheet open={epAddOpen} title={en ? 'Bind Endpoint' : '绑定设备端点'} lang={lang} onClose={() => setEpAddOpen(false)}>
          <div className="space-y-3">
            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Target Device' : '目标设备'}
              </label>
              <select
                value={epDevId}
                onChange={(e) => setEpDevId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px]"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Network Type' : '所属网络类型'}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['direct', 'mesh', 'reverse'] as const).map((ch) => {
                  const active = epChannel === ch;
                  return (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setEpChannel(ch)}
                      className="min-h-[34px] rounded-xl border text-[11.5px] font-medium cursor-pointer"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--divider)',
                        background: active ? 'var(--accent-weak)' : 'var(--input)',
                        color: active ? 'var(--accent)' : 'var(--fg-2)',
                      }}
                    >
                      {chLabel(lang, ch)}
                    </button>
                  );
                })}
              </div>
            </div>

            <input
              value={epLabel}
              onChange={(e) => {
                setEpLabel(e.target.value);
                setEpErr('');
              }}
              placeholder={en ? 'Label (e.g. Home tunnel / LAN direct)' : '端点名称（如 家里隧道 / 内网直连）'}
              className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />

            <input
              value={epUrl}
              onChange={(e) => {
                setEpUrl(e.target.value);
                setEpErr('');
              }}
              placeholder={en ? 'Endpoint URL (e.g. https://100.72.0.14:8444)' : '连接地址（如 https://100.72.0.14:8444）'}
              className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />

            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-[13.5px]" style={{ color: 'var(--fg)' }}>
                {en ? 'Set as preferred endpoint' : '设为该设备首选端点'}
              </span>
              <ToggleSwitch checked={epMakeActive} label={en ? 'Set as preferred' : '设为首选'} onChange={setEpMakeActive} />
            </div>

            {epErr && (
              <div className="text-[12px]" style={{ color: 'var(--err)' }}>
                {epErr}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                if (!epDevId || !epUrl.trim()) {
                  setEpErr(en ? 'Device and URL are required' : '设备与连接地址必填');
                  return;
                }
                onAddEndpoint(epDevId, {
                  label: epLabel.trim() || epChannel,
                  url: epUrl.trim(),
                  channel: epChannel,
                  active: epMakeActive,
                  latencyMs: epChannel === 'LAN' ? 6 : epChannel === 'Tunnel' ? 35 : 88,
                });
                setEpAddOpen(false);
              }}
              className="w-full min-h-[44px] rounded-xl font-semibold text-[14px] cursor-pointer"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              {en ? 'Save Endpoint' : '保存端点'}
            </button>
          </div>
        </BottomSheet>
      </div>
    );
  }

  /* ---------------- 2. Audit ---------------- */
  if (route.view === 'audit') {
    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader
          title={en ? 'Audit' : '审计'}
          sub={en ? `${audits.length} entries` : `${audits.length} 条`}
          lang={lang}
          onBack={onBack}
        />
        <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
          <div className="max-w-3xl mx-auto w-full">
          <div className="rounded-2xl border px-3.5 py-1 divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
            {audits.map((a, idx) => (
              <div key={idx} className="py-2.5 flex items-start gap-2.5">
                <span className="w-[78px] shrink-0 font-mono-tabular text-[11px] pt-0.5" style={{ color: 'var(--fg-3)' }}>
                  {lz(lang, a.t)}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px]" style={{ color: 'var(--fg)' }}>
                    {lz(lang, a.act)}
                  </div>
                  <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--fg-3)' }}>
                    {a.dev}
                  </div>
                </div>
                <span
                  className="px-2 py-0.5 rounded font-mono-tabular text-[11px] shrink-0"
                  style={{
                    background:
                      a.res === 'ok' ? 'var(--ok-weak)' : a.res === 'warn' ? 'var(--warn-weak)' : 'var(--err-weak)',
                    color: a.res === 'ok' ? 'var(--ok)' : a.res === 'warn' ? 'var(--warn)' : 'var(--err)',
                  }}
                >
                  {a.res === 'ok' ? (en ? 'OK' : '正常') : a.res === 'warn' ? (en ? 'Warn' : '警告') : (en ? 'Error' : '异常')}
                </span>
              </div>
            ))}
          </div>
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- 3. Termius-style Vault ---------------- */
  if (route.view === 'vault') {
    const kind = route.kind;
    const openAdd = () => {
      if (kind === 'hosts') {
        openAddHost();
        return;
      }
      if (kind === 'logs') return;
      setVErr('');
      if (kind === 'keychain') {
        setKcKind('key');
        setVField1('');
        setVField2('Ed25519');
        setVField3('root');
        setKcPrivKey('');
        setKcPassphrase('');
      } else if (kind === 'pf') {
        setPfKind('Local');
        setPfName('');
        setPfBindHost('127.0.0.1');
        setPfBindPort('');
        setPfDestHost('127.0.0.1');
        setPfDestPort('');
        setPfVia(devices[0]?.name || '');
        setPfViaId(devices[0]?.id || '');
      } else if (kind === 'snippets') {
        setVField1('');
        setVField2('');
        setVField3('System');
      } else {
        setVField1('');
        setVField2('');
      }
      setVaultAddOpen(kind);
    };

    const editingHostObj = editingHostId ? devices.find((d) => d.id === editingHostId) || null : null;
    const ungroupedLabel = en ? 'Ungrouped' : '未分组';
    const visibleHosts =
      hostGroupFilter === 'all'
        ? devices
        : devices.filter((d) => (d.group || ungroupedLabel) === hostGroupFilter);

    const isSerial = hostProtocol === 'Serial';

    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader
          title={vaultTitle(kind)}
          lang={lang}
          onBack={onBack}
          right={
            kind === 'logs' ? (
              <button
                type="button"
                onClick={onClearLogs}
                aria-label={en ? 'Clear logs' : '清空日志'}
                className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
                style={{ color: 'var(--fg-2)' }}
              >
                <Trash2 className="w-5 h-5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={openAdd}
                aria-label={en ? 'Add' : '添加'}
                className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                <Plus className="w-[22px] h-[22px]" />
              </button>
            )
          }
        />

        <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
          <div className="max-w-3xl mx-auto w-full space-y-2.5">
          {kind === 'hosts' && hostGroups.length > 0 && (
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {['all', ...hostGroups].map((g) => {
                const active = hostGroupFilter === g;
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setHostGroupFilter(g)}
                    className="min-h-[30px] px-3 rounded-full border text-[12px] font-medium shrink-0 cursor-pointer"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--divider)',
                      background: active ? 'var(--accent-weak)' : 'var(--raised)',
                      color: active ? 'var(--accent)' : 'var(--fg-2)',
                    }}
                  >
                    {g === 'all' ? (en ? 'All' : '全部') : g}
                  </button>
                );
              })}
            </div>
          )}

          <div className="rounded-2xl border px-3.5 py-1 divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
            {kind === 'hosts' &&
              (visibleHosts.length ? (
                visibleHosts.map((d) => {
                  const badge = channelBadgeStyle(d.channel);
                  const proto = d.protocol || 'SSH';
                  return (
                    <div key={d.id} className="min-h-[58px] py-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditHost(d)}
                        className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <span
                          className="w-8 h-8 rounded-lg grid place-items-center font-mono-tabular text-[11px] font-bold shrink-0"
                          style={{ background: badge.bg, color: badge.fg }}
                        >
                          {proto}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono-tabular text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                              {d.name}
                            </span>
                            {d.group && (
                              <span
                                className="px-1.5 py-0.2 rounded text-[10px] shrink-0"
                                style={{ background: 'var(--input)', color: 'var(--fg-3)' }}
                              >
                                {d.group}
                              </span>
                            )}
                          </div>
                          <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                            {d.user}@{d.ip}:{d.port}
                            {d.jumpHost ? ` · ${en ? 'Jump' : '跳板'} ${d.jumpHost}` : ''}
                            {d.authType === 'password' ? (en ? ' · Password' : ' · 密码') : d.keyId ? ` · ${d.keyId}` : ''}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onConnectSsh(d.id)}
                        aria-label={en ? `Connect ${d.name}` : `连接 ${d.name}`}
                        className="w-9 h-9 rounded-lg border inline-flex items-center justify-center shrink-0 cursor-pointer"
                        style={{
                          background: 'var(--input)',
                          borderColor: 'var(--divider)',
                          color: 'var(--accent)',
                        }}
                      >
                        <Terminal className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })
              ) : (
                <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'No hosts' : '暂无主机'}
                </div>
              ))}

            {kind === 'keychain' &&
              (keychain.length ? (
                keychain.map((k, i) => (
                  <div key={`${k.name}-${i}`} className="py-2.5 flex items-center gap-2.5">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-tabular text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                          {k.name}
                        </span>
                        <span
                          className="px-1.5 py-0.5 rounded font-mono-tabular text-[10px]"
                          style={{
                            background: k.kind === 'identity' ? 'var(--accent-weak)' : 'var(--input)',
                            color: k.kind === 'identity' ? 'var(--accent)' : 'var(--fg-2)',
                          }}
                        >
                          {k.kind === 'identity' ? 'Identity' : k.type}
                        </span>
                        {k.hasSecret && (
                          <span
                            className="px-1.5 py-0.5 rounded font-mono-tabular text-[10px]"
                            style={{ background: 'var(--ok-weak)', color: 'var(--ok)' }}
                          >
                            {en ? 'Key' : '已存私钥'}
                          </span>
                        )}
                      </div>
                      <div className="font-mono-tabular text-[11px] truncate mt-0.5" style={{ color: 'var(--fg-3)' }}>
                        {k.username ? `${k.username} · ` : ''}
                        {k.fp || '—'} · {lz(lang, k.added)}
                      </div>
                    </div>
                    {k.publicKey && (
                      <button
                        type="button"
                        onClick={() => onCopy(k.publicKey || '', en ? 'Public key copied' : '公钥已复制')}
                        className="min-h-[30px] px-2 rounded-lg text-[11px] shrink-0 cursor-pointer"
                        style={{ background: 'var(--input)', color: 'var(--accent)' }}
                      >
                        {en ? 'Copy pub' : '复制公钥'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteKeychain(i)}
                      aria-label={en ? `Delete ${k.name}` : `删除 ${k.name}`}
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg cursor-pointer"
                      style={{ color: 'var(--fg-3)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              ) : (
                <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'No credentials' : '暂无凭据'}
                </div>
              ))}

            {kind === 'pf' &&
              (pfRules.length ? (
                pfRules.map((r, i) => (
                  <div key={`${r.name}-${i}`} className="py-2.5 flex items-center gap-2.5">
                    <span
                      className="px-2 py-0.5 rounded font-mono-tabular text-[11px] font-semibold shrink-0"
                      style={{
                        background:
                          r.kind === 'Local' ? 'var(--ok-weak)' : r.kind === 'Remote' ? 'var(--running-weak)' : 'var(--warn-weak)',
                        color: r.kind === 'Local' ? 'var(--ok)' : r.kind === 'Remote' ? 'var(--running)' : 'var(--warn)',
                      }}
                    >
                      {r.kind}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                        {lz(lang, r.name)}
                      </div>
                      <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                        {r.map} · {lz(lang, r.via)}
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={Boolean(r.enabled)}
                      label={en ? `Toggle ${r.name}` : `切换 ${r.name}`}
                      onChange={(next) => {
                        onTogglePf(i);
                        onToast(
                          next
                            ? (en ? `Enabled ${lz(lang, r.name)}` : `已启用 ${r.name}`)
                            : (en ? `Disabled ${lz(lang, r.name)}` : `已停用 ${r.name}`),
                        );
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => onDeletePf(i)}
                      aria-label={en ? `Delete ${r.name}` : `删除 ${r.name}`}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-lg shrink-0 cursor-pointer"
                      style={{ color: 'var(--fg-3)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              ) : (
                <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'No forwarding rules' : '暂无规则'}
                </div>
              ))}

            {kind === 'snippets' &&
              (snippets.length ? (
                snippets.map((s, i) => (
                  <div key={`${s.name}-${i}`} className="py-2.5 flex items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                          {lz(lang, s.name)}
                        </span>
                        {s.group && (
                          <span className="px-1.5 py-0.5 rounded text-[10px]" style={{ background: 'var(--input)', color: 'var(--fg-3)' }}>
                            {lz(lang, s.group)}
                          </span>
                        )}
                      </div>
                      <div className="font-mono-tabular text-[11.5px] truncate mt-0.5" style={{ color: 'var(--fg-3)' }}>
                        {s.cmd}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onCopy(s.cmd, en ? 'Command copied' : '已复制命令')}
                      aria-label={en ? `Copy ${s.name}` : `复制 ${s.name}`}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-lg cursor-pointer"
                      style={{ color: 'var(--fg-2)' }}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSnippet(i)}
                      aria-label={en ? `Delete ${s.name}` : `删除 ${s.name}`}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-lg cursor-pointer"
                      style={{ color: 'var(--fg-3)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              ) : (
                <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'No snippets' : '暂无片段'}
                </div>
              ))}

            {kind === 'known' &&
              (knownHosts.length ? (
                knownHosts.map((k, i) => (
                  <div key={`${k.addr}-${i}`} className="py-2.5 flex items-center gap-2.5">
                    <div className="flex-1 min-w-0">
                      <div className="font-mono-tabular text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                        {k.addr}
                      </div>
                      <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                        {k.fp}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteKnown(i)}
                      aria-label={en ? `Delete ${k.addr}` : `删除 ${k.addr}`}
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg cursor-pointer"
                      style={{ color: 'var(--fg-3)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              ) : (
                <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'No known hosts' : '暂无记录'}
                </div>
              ))}

            {kind === 'logs' && (
              <div className="py-2.5">
                <div
                  className="rounded-xl border p-3 font-mono-tabular text-[11.5px] leading-relaxed max-h-[420px] overflow-auto"
                  style={{ background: 'var(--code-bg)', borderColor: 'var(--kbd-border)', color: 'var(--code-fg)' }}
                >
                  {connLogs.length
                    ? connLogs.map((l, i) => (
                        <div key={i}>
                          <span style={{ color: 'var(--fg-3)' }}>[{l.t}]</span> {l.line}
                        </div>
                      ))
                    : (en ? 'No logs' : '暂无日志')}
                </div>
              </div>
            )}
          </div>
          </div>
        </div>

        {/* Termius-style Host Add / Edit Sheet */}
        <BottomSheet
          open={hostSheetMode !== null}
          title={hostSheetMode === 'add' ? (en ? 'New Host' : '新建主机') : hostLabel || (en ? 'Host Config' : '主机配置')}
          lang={lang}
          onClose={() => setHostSheetMode(null)}
          rightSlot={
            hostSheetMode === 'edit' && editingHostObj ? (
              <button
                type="button"
                onClick={() => {
                  const id = editingHostObj.id;
                  setHostSheetMode(null);
                  onConnectSsh(id);
                }}
                className="px-2.5 py-1.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>{en ? 'Connect' : '连接'}</span>
              </button>
            ) : undefined
          }
        >
          <div className="space-y-4">
            {hostSheetMode === 'add' && (
              <div
                className="rounded-xl border overflow-hidden"
                style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
              >
                <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold" style={{ color: 'var(--fg)' }}>
                      {en ? 'Discover hosts' : '发现主机'}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                      {en ? 'SSH config, Tailscale or LAN — click one to fill' : '从 SSH 配置、Tailscale 或局域网选一台填入'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void rescanAllHosts()}
                    disabled={sshHostsBusy || netScanBusy}
                    className="min-h-[30px] px-2.5 rounded-lg text-[11.5px] shrink-0 cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--input)', color: 'var(--accent)' }}
                  >
                    {sshHostsBusy || netScanBusy ? (en ? 'Scanning…' : '扫描中…') : (en ? 'Scan' : '扫描')}
                  </button>
                </div>

                <div
                  className="px-3 py-1.5 text-[10.5px] font-mono-tabular border-t"
                  style={{ borderColor: 'var(--divider)', color: 'var(--fg-3)' }}
                >
                  ~/.ssh/config
                </div>
                {sshHosts.length > 0 ? (
                  <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                    {sshHosts.map((h) => {
                      const added =
                        devices.some((d) => d.name === h.alias) ||
                        devices.some((d) => d.ip === h.host && String(d.port || '22') === String(h.port));
                      return (
                        <button
                          key={h.alias}
                          type="button"
                          disabled={added}
                          onClick={() => applyDiscoveredHost(h)}
                          className="w-full min-h-[42px] px-3 py-2 text-left flex items-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          <span className="font-mono-tabular text-[12.5px] font-semibold shrink-0" style={{ color: 'var(--fg)' }}>
                            {h.alias}
                          </span>
                          <span className="flex-1 min-w-0 truncate font-mono-tabular text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                            {h.user}@{h.host}:{h.port}
                          </span>
                          <span className="text-[10.5px] shrink-0" style={{ color: added ? 'var(--fg-3)' : 'var(--accent)' }}>
                            {added ? (en ? 'Added' : '已添加') : (en ? 'Use' : '填入')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="px-3 pb-2 text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                    {sshHostsBusy
                      ? (en ? 'Scanning…' : '扫描中…')
                      : sshHostsError === 'not-found'
                        ? (en ? 'No ~/.ssh/config on this machine' : '这台电脑上没有 ~/.ssh/config')
                        : sshHostsError
                          ? (en ? 'Scan failed' : '扫描失败')
                          : sshHostsLoaded
                            ? (en ? 'No concrete hosts in the file' : '文件里没有可导入的具体主机')
                            : ''}
                  </div>
                )}

                <div
                  className="px-3 py-1.5 text-[10.5px] font-mono-tabular border-t flex items-center justify-between gap-2"
                  style={{ borderColor: 'var(--divider)', color: 'var(--fg-3)' }}
                >
                  <span>Tailscale</span>
                  {netDiscovery?.tailscale.available && (
                    <span>{netDiscovery.tailscale.peers.filter((p) => p.online).length} online</span>
                  )}
                </div>
                {netDiscovery?.tailscale.available ? (
                  netDiscovery.tailscale.peers.length > 0 ? (
                    <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                      {netDiscovery.tailscale.peers.map((peer) => {
                        const added = devices.some((d) => d.ip === peer.ip);
                        return (
                          <button
                            key={peer.ip}
                            type="button"
                            disabled={added}
                            onClick={() => applyNetworkHost(peer.name, peer.ip)}
                            className="w-full min-h-[42px] px-3 py-2 text-left flex items-center gap-2 cursor-pointer disabled:opacity-50"
                          >
                            <span className="font-mono-tabular text-[12.5px] font-semibold shrink-0" style={{ color: 'var(--fg)' }}>
                              {peer.name}
                            </span>
                            <span className="flex-1 min-w-0 truncate font-mono-tabular text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                              {peer.ip}
                              {peer.os ? ` · ${peer.os}` : ''}
                            </span>
                            <span className="text-[10.5px] shrink-0" style={{ color: added ? 'var(--fg-3)' : 'var(--accent)' }}>
                              {added ? (en ? 'Added' : '已添加') : peer.online ? (en ? 'Use' : '填入') : (en ? 'Offline' : '离线')}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="px-3 pb-2 text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                      {en ? 'No Tailscale peers' : '没有 Tailscale 设备'}
                    </div>
                  )
                ) : (
                  <div className="px-3 pb-2 text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                    {netDiscovery
                      ? (en ? 'tailscale is not installed here' : '这台电脑没装 tailscale')
                      : netScanBusy
                        ? (en ? 'Checking…' : '检测中…')
                        : ''}
                  </div>
                )}

                <div
                  className="px-3 py-1.5 text-[10.5px] font-mono-tabular border-t flex items-center justify-between gap-2"
                  style={{ borderColor: 'var(--divider)', color: 'var(--fg-3)' }}
                >
                  <span>
                    {en ? 'LAN / ZeroTier' : '局域网 / ZeroTier'}
                    {netDiscovery?.zerotier.available && netDiscovery.zerotier.networks.length > 0
                      ? ` · ${netDiscovery.zerotier.networks.map((n) => n.name).join(', ')}`
                      : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadNetwork(true)}
                    disabled={netScanBusy}
                    className="min-h-[26px] px-2 rounded-lg text-[11px] cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--input)', color: 'var(--accent)' }}
                  >
                    {netScanBusy ? (en ? 'Scanning…' : '扫描中…') : (en ? 'Scan' : '扫描')}
                  </button>
                </div>
                {(netDiscovery?.lan.hosts.length ?? 0) > 0 ? (
                  <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                    {netDiscovery!.lan.hosts.map((lh) => {
                      const added = devices.some((d) => d.ip === lh.ip);
                      return (
                        <button
                          key={lh.ip}
                          type="button"
                          disabled={added}
                          onClick={() => applyNetworkHost(lh.ip, lh.ip)}
                          className="w-full min-h-[42px] px-3 py-2 text-left flex items-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          <span className="font-mono-tabular text-[12.5px] font-semibold shrink-0" style={{ color: 'var(--fg)' }}>
                            {lh.ip}
                          </span>
                          <span className="flex-1 min-w-0 truncate font-mono-tabular text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                            SSH 22
                          </span>
                          <span className="text-[10.5px] shrink-0" style={{ color: added ? 'var(--fg-3)' : 'var(--accent)' }}>
                            {added ? (en ? 'Added' : '已添加') : (en ? 'Use' : '填入')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="px-3 pb-2.5 text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                    {netScanBusy
                      ? (en ? 'Scanning…' : '扫描中…')
                      : netDiscovery?.lan.scanned
                        ? (en ? 'No SSH hosts found' : '没有扫到开 SSH 的主机')
                        : (en ? 'Only private subnets are scanned' : '只扫描内网网段，点「扫描」开始')}
                    {netScanError ? ` · ${netScanError}` : ''}
                  </div>
                )}
              </div>
            )}

            {/* 1. Host & Protocol */}
            <div className="space-y-2.5">
              <div className="text-[11.5px] font-semibold" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Host & Protocol' : '主机与协议'}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {PROTOCOLS.map((proto) => {
                  const active = hostProtocol === proto;
                  return (
                    <button
                      key={proto}
                      type="button"
                      onClick={() => {
                        setHostProtocol(proto);
                        if (proto === 'Telnet' && (hostPort === '22' || hostPort === '115200')) setHostPort('23');
                        else if (proto === 'Serial' && (hostPort === '22' || hostPort === '23')) setHostPort('115200');
                        else if ((proto === 'SSH' || proto === 'Mosh') && (hostPort === '23' || hostPort === '115200')) setHostPort('22');
                      }}
                      className="min-h-[34px] rounded-xl border font-mono-tabular text-[12px] font-semibold cursor-pointer"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--divider)',
                        background: active ? 'var(--accent-weak)' : 'var(--input)',
                        color: active ? 'var(--accent)' : 'var(--fg-2)',
                      }}
                    >
                      {proto}
                    </button>
                  );
                })}
              </div>

              <input
                value={hostLabel}
                onChange={(e) => {
                  setHostLabel(e.target.value);
                  setHostErr('');
                }}
                placeholder={en ? 'Label / Alias (e.g. prod-api-01)' : '标签 / 别名（如 prod-api-01）'}
                className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />

              <div className="grid grid-cols-3 gap-2">
                <input
                  value={hostIp}
                  onChange={(e) => {
                    setHostIp(e.target.value);
                    setHostErr('');
                  }}
                  placeholder={isSerial ? '/dev/ttyUSB0 / COM3' : (en ? 'IP or Hostname' : 'IP 或域名')}
                  className="col-span-2 min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <input
                  value={hostPort}
                  onChange={(e) => setHostPort(e.target.value)}
                  placeholder={isSerial ? '115200' : '22'}
                  aria-label={isSerial ? (en ? 'Baud rate' : '波特率') : (en ? 'Port' : '端口')}
                  className="min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <input
                  value={hostGroup}
                  onChange={(e) => setHostGroup(e.target.value)}
                  placeholder={en ? 'Group (e.g. Production)' : '分组（如 Production）'}
                  className="min-h-[40px] px-3 rounded-xl border text-[13px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <input
                  value={hostTags}
                  onChange={(e) => setHostTags(e.target.value)}
                  placeholder={en ? 'Tags (comma separated)' : '标签（逗号分隔）'}
                  className="min-h-[40px] px-3 rounded-xl border text-[13px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              </div>
            </div>

            {/* 2. Credentials */}
            <div className="space-y-2.5 pt-3 border-t" style={{ borderColor: 'var(--divider)' }}>
              <div className="text-[11.5px] font-semibold" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Credentials' : '认证凭据'}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['key', 'SSH Key'],
                    ['identity', 'Identity'],
                    ['password', en ? 'Password' : '密码'],
                  ] as const
                ).map(([k, label]) => {
                  const active = hostAuthType === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setHostAuthType(k)}
                      className="min-h-[34px] rounded-xl border text-[12px] font-medium cursor-pointer"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--divider)',
                        background: active ? 'var(--accent-weak)' : 'var(--input)',
                        color: active ? 'var(--accent)' : 'var(--fg-2)',
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <input
                value={hostUser}
                onChange={(e) => setHostUser(e.target.value)}
                placeholder={en ? 'Username (default root)' : '用户名（默认 root）'}
                className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />

              {hostAuthType === 'password' ? (
                <input
                  type="password"
                  value={hostPassword}
                  onChange={(e) => setHostPassword(e.target.value)}
                  placeholder={
                    editingHostObj?.hasPassword
                      ? en
                        ? 'Password saved (leave blank to keep)'
                        : '已加密保存（留空则保留原密码）'
                      : en
                        ? 'SSH password'
                        : 'SSH 登录密码'
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              ) : (
                <select
                  value={hostKeyId}
                  onChange={(e) => setHostKeyId(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13px]"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                >
                  {keychain
                    .filter((k) => (hostAuthType === 'identity' ? k.kind === 'identity' : k.kind !== 'identity'))
                    .map((k) => (
                      <option key={k.name} value={k.name}>
                        {k.name} ({k.type})
                      </option>
                    ))}
                  {keychain.filter((k) => (hostAuthType === 'identity' ? k.kind === 'identity' : k.kind !== 'identity')).length === 0 &&
                    keychain.map((k) => (
                      <option key={k.name} value={k.name}>
                        {k.name} ({k.type})
                      </option>
                    ))}
                </select>
              )}
              <input
                type="password"
                value={hostTotp}
                onChange={(e) => setHostTotp(e.target.value)}
                placeholder={
                  editingHostObj?.hasTotp
                    ? en
                      ? 'TOTP secret saved (leave blank to keep)'
                      : '已保存 TOTP 密钥（留空则保留）'
                    : en
                      ? 'TOTP secret for 2FA (Base32, optional)'
                      : '2FA TOTP 密钥（Base32，可选）'
                }
                className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            {hostSheetMode === 'add' && hostKeyPath && (
              <div className="px-1 text-[11px] font-mono-tabular break-all" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Key: ' : '密钥：'}{hostKeyPath}
              </div>
            )}

            {/* 3. Host Chaining & Channel */}
            <div className="space-y-2.5 pt-3 border-t" style={{ borderColor: 'var(--divider)' }}>
              <div className="text-[11.5px] font-semibold" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Jump Host & Channel' : 'SSH 链式跳板与通道'}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-3)' }}>
                    {en ? 'Jump Host' : '跳板机 (Jump Host)'}
                  </label>
                  <select
                    value={hostJump}
                    onChange={(e) => setHostJump(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 rounded-xl border font-mono-tabular text-[12.5px]"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  >
                    <option value="">{en ? 'Direct' : '直连'}</option>
                    {devices
                      .filter((d) => d.id !== editingHostId)
                      .map((d) => (
                        <option key={d.id} value={d.name}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-3)' }}>
                    {en ? 'Channel' : '网络通道'}
                  </label>
                  <select
                    value={hostChan}
                    onChange={(e) => setHostChan(e.target.value as Device['channel'])}
                    className="w-full min-h-[40px] px-2.5 rounded-xl border text-[12.5px]"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  >
                    {(['LAN', 'Tunnel', '公网', 'Relay', 'SSH'] as const).map((c) => (
                      <option key={c} value={c}>
                        {chLabel(lang, c)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 py-1">
                <span className="text-[13.5px]" style={{ color: 'var(--fg)' }}>
                  Agent Forwarding
                </span>
                <ToggleSwitch
                  checked={hostAgentFwd}
                  label="SSH Agent Forwarding"
                  onChange={setHostAgentFwd}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-3)' }}>
                    {en ? 'Keep-Alive (s)' : 'Keep-Alive (秒)'}
                  </label>
                  <input
                    type="number"
                    value={hostKeepAlive}
                    onChange={(e) => setHostKeepAlive(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-xl border font-mono-tabular text-[13px] outline-none"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  />
                </div>
                <div>
                  <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-3)' }}>
                    {en ? 'Charset' : '字符编码'}
                  </label>
                  <select
                    value={hostCharset}
                    onChange={(e) => setHostCharset(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 rounded-xl border font-mono-tabular text-[13px]"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  >
                    <option value="UTF-8">UTF-8</option>
                    <option value="GBK">GBK</option>
                    <option value="ISO-8859-1">ISO-8859-1</option>
                  </select>
                </div>
              </div>
            </div>

            {/* 4. Startup Snippet & Env */}
            <div className="space-y-2.5 pt-3 border-t" style={{ borderColor: 'var(--divider)' }}>
              <div className="text-[11.5px] font-semibold" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Startup Snippet & Env' : '启动 Snippet 与环境'}
              </div>
              <input
                value={hostStartupSnippet}
                onChange={(e) => setHostStartupSnippet(e.target.value)}
                placeholder={en ? 'Startup Snippet (e.g. tmux attach || tmux)' : 'Startup Snippet（如 tmux attach || tmux）'}
                className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
              {snippets.length > 0 && (
                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                  {snippets.map((s, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setHostStartupSnippet(s.cmd)}
                      className="px-2.5 py-1 rounded-full border text-[11px] shrink-0 cursor-pointer"
                      style={{
                        background: 'var(--input)',
                        borderColor: 'var(--divider)',
                        color: 'var(--fg-2)',
                      }}
                    >
                      + {lz(lang, s.name)}
                    </button>
                  ))}
                </div>
              )}
              <input
                value={hostEnvVars}
                onChange={(e) => setHostEnvVars(e.target.value)}
                placeholder={en ? 'Env vars (e.g. LANG=en_US.UTF-8)' : '环境变量（如 LANG=en_US.UTF-8）'}
                className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            {hostErr && (
              <div className="text-[12px]" style={{ color: 'var(--err)' }}>
                {hostErr}
              </div>
            )}

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const cleanName = hostLabel.trim();
                  const cleanIp = hostIp.trim();
                  if (!cleanName || !cleanIp) {
                    setHostErr(en ? 'Label and address are required' : '标签与地址必填');
                    return;
                  }
                  const parsedTags = hostTags
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean);
                  const keepAlive = Math.max(0, Number(hostKeepAlive) || 0);

                  if (hostSheetMode === 'add') {
                    if (devices.some((d) => d.name === cleanName)) {
                      setHostErr(en ? 'Host label already exists' : '主机标签重复');
                      return;
                    }
                    onAddManualHost({
                      name: cleanName,
                      addr: cleanIp,
                      port: hostPort.trim() || '22',
                      user: hostUser.trim() || 'root',
                      keyId: hostKeyPath ? '' : hostKeyId || 'sinan-ed25519',
                      keyPath: hostKeyPath || undefined,
                      protocol: hostProtocol,
                      group: hostGroup.trim() || undefined,
                      tags: parsedTags,
                      authType: hostAuthType,
                      password: hostPassword,
                      totpSecret: hostTotp.trim() || undefined,
                      jumpHost: hostJump || undefined,
                      agentForwarding: hostAgentFwd,
                      keepAliveSec: keepAlive,
                      startupSnippet: hostStartupSnippet.trim() || undefined,
                      envVars: hostEnvVars.trim() || undefined,
                      charset: hostCharset,
                      channel: hostChan,
                    });
                    setHostSheetMode(null);
                    return;
                  }

                  if (editingHostObj) {
                    onSaveHost(editingHostObj.id, {
                      name: cleanName,
                      ip: cleanIp,
                      protocol: hostProtocol,
                      port: hostPort.trim() || '22',
                      group: hostGroup.trim() || undefined,
                      tags: parsedTags,
                      authType: hostAuthType,
                      user: hostUser.trim() || editingHostObj.user,
                      keyId: hostKeyId,
                      keyPath: hostKeyPath || undefined,
                      ...(hostPassword.trim() ? { password: hostPassword.trim() } : {}),
                      ...(hostTotp.trim() ? { totpSecret: hostTotp.trim() } : {}),
                      jumpHost: hostJump || undefined,
                      agentForwarding: hostAgentFwd,
                      keepAliveSec: keepAlive,
                      startupSnippet: hostStartupSnippet.trim() || undefined,
                      envVars: hostEnvVars.trim() || undefined,
                      charset: hostCharset,
                      channel: editingHostObj.status !== 'offline' ? hostChan : editingHostObj.channel,
                    });
                    setHostSheetMode(null);
                    onToast(en ? 'Saved' : '已保存');
                  }
                }}
                className="w-full min-h-[44px] rounded-xl font-semibold text-[14px] cursor-pointer"
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                {hostSheetMode === 'add' ? (en ? 'Create Host' : '创建主机') : (en ? 'Save' : '保存')}
              </button>

              {hostSheetMode === 'edit' && editingHostObj && (
                <button
                  type="button"
                  onClick={() => {
                    const target = editingHostObj;
                    setHostSheetMode(null);
                    setDelHostTarget(target);
                  }}
                  className="w-full min-h-[44px] rounded-xl text-[13.5px] font-medium cursor-pointer"
                  style={{ color: 'var(--err)' }}
                >
                  {en ? 'Remove Host' : '移除主机'}
                </button>
              )}
            </div>
          </div>
        </BottomSheet>

        {/* Vault Add (Keychain / Port Forwarding / Snippets / Known Hosts) */}
        <ConfirmDialog
          open={vaultAddOpen !== null}
          title={vaultAddOpen ? `${en ? 'Add' : '添加'} · ${vaultTitle(vaultAddOpen)}` : ''}
          confirmLabel={en ? 'Add' : '添加'}
          lang={lang}
          onCancel={() => setVaultAddOpen(null)}
          onConfirm={() => {
            if (vaultAddOpen === 'keychain') {
              if (!vField1.trim()) {
                setVErr(en ? 'Name is required' : '名称必填');
                return;
              }
              onAddKeychain({
                name: vField1.trim(),
                kind: kcKind,
                type: kcKind === 'identity' ? 'Identity' : vField2 || 'Ed25519',
                username: kcKind === 'identity' ? vField3.trim() || 'root' : undefined,
                fp: '',
                added: en ? 'Just now' : '刚刚',
                privateKey: kcPrivKey.trim() || undefined,
                passphrase: kcPassphrase.trim() || undefined,
              });
              setVaultAddOpen(null);
              return;
            }
            if (vaultAddOpen === 'pf') {
              if (!pfName.trim()) {
                setVErr(en ? 'Name is required' : '名称必填');
                return;
              }
              if (!/^\d{1,5}$/.test(pfBindPort.trim())) {
                setVErr(en ? 'Listen port is required' : '监听端口必填（1-65535）');
                return;
              }
              if (pfKind !== 'Dynamic' && !/^\d{1,5}$/.test(pfDestPort.trim())) {
                setVErr(en ? 'Target port is required' : '目标端口必填（1-65535）');
                return;
              }
              const bindHost = pfBindHost.trim() || '127.0.0.1';
              const bind = `${bindHost}:${pfBindPort.trim()}`;
              const destHost = pfDestHost.trim() || '127.0.0.1';
              const map =
                pfKind === 'Dynamic'
                  ? `${bind} (SOCKS5)`
                  : `${bind} → ${destHost}:${pfDestPort.trim()}`;
              onAddPf({
                kind: pfKind,
                name: pfName.trim(),
                map,
                via: pfVia.trim(),
                enabled: Boolean(pfViaId),
                bindHost,
                bindPort: pfBindPort.trim(),
                destHost: pfKind === 'Dynamic' ? '' : destHost,
                destPort: pfKind === 'Dynamic' ? '' : pfDestPort.trim(),
                viaDeviceId: pfViaId || undefined,
              });
              setVaultAddOpen(null);
              return;
            }
            if (vaultAddOpen === 'snippets') {
              if (!vField1.trim() || !vField2.trim()) {
                setVErr(en ? 'Name and command are required' : '名称与命令必填');
                return;
              }
              onAddSnippet({
                name: vField1.trim(),
                cmd: vField2.trim(),
                group: vField3.trim() || undefined,
              });
              setVaultAddOpen(null);
              return;
            }
            if (vaultAddOpen === 'known') {
              if (!vField1.trim()) {
                setVErr(en ? 'Host address is required' : '地址必填');
                return;
              }
              if (!vField2.trim()) {
                setVErr(en ? 'Host key fingerprint is required' : '主机指纹必填');
                return;
              }
              onAddKnown({ addr: vField1.trim(), fp: vField2.trim() });
              setVaultAddOpen(null);
            }
          }}
        >
          <div className="space-y-2.5">
            {vaultAddOpen === 'keychain' && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['key', en ? 'SSH Key' : 'SSH 密钥'],
                      ['identity', en ? 'Identity' : 'Identity 凭据'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setKcKind(k)}
                      className="min-h-[34px] rounded-xl border text-[12px] font-medium cursor-pointer"
                      style={{
                        borderColor: kcKind === k ? 'var(--accent)' : 'var(--divider)',
                        background: kcKind === k ? 'var(--accent-weak)' : 'var(--input)',
                        color: kcKind === k ? 'var(--accent)' : 'var(--fg-2)',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  value={vField1}
                  onChange={(e) => {
                    setVField1(e.target.value);
                    setVErr('');
                  }}
                  placeholder={
                    kcKind === 'identity'
                      ? (en ? 'Identity name (e.g. prod-ops)' : '凭据名称（如 prod-ops）')
                      : (en ? 'Key name' : '密钥名称')
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[13px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                {kcKind === 'identity' ? (
                  <input
                    value={vField3}
                    onChange={(e) => setVField3(e.target.value)}
                    placeholder={en ? 'Default username (e.g. ubuntu)' : '默认用户名（如 ubuntu）'}
                    className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[13px] outline-none"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  />
                ) : (
                  <select
                    value={vField2}
                    onChange={(e) => setVField2(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl border text-[13.5px]"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  >
                    <option value="Ed25519">Ed25519</option>
                    <option value="RSA 4096">RSA 4096</option>
                    <option value="ECDSA P-256">ECDSA P-256</option>
                  </select>
                )}
                <textarea
                  rows={3}
                  value={kcPrivKey}
                  onChange={(e) => setKcPrivKey(e.target.value)}
                  placeholder={
                    en
                      ? 'Private key (optional, -----BEGIN OPENSSH PRIVATE KEY-----)'
                      : 'SSH 私钥（可选，AES-256-GCM 加密存于服务端）'
                  }
                  className="w-full p-2.5 rounded-xl border font-mono-tabular text-[11.5px] outline-none resize-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <input
                  type="password"
                  value={kcPassphrase}
                  onChange={(e) => setKcPassphrase(e.target.value)}
                  placeholder={en ? 'Passphrase (optional)' : '私钥口令 Passphrase（可选）'}
                  className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                {kcKind === 'key' && (
                  <button
                    type="button"
                    onClick={async () => {
                      const name = vField1.trim();
                      if (!name) {
                        setVErr(en ? 'Name is required' : '名称必填');
                        return;
                      }
                      try {
                        const gen = await apiFetch<{ privateKey: string; publicKey: string; fp: string; type: string }>(
                          '/api/keys/generate',
                          {
                            method: 'POST',
                            body: JSON.stringify({
                              type: vField2 === 'RSA 4096' ? 'rsa' : 'ed25519',
                              comment: name,
                            }),
                          },
                        );
                        onAddKeychain({
                          name,
                          kind: 'key',
                          type: gen.type,
                          username: vField3.trim() || undefined,
                          privateKey: gen.privateKey,
                          publicKey: gen.publicKey,
                          fp: gen.fp,
                          added: en ? 'Just now' : '刚刚',
                        });
                        setVaultAddOpen(null);
                        onToast(en ? 'Key generated' : '密钥已生成，复制公钥到服务器即可');
                      } catch (err) {
                        setVErr(err instanceof Error ? err.message : 'generate failed');
                      }
                    }}
                    className="w-full min-h-[42px] rounded-xl border font-medium text-[13px] cursor-pointer"
                    style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
                  >
                    {en ? 'Generate Ed25519 key' : '生成 Ed25519 密钥'}
                  </button>
                )}
              </>
            )}
            {vaultAddOpen === 'pf' && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['Local', en ? 'Local' : '本地'],
                      ['Remote', en ? 'Remote' : '远端'],
                      ['Dynamic', 'SOCKS5'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setPfKind(k)}
                      className="min-h-[34px] rounded-xl border text-[12px] font-medium cursor-pointer"
                      style={{
                        borderColor: pfKind === k ? 'var(--accent)' : 'var(--divider)',
                        background: pfKind === k ? 'var(--accent-weak)' : 'var(--input)',
                        color: pfKind === k ? 'var(--accent)' : 'var(--fg-2)',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  value={pfName}
                  onChange={(e) => {
                    setPfName(e.target.value);
                    setVErr('');
                  }}
                  placeholder={en ? 'Rule name (e.g. Web app)' : '规则名称（如 内部 Web）'}
                  className="w-full min-h-[40px] px-3 rounded-xl border text-[13.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <div className="space-y-1">
                  <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                    {pfKind === 'Remote'
                      ? en ? 'Listen on the remote host' : '远端监听'
                      : en ? 'Listen locally' : '本地监听'}
                  </div>
                  <div className="grid grid-cols-[1fr_110px] gap-1.5">
                    <input
                      value={pfBindHost}
                      onChange={(e) => {
                        setPfBindHost(e.target.value);
                        setVErr('');
                      }}
                      placeholder={pfKind === 'Remote' ? '0.0.0.0' : '127.0.0.1'}
                      className="min-w-0 min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                    />
                    <input
                      value={pfBindPort}
                      onChange={(e) => {
                        setPfBindPort(e.target.value.replace(/\D/g, '').slice(0, 5));
                        setVErr('');
                      }}
                      inputMode="numeric"
                      placeholder={en ? 'Port' : '端口'}
                      className="min-w-0 min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                    />
                  </div>
                </div>
                {pfKind !== 'Dynamic' && (
                  <div className="space-y-1">
                    <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                      {pfKind === 'Remote'
                        ? en ? 'Forward to (reachable from this computer)' : '转发到（这台电脑能访问的地址）'
                        : en ? 'Target on the other side' : '目标地址（经那台电脑访问）'}
                    </div>
                    <div className="grid grid-cols-[1fr_110px] gap-1.5">
                      <input
                        value={pfDestHost}
                        onChange={(e) => {
                          setPfDestHost(e.target.value);
                          setVErr('');
                        }}
                        placeholder="10.8.0.34"
                        className="min-w-0 min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                        style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                      />
                      <input
                        value={pfDestPort}
                        onChange={(e) => {
                          setPfDestPort(e.target.value.replace(/\D/g, '').slice(0, 5));
                          setVErr('');
                        }}
                        inputMode="numeric"
                        placeholder={en ? 'Port' : '端口'}
                        className="min-w-0 min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                        style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                      />
                    </div>
                  </div>
                )}
                {devices.length ? (
                  <select
                    value={pfViaId}
                    onChange={(e) => {
                      setPfViaId(e.target.value);
                      setPfVia(devices.find((d) => d.id === e.target.value)?.name || '');
                    }}
                    className="w-full min-h-[40px] px-3 rounded-xl border text-[13px]"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  >
                    <option value="">{en ? 'Via (pick a computer)' : '经由（选一台电脑）'}</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={pfVia}
                    onChange={(e) => setPfVia(e.target.value)}
                    placeholder={en ? 'Via computer' : '经由哪台电脑'}
                    className="w-full min-h-[40px] px-3 rounded-xl border text-[12.5px] outline-none"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  />
                )}
                <p className="text-[11px] font-mono-tabular px-1 truncate" style={{ color: 'var(--fg-3)' }}>
                  {(pfBindHost.trim() || '127.0.0.1') + ':' + (pfBindPort || '…')}
                  {pfKind === 'Dynamic' ? ' (SOCKS5)' : ` → ${pfDestHost.trim() || '…'}:${pfDestPort || '…'}`}
                </p>
              </>
            )}
            {vaultAddOpen === 'snippets' && (
              <>
                <input
                  value={vField1}
                  onChange={(e) => {
                    setVField1(e.target.value);
                    setVErr('');
                  }}
                  placeholder={en ? 'Name' : '名称'}
                  className="w-full min-h-[40px] px-3 rounded-xl border text-[13.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <input
                  value={vField2}
                  onChange={(e) => {
                    setVField2(e.target.value);
                    setVErr('');
                  }}
                  placeholder={en ? 'Command' : '命令'}
                  className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <input
                  value={vField3}
                  onChange={(e) => setVField3(e.target.value)}
                  placeholder={en ? 'Group (e.g. Docker / Network)' : '分组（如 Docker / 网络）'}
                  className="w-full min-h-[40px] px-3 rounded-xl border text-[12.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              </>
            )}
            {vaultAddOpen === 'known' && (
              <>
                <input
                  value={vField1}
                  onChange={(e) => {
                    setVField1(e.target.value);
                    setVErr('');
                  }}
                  placeholder={en ? 'Host address' : '主机地址'}
                  className="w-full min-h-[40px] px-3 rounded-xl border text-[13.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <input
                  value={vField2}
                  onChange={(e) => {
                    setVField2(e.target.value);
                    setVErr('');
                  }}
                  placeholder={en ? 'Fingerprint (optional)' : '指纹（可选）'}
                  className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              </>
            )}
            {vErr && (
              <div className="text-[12px]" style={{ color: 'var(--err)' }}>
                {vErr}
              </div>
            )}
          </div>
        </ConfirmDialog>

        <ConfirmDialog
          open={!!delHostTarget}
          title={en ? 'Remove host?' : '移除主机？'}
          description={delHostTarget ? `${delHostTarget.name}` : undefined}
          confirmLabel={en ? 'Remove' : '移除'}
          lang={lang}
          danger
          onCancel={() => setDelHostTarget(null)}
          onConfirm={() => {
            if (delHostTarget) onDeleteHost(delHostTarget.id);
            setDelHostTarget(null);
          }}
        />
      </div>
    );
  }

  /* ---------------- 4. Settings Home ---------------- */
  const enabledProvCount = providers.filter((p) => p.enabled).length;
  const totalModelCount = providers.filter((p) => p.enabled).reduce((n, p) => n + p.models.length, 0);
  const activeRunCount = sessions.filter((s) => s.status === 'running' || s.status === 'waiting').length;
  const enabledNetCount = networkChannels.filter((c) => c.enabled).length;
  const meshNetOn = networkChannels.some((c) => c.kind === 'mesh' && c.enabled);

  const themeText =
    prefs.theme === 'dark' ? (en ? 'Dark' : '深色') : prefs.theme === 'light' ? (en ? 'Light' : '浅色') : (en ? 'System' : '跟随');
  const fontText =
    prefs.font === 's' ? (en ? 'S' : '小') : prefs.font === 'l' ? (en ? 'L' : '大') : (en ? 'M' : '中');
  const densityText =
    prefs.density === 'compact' ? (en ? 'Compact' : '紧凑') : (en ? 'Cozy' : '舒适');

  return (
    <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
      <AppHeader title={en ? 'Settings' : '设置'} lang={lang} />

      <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
        <div className="max-w-3xl mx-auto w-full">
        {/* Chat & Custom API */}
        <div className="text-[12px] font-semibold mb-1.5 px-1" style={{ color: 'var(--fg-2)' }}>
          Chat
        </div>
        <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Enable Custom API + Chat' : '开启自定义 API + Chat'}
            </div>
            <ToggleSwitch
              checked={chatTabEnabled}
              label={en ? 'Enable Custom API + Chat' : '开启自定义 API + Chat'}
              onChange={(next) => {
                onToggleChatTab(next);
                onToast(next ? (en ? 'Chat tab enabled' : '已开启 Chat') : (en ? 'Chat tab hidden' : '已隐藏 Chat'));
              }}
            />
          </div>

          <button
            type="button"
            onClick={() => onNavigate({ tab: 'settings', view: 'providers' })}
            className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
          >
            <Globe className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
            <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'API & Models' : 'API 与模型'}
            </div>
            <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
              {enabledProvCount} / {totalModelCount}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>

          <button
            type="button"
            onClick={() => setPresetsSheetOpen(true)}
            className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
          >
            <ScrollText className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Presets' : '预设'}
            </div>
            <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
              {presets.length}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>

          <button
            type="button"
            onClick={() => setMcpSheetOpen(true)}
            className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
          >
            <Globe className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'MCP servers' : 'MCP 服务器'}
            </div>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>
        </div>

        {/* Agents */}
        <div className="text-[12px] font-semibold mt-4 mb-1.5 px-1" style={{ color: 'var(--fg-2)' }}>
          Agents
        </div>
        <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
          {CLI_AGENTS.map((a) => {
            const enabled = (prefs.enabledAgents || DEFAULT_ENABLED_AGENTS).includes(a.id);
            return (
              <div key={a.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[14px] truncate" style={{ color: 'var(--fg)' }}>
                    {a.name}
                  </div>
                  <div className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--fg-3)' }}>
                    {a.id}
                  </div>
                </div>
                <ToggleSwitch
                  checked={enabled}
                  label={a.name}
                  onChange={(next) => {
                    const cur = prefs.enabledAgents || DEFAULT_ENABLED_AGENTS;
                    const set = next ? [...new Set([...cur, a.id])] : cur.filter((x) => x !== a.id);
                    if (!set.length) {
                      onToast(en ? 'Keep at least one agent' : '至少保留一个 Agent');
                      return;
                    }
                    onUpdatePrefs({ enabledAgents: set });
                  }}
                />
              </div>
            );
          })}
        </div>

        {/* Termius-style Vault */}
        <div className="text-[12px] font-semibold mt-4 mb-1.5 px-1" style={{ color: 'var(--fg-2)' }}>
          Vault
        </div>
        <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
          {[
            { kind: 'hosts' as VaultKind, icon: Cpu, title: 'Hosts', cnt: devices.length },
            { kind: 'keychain' as VaultKind, icon: KeyRound, title: 'Keychain', cnt: keychain.length },
            { kind: 'pf' as VaultKind, icon: ArrowLeftRight, title: 'Port Forwarding', cnt: pfRules.length },
            { kind: 'snippets' as VaultKind, icon: Terminal, title: 'Snippets', cnt: snippets.length },
            { kind: 'known' as VaultKind, icon: Shield, title: 'Known Hosts', cnt: knownHosts.length },
            { kind: 'logs' as VaultKind, icon: Activity, title: en ? 'Connection Logs' : '连接日志', cnt: connLogs.length },
          ].map(({ kind, icon: Icon, title, cnt }) => (
            <button
              key={kind}
              type="button"
              onClick={() => onNavigate({ tab: 'settings', view: 'vault', kind })}
              className="w-full min-h-[50px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
            >
              <Icon className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
              <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
                {title}
              </div>
              <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
                {cnt}
              </span>
              <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
            </button>
          ))}
        </div>

        {/* Channels (Unified entry for Tunnel, LAN, Relay & Endpoints) */}
        <div className="text-[12px] font-semibold mt-4 mb-1.5 px-1" style={{ color: 'var(--fg-2)' }}>
          {en ? 'Network' : '通道'}
        </div>
        <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
          <div className="min-h-[52px] px-4 py-2.5 flex items-center gap-3">
            <Globe className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            <div className="flex-1 min-w-0">
              <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>Tailscale</div>
              <div className="text-[11.5px]" style={{ color: tsInfo?.installed && tsInfo.connected ? 'var(--ok)' : 'var(--fg-3)' }}>
                {!tsInfo
                  ? (en ? 'Checking…' : '检测中…')
                  : !tsInfo.installed
                    ? (en ? 'Not installed' : '未检测到')
                    : tsInfo.connected
                      ? (en ? `Connected · ${tsInfo.peers} peers` : `已连接 · ${tsInfo.peers} 台设备`)
                      : (en ? 'Installed, not connected' : '已安装，未连接')}
              </div>
            </div>
            {tsInfo && !tsInfo.installed ? (
              <button
                type="button"
                onClick={() => openExternal('https://tailscale.com/download')}
                className="min-h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold shrink-0 cursor-pointer"
                style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
              >
                {en ? 'Download' : '下载'}
              </button>
            ) : (
              <span className="text-[11px] shrink-0" style={{ color: 'var(--fg-3)' }}>
                {tsInfo?.installed ? (tsInfo.cli ? 'CLI' : 'app') : ''}
              </span>
            )}
          </div>
          {!getHubBase() && <HubAddressRow en={en} onToast={onToast} />}
          <HubPortRow en={en} onToast={onToast} />
          {getHubBase() && (
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.removeItem('sinan:hub');
                } catch {
                  // ignore
                }
                window.location.reload();
              }}
              className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
            >
              <Globe className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
              <div className="flex-1 min-w-0">
                <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
                  {en ? 'Client hub address' : '客户端连接地址'}
                </div>
                <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                  {getHubBase()}
                </div>
              </div>
              <span className="text-[12px]" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Change' : '更换'}
              </span>
              <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
            </button>
          )}

          <button
            type="button"
            onClick={() => onNavigate({ tab: 'settings', view: 'channels' })}
            className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
          >
            <Network className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Channel Management' : '通道管理'}
            </div>
            <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
              {enabledNetCount}/{networkChannels.length} · {meshNetOn ? (en ? 'mesh on' : '组网在线') : (en ? 'direct only' : '仅直连')}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>
        </div>

        {/* Appearance */}
        <div className="text-[12px] font-semibold mt-4 mb-1.5 px-1" style={{ color: 'var(--fg-2)' }}>
          {en ? 'Appearance' : '外观'}
        </div>
        <div className="rounded-2xl border overflow-hidden" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
          <button
            type="button"
            onClick={() => setPrefsSheetOpen(true)}
            className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
          >
            <Sliders className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Theme · Font · Density' : '主题 · 字号 · 密度'}
            </div>
            <span className="text-[12px]" style={{ color: 'var(--fg-3)' }}>
              {themeText} / {fontText} / {densityText}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>
        </div>

        {/* System */}
        <div className="text-[12px] font-semibold mt-4 mb-1.5 px-1" style={{ color: 'var(--fg-2)' }}>
          {en ? 'System' : '系统'}
        </div>
        <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
          <div className="min-h-[52px] px-4 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Bell className="w-[18px] h-[18px] shrink-0" style={{ color: 'var(--fg-2)' }} />
              <div className="min-w-0">
                <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
                  {en ? 'Notifications' : '通知'}
                </div>
                <div className="text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                  {typeof Notification !== 'undefined' && Notification.permission === 'granted'
                    ? (en ? 'Allowed' : '已授权')
                    : typeof Notification !== 'undefined' && Notification.permission === 'denied'
                      ? (en ? 'Blocked by system' : '被系统拒绝')
                      : (en ? 'Ask on enable' : '开启时请求授权')}
                </div>
              </div>
            </div>
            <ToggleSwitch
              checked={prefs.notifyHidden !== false}
              label={en ? 'Notifications' : '通知'}
              onChange={(next) => {
                if (next && typeof Notification !== 'undefined' && Notification.permission === 'denied') {
                  onToast(en ? 'Notifications are blocked in system settings' : '通知被系统设置拒绝了', 'err');
                  return;
                }
                if (next && typeof Notification !== 'undefined' && Notification.permission === 'default') {
                  void Notification.requestPermission().then((permission) => {
                    if (permission !== 'granted') {
                      onToast(en ? 'Notifications blocked in the browser' : '浏览器里通知被拒绝', 'warn');
                      onUpdatePrefs({ notifyHidden: false });
                      return;
                    }
                    onUpdatePrefs({ notifyHidden: true });
                  });
                  return;
                }
                onUpdatePrefs({ notifyHidden: next });
              }}
            />
          </div>
          <div className="min-h-[52px] px-4 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Languages className="w-[18px] h-[18px] shrink-0" style={{ color: 'var(--fg-2)' }} />
              <span className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
                {en ? 'Language' : '系统语言'}
              </span>
            </div>
            <div className="flex items-center gap-1 p-0.5 rounded-xl border" style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}>
              {(
                [
                  ['zh', '中文'],
                  ['en', 'English'],
                ] as const
              ).map(([code, label]) => {
                const active = lang === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      if (lang !== code) {
                        onUpdatePrefs({ lang: code });
                        onToast(code === 'en' ? 'Switched to English' : '已切换为中文');
                      }
                    }}
                    className="min-h-[30px] px-2.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors"
                    style={{
                      background: active ? 'var(--raised)' : 'transparent',
                      color: active ? 'var(--accent)' : 'var(--fg-2)',
                      boxShadow: active ? 'var(--shadow-1)' : 'none',
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setBackupOpen(true);
              setBackupErr('');
            }}
            className="w-full min-h-[50px] px-4 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
          >
            <span className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Backup & Restore' : '备份与恢复'}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>

          <button
            type="button"
            onClick={() => onNavigate({ tab: 'settings', view: 'audit' })}
            className="w-full min-h-[50px] px-4 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
          >
            <span className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Audit' : '审计'}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>

          <button
            type="button"
            onClick={() => setActiveSessSheetOpen(true)}
            className="w-full min-h-[50px] px-4 py-2.5 flex items-center gap-2 text-left cursor-pointer"
          >
            <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Active Sessions' : '运行中会话'}
            </span>
            <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
              {activeRunCount}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>

          <div className="min-h-[50px] px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-[14.5px] shrink-0" style={{ color: 'var(--fg)' }}>
              {en ? 'Running as' : '运行方式'}
            </span>
            <span className="font-mono-tabular text-[12px] truncate" style={{ color: 'var(--fg-3)' }}>
              {getHubBase() ? (en ? `client · ${getHubBase()}` : `客户端 · ${getHubBase()}`) : en ? 'hub on this machine' : '本机 hub'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setJoinSheetOpen(true);
              setJoinErr('');
              void loadJoinStatus();
            }}
            className="w-full min-h-[50px] px-4 py-2.5 flex items-center gap-2 text-left cursor-pointer"
          >
            <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Join another hub (reverse)' : '本机接入另一台（反向）'}
            </span>
            <span className="font-mono-tabular text-[12px] truncate" style={{ color: joinStatus.joined ? 'var(--ok)' : 'var(--fg-3)' }}>
              {joinStatus.joined ? (en ? 'Joined' : '已接入') : ''}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>

          <div className="min-h-[50px] px-4 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
                {en ? 'Check for updates' : '检查更新'}
              </div>
              <div className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--fg-3)' }}>
                {updateInfo
                  ? updateInfo.error
                    ? updateInfo.error
                    : updateInfo.latest
                      ? isNewerVersion(updateInfo.latest, updateInfo.current)
                        ? (en ? `New: v${updateInfo.latest}` : `有新版：v${updateInfo.latest}`)
                        : (en ? 'Up to date' : '已是最新')
                      : (en ? 'No release published yet' : '还没有发布版本')
                  : (en ? 'Not checked' : '未检查')}
              </div>
            </div>
            {updateInfo?.latest && isNewerVersion(updateInfo.latest, updateInfo.current) ? (
              <button
                type="button"
                onClick={() => openExternal(updateInfo.url || 'https://github.com/Zliqingyu/sinan/releases')}
                className="min-h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold shrink-0 cursor-pointer"
                style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
              >
                {en ? 'Download' : '下载'}
              </button>
            ) : (
              <button
                type="button"
                disabled={updateBusy}
                onClick={() => void checkUpdate()}
                className="min-h-[30px] px-2.5 rounded-lg text-[11.5px] shrink-0 cursor-pointer disabled:opacity-50"
                style={{ background: 'var(--input)', color: 'var(--accent)' }}
              >
                {updateBusy ? (en ? 'Checking…' : '检查中…') : (en ? 'Check' : '检查')}
              </button>
            )}
          </div>
          <div className="min-h-[50px] px-4 py-2.5 flex items-center justify-between">
            <span className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Version' : '版本'}
            </span>
            <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
              v{appVersion}
            </span>
          </div>

        </div>
        </div>
      </div>

      {/* Backup & restore */}
      <BottomSheet
        open={backupOpen}
        title={en ? 'Backup & Restore' : '备份与恢复'}
        lang={lang}
        onClose={() => setBackupOpen(false)}
      >
        <div className="space-y-3 pb-2">
          <input
            ref={backupInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importBackupFile(file);
            }}
          />
          <button
            type="button"
            disabled={backupBusy}
            onClick={() => void exportBackupFile(false)}
            className="w-full min-h-[42px] rounded-xl border font-medium text-[13px] cursor-pointer disabled:opacity-40"
            style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
          >
            {en ? 'Export (without secrets)' : '导出（不含密钥）'}
          </button>
          <button
            type="button"
            disabled={backupBusy}
            onClick={() => setConfirmSecretsOpen(true)}
            className="w-full min-h-[42px] rounded-xl border font-medium text-[13px] cursor-pointer disabled:opacity-40"
            style={{ borderColor: 'var(--warn)', color: 'var(--warn)' }}
          >
            {en ? 'Export (with keys and passwords)' : '导出（含私钥和密码）'}
          </button>
          <button
            type="button"
            disabled={backupBusy}
            onClick={() => backupInputRef.current?.click()}
            className="w-full min-h-[42px] rounded-xl font-semibold text-[13px] cursor-pointer disabled:opacity-40"
            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
          >
            {backupBusy ? (en ? 'Working…' : '处理中…') : (en ? 'Import backup file' : '导入备份文件')}
          </button>
          {backupErr && (
            <div className="text-[12px]" style={{ color: 'var(--err)' }}>
              {backupErr}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* Join another Sinan as agent */}
      <BottomSheet
        open={joinSheetOpen}
        title={en ? 'Join another hub (reverse)' : '本机接入另一台（反向）'}
        lang={lang}
        onClose={() => setJoinSheetOpen(false)}
      >
        <div className="space-y-3 pb-2">
          {joinStatus.joined && (
            <div className="rounded-xl px-3 py-2 text-[12px] font-mono-tabular break-all" style={{ background: 'var(--ok-weak)', color: 'var(--ok)' }}>
              {en ? 'Joined: ' : '已接入：'}{joinStatus.hub}
            </div>
          )}
          <input
            value={joinHubDraft}
            onChange={(e) => setJoinHubDraft(e.target.value)}
            placeholder="http://192.168.1.10:8420"
            className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13px] outline-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <input
            value={joinCodeDraft}
            onChange={(e) => setJoinCodeDraft(e.target.value)}
            placeholder="SN-XXXX-XXXX"
            className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13px] outline-none uppercase"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          {joinErr && (
            <div className="text-[12px]" style={{ color: 'var(--err)' }}>
              {joinErr}
            </div>
          )}
          <button
            type="button"
            disabled={joinBusy || !joinHubDraft.trim() || !joinCodeDraft.trim()}
            onClick={() => void joinOtherHub()}
            className="w-full min-h-[44px] rounded-xl font-semibold text-[13.5px] cursor-pointer disabled:opacity-40"
            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
          >
            {joinBusy ? (en ? 'Joining…' : '接入中…') : (en ? 'Join' : '接入')}
          </button>
        </div>
      </BottomSheet>

      {/* Presets Sheet */}
      <BottomSheet
        open={presetsSheetOpen}
        title={en ? 'Presets' : '预设管理'}
        lang={lang}
        onClose={() => setPresetsSheetOpen(false)}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              setEditingPresetId(null);
              setPresetNameDraft('');
              setPresetPromptDraft('');
              setPresetEditOpen(true);
            }}
            className="px-2.5 py-1 text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{en ? 'New Preset' : '新增预设'}</span>
          </button>
        }
      >
        <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
          {presets.map((pr) => (
            <div key={pr.id} className="py-2.5 flex items-start gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingPresetId(pr.id);
                  setPresetNameDraft(lz(lang, pr.name));
                  setPresetPromptDraft(lz(lang, pr.prompt));
                  setPresetEditOpen(true);
                }}
                className="flex-1 min-w-0 text-left cursor-pointer"
              >
                <div className="text-[14px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {lz(lang, pr.name)}
                </div>
                <div className="text-[12px] mt-0.5 line-clamp-2" style={{ color: 'var(--fg-2)' }}>
                  {lz(lang, pr.prompt)}
                </div>
              </button>
              {presets.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDeletePreset(pr.id)}
                  aria-label={en ? `Delete ${pr.name}` : `删除 ${pr.name}`}
                  className="w-8 h-8 inline-flex items-center justify-center rounded-lg shrink-0 cursor-pointer"
                  style={{ color: 'var(--fg-3)' }}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      </BottomSheet>

      <McpServersSheet
        lang={lang}
        open={mcpSheetOpen}
        onClose={() => setMcpSheetOpen(false)}
        onToast={onToast}
      />

      <ConfirmDialog
        open={presetEditOpen}
        title={editingPresetId ? (en ? 'Edit Preset' : '编辑预设') : (en ? 'New Preset' : '新增预设')}
        confirmLabel={en ? 'Save' : '保存'}
        lang={lang}
        onCancel={() => setPresetEditOpen(false)}
        onConfirm={() => {
          const name = presetNameDraft.trim();
          const prompt = presetPromptDraft.trim();
          if (!name || !prompt) {
            onToast(en ? 'Name and prompt are required' : '请填写名称和提示词', 'warn');
            return;
          }
          if (editingPresetId) {
            onUpdatePreset(editingPresetId, { name, prompt });
            onToast(en ? 'Preset updated' : '已更新预设');
          } else {
            onAddPreset(name, prompt);
            onToast(en ? 'Preset added' : '已添加预设');
          }
          setPresetEditOpen(false);
        }}
      >
        <div className="space-y-2.5">
          <input
            value={presetNameDraft}
            onChange={(e) => setPresetNameDraft(e.target.value)}
            placeholder={en ? 'Preset name' : '预设名称'}
            className="w-full min-h-[40px] px-3 rounded-xl border text-[13.5px] outline-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <textarea
            rows={3}
            value={presetPromptDraft}
            onChange={(e) => setPresetPromptDraft(e.target.value)}
            placeholder={en ? 'System prompt' : '系统提示词'}
            className="w-full p-2.5 rounded-xl border text-[13px] outline-none resize-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmSecretsOpen}
        title={en ? 'Export with keys?' : '导出含密钥？'}
        confirmLabel={en ? 'Export' : '导出'}
        lang={lang}
        onCancel={() => setConfirmSecretsOpen(false)}
        onConfirm={() => {
          setConfirmSecretsOpen(false);
          void exportBackupFile(true);
        }}
      >
        <p className="text-[13px] leading-relaxed" style={{ color: 'var(--fg-2)' }}>
          {en
            ? 'The file will contain private keys and API keys. Store it somewhere safe.'
            : '文件会包含私钥和 API Key，请妥善保管。'}
        </p>
      </ConfirmDialog>

      {/* Appearance Sheet */}
      <BottomSheet open={prefsSheetOpen} title={en ? 'Appearance' : '外观'} lang={lang} onClose={() => setPrefsSheetOpen(false)}>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Theme' : '主题'}
            </span>
            <div className="flex gap-1.5">
              {(
                [
                  ['system', en ? 'System' : '跟随'],
                  ['dark', en ? 'Dark' : '深色'],
                  ['light', en ? 'Light' : '浅色'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => onUpdatePrefs({ theme: k })}
                  className="min-h-[34px] px-3 rounded-full border text-[12.5px] font-medium cursor-pointer"
                  style={{
                    borderColor: prefs.theme === k ? 'var(--accent)' : 'var(--divider)',
                    background: prefs.theme === k ? 'var(--accent-weak)' : 'var(--input)',
                    color: prefs.theme === k ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Font Size' : '字号'}
            </span>
            <div className="flex gap-1.5">
              {(
                [
                  ['s', en ? 'S' : '小'],
                  ['m', en ? 'M' : '中'],
                  ['l', en ? 'L' : '大'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => onUpdatePrefs({ font: k })}
                  className="min-h-[34px] px-3 rounded-full border text-[12.5px] font-medium cursor-pointer"
                  style={{
                    borderColor: prefs.font === k ? 'var(--accent)' : 'var(--divider)',
                    background: prefs.font === k ? 'var(--accent-weak)' : 'var(--input)',
                    color: prefs.font === k ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Density' : '密度'}
            </span>
            <div className="flex gap-1.5">
              {(
                [
                  ['cozy', en ? 'Cozy' : '舒适'],
                  ['compact', en ? 'Compact' : '紧凑'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => onUpdatePrefs({ density: k })}
                  className="min-h-[34px] px-3 rounded-full border text-[12.5px] font-medium cursor-pointer"
                  style={{
                    borderColor: prefs.density === k ? 'var(--accent)' : 'var(--divider)',
                    background: prefs.density === k ? 'var(--accent-weak)' : 'var(--input)',
                    color: prefs.density === k ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--divider)' }}>
            <span className="text-[14px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Remember filters' : '记住筛选'}
            </span>
            <ToggleSwitch
              checked={prefs.memFilters}
              label={en ? 'Remember filters' : '记住筛选'}
              onChange={(next) => onUpdatePrefs({ memFilters: next })}
            />
          </div>
        </div>
      </BottomSheet>

      {/* Active Sessions Sheet */}
      <BottomSheet open={activeSessSheetOpen} title={en ? 'Active Sessions' : '运行中会话'} lang={lang} onClose={() => setActiveSessSheetOpen(false)}>
        <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
          {sessions.filter((s) => s.status === 'running' || s.status === 'waiting').length ? (
            sessions
              .filter((s) => s.status === 'running' || s.status === 'waiting')
              .map((s) => {
                const devName = devices.find((d) => d.id === s.device)?.name || s.device;
                return (
                  <div key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSessSheetOpen(false);
                        onNavigate({ tab: 'sinan', view: 'chat', id: s.id });
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                        {lz(lang, s.name)}
                      </div>
                      <div className="font-mono-tabular text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                        {devName} · {s.status === 'waiting' ? (en ? 'Waiting' : '等待确认') : (en ? 'Running' : '运行中')}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onStopSession(s.id)}
                      className="min-h-[36px] px-3 rounded-xl border text-[12.5px] font-medium shrink-0 cursor-pointer"
                      style={{ borderColor: 'var(--err)', color: 'var(--err)' }}
                    >
                      {en ? 'Stop' : '停止'}
                    </button>
                  </div>
                );
              })
          ) : (
            <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
              {en ? 'No active sessions' : '无运行中会话'}
            </div>
          )}
        </div>
      </BottomSheet>

    </div>
  );
};
