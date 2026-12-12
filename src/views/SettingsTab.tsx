import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Globe,
  KeyRound,
  Languages,
  Library,
  Lock,
  Network,
  Plus,
  RefreshCw,
  Shield,
  Sliders,
  ScrollText,
  Terminal,
  Link2,
  Trash2,
} from 'lucide-react';
import { BottomSheet, ConfirmDialog } from '../components/ModalSheets';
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
import { useIsMobileClient } from '../utils/platform';
import { ChannelsView } from './settings/ChannelsView';
import { DesktopAgentLinkView } from './settings/DesktopAgentLinkView';
import { HubsView } from './settings/HubsView';
import { McpServersView } from './McpServersView';
import { SkillsView } from './SkillsView';
import { PROTOCOLS } from './settings/hostTypes';
import type { ManualHostInput, NetworkDiscovery } from './settings/hostTypes';
import { VaultView } from './settings/VaultView';
import { apiFetch, getHubBase, openExternal } from '../utils/apiClient';
import { matchesKind } from '../utils/channels';
import { CLI_AGENTS, DEFAULT_ENABLED_AGENTS, getEnabledAgentsForDevice } from '../data/cliAgents';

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

export type { ManualHostInput } from './settings/hostTypes';
export { PROTOCOLS } from './settings/hostTypes';


interface SettingsTabProps {
  appVersion?: string;
  lang: Lang;
  route: Extract<RouteState, { tab: 'settings' }>;
  devices: Device[];
  sessions: SinanSession[];
  localAgents?: Array<{ id: string; name: string; path: string }>;
  onRefreshLocalAgents?: () => Promise<void> | void;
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




/** 手机连接地址：Tailscale 优先（外出可用），局域网作同 Wi-Fi 备选。 */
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
          {en ? 'Restarts the local hub' : '修改后自动重启'}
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

type HubAddressEntry = { url: string; kind: 'lan' | 'tailscale' | 'public' };

const HubAddressRow: React.FC<{ en: boolean; onToast: (m: string) => void }> = ({ en, onToast }) => {
  const [entries, setEntries] = React.useState<HubAddressEntry[]>([]);
  React.useEffect(() => {
    let active = true;
    void apiFetch<{ urls?: string[]; entries?: HubAddressEntry[] }>('/api/system/addresses')
      .then((r) => {
        if (!active) return;
        const list =
          r.entries ||
          (r.urls || []).map((url) => ({
            url,
            kind: (url.includes('://100.') ? 'tailscale' : 'lan') as HubAddressEntry['kind'],
          }));
        setEntries(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (!entries.length) return null;
  return (
    <div className="px-4 py-2.5">
      <div className="flex items-center gap-3 mb-1.5">
        <Globe className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
        <span className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
          {en ? 'Phone address' : '手机连接地址'}
        </span>
      </div>
      <div className="space-y-1">
        {entries.map((e) => (
          <button
            key={e.url}
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(e.url);
              onToast(en ? 'Address copied' : '地址已复制');
            }}
            className="w-full min-h-[36px] px-2 rounded-lg border flex items-center gap-2 text-left cursor-pointer"
            style={{ borderColor: 'var(--divider)', background: 'var(--input)' }}
          >
            <span
              className="text-[10.5px] px-1.5 py-0.5 rounded shrink-0"
              style={{
                background: e.kind === 'tailscale' ? 'var(--accent-weak)' : 'var(--raised)',
                color: e.kind === 'tailscale' ? 'var(--accent)' : 'var(--fg-3)',
              }}
            >
              {e.kind === 'tailscale' ? 'Tailscale' : e.kind === 'public' ? (en ? 'Public' : '公网') : en ? 'LAN' : '局域网'}
            </span>
            <span className="flex-1 min-w-0 truncate font-mono-tabular text-[11px]" style={{ color: 'var(--fg-2)' }}>
              {e.url}
            </span>
            <span className="text-[11px] shrink-0" style={{ color: 'var(--fg-3)' }}>
              {en ? 'Copy' : '复制'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};

type AccessCodeItem = {
  id: string;
  name: string;
  code: string;
  createdAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  rotatedAt?: string | null;
};

/** 每台客户端设备一个接入码；用于局域网/公网登录，Tailscale 内仍可自动登录。 */
const AccessCodesRow: React.FC<{
  en: boolean;
  onToast: (m: string, k?: 'ok' | 'err' | 'warn') => void;
}> = ({ en, onToast }) => {
  const [codes, setCodes] = useState<AccessCodeItem[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = React.useCallback(async () => {
    try {
      const res = await apiFetch<{ codes: AccessCodeItem[] }>('/api/access-codes');
      setCodes(res.codes || []);
    } catch {
      // 未登录或旧 hub 没有这个接口时保持空列表
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ code: AccessCodeItem }>('/api/access-codes', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim() }),
      });
      setName('');
      await load();
      onToast(en ? `Access code created for ${res.code.name}` : `已生成「${res.code.name}」的接入码`, 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const rotate = async (item: AccessCodeItem) => {
    if (!window.confirm(en ? `Generate a new code for ${item.name}? The old code stops working.` : `为「${item.name}」生成新接入码？旧码会立即失效。`)) return;
    try {
      await apiFetch(`/api/access-codes/${item.id}/rotate`, { method: 'POST' });
      await load();
      onToast(en ? 'New access code generated' : '已生成新接入码', 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'failed', 'err');
    }
  };

  const remove = async (item: AccessCodeItem) => {
    if (!window.confirm(en ? `Revoke ${item.name}? That device will be logged out.` : `吊销「${item.name}」？那台设备会立即掉线。`)) return;
    try {
      await apiFetch(`/api/access-codes/${item.id}`, { method: 'DELETE' });
      await load();
      onToast(en ? 'Access code revoked' : '接入码已吊销', 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'failed', 'err');
    }
  };

  const copy = (item: AccessCodeItem) => {
    if (!navigator.clipboard) {
      onToast(en ? 'Clipboard unavailable' : '剪贴板不可用', 'err');
      return;
    }
    void navigator.clipboard.writeText(item.code).then(
      () => onToast(en ? 'Access code copied' : '接入码已复制', 'ok'),
      () => onToast(en ? 'Copy failed' : '复制失败', 'err'),
    );
  };

  return (
    <div className="px-4 py-2.5 border-t" style={{ borderColor: 'var(--divider)' }}>
      <div className="flex items-center gap-3 mb-1.5">
        <KeyRound className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
        <div className="flex-1 min-w-0">
          <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
            {en ? 'Device access codes' : '设备接入码'}
          </div>
          <div className="text-[10.5px]" style={{ color: 'var(--fg-3)' }}>
            {en
              ? 'One code per phone or computer; enters on the login screen. Revoke any time.'
              : '每台手机/电脑一个码，在登录页输入；可单独轮换或吊销。'}
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        {codes.map((item) => (
          <div
            key={item.id}
            className="rounded-lg border px-2.5 py-2"
            style={{ borderColor: 'var(--divider)', background: 'var(--input)' }}
          >
            <div className="flex items-center gap-2">
              <span className="flex-1 min-w-0 truncate text-[12px] font-semibold" style={{ color: 'var(--fg)' }}>
                {item.name}
              </span>
              <span className="text-[10px] shrink-0" style={{ color: 'var(--fg-3)' }}>
                {item.lastUsedAt
                  ? `${en ? 'Used ' : '最近 '}${new Date(item.lastUsedAt).toLocaleString()}`
                  : en
                    ? 'Never used'
                    : '未使用'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 mt-1">
              <code
                className="flex-1 min-w-0 truncate font-mono-tabular text-[10.5px]"
                style={{ color: 'var(--fg-2)' }}
                title={item.code}
              >
                {item.code}
              </code>
              <button
                type="button"
                title={en ? 'Copy' : '复制'}
                onClick={() => copy(item)}
                className="w-7 h-7 grid place-items-center rounded-md cursor-pointer"
                style={{ background: 'var(--raised)', color: 'var(--fg-2)' }}
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={en ? 'Rotate' : '轮换'}
                onClick={() => void rotate(item)}
                className="w-7 h-7 grid place-items-center rounded-md cursor-pointer"
                style={{ background: 'var(--raised)', color: 'var(--fg-2)' }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={en ? 'Revoke' : '吊销'}
                onClick={() => void remove(item)}
                className="w-7 h-7 grid place-items-center rounded-md cursor-pointer"
                style={{ background: 'var(--raised)', color: 'var(--danger, #e5484d)' }}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
        {!codes.length && (
          <div className="text-[11px] py-1" style={{ color: 'var(--fg-3)' }}>
            {en ? 'No access codes yet.' : '还没有接入码。'}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 mt-2">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void create();
          }}
          placeholder={en ? 'Device name, e.g. My phone' : '设备名称，例如 我的手机'}
          maxLength={60}
          className="flex-1 min-w-0 min-h-[32px] px-2 rounded-lg border text-[11.5px] outline-none"
          style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void create()}
          className="min-h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold shrink-0 cursor-pointer disabled:opacity-40"
          style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
        >
          {busy ? '…' : en ? 'Create' : '生成'}
        </button>
      </div>
    </div>
  );
};

export const SettingsTab: React.FC<SettingsTabProps> = ({
  appVersion = '0.0.0',
  lang,
  route,
  devices,
  sessions,
  localAgents = [],
  onRefreshLocalAgents,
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

const [tsInfo, setTsInfo] = useState<{ installed: boolean; connected: boolean; cli: boolean; peers: number } | null>(null);
const [updateInfo, setUpdateInfo] = useState<{ current: string; latest: string | null; url?: string; error?: string } | null>(null);
const [updateBusy, setUpdateBusy] = useState(false);
const [backupOpen, setBackupOpen] = useState(false);
const [confirmSecretsOpen, setConfirmSecretsOpen] = useState(false);
const [backupBusy, setBackupBusy] = useState(false);
const [backupErr, setBackupErr] = useState('');
const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [prefsSheetOpen, setPrefsSheetOpen] = useState(false);
  const isMobile = useIsMobileClient();
  const [showAllAgents, setShowAllAgents] = useState(false);
  const [selectedAgentDevId, setSelectedAgentDevId] = useState<string>('__default__');
  const [localAgentsRefreshing, setLocalAgentsRefreshing] = useState(false);
  const [presetsSheetOpen, setPresetsSheetOpen] = useState(false);
  const [presetEditOpen, setPresetEditOpen] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetPromptDraft, setPresetPromptDraft] = useState('');
  // 被控端（B）配对串与 hub 邀请串：签名/验签都在本地 hub API，前端只展示与核对指纹。
  const [pairCreateOpen, setPairCreateOpen] = useState(false);
  const [pairCreated, setPairCreated] = useState<{
    pairing: string;
    fingerprint: string;
    shortCode: string;
    expiresAt: number;
  } | null>(null);
  const [pairErr, setPairErr] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteRaw, setInviteRaw] = useState('');
  const [inviteFingerprint, setInviteFingerprint] = useState('');
  const [inviteVerified, setInviteVerified] = useState<{ hub: string; fingerprint: string } | null>(null);
  const [pairSaving, setPairSaving] = useState(false);
  // 被控端配对口令：只显示是否已设置，不显示盐或哈希。
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordDraft, setPasswordDraft] = useState('');
  const [passwordConfigured, setPasswordConfigured] = useState(false);
  const [passwordErr, setPasswordErr] = useState('');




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

  useEffect(() => {
    void apiFetch<{ installed: boolean; connected: boolean; cli: boolean; peers: number }>('/api/system/tailscale')
      .then(setTsInfo)
      .catch(() => setTsInfo({ installed: false, connected: false, cli: false, peers: 0 }));
  }, []);

  useEffect(() => {
    if (getHubBase()) return;
    void apiFetch<{ configured: boolean }>('/api/pairing/password')
      .then((s) => setPasswordConfigured(Boolean(s.configured)))
      .catch(() => setPasswordConfigured(false));
  }, []);

  const savePairingPassword = async (clear: boolean) => {
    setPairSaving(true);
    setPasswordErr('');
    try {
      const saved = await apiFetch<{ configured: boolean }>('/api/pairing/password', {
        method: 'POST',
        body: JSON.stringify({ password: clear ? '' : passwordDraft }),
      });
      setPasswordConfigured(Boolean(saved.configured));
      setPasswordDraft('');
      setPasswordOpen(false);
      onToast(
        clear
          ? en ? 'Pairing password cleared' : '配对口令已清除'
          : en ? 'Pairing password saved' : '配对口令已保存',
      );
    } catch (err) {
      setPasswordErr(err instanceof Error ? err.message : (en ? 'Could not save pairing password' : '保存配对口令失败'));
    } finally {
      setPairSaving(false);
    }
  };

  const createControlledPairing = async () => {
    setPairSaving(true);
    setPairErr('');
    setPairCreated(null);
    try {
      const created = await apiFetch<{
        pairing: string;
        fingerprint: string;
        shortCode: string;
        expiresAt: number;
      }>('/api/pairing/v2/create', { method: 'POST', body: JSON.stringify({}) });
      setPairCreated(created);
    } catch (err) {
      setPairErr(err instanceof Error ? err.message : (en ? 'Could not create pairing string' : '生成配对串失败'));
    } finally {
      setPairSaving(false);
    }
  };

  const saveHubInvite = async () => {
    setPairSaving(true);
    setPairErr('');
    setInviteVerified(null);
    try {
      const saved = await apiFetch<{ hub: string; hubFingerprint: string }>('/api/pairing/v2/invite', {
        method: 'POST',
        body: JSON.stringify({ invite: inviteRaw.trim(), fingerprint: inviteFingerprint.trim() }),
      });
      setInviteVerified({ hub: saved.hub, fingerprint: saved.hubFingerprint });
      onToast(en ? 'Hub invite saved' : 'Hub 邀请串已保存');
    } catch (err) {
      setPairErr(err instanceof Error ? err.message : (en ? 'Could not save invite' : '保存邀请串失败'));
    } finally {
      setPairSaving(false);
    }
  };

  /* ---------------- 1.1 MCP Servers ---------------- */
  if (route.view === 'mcp') {
    return <McpServersView lang={lang} onBack={onBack} onToast={onToast} />;
  }

  /* ---------------- 1.2 Skills ---------------- */
  if (route.view === 'skills') {
    return <SkillsView lang={lang} onBack={onBack} onToast={onToast} />;
  }

  /* ---------------- 1.3 Manage Agents (Global Default & Per-Device) ---------------- */
  if (route.view === 'agents') {
    const activeDevValid =
      selectedAgentDevId === '__default__' || devices.some((d) => d.id === selectedAgentDevId);
    const curTargetId = activeDevValid ? selectedAgentDevId : '__default__';
    const hasOverride =
      curTargetId !== '__default__' && Boolean(prefs.enabledAgentsByDevice?.[curTargetId]);
    const enabledList =
      curTargetId === '__default__'
        ? prefs.enabledAgents || DEFAULT_ENABLED_AGENTS
        : getEnabledAgentsForDevice(prefs, curTargetId);
    const enabledSet = new Set(enabledList);
    const defaultSet = new Set(DEFAULT_ENABLED_AGENTS);
    const primaryAgents = CLI_AGENTS.filter((a) => defaultSet.has(a.id) || enabledSet.has(a.id));
    const extraCount = CLI_AGENTS.length - primaryAgents.length;
    const visibleAgents = showAllAgents ? CLI_AGENTS : primaryAgents;

    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader
          title={en ? 'Manage Agents' : '管理智能体'}
          lang={lang}
          onBack={onBack}
        />
        <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
          <div className="max-w-3xl mx-auto w-full space-y-3">
            <div className="flex items-center gap-2">
              <select
                aria-label={en ? 'Target device' : '选择设备'}
                value={curTargetId}
                onChange={(e) => setSelectedAgentDevId(e.target.value)}
                className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl border text-[13.5px]"
                style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              >
                <option value="__default__">{en ? 'Default (all devices)' : '默认（所有设备）'}</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              {hasOverride && (
                <button
                  type="button"
                  onClick={() => {
                    const nextMap = { ...(prefs.enabledAgentsByDevice || {}) };
                    delete nextMap[curTargetId];
                    onUpdatePrefs({ enabledAgentsByDevice: nextMap });
                    onToast(en ? 'Reset to default' : '已恢复使用默认配置');
                  }}
                  className="min-h-[42px] px-3 rounded-xl border text-[12.5px] font-medium shrink-0 cursor-pointer"
                  style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--accent)' }}
                >
                  {en ? 'Reset' : '恢复默认'}
                </button>
              )}
            </div>

            <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
              {visibleAgents.map((a) => {
                const enabled = enabledSet.has(a.id);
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
                        const set = next
                          ? [...new Set([...enabledList, a.id])]
                          : enabledList.filter((x) => x !== a.id);
                        if (!set.length) {
                          onToast(en ? 'Keep at least one agent' : '至少保留一个智能体');
                          return;
                        }
                        if (curTargetId === '__default__') {
                          onUpdatePrefs({ enabledAgents: set });
                        } else {
                          onUpdatePrefs({
                            enabledAgentsByDevice: {
                              ...(prefs.enabledAgentsByDevice || {}),
                              [curTargetId]: set,
                            },
                          });
                        }
                      }}
                    />
                  </div>
                );
              })}
            </div>

            {extraCount > 0 && (
              <button
                type="button"
                onClick={() => setShowAllAgents((v) => !v)}
                className="w-full h-10 rounded-xl border text-[13px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                style={{
                  background: 'var(--raised)',
                  borderColor: 'var(--divider)',
                  color: 'var(--fg-2)',
                }}
              >
                <span>
                  {showAllAgents
                    ? (en ? 'Show less' : '收起')
                    : (en ? `Show more (${extraCount})` : `显示更多 (${extraCount})`)}
                </span>
                <ChevronDown
                  className="w-4 h-4 transition-transform"
                  style={{ transform: showAllAgents ? 'rotate(180deg)' : undefined }}
                />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- 1.35 Manage Local Agents (PC Only) ---------------- */
  if (route.view === 'local-agents') {
    const installedMap = new Map(localAgents.map((a) => [a.id, a]));
    const activeLocal = prefs.localEnabledAgents?.length
      ? prefs.localEnabledAgents
      : localAgents.length
        ? localAgents.map((a) => a.id)
        : DEFAULT_ENABLED_AGENTS;
    const activeLocalSet = new Set(activeLocal);
    const defaultSet = new Set(DEFAULT_ENABLED_AGENTS);
    const primaryLocal = CLI_AGENTS.filter(
      (a) => installedMap.has(a.id) || defaultSet.has(a.id) || activeLocalSet.has(a.id),
    );
    const extraLocalCount = CLI_AGENTS.length - primaryLocal.length;
    const visibleLocal = showAllAgents ? CLI_AGENTS : primaryLocal;

    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader
          title={en ? 'Manage Local Agents' : '管理本地智能体'}
          lang={lang}
          onBack={onBack}
          right={
            !isMobile && onRefreshLocalAgents ? (
              <button
                type="button"
                disabled={localAgentsRefreshing}
                onClick={() => {
                  setLocalAgentsRefreshing(true);
                  void Promise.resolve(onRefreshLocalAgents())
                    .then(() => onToast(en ? 'Scanned local CLIs' : '已重新扫描本机 CLI'))
                    .finally(() => setLocalAgentsRefreshing(false));
                }}
                aria-label={en ? 'Rescan' : '重新扫描'}
                className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer disabled:opacity-45"
                style={{ color: 'var(--accent)' }}
              >
                <RefreshCw className={`w-[19px] h-[19px] ${localAgentsRefreshing ? 'sn-spin' : ''}`} />
              </button>
            ) : undefined
          }
        />
        <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
          <div className="max-w-3xl mx-auto w-full space-y-3">
            {isMobile ? (
              <div
                className="rounded-2xl border p-4 text-[13px]"
                style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
              >
                {en
                  ? 'Local agents run on PC only.'
                  : '本地智能体仅电脑端可用。'}
              </div>
            ) : (
              <>
                <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
                  {visibleLocal.map((a) => {
                    const installed = installedMap.get(a.id);
                    const enabled = activeLocalSet.has(a.id);
                    return (
                      <div key={a.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[14px] truncate" style={{ color: 'var(--fg)' }}>
                              {a.name}
                            </span>
                            {installed ? (
                              <span
                                className="px-1.5 py-0.5 rounded font-mono-tabular text-[10.5px] shrink-0"
                                style={{ background: 'var(--ok-weak)', color: 'var(--ok)' }}
                              >
                                {en ? 'Installed' : '已装'}
                              </span>
                            ) : (
                              <span
                                className="px-1.5 py-0.5 rounded font-mono-tabular text-[10.5px] shrink-0"
                                style={{ background: 'var(--input)', color: 'var(--fg-3)' }}
                              >
                                {en ? 'Missing' : '未装'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono-tabular truncate mt-0.5" style={{ color: 'var(--fg-3)' }}>
                            {installed ? installed.path : a.id}
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={enabled}
                          label={a.name}
                          onChange={(next) => {
                            const set = next
                              ? [...new Set([...activeLocal, a.id])]
                              : activeLocal.filter((x) => x !== a.id);
                            if (!set.length) {
                              onToast(en ? 'Keep at least one agent' : '至少保留一个本地智能体');
                              return;
                            }
                            onUpdatePrefs({ localEnabledAgents: set });
                          }}
                        />
                      </div>
                    );
                  })}
                </div>

                {extraLocalCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAllAgents((v) => !v)}
                    className="w-full h-10 rounded-xl border text-[13px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    style={{
                      background: 'var(--raised)',
                      borderColor: 'var(--divider)',
                      color: 'var(--fg-2)',
                    }}
                  >
                    <span>
                      {showAllAgents
                        ? (en ? 'Show less' : '收起')
                        : (en ? `Show more (${extraLocalCount})` : `显示更多 (${extraLocalCount})`)}
                    </span>
                    <ChevronDown
                      className="w-4 h-4 transition-transform"
                      style={{ transform: showAllAgents ? 'rotate(180deg)' : undefined }}
                    />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- 1. API & Models ---------------- */
  if (route.view === 'hubs') {
    return <HubsView lang={lang} onBack={onBack} onToast={onToast} />;
  }

  if (route.view === 'agent-link') {
    return <DesktopAgentLinkView lang={lang} onBack={onBack} onToast={onToast} />;
  }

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
    return (
      <ChannelsView
        lang={lang}
        devices={devices}
        networkChannels={networkChannels}
        onBack={onBack}
        onToast={onToast}
        onAddNetworkChannel={onAddNetworkChannel}
        onToggleNetworkChannel={onToggleNetworkChannel}
        onProbeNetworkChannel={onProbeNetworkChannel}
        onDeleteNetworkChannel={onDeleteNetworkChannel}
        onAddEndpoint={onAddEndpoint}
        onSelectEndpoint={onSelectEndpoint}
        onProbeEndpoint={onProbeEndpoint}
        onDeleteEndpoint={onDeleteEndpoint}
      />
    );
  }


  /* ---------------- 3. Termius-style Vault ---------------- */
  if (route.view === 'vault') {
    return (
      <VaultView
        lang={lang}
        devices={devices}
        sessions={sessions}
        audits={audits}
        keychain={keychain}
        pfRules={pfRules}
        snippets={snippets}
        knownHosts={knownHosts}
        connLogs={connLogs}
        onBack={onBack}
        onToast={onToast}
        onCopy={onCopy}
        onSaveHost={onSaveHost}
        onAddManualHost={onAddManualHost}
        onDeleteHost={onDeleteHost}
        onConnectSsh={onConnectSsh}
        onAddKeychain={onAddKeychain}
        onDeleteKeychain={onDeleteKeychain}
        onAddPf={onAddPf}
        onTogglePf={onTogglePf}
        onDeletePf={onDeletePf}
        onAddSnippet={onAddSnippet}
        onDeleteSnippet={onDeleteSnippet}
        onAddKnown={onAddKnown}
        onDeleteKnown={onDeleteKnown}
        onClearLogs={onClearLogs}
        onStopSession={onStopSession}
        routeKind={route.kind}
      />
    );
  }

  /* ---------------- 4. Settings Home ---------------- */
  const enabledProvCount = providers.filter((p) => p.enabled).length;
  const totalModelCount = providers.filter((p) => p.enabled).reduce((n, p) => n + p.models.length, 0);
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
            onClick={() => onNavigate({ tab: 'settings', view: 'mcp' })}
            className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
          >
            <Globe className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'MCP servers' : 'MCP 服务器'}
            </div>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>

          <button
            type="button"
            onClick={() => onNavigate({ tab: 'settings', view: 'skills' })}
            className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
          >
            <Library className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Skills' : '技能'}
            </div>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>
        </div>

        {/* Agents */}
        <div className="text-[12px] font-semibold mt-4 mb-1.5 px-1" style={{ color: 'var(--fg-2)' }}>
          {en ? 'Agents' : '智能体'}
        </div>
        <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
          <button
            type="button"
            onClick={() => onNavigate({ tab: 'settings', view: 'agents' })}
            className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
          >
            <Terminal className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Manage Agents' : '管理智能体'}
            </div>
            <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
              {(prefs.enabledAgents || DEFAULT_ENABLED_AGENTS).length} / {CLI_AGENTS.length}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>

          {!isMobile && (
            <button
              type="button"
              onClick={() => onNavigate({ tab: 'settings', view: 'local-agents' })}
              className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
            >
              <Cpu className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
              <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
                {en ? 'Manage Local Agents' : '管理本地智能体'}
              </div>
              <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
                {localAgents.length} {en ? 'installed' : '已装'}
              </span>
              <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
            </button>
          )}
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
          {!getHubBase() && <AccessCodesRow en={en} onToast={onToast} />}
          <HubPortRow en={en} onToast={onToast} />
          <button
            type="button"
            onClick={() => onNavigate({ tab: 'settings', view: 'hubs' })}
            className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
          >
            <Network className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            <div className="flex-1 min-w-0">
              <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
                {en ? 'Hubs' : 'Hub 列表'}
              </div>
              <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                {getHubBase() || (typeof window !== 'undefined' ? window.location.host : '')}
              </div>
            </div>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>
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
              {en ? 'Appearance' : '样式'}
            </div>
            <span className="text-[12px]" style={{ color: 'var(--fg-3)' }}>
              {themeText} / {fontText} / {densityText}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          </button>
        </div>

        {/* System */}
        {!isMobile && !getHubBase() && (
          <>
            <div className="text-[12px] font-semibold mt-4 mb-1.5 px-1" style={{ color: 'var(--fg-2)' }}>
              {en ? 'Connect' : '连接'}
            </div>
            <div className="rounded-2xl border overflow-hidden" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
              <button
                type="button"
                onClick={() => onNavigate({ tab: 'settings', view: 'agent-link' })}
                className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
              >
                <Link2 className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
                <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
                  {en ? 'Connect to another Sinan' : '连接到另一台 Sinan'}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
              </button>
              <button
                type="button"
                onClick={() => { setPasswordErr(''); setPasswordOpen(true); }}
                className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
              >
                <Lock className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
                <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
                  {en ? 'Set pairing password' : '设置配对口令'}
                </span>
                <span className="text-[11.5px]" style={{ color: passwordConfigured ? 'var(--accent)' : 'var(--fg-3)' }}>
                  {passwordConfigured
                    ? en ? 'Configured' : '已设置'
                    : en ? 'Not set' : '未设置'}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
              </button>
              <button
                type="button"
                onClick={() => { setPairCreateOpen(true); setPairErr(''); }}
                className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
              >
                <Shield className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
                <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
                  {en ? 'Create controlled pairing string' : '生成被控端配对串'}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
              </button>
              <button
                type="button"
                onClick={() => { setInviteOpen(true); setPairErr(''); }}
                className="w-full min-h-[52px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
              >
                <KeyRound className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
                <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
                  {en ? 'Enter hub invite' : '录入 Hub 邀请串'}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
              </button>
            </div>
          </>
        )}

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
                      color: active ? 'var(--fg)' : 'var(--fg-2)',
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
                onClick={() => openExternal(updateInfo.url || 'https://github.com/Zliqingyu/sinan-pub/releases')}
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

      <BottomSheet
        open={passwordOpen}
        title={en ? 'Pairing password' : '配对口令'}
        lang={lang}
        onClose={() => setPasswordOpen(false)}
      >
        <div className="space-y-3">
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--fg-2)' }}>
            {en
              ? 'Set the password the controlling hub must enter once to pair this machine. Only a salt and a hash are stored; the password is never shown again.'
              : '设置控制端首次配对本机时必须输入的口令。只保存盐和哈希，口令不会再显示。'}
          </p>
          <div className="text-[12px]" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Status' : '状态'}: {passwordConfigured ? (en ? 'Configured' : '已设置') : (en ? 'Not set' : '未设置')}
          </div>
          <input
            type="password"
            aria-label={en ? 'Pairing password' : '配对口令'}
            value={passwordDraft}
            onChange={(e) => setPasswordDraft(e.target.value)}
            placeholder={en ? '4-32 characters' : '4-32 个字符'}
            className="w-full min-h-[44px] px-3 rounded-xl border text-[13px]"
            style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <button
            type="button"
            disabled={pairSaving || passwordDraft.length < 4 || passwordDraft.length > 32}
            onClick={() => void savePairingPassword(false)}
            className="min-h-[44px] w-full rounded-xl text-[13px] font-medium cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {en ? 'Save pairing password' : '保存配对口令'}
          </button>
          {passwordConfigured && (
            <button
              type="button"
              disabled={pairSaving}
              onClick={() => void savePairingPassword(true)}
              className="min-h-[40px] w-full rounded-xl border text-[13px] cursor-pointer disabled:opacity-50"
              style={{ borderColor: 'var(--divider)', color: 'var(--warn)' }}
            >
              {en ? 'Clear pairing password' : '清除配对口令'}
            </button>
          )}
          {passwordErr && <div className="text-[12px]" style={{ color: 'var(--warn)' }}>{passwordErr}</div>}
        </div>
      </BottomSheet>

      <BottomSheet
        open={pairCreateOpen}
        title={en ? 'Controlled pairing string' : '被控端配对串'}
        lang={lang}
        onClose={() => setPairCreateOpen(false)}
      >
        <div className="space-y-3">
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--fg-2)' }}>
            {en
              ? 'This string is signed locally. Give it to the controlling hub together with the six-digit code; the code must be compared out of band.'
              : '配对串由本机 hub 签名。把它连同 6 位短码交给控制端；短码必须带外核对。'}
          </p>
          <button
            type="button"
            disabled={pairSaving}
            onClick={() => void createControlledPairing()}
            className="min-h-[44px] w-full rounded-xl text-[13px] font-medium cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {en ? 'Generate pairing string' : '生成配对串'}
          </button>
          {pairCreated && (
            <div className="rounded-xl border p-3 space-y-2" style={{ borderColor: 'var(--divider)' }}>
              <div className="text-[12px] font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {en ? 'Short code' : '短码'}: {pairCreated.shortCode}
              </div>
              <div className="text-[11px] break-all font-mono-tabular" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Your fingerprint' : '本机指纹'}: {pairCreated.fingerprint}
              </div>
              <textarea
                aria-label={en ? 'Pairing string' : '配对串'}
                readOnly
                value={pairCreated.pairing}
                rows={3}
                className="w-full px-3 py-2 rounded-xl border font-mono-tabular text-[12px] break-all"
                style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
              <button
                type="button"
                onClick={() => onCopy(pairCreated.pairing, en ? 'Pairing string copied' : '配对串已复制')}
                className="min-h-[40px] px-4 rounded-xl border inline-flex items-center gap-2 text-[13px] cursor-pointer"
                style={{ borderColor: 'var(--divider)', color: 'var(--accent)' }}
              >
                <Copy className="w-4 h-4" />
                {en ? 'Copy pairing string' : '复制配对串'}
              </button>
            </div>
          )}
          {pairErr && <div className="text-[12px]" style={{ color: 'var(--warn)' }}>{pairErr}</div>}
        </div>
      </BottomSheet>

      <BottomSheet
        open={inviteOpen}
        title={en ? 'Hub invite' : 'Hub 邀请串'}
        lang={lang}
        onClose={() => setInviteOpen(false)}
      >
        <div className="space-y-3">
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--fg-2)' }}>
            {en
              ? 'Paste the invite returned by the controlling hub and type the fingerprint it displayed. Nothing is saved until both match.'
              : '粘贴控制端返回的邀请串并填入其显示的指纹；两者匹配前不会保存。'}
          </p>
          <textarea
            aria-label={en ? 'Hub invite' : 'Hub 邀请串'}
            value={inviteRaw}
            onChange={(e) => setInviteRaw(e.target.value)}
            rows={3}
            placeholder="sinan-hub://v1?hub=..."
            className="w-full px-3 py-2 rounded-xl border font-mono-tabular text-[12px]"
            style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <input
            aria-label={en ? 'Hub fingerprint shown by A' : 'A 端显示的 Hub 指纹'}
            value={inviteFingerprint}
            onChange={(e) => setInviteFingerprint(e.target.value)}
            placeholder={en ? '64-hex fingerprint' : '64 位十六进制指纹'}
            className="w-full min-h-[44px] px-3 rounded-xl border font-mono-tabular text-[12px]"
            style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <button
            type="button"
            disabled={pairSaving || !inviteRaw.trim() || !/^[0-9a-f]{64}$/.test(inviteFingerprint.trim())}
            onClick={() => void saveHubInvite()}
            className="min-h-[44px] w-full rounded-xl text-[13px] font-medium cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {en ? 'Verify fingerprint and save' : '核对指纹并保存'}
          </button>
          {inviteVerified && (
            <div className="rounded-xl border p-3 text-[12px]" style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}>
              {en ? 'Saved hub' : '已保存 Hub'}: {inviteVerified.hub}
              <br />
              {inviteVerified.fingerprint}
            </div>
          )}
          {pairErr && <div className="text-[12px]" style={{ color: 'var(--warn)' }}>{pairErr}</div>}
        </div>
      </BottomSheet>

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
                    borderColor: 'var(--divider)',
                    background: prefs.theme === k ? 'var(--selected-bg)' : 'var(--input)',
                    color: prefs.theme === k ? 'var(--fg)' : 'var(--fg-2)',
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
                    borderColor: 'var(--divider)',
                    background: prefs.font === k ? 'var(--selected-bg)' : 'var(--input)',
                    color: prefs.font === k ? 'var(--fg)' : 'var(--fg-2)',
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
                    borderColor: 'var(--divider)',
                    background: prefs.density === k ? 'var(--selected-bg)' : 'var(--input)',
                    color: prefs.density === k ? 'var(--fg)' : 'var(--fg-2)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--divider)' }}>
            <span className="text-[14px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Remember selections' : '记住选择'}
            </span>
            <ToggleSwitch
              checked={prefs.memFilters}
              label={en ? 'Remember selections' : '记住选择'}
              onChange={(next) => onUpdatePrefs({ memFilters: next })}
            />
          </div>
        </div>
      </BottomSheet>


    </div>
  );
};
