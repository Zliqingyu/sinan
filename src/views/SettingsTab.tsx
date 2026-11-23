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
  const [prefsSheetOpen, setPrefsSheetOpen] = useState(false);
  const isMobile = useIsMobileClient();
  const [showAllAgents, setShowAllAgents] = useState(false);
  const [selectedAgentDevId, setSelectedAgentDevId] = useState<string>('__default__');
  const [localAgentsRefreshing, setLocalAgentsRefreshing] = useState(false);
  const [activeSessSheetOpen, setActiveSessSheetOpen] = useState(false);
  const [presetsSheetOpen, setPresetsSheetOpen] = useState(false);
  const [presetEditOpen, setPresetEditOpen] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetPromptDraft, setPresetPromptDraft] = useState('');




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

  useEffect(() => {
    void apiFetch<{ installed: boolean; connected: boolean; cli: boolean; peers: number }>('/api/system/tailscale')
      .then(setTsInfo)
      .catch(() => setTsInfo({ installed: false, connected: false, cli: false, peers: 0 }));
  }, []);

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
                  ? 'Local agents only run when Sinan is opened on your PC desktop.'
                  : '本地智能体仅在电脑端（PC）管理与调用，手机端默认已隔离。'}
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
