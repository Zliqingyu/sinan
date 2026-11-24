import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  Plus,
  Terminal,
  Trash2,
} from 'lucide-react';
import { BottomSheet, ConfirmDialog } from '../../components/ModalSheets';
import { AppHeader, ToggleSwitch, channelBadgeStyle } from '../../components/UiPrimitives';
import { PROTOCOLS, type ManualHostInput, type NetworkDiscovery } from './hostTypes';
import type {
  AuditEntry,
  ConnLog,
  Device,
  HostAuthType,
  HostProtocol,
  KeychainItem,
  KnownHost,
  PortForwardRule,
  SessionMessage,
  SinanSession,
  SnippetItem,
  VaultKind,
} from '../../types/sinan';
import type { Lang } from '../../i18n/translations';
import { chLabel, lz } from '../../i18n/translations';
import { apiFetch } from '../../utils/apiClient';

export interface VaultViewProps {
  lang: Lang;
  devices: Device[];
  sessions: SinanSession[];
  audits: AuditEntry[];
  keychain: KeychainItem[];
  pfRules: PortForwardRule[];
  snippets: SnippetItem[];
  knownHosts: KnownHost[];
  connLogs: ConnLog[];
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  onCopy: (text: string, msg?: string) => void;
  onSaveHost: (devId: string, patch: Partial<Device>) => void;
  onAddManualHost: (host: ManualHostInput) => void;
  onDeleteHost: (devId: string) => void;
  onConnectSsh: (devId: string) => void;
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
  routeKind: VaultKind;
}

export const VaultView: React.FC<VaultViewProps> = ({
  lang,
  devices,
  sessions,
  audits,
  keychain,
  pfRules,
  snippets,
  knownHosts,
  connLogs,
  onBack,
  onToast,
  onCopy,
  onSaveHost,
  onAddManualHost,
  onDeleteHost,
  onConnectSsh,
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
  routeKind,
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
const [sshHostsPath, setSshHostsPath] = useState('');
const [sshHubHost, setSshHubHost] = useState('');
const [netDiscovery, setNetDiscovery] = useState<NetworkDiscovery | null>(null);
const [netScanBusy, setNetScanBusy] = useState(false);
const [netScanError, setNetScanError] = useState('');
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
      path?: string;
      host?: string;
      hosts: Array<{ alias: string; host: string; user: string; port: number; identityFile: string | null; keyExists: boolean }>;
      error?: string;
    }>('/api/system/ssh-config');
    setSshHosts(res.hosts || []);
    setSshHostsPath(res.path || '');
    setSshHubHost(res.host || '');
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


const kind = routeKind;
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
                  borderColor: 'var(--divider)',
                  background: active ? 'var(--selected-bg)' : 'var(--raised)',
                  color: active ? 'var(--fg)' : 'var(--fg-2)',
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
                        {d.user ? `${d.user}@` : ''}{d.ip}:{d.port}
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
                        background: k.kind === 'identity' ? 'var(--selected-bg)' : 'var(--input)',
                        color: k.kind === 'identity' ? 'var(--fg)' : 'var(--fg-2)',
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
              {sshHostsPath || '~/.ssh/config'}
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
                        {h.user ? `${h.user}@` : ''}{h.host}:{h.port}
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
                    ? (en
                        ? `No config file at ${sshHostsPath || '~/.ssh/config'}${sshHubHost ? ` (hub: ${sshHubHost})` : ''}`
                        : `hub 所在电脑${sshHubHost ? `（${sshHubHost}）` : ''}上没有 ${sshHostsPath || '~/.ssh/config'}`)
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
                    borderColor: 'var(--divider)',
                    background: active ? 'var(--selected-bg)' : 'var(--input)',
                    color: active ? 'var(--fg)' : 'var(--fg-2)',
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
                    borderColor: 'var(--divider)',
                    background: active ? 'var(--selected-bg)' : 'var(--input)',
                    color: active ? 'var(--fg)' : 'var(--fg-2)',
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
                    borderColor: 'var(--divider)',
                    background: kcKind === k ? 'var(--selected-bg)' : 'var(--input)',
                    color: kcKind === k ? 'var(--fg)' : 'var(--fg-2)',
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
                    borderColor: 'var(--divider)',
                    background: pfKind === k ? 'var(--selected-bg)' : 'var(--input)',
                    color: pfKind === k ? 'var(--fg)' : 'var(--fg-2)',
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
};
