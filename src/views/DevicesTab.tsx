import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  Compass,
  Copy,
  Download,
  Eye,
  FileText,
  Folder,
  FolderPlus,
  Link2,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Stethoscope,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { BottomSheet, ConfirmDialog } from '../components/ModalSheets';
import { QrMatrix } from '../components/QrMatrix';
import {
  AppHeader,
  HeartbeatStrip,
  SignalBars,
  ToggleSwitch,
  channelBadgeStyle,
} from '../components/UiPrimitives';
import { isNativeApp } from '../utils/platform';
import { XtermTerminal } from '../components/XtermTerminal';
import { chLabel, lz, sesStatusMeta, type Lang } from '../i18n/translations';
import type {
  AppPrefs,
  AuditEntry,
  Device,
  PairingInfo,
  DirNode,
  RouteState,
  SinanSession,
  SnippetItem,
} from '../types/sinan';
import { apiFetch, getAuthToken } from '../utils/apiClient';
import { fetchUnlockStatus } from '../utils/deviceUnlock';
import { DeviceUnlockDialog } from '../components/DeviceUnlockDialog';
import { DeviceCodeCard } from '../components/DeviceCodeCard';
import { MachinePanel } from './device/MachinePanel';
import { CLI_AGENTS, LOCAL_HOST_ID, getEnabledAgentsForDevice } from '../data/cliAgents';
import { AddDeviceView } from './device/AddDeviceView';
import { ConnectHubView } from './device/ConnectHubView';

interface DevicesTabProps {
  lang: Lang;
  route: Extract<RouteState, { tab: 'devices' }>;
  devices: Device[];
  pairing: PairingInfo | null;
  onRefreshPairingCode: (opts?: { ttlDays?: number; ttlMinutes?: number; reusable?: boolean; permanent?: boolean }) => void;
  sessions: SinanSession[];
  audits: AuditEntry[];
  snippets?: SnippetItem[];
  prefs?: AppPrefs;
  isMobile?: boolean;
  channelFilter: string;
  onChangeChannelFilter: (ch: string) => void;
  onNavigate: (r: RouteState) => void;
  onReplaceRoute: (r: RouteState) => void;
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  onCopy: (text: string, msg?: string) => void;
  enabledAgents?: string[];
  onRefreshLocalHost?: () => Promise<void> | void;
  onCreateLocalChat?: (agentId: string, initialPrompt?: string) => void;
  onProbeDevice?: (id: string) => Promise<{ ok: boolean; latencyMs: number; error?: string; mode?: string }>;
  onUpdateDevice: (id: string, updater: (d: Device) => Device) => void;
  onRemoveDevice: (id: string) => void;
  onRevokeDevice: (id: string) => void;
  onAddAudit: (devName: string, act: string, res?: 'ok' | 'warn' | 'err') => void;
  onAddConnLog?: (line: string) => void;
  onCreateSession: (devId: string, agentId: string, task: string, cwd?: string, resumeId?: string) => void;
  onOpenSessionChat: (sessionId: string) => void;
}

type DoctorStep = {
  stage: string;
  ok: boolean;
  summary: string;
  why?: string;
  next?: string;
};

type LiveProbeResult = {
  devId: string;
  ok: boolean;
  latencyMs: number;
  mode?: string;
  error?: string;
};

function buildDoctorSteps(dev: Device, lang: Lang, liveProbe?: LiveProbeResult | null): DoctorStep[] {
  const en = lang === 'en';
  const probedHere = liveProbe && liveProbe.devId === dev.id;
  const off = probedHere ? !liveProbe.ok : dev.status === 'offline';
  const rtt = probedHere ? liveProbe.latencyMs : (dev.latency ?? 12);
  if (!off) {
    return [
      {
        stage: en ? 'DNS Resolution' : 'DNS 解析',
        ok: true,
        summary: en ? `${dev.name} resolved to ${dev.ip}` : `${dev.name} 已解析至 ${dev.ip}`,
      },
      {
        stage: en ? 'TCP Connect' : 'TCP / WSS 建连',
        ok: true,
        summary: probedHere
          ? en
            ? `${(liveProbe.mode || 'tcp').toUpperCase()} reachable (RTT ${rtt}ms)`
            : `${(liveProbe.mode || 'tcp').toUpperCase()} 实测可达（RTT ${rtt}ms）`
          : en
            ? `Port ${dev.port || '22'} reachable (RTT ${rtt}ms)`
            : `端口 ${dev.port || '22'} 可达（RTT ${rtt}ms）`,
      },
      {
        stage: en ? 'TLS Handshake' : 'TLS / 隧道握手',
        ok: true,
        summary: en ? 'Encrypted channel active' : '加密通信通道正常',
      },
      {
        stage: en ? 'Cert Fingerprint' : '证书指纹',
        ok: true,
        summary: en ? 'Host identity verified' : '主机指纹记录完整',
      },
      {
        stage: en ? 'Token Auth' : '凭据认证',
        ok: true,
        summary: en ? `Auth ready · ${chLabel(lang, dev.channel)}` : `凭据就绪 · 通道 ${dev.channel}`,
      },
    ];
  }
  return [
    {
      stage: en ? 'DNS Resolution' : 'DNS 解析',
      ok: true,
      summary: en ? `Endpoint book matched ${dev.ip}` : `地址簿已匹配 ${dev.ip}`,
    },
    {
      stage: en ? 'TCP Connect' : 'TCP 建连',
      ok: false,
      summary: en ? 'Port 8444 timed out' : '端口 8444 连接超时',
      why: dev.manual
        ? (en
            ? 'Manually added fallback SSH host without sinan-probe.'
            : '手动添加的 SSH 主机，未装探针。')
        : (en
            ? 'Relay or overlay node did not respond; host may be asleep or blocked.'
            : '中继或内网节点无响应，机器可能休眠或被拦截。'),
      next: dev.manual
        ? (en
            ? 'Open the terminal, or install the probe from Add Device.'
            : '用终端救急，或安装探针。')
        : (en
            ? 'Check power and network, or verify the tunnel / relay daemon.'
            : '检查电源与网络，或确认 Tailscale / Relay 在运行。'),
    },
    {
      stage: en ? 'TLS Handshake' : 'TLS 握手',
      ok: false,
      summary: en ? 'Skipped due to TCP failure' : '前置 TCP 未通，跳过握手检查',
    },
    {
      stage: en ? 'Cert Fingerprint' : '证书指纹',
      ok: true,
      summary: en ? 'Local CA fingerprint intact' : '本地记录 CA 指纹完整（未发现变更）',
    },
    {
      stage: en ? 'Token Auth' : '令牌认证',
      ok: !dev.sec.revoked,
      summary: dev.sec.revoked
        ? (en ? 'Token revoked, re-pair required' : '令牌已被吊销，需重新配对')
        : (en ? 'Local credential not revoked' : '本地凭据未被吊销'),
    },
  ];
}

export const DevicesTab: React.FC<DevicesTabProps> = ({
  lang,
  route,
  devices,
  pairing,
  onRefreshPairingCode,
  sessions,
  audits,
  snippets = [],
  prefs,
  isMobile: _isMobile,
  channelFilter,
  onChangeChannelFilter,
  onNavigate,
  onReplaceRoute,
  onBack,
  onToast,
  onCopy,
  enabledAgents = ['claude', 'pi', 'codex', 'gemini'],
  onRefreshLocalHost,
  onCreateLocalChat,
  onProbeDevice,
  onUpdateDevice,
  onRemoveDevice,
  onRevokeDevice,
  onAddAudit,
  onAddConnLog: _onAddConnLog,
  onCreateSession,
  onOpenSessionChat,
}) => {


  const en = lang === 'en';
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [inbox, setInbox] = useState<{
    items: Array<{ machineId: string; name: string; pendingKnowledge: number; conflicts: number }>;
    pendingKnowledge: number;
    conflicts: number;
  } | null>(null);
  const [machinesOpen, setMachinesOpen] = useState(false);
  const [machinesList, setMachinesList] = useState<
    Array<{
      id: string;
      name: string;
      role: string;
      identityStrength: string;
      deviceCount: number;
    }>
  >([]);
  // 口令配对：B 主动外连提交申请，A 在这里核对名称/指纹并输入口令批准。
  const [pairPanelOpen, setPairPanelOpen] = useState(false);
  const [pendingPairs, setPendingPairs] = useState<
    Array<{
      id: string;
      name: string;
      hostname: string;
      identityFingerprint: string;
      fingerprint: string;
      requestedAt: string;
      attempts: number;
    }>
  >([]);
  const [pairPasswords, setPairPasswords] = useState<Record<string, string>>({});
  const [pairNotice, setPairNotice] = useState('');
  const [pairBusy, setPairBusy] = useState(false);
  const [manualPairOpen, setManualPairOpen] = useState(false);
  const [manualPairing, setManualPairing] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [manualResult, setManualResult] = useState<{ invite: string; hubFingerprint: string } | null>(null);
  const [manualBusy, setManualBusy] = useState(false);
  const [longPressDev, setLongPressDev] = useState<Device | null>(null);
  const lpTimer = useRef<number | null>(null);
  const lpFired = useRef(false);

  // 按需解锁：只在真正控制设备时查询/弹窗；浏览列表与详情不触发。
  const [unlockTarget, setUnlockTarget] = useState<Device | null>(null);
  const unlockActionRef = useRef<(() => void) | null>(null);
  const withUnlock = (device: Device, action: () => void) => {
    if (device.id === LOCAL_HOST_ID || device.status === 'offline') {
      action();
      return;
    }
    void fetchUnlockStatus(device.id)
      .then((status) => {
        if (status.unlocked) {
          action();
          return;
        }
        unlockActionRef.current = action;
        setUnlockTarget(device);
      })
      .catch((err: unknown) => {
        onToast(err instanceof Error ? err.message : (en ? 'Unlock status check failed' : '解锁状态检查失败'), 'err');
      });
  };
  const closeUnlock = () => {
    unlockActionRef.current = null;
    setUnlockTarget(null);
  };
  const runUnlockedAction = () => {
    const action = unlockActionRef.current;
    unlockActionRef.current = null;
    setUnlockTarget(null);
    action?.();
  };
  const unlockDialog = unlockTarget ? (
    <DeviceUnlockDialog device={unlockTarget} open onClose={closeUnlock} onUnlocked={runUnlockedAction} />
  ) : null;

  useEffect(() => {
    if (route.view !== 'list') return;
    void apiFetch<{
      items: Array<{ machineId: string; name: string; pendingKnowledge: number; conflicts: number }>;
      pendingKnowledge: number;
      conflicts: number;
    }>('/api/machines/inbox')
      .then(setInbox)
      .catch(() => setInbox(null));
  }, [route.view]);

  const loadPendingPairs = async (quiet = false) => {
    try {
      const res = await apiFetch<{ pending: typeof pendingPairs }>('/api/pairing/v2/pending');
      setPendingPairs(res.pending || []);
    } catch (err) {
      if (!quiet) setPairNotice(err instanceof Error ? err.message : (en ? 'Could not load pairing requests' : '读取配对申请失败'));
    }
  };

  useEffect(() => {
    if (!pairPanelOpen) return;
    void loadPendingPairs(true);
    const timer = window.setInterval(() => void loadPendingPairs(true), 2500);
    return () => window.clearInterval(timer);
  }, [pairPanelOpen]);

  const approvePair = async (id: string) => {
    const password = pairPasswords[id] || '';
    if (!password) {
      setPairNotice(en ? 'Enter the password set on the controlled device.' : '请输入被控端设置的配对口令。');
      return;
    }
    setPairBusy(true);
    setPairNotice('');
    try {
      const res = await apiFetch<{ deviceId: string }>('/api/pairing/v2/approve', {
        method: 'POST',
        body: JSON.stringify({ id, password }),
      });
      setPairNotice(en ? `Approved ${res.deviceId}.` : `已批准 ${res.deviceId}。`);
      setPairPasswords((prev) => ({ ...prev, [id]: '' }));
      void loadPendingPairs(true);
      onToast(en ? 'Device paired' : '设备已配对');
    } catch (err) {
      setPairNotice(err instanceof Error ? err.message : (en ? 'Approval failed' : '批准失败'));
      void loadPendingPairs(true);
    } finally {
      setPairBusy(false);
    }
  };

  const acceptManualPairing = async () => {
    setManualBusy(true);
    setManualResult(null);
    setPairNotice('');
    try {
      const result = await apiFetch<{ invite: string; hubFingerprint: string }>('/api/pairing/v2/accept', {
        method: 'POST',
        body: JSON.stringify({ pairing: manualPairing.trim(), shortCode: manualCode.trim() }),
      });
      setManualResult(result);
    } catch (err) {
      setPairNotice(err instanceof Error ? err.message : (en ? 'Pairing rejected' : '配对串被拒绝'));
    } finally {
      setManualBusy(false);
    }
  };

  const openMachines = () => {
    setMachinesOpen(true);
    void apiFetch<{
      machines: Array<{
        id: string;
        name: string;
        role: string;
        identityStrength: string;
        deviceCount: number;
      }>;
    }>('/api/machines')
      .then((r) => setMachinesList(r.machines || []))
      .catch(() => setMachinesList([]));
  };

  // Add device state
  // Detail state
  const [doctorOpen, setDoctorOpen] = useState(false);
  const [probingDoctor, setProbingDoctor] = useState(false);
  const [liveProbe, setLiveProbe] = useState<LiveProbeResult | null>(null);
  const [filePathMap, setFilePathMap] = useState<Record<string, number[]>>({});
  const [remotePathMap, setRemotePathMap] = useState<Record<string, string>>({});
  const [remoteNodeMap, setRemoteNodeMap] = useState<Record<string, DirNode>>({});
  const [remoteModeMap, setRemoteModeMap] = useState<Record<string, 'wss' | 'sftp'>>({});
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteError, setRemoteError] = useState('');
  const [filePreview, setFilePreview] = useState<{ name: string; content: string; truncated: boolean } | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [fileMenuIdx, setFileMenuIdx] = useState<number | null>(null);
  const [fileDelIdx, setFileDelIdx] = useState<number | null>(null);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [mkdirName, setMkdirName] = useState('');
  const [mkdirErr, setMkdirErr] = useState('');
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameVal, setRenameVal] = useState('');
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [extConfirmOpen, setExtConfirmOpen] = useState(false);
  const [retryingOffline, setRetryingOffline] = useState(false);

  // Agent -> New Session dialog state
  const [agentSessModal, setAgentSessModal] = useState<{ devId: string } | null>(null);
  const [agentSessCwd, setAgentSessCwd] = useState('');
  const [agentSessResumeId, setAgentSessResumeId] = useState('');
  const [claudeSessList, setClaudeSessList] = useState<Array<{ id: string; project: string; mtime: number; preview?: string }>>([]);
  const [cliSessions, setCliSessions] = useState<Array<{ id: string; agent: string; project: string; mtime: number; preview?: string; cwd?: string; resumeCommand?: string | null; sourcePath?: string | null }>>([]);
  const [cliBusy, setCliBusy] = useState(false);
  const [cliLoaded, setCliLoaded] = useState(false);
  const [cliQuery, setCliQuery] = useState('');
  const [cliViewer, setCliViewer] = useState<{ agent: string; path: string; title: string } | null>(null);
  const [cliViewerMsgs, setCliViewerMsgs] = useState<Array<{ role: string; text: string }>>([]);
  const [cliViewerBusy, setCliViewerBusy] = useState(false);
  const [cliViewerTruncated, setCliViewerTruncated] = useState(false);
  const [cliViewerQuery, setCliViewerQuery] = useState('');
  const [agentsScanBusy, setAgentsScanBusy] = useState(false);
  const [installingAgent, setInstallingAgent] = useState('');
  const [installAgent, setInstallAgent] = useState<{ id: string; name: string } | null>(null);
  const [entryMenu, setEntryMenu] = useState<{ name: string; isDir: boolean; parent: string } | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ name: string; parent: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [chmodTarget, setChmodTarget] = useState<{ name: string; parent: string } | null>(null);
  const [chmodValue, setChmodValue] = useState('644');
  const [deleteTarget, setDeleteTarget] = useState<{ name: string; parent: string; isDir: boolean } | null>(null);
  const [fileOpBusy, setFileOpBusy] = useState(false);
  const [fileProgress, setFileProgress] = useState<{ kind: 'up' | 'down'; name: string; pct: number } | null>(null);

  const [termTabs, setTermTabs] = useState<string[]>([]);
  const [activeTermId, setActiveTermId] = useState('');
  const [termPickerOpen, setTermPickerOpen] = useState(false);
  const [joiningAgent, setJoiningAgent] = useState(false);
  const [agentSessAgentId, setAgentSessAgentId] = useState('claude');

  const currentDevice = useMemo(() => {
    if (route.view === 'detail' || route.view === 'term') {
      return devices.find((d) => d.id === route.id) ?? null;
    }
    return null;
  }, [route, devices]);



  const joinRemotePath = (base: string, child: string): string => {
    const isWin = base.includes('\\') || /^[A-Za-z]:/.test(base);
    if (isWin) {
      const clean = base.replace(/\\+$/, '');
      return `${clean}\\${child}`;
    }
    if (base === '/' || base === '') return `/${child}`;
    return `${base.replace(/\/+$/, '')}/${child}`;
  };

  const parentRemotePath = (cur: string): string => {
    if (!cur || cur === '.' || cur === '/') return cur || '.';
    const isWin = cur.includes('\\') && !cur.includes('/');
    const sep = isWin ? '\\' : '/';
    const clean = cur.replace(/[\\/]+$/, '');
    const idx = clean.lastIndexOf(sep);
    if (idx < 0) return '.';
    if (idx === 0) return isWin ? clean.slice(0, 3) : '/';
    const up = clean.slice(0, idx);
    return /^[A-Za-z]:$/.test(up) ? `${up}\\` : up;
  };

  const loadRemoteDir = async (devId: string, dirPath?: string) => {
    setRemoteLoading(true);
    setRemoteError('');
    try {
      const target = dirPath || '.';
      const data = await apiFetch<{ path: string; node: DirNode; mode: 'wss' | 'sftp' }>(
        `/api/devices/${encodeURIComponent(devId)}/files/list?path=${encodeURIComponent(target)}`,
      );
      setRemotePathMap((prev) => ({ ...prev, [devId]: data.path }));
      setRemoteNodeMap((prev) => ({ ...prev, [devId]: data.node }));
      setRemoteModeMap((prev) => ({ ...prev, [devId]: data.mode }));
    } catch (err) {
      setRemoteError(err instanceof Error ? err.message : en ? 'Remote FS error' : '远程文件读取失败');
    } finally {
      setRemoteLoading(false);
    }
  };

  const runLiveDoctor = async (dev: Device) => {
    setDoctorOpen(true);
    if (!onProbeDevice) return;
    setProbingDoctor(true);
    try {
      const res = await onProbeDevice(dev.id);
      setLiveProbe({ devId: dev.id, ...res });
    } catch {
      // keep existing status
    } finally {
      setProbingDoctor(false);
    }
  };

  useEffect(() => {
    const dev = currentDevice;
    if (
      route.view === 'detail' &&
      route.section === 'files' &&
      dev &&
      dev.id !== LOCAL_HOST_ID &&
      (dev.agentConnected || dev.isReal || dev.manual)
    ) {
      withUnlock(dev, () => void loadRemoteDir(dev.id, remotePathMap[dev.id] || '.'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.view, route.view === 'detail' ? route.section : '', currentDevice?.id]);

  useEffect(() => {
    if (!agentSessModal || agentSessModal.devId === LOCAL_HOST_ID) return;
    if (!['claude', 'pi', 'codex'].includes(agentSessAgentId)) return;
    let active = true;
    void apiFetch<{ sessions: Array<{ id: string; project: string; mtime: number; preview?: string }> }>(
      `/api/devices/${encodeURIComponent(agentSessModal.devId)}/agent-sessions?agent=${agentSessAgentId}`,
    )
      .then((r) => {
        if (active) setClaudeSessList(r.sessions || []);
      })
      .catch(() => {
        if (active) setClaudeSessList([]);
      });
    return () => {
      active = false;
    };
  }, [agentSessModal, agentSessAgentId]);

  const joinAgentOverSsh = () => {
    const dev = currentDevice;
    if (!dev) return;
    withUnlock(dev, () => {
      void (async () => {
        setJoiningAgent(true);
        try {
          await apiFetch(`/api/devices/${encodeURIComponent(dev.id)}/join-agent`, { method: 'POST' });
          onToast(en ? 'Connected. It will show up in a few seconds.' : '已接入，几秒后就会出现在列表里');
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'join failed', 'err');
        } finally {
          setJoiningAgent(false);
        }
      })();
    });
  };

  const scanAgentsOnDevice = async () => {
    if (!currentDevice) return;
    setAgentsScanBusy(true);
    try {
      if (currentDevice.id === LOCAL_HOST_ID) {
        await onRefreshLocalHost?.();
        onToast(en ? 'Local agents refreshed' : '已重新扫描本机智能体');
      } else {
        await apiFetch(`/api/devices/${encodeURIComponent(currentDevice.id)}/scan-agents`, { method: 'POST' });
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'scan failed', 'err');
    } finally {
      setAgentsScanBusy(false);
    }
  };

  const installAgentCli = async (agentId: string) => {
    if (!currentDevice) return;
    setInstallingAgent(agentId);
    try {
      const res = await apiFetch<{ exitCode: number | null; output?: string }>(
        `/api/devices/${encodeURIComponent(currentDevice.id)}/install-cli`,
        { method: 'POST', body: JSON.stringify({ agent: agentId }) },
      );
      if (res.exitCode === 0) onToast(en ? 'Installed' : '安装完成');
      else onToast((res.output || '').slice(-200) || 'install failed', 'err');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'install failed', 'err');
    } finally {
      setInstallingAgent('');
    }
  };

  const openAgentSessionModal = (dev: Device, agentName?: string) => {
    if (dev.status === 'offline') {
      onToast(en ? 'Device offline' : '设备离线', 'err');
      return;
    }
    if (dev.manual && dev.agents.length === 0) {
      onToast(en ? 'Manual host has no sinan-agent; use Terminal' : '手动主机未安装 sinan-agent，请使用终端', 'warn');
      return;
    }
    withUnlock(dev, () => {
      const nameMap: Record<string, string> = {
        'Claude Code': 'claude',
        pi: 'pi',
        Codex: 'codex',
        'Gemini CLI': 'gemini',
      };
      const defaultWorkdir =
        dev.workdirs[0] || (dev.os === 'Windows' ? `C:\\Users\\${dev.user}` : `/home/${dev.user || 'root'}`);
      const defaultAgentId = agentName ? nameMap[agentName] || 'claude' : nameMap[dev.agents[0]?.name || ''] || 'claude';
      setAgentSessCwd(defaultWorkdir);
      setAgentSessAgentId(defaultAgentId);
      setAgentSessResumeId('');
      setClaudeSessList([]);
      setAgentSessModal({ devId: dev.id });
    });
  };

  useEffect(() => {
    if (route.view === 'term' && route.id) {
      setTermTabs((prev) => (prev.includes(route.id as string) ? prev : [...prev, route.id as string]));
      setActiveTermId(route.id);
    }
  }, [route.view, route.view === 'term' ? route.id : '']);

  /* ---------------- 1. Connect to another Sinan view ---------------- */
  if (route.view === 'connect') {
    return <ConnectHubView lang={lang} onBack={onBack} onToast={onToast} />;
  }

  /* ---------------- 1b. Add Device View ---------------- */
  if (route.view === 'add') {
    return (
      <AddDeviceView
        lang={lang}
        pairing={pairing}
        onBack={onBack}
        onOpenHosts={() => onNavigate({ tab: 'settings', view: 'vault', kind: 'hosts' })}
        onConnectHub={() => onNavigate({ tab: 'devices', view: 'connect' })}
        onCopy={onCopy}
        onRefreshPairingCode={onRefreshPairingCode}
      />
    );
  }

  /* ---------------- 2. Terminal workspace (tabs) ---------------- */
  if (route.view === 'term' && currentDevice) {
    const ids = termTabs.includes(currentDevice.id) ? termTabs : [currentDevice.id];
    const openTabs = ids
      .map((id) => devices.find((d) => d.id === id))
      .filter((d): d is Device => Boolean(d));
    const closeTab = (id: string) => {
      const next = ids.filter((x) => x !== id);
      setTermTabs(next);
      if (activeTermId === id) {
        const last = next[next.length - 1];
        if (last) setActiveTermId(last);
        else onBack();
      }
    };
    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--term-bg)' }}>
        <div
          className="flex items-center gap-1 px-2 overflow-x-auto no-scrollbar shrink-0 border-b"
          style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
        >
          {openTabs.map((d) => {
            const active = d.id === activeTermId;
            return (
              <div
                key={d.id}
                className="flex items-center shrink-0 rounded-t-lg mt-1"
                style={{ background: active ? 'var(--term-bg)' : 'transparent' }}
              >
                <button
                  type="button"
                  onClick={() => setActiveTermId(d.id)}
                  className="min-h-[34px] pl-2.5 pr-1.5 text-[12px] font-mono-tabular cursor-pointer"
                  style={{ color: active ? 'var(--fg)' : 'var(--fg-3)' }}
                >
                  {d.name}
                </button>
                <button
                  type="button"
                  aria-label={en ? `Close ${d.name}` : `关闭 ${d.name}`}
                  onClick={() => closeTab(d.id)}
                  className="w-6 h-6 mr-1 inline-flex items-center justify-center rounded cursor-pointer"
                  style={{ color: 'var(--fg-3)' }}
                >
                  ×
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => setTermPickerOpen(true)}
            className="min-h-[30px] px-2 rounded-lg text-[14px] shrink-0 cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            +
          </button>
        </div>
        {openTabs.map((d) => (
          <div key={d.id} className={d.id === activeTermId ? 'flex-1 min-h-0 flex' : 'hidden'}>
            <XtermTerminal
              lang={lang}
              device={d}
              snippets={snippets}
              onBack={onBack}
              onExit={() => {
                onToast(en ? 'Terminal session closed' : '终端会话已结束');
                closeTab(d.id);
              }}
            />
          </div>
        ))}

        <BottomSheet
          open={termPickerOpen}
          title={en ? 'Open terminal' : '打开终端'}
          lang={lang}
          onClose={() => setTermPickerOpen(false)}
        >
          <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
            {devices.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() =>
                  withUnlock(d, () => {
                    setTermTabs((prev) => (prev.includes(d.id) ? prev : [...prev, d.id]));
                    setActiveTermId(d.id);
                    setTermPickerOpen(false);
                  })
                }
                className="w-full min-h-[46px] px-1 flex items-center gap-2 text-left cursor-pointer"
                style={{ color: 'var(--fg)' }}
              >
                <Terminal className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-2)' }} />
                <span className="flex-1 min-w-0 truncate text-[13.5px]">{d.name}</span>
                <span className="text-[11px] font-mono-tabular shrink-0" style={{ color: 'var(--fg-3)' }}>
                  {d.status}
                </span>
              </button>
            ))}
          </div>
        </BottomSheet>
        {unlockDialog}
      </div>
    );
  }

  /* ---------------- 3. Device Detail View ---------------- */
  if (route.view === 'detail' && currentDevice) {
    const dev = currentDevice;
    const isLocalHost = dev.id === LOCAL_HOST_ID;
    const devEnabledAgents = prefs ? getEnabledAgentsForDevice(prefs, dev.id) : enabledAgents;
    const off = dev.status === 'offline';
    const section = route.section || 'over';
    const devAudits = audits.filter((a) => a.dev === dev.name).slice(0, 4);
    const devSessions = sessions.filter((s) => s.device === dev.id);
    const useRemoteFs = !isLocalHost && Boolean(dev.agentConnected || dev.isReal || dev.manual);

    const fileIndices = filePathMap[dev.id] || [];
    const getNode = (): DirNode | null => {
      if (useRemoteFs) return remoteNodeMap[dev.id] || null;
      let cur = dev.files;
      for (const idx of fileIndices) {
        if (!cur || !cur.dirs[idx]) return null;
        cur = cur.dirs[idx];
      }
      return cur;
    };
    const activeNode = getNode();
    const curRemotePath = remotePathMap[dev.id] || '.';
    const runFileOp = (op: 'rename' | 'remove' | 'chmod', path: string, extra?: Record<string, unknown>) => {
      withUnlock(dev, () => {
        void (async () => {
          setFileOpBusy(true);
          try {
            await apiFetch(`/api/devices/${encodeURIComponent(dev.id)}/files/op`, {
              method: 'POST',
              body: JSON.stringify({ op, path, ...extra }),
            });
            await loadRemoteDir(dev.id, curRemotePath);
            onAddAudit(dev.name, en ? `File ${op}: ${path}` : `文件操作 ${op}：${path}`, 'ok');
            onToast(en ? 'Done' : '已完成');
          } catch (err) {
            onToast(err instanceof Error ? err.message : en ? 'Operation failed' : '操作失败', 'err');
          } finally {
            setFileOpBusy(false);
          }
        })();
      });
    };
    const remoteMode = remoteModeMap[dev.id];
    const doctorSteps = buildDoctorSteps(dev, lang, liveProbe);

    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader
          title={dev.name}
          mono
          lang={lang}
          sub={`${dev.os} · ${lz(lang, dev.arch)} · ${dev.machineId}`}
          onBack={onBack}
          right={
            <button
              type="button"
              onClick={() => void runLiveDoctor(dev)}
              aria-label={en ? 'Connection diagnostics' : '连接诊断'}
              className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
              style={{ color: off ? 'var(--err)' : 'var(--ok)' }}
            >
              <Stethoscope className="w-5 h-5" />
            </button>
          }
        />

        <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
          <div className="max-w-5xl mx-auto w-full space-y-3">
          {/* Overview Card */}
          <div className="rounded-2xl border p-3.5" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px] m-0">
              <dt style={{ color: 'var(--fg-2)' }}>{en ? 'Route' : '当前路径'}</dt>
              <dd className="m-0 text-right font-mono-tabular truncate" style={{ color: 'var(--fg)' }}>
                {off ? (en ? 'Offline' : '离线') : `${chLabel(lang, dev.channel)} · ${dev.ip}`}
              </dd>
              <dt style={{ color: 'var(--fg-2)' }}>{en ? 'Latency' : '往返延迟'}</dt>
              <dd className="m-0 text-right font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {off || dev.latency == null ? '—' : `${dev.latency} ms`}
              </dd>
              <dt style={{ color: 'var(--fg-2)' }}>{en ? 'Agent Ver' : 'Agent 版本'}</dt>
              <dd className="m-0 text-right font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {dev.agentVer}
              </dd>
              <dt style={{ color: 'var(--fg-2)' }}>{en ? 'Uptime' : '运行时长'}</dt>
              <dd className="m-0 text-right" style={{ color: 'var(--fg)' }}>
                {lz(lang, dev.uptime)}
              </dd>
              <dt style={{ color: 'var(--fg-2)' }}>{en ? 'Last Active' : '最后活跃'}</dt>
              <dd className="m-0 text-right" style={{ color: 'var(--fg)' }}>
                {lz(lang, dev.lastActive)}
              </dd>
            </dl>

            <div className="mt-3 flex items-center gap-2 min-w-0">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ background: off ? 'var(--offline)' : 'var(--ok)' }}
              />
              <span className="text-[12.5px] truncate" style={{ color: off ? 'var(--err)' : 'var(--fg-2)' }}>
                {lz(lang, dev.diag)}
              </span>
            </div>

            <div className="mt-3 flex gap-2">
              {isLocalHost ? (
                <button
                  type="button"
                  onClick={() => {
                    if (onCreateLocalChat) {
                      const firstId =
                        CLI_AGENTS.find((a) => a.name === dev.agents[0]?.name)?.id ||
                        devEnabledAgents[0] ||
                        'claude';
                      onCreateLocalChat(firstId, '');
                    } else {
                      openAgentSessionModal(dev, dev.agents[0]?.name || 'Claude Code');
                    }
                  }}
                  className="flex-1 min-h-[44px] px-3 rounded-xl font-semibold text-[13.5px] flex items-center justify-center gap-2 cursor-pointer"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  <Terminal className="w-4 h-4" />
                  <span>{en ? 'Open Local Chat' : '发起本机会话'}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => withUnlock(dev, () => onNavigate({ tab: 'devices', view: 'term', id: dev.id }))}
                    className="flex-1 min-h-[44px] px-3 rounded-xl font-semibold text-[13.5px] flex items-center justify-center gap-2 cursor-pointer"
                    style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                  >
                    <Terminal className="w-4 h-4" />
                    <span>{en ? 'Terminal' : '终端'}</span>
                  </button>
                  {!dev.agentConnected && (
                    <button
                      type="button"
                      disabled={off || joiningAgent}
                      onClick={() => void joinAgentOverSsh()}
                      className="min-h-[44px] px-3.5 rounded-xl font-semibold text-[13.5px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                      style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
                    >
                      <Plus className="w-4 h-4" />
                      <span>{joiningAgent ? (en ? 'Joining…' : '接入中…') : (en ? 'Join' : '接入')}</span>
                    </button>
                  )}
                  {dev.agentConnected && (
                    <button
                      type="button"
                      disabled={off}
                      onClick={() => openAgentSessionModal(dev, dev.agents[0]?.name || 'Claude Code')}
                      className="min-h-[44px] px-3.5 rounded-xl border font-medium text-[13.5px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                      style={{ borderColor: 'var(--divider)', background: 'var(--input)', color: 'var(--fg)' }}
                    >
                      <Plus className="w-4 h-4" />
                      <span>{en ? 'New Session' : '新会话'}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* 5-Tab Segmented Switch */}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 p-1 rounded-xl" style={{ background: 'var(--input)' }} role="tablist">
            {(
              [
                ['over', en ? 'Info' : '概览'],
                ['agents', 'Agents'],
                ['sessions', en ? 'Sessions' : '会话'],
                ['files', en ? 'Files' : '文件'],
                ['sec', en ? 'Security' : '安全'],
                ['machine', en ? 'Machine' : '机器'],
              ] as const
            ).map(([k, label]) => {
              const active = section === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onReplaceRoute({ tab: 'devices', view: 'detail', id: dev.id, section: k })}
                  className="min-h-[40px] rounded-lg text-[12px] font-medium cursor-pointer transition-colors"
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

          {/* Tab Panels */}
          {section === 'over' && (
            <div className="space-y-3">
              <div className="rounded-2xl border p-3.5" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
                <div className="text-[12.5px] font-medium mb-2" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'Heartbeat · 24h' : '心跳 · 24 小时'}
                </div>
                <HeartbeatStrip values={dev.heartbeat} tall lang={lang} />
              </div>

              <div className="rounded-2xl border p-3.5" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[12.5px] font-medium" style={{ color: 'var(--fg-2)' }}>
                    {en ? 'Connections' : '连接方式'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate({ tab: 'settings', view: 'channels' })}
                    className="text-[12px] font-semibold cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                  >
                    {en ? 'Manage' : '管理'}
                  </button>
                </div>
                <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                  {dev.endpoints.map((ep, idx) => (
                    <div key={idx} className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium flex items-center gap-1.5" style={{ color: 'var(--fg)' }}>
                          <span>{lz(lang, ep.label)}</span>
                          {ep.active && (
                            <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--ok)' }}>
                              · {en ? 'Active' : '当前使用'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--fg-3)' }}>
                          {ep.url}
                        </div>
                      </div>
                      <span className="text-[11.5px] font-mono-tabular shrink-0" style={{ color: ep.latencyMs ? 'var(--fg-2)' : 'var(--fg-3)' }}>
                        {ep.latencyMs ? `${ep.latencyMs}ms` : (en ? 'Down' : '未通')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border p-3.5" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
                <div className="text-[12.5px] font-medium mb-2" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'Recent Audits' : '本设备最近审计'}
                </div>
                {devAudits.length ? (
                  <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                    {devAudits.map((a, idx) => (
                      <div key={idx} className="py-2 first:pt-0 last:pb-0 flex items-center gap-2.5">
                        <span className="w-[74px] shrink-0 font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
                          {lz(lang, a.t)}
                        </span>
                        <span className="flex-1 min-w-0 text-[12.5px] truncate" style={{ color: 'var(--fg)' }}>
                          {lz(lang, a.act)}
                        </span>
                        <span
                          className="text-[11px] font-mono-tabular px-1.5 py-0.5 rounded"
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
                ) : (
                  <div className="text-[12px] py-2" style={{ color: 'var(--fg-3)' }}>
                    {en ? 'No audit logs' : '本设备暂无审计记录'}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'agents' && (() => {
            const installedNames = new Set((dev.agents || []).map((a) => a.name));
            const installable = new Set(['claude', 'codex', 'gemini', 'opencode', 'copilot']);
            const canInstallOverSsh = Boolean(!isLocalHost && dev.manual && !dev.agentConnected && !off);
            return (
              <div className="rounded-2xl border" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                    {isLocalHost
                      ? (en ? 'Local agents on this PC' : '本机已启用的智能体')
                      : (en ? 'Agents on this computer' : '这台电脑上的 Agent')}
                  </span>
                  <button
                    type="button"
                    disabled={off || agentsScanBusy}
                    onClick={() => void scanAgentsOnDevice()}
                    className="min-h-[30px] px-2.5 rounded-lg text-[11.5px] cursor-pointer disabled:opacity-40"
                    style={{ background: 'var(--input)', color: 'var(--accent)' }}
                  >
                    {agentsScanBusy ? (en ? 'Scanning…' : '探测中…') : (en ? 'Scan' : '重新探测')}
                  </button>
                </div>
                <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                  {(dev.agents || []).map((a, idx) => (
                    <div key={`i-${idx}`} className="px-3.5 py-3 flex items-center gap-2.5">
                      <div className="flex-1 min-w-0">
                        <div className="text-[14px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--fg)' }}>
                          <span>{a.name}</span>
                          <span className="font-mono-tabular text-[11.5px] font-normal" style={{ color: 'var(--fg-3)' }}>
                            {a.ver}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono-tabular truncate mt-0.5" style={{ color: 'var(--fg-3)' }}>
                          {a.path}
                        </div>
                      </div>
                      <span
                        className="text-[11px] font-mono-tabular px-2 py-0.5 rounded shrink-0"
                        style={{ background: 'var(--ok-weak)', color: 'var(--ok)' }}
                      >
                        {en ? 'Installed' : '已安装'}
                      </span>
                      {isLocalHost ? (
                        <button
                          type="button"
                          onClick={() => {
                            const matchedId = CLI_AGENTS.find((c) => c.name === a.name)?.id || 'claude';
                            if (onCreateLocalChat) onCreateLocalChat(matchedId, '');
                            else openAgentSessionModal(dev, a.name);
                          }}
                          className="min-h-[38px] px-3 rounded-xl border text-[12.5px] font-medium shrink-0 cursor-pointer"
                          style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                        >
                          {en ? 'Chat' : '去对话'}
                        </button>
                      ) : dev.agentConnected ? (
                        <button
                          type="button"
                          disabled={off}
                          onClick={() => openAgentSessionModal(dev, a.name)}
                          className="min-h-[38px] px-3 rounded-xl border text-[12.5px] font-medium shrink-0 cursor-pointer disabled:opacity-40"
                          style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                        >
                          {en ? 'Session' : '新会话'}
                        </button>
                      ) : (
                        <span className="text-[11px] shrink-0" style={{ color: 'var(--fg-3)' }}>
                          {en ? 'Needs Sinan' : '需接入司南'}
                        </span>
                      )}
                    </div>
                  ))}
                  {!isLocalHost && CLI_AGENTS.filter((a) => devEnabledAgents.includes(a.id) && a.runnable && !installedNames.has(a.name)).map(
                    (a) => {
                      const busy = installingAgent === a.id;
                      const canInstall = canInstallOverSsh && installable.has(a.id);
                      return (
                        <div key={`m-${a.id}`} className="px-3.5 py-3 flex items-center gap-2.5">
                          <div className="flex-1 min-w-0">
                            <div className="text-[14px] font-semibold" style={{ color: 'var(--fg-2)' }}>
                              {a.name}
                            </div>
                            <div className="text-[11px] mt-0.5" style={{ color: 'var(--fg-3)' }}>
                              {en ? 'Not installed' : '未安装'}
                            </div>
                          </div>
                          {canInstall ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setInstallAgent({ id: a.id, name: a.name })}
                              className="min-h-[34px] px-3 rounded-xl text-[12px] font-semibold shrink-0 cursor-pointer disabled:opacity-40"
                              style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
                            >
                              {busy ? (en ? 'Installing…' : '安装中…') : (en ? 'Install' : '安装')}
                            </button>
                          ) : (
                            <span className="text-[11px] shrink-0" style={{ color: 'var(--fg-3)' }}>
                              {canInstallOverSsh ? (en ? 'Manual install' : '需手动安装') : ''}
                            </span>
                          )}
                        </div>
                      );
                    },
                  )}
                </div>
                {(dev.agents || []).length === 0 && (
                  <div className="px-3.5 pb-3 text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                    {agentsScanBusy
                      ? (en ? 'Scanning…' : '探测中…')
                      : off
                        ? (en ? 'Device offline' : '设备离线')
                        : (en ? 'Nothing detected yet — press Scan' : '还没探测到，点「重新探测」')}
                  </div>
                )}
              </div>
            );
          })()}

          <ConfirmDialog
            open={!!installAgent}
            title={en ? `Install ${installAgent?.name || ''}?` : `安装 ${installAgent?.name || ''}？`}
            description={
              installAgent
                ? en
                  ? `Runs the official install command over SSH on ${dev.name}. This changes that computer.`
                  : `通过 SSH 在 ${dev.name} 上执行官方安装命令。`
                : undefined
            }
            confirmLabel={en ? 'Install' : '安装'}
            lang={lang}
            onCancel={() => setInstallAgent(null)}
            onConfirm={() => {
              const target = installAgent;
              setInstallAgent(null);
              if (target) void installAgentCli(target.id);
            }}
          />

          {section === 'sessions' && (
            <div className="rounded-2xl border overflow-hidden" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
              {devSessions.length ? (
                <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                  {devSessions.map((s) => {
                    const st = sesStatusMeta(lang, s.status);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onOpenSessionChat(s.id)}
                        className="w-full px-3.5 py-3 text-left flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                            {lz(lang, s.name)}
                          </div>
                          <div className="text-[11.5px] font-mono-tabular mt-0.5" style={{ color: 'var(--fg-3)' }}>
                            {s.agent} · {lz(lang, s.updated)}
                          </div>
                        </div>
                        <span
                          className="text-[11px] font-mono-tabular px-2 py-0.5 rounded shrink-0"
                          style={{ background: st.bg, color: st.fg }}
                        >
                          {st.text}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="py-8 px-4 text-center space-y-2">
                  <div className="text-[13.5px] font-medium" style={{ color: 'var(--fg)' }}>
                    {en ? 'No sessions on this device' : '该设备暂无历史会话'}
                  </div>
                  <button
                    type="button"
                    disabled={off}
                    onClick={() => openAgentSessionModal(dev, dev.agents[0]?.name || 'Claude Code')}
                    className="min-h-[38px] px-3.5 rounded-xl border text-[12.5px] font-medium cursor-pointer disabled:opacity-40"
                    style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  >
                    {en ? 'Start first session' : '发起第一条会话'}
                  </button>
                </div>
              )}
            </div>
          )}

          {section === 'sessions' && !dev.agentConnected && (
            <div
              className="mt-3 rounded-2xl border p-3.5 text-[12.5px]"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
            >
              {en
                ? 'SSH only. Install sinan-agent to browse its CLI sessions.'
                : '仅 SSH。装上 sinan-agent 才能浏览会话。'}
            </div>
          )}

          {section === 'sessions' && dev.agentConnected && !isLocalHost && (
            <div className="mt-3 rounded-2xl border overflow-hidden" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {en ? 'CLI sessions on this computer' : '这台电脑上的 CLI 会话'}
                </span>
                <button
                  type="button"
                  disabled={off || cliBusy}
                  onClick={() => {
                    setCliBusy(true);
                    void apiFetch<{ sessions: typeof cliSessions }>(
                      `/api/devices/${encodeURIComponent(dev.id)}/agent-sessions?agent=all`,
                    )
                      .then((r) => {
                        setCliSessions(r.sessions || []);
                        setCliLoaded(true);
                      })
                      .catch((err) => onToast(err instanceof Error ? err.message : 'load failed', 'err'))
                      .finally(() => setCliBusy(false));
                  }}
                  className="min-h-[30px] px-2.5 rounded-lg text-[11.5px] cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--input)', color: 'var(--accent)' }}
                >
                  {cliBusy ? (en ? 'Loading…' : '读取中…') : cliLoaded ? (en ? 'Refresh' : '刷新') : en ? 'Load' : '加载'}
                </button>
              </div>
              {cliLoaded && (
                <>
                  <div className="px-3.5 pb-2">
                    <input
                      value={cliQuery}
                      onChange={(e) => setCliQuery(e.target.value)}
                      placeholder={en ? 'Search content or project' : '搜索内容或项目'}
                      className="w-full min-h-[34px] px-3 rounded-lg border text-[12.5px] outline-none"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                    />
                  </div>
                  <div className="max-h-[320px] overflow-auto sn-scroll divide-y" style={{ borderColor: 'var(--divider)' }}>
                    {cliSessions
                      .filter((cs) => enabledAgents.includes(cs.agent))
                      .filter((cs) => {
                        const q = cliQuery.trim().toLowerCase();
                        if (!q) return true;
                        return `${cs.preview || ''} ${cs.project} ${cs.agent} ${cs.id}`.toLowerCase().includes(q);
                      })
                      .map((cs) => (
                        <div
                          key={`${cs.agent}-${cs.id}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            if (!cs.sourcePath) {
                              onToast(en ? 'Content lives in a database; not viewable yet' : '会话内容在数据库里，暂不支持查看');
                              return;
                            }
                            setCliViewer({ agent: cs.agent, path: cs.sourcePath, title: cs.preview || cs.id });
                            setCliViewerMsgs([]);
                            setCliViewerTruncated(false);
                            setCliViewerQuery('');
                            setCliViewerBusy(true);
                            void apiFetch<{ messages: Array<{ role: string; text: string }>; truncated: boolean }>(
                              `/api/devices/${encodeURIComponent(dev.id)}/agent-session?agent=${encodeURIComponent(cs.agent)}&path=${encodeURIComponent(cs.sourcePath)}`,
                            )
                              .then((r) => {
                                setCliViewerMsgs(r.messages || []);
                                setCliViewerTruncated(Boolean(r.truncated));
                              })
                              .catch((err) => onToast(err instanceof Error ? err.message : 'read failed', 'err'))
                              .finally(() => setCliViewerBusy(false));
                          }}
                          className="px-3.5 py-2.5 flex items-start gap-2 cursor-pointer"
                        >
                          <span
                            className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded shrink-0 mt-0.5"
                            style={{ background: 'var(--input)', color: 'var(--fg-2)' }}
                          >
                            {cs.agent}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] truncate" style={{ color: 'var(--fg)' }}>
                              {cs.preview || cs.id}
                            </div>
                            <div className="text-[10.5px] font-mono-tabular truncate" style={{ color: 'var(--fg-3)' }}>
                              {cs.project} · {new Date(cs.mtime).toLocaleString()}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                withUnlock(dev, () =>
                                  onCreateSession(dev.id, cs.agent, '', cs.cwd || dev.workdirs?.[0], cs.id),
                                );
                              }}
                              className="text-[11px] cursor-pointer"
                              style={{ color: 'var(--accent)' }}
                            >
                              {en ? 'Resume here' : '在这里续接'}
                            </button>
                            {cs.resumeCommand && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onCopy(cs.resumeCommand as string, en ? 'Resume command copied' : '续接命令已复制');
                                }}
                                className="text-[11px] cursor-pointer"
                                style={{ color: 'var(--fg-3)' }}
                              >
                                {en ? 'Copy command' : '复制命令'}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    {!cliSessions.length && (
                      <div className="py-6 text-center text-[12.5px]" style={{ color: 'var(--fg-3)' }}>
                        {en ? 'No CLI sessions found' : '没有找到 CLI 会话'}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {section === 'files' && (
            <div className="rounded-2xl border p-3.5" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
              {isLocalHost ? (
                <div className="space-y-2.5 py-2">
                  <div className="text-[13.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                    {en ? 'Local Workspaces' : '本机工作目录'}
                  </div>
                  <div className="space-y-1.5">
                    {dev.workdirs.map((w) => (
                      <div
                        key={w}
                        className="px-3 py-2 rounded-xl border font-mono-tabular text-[12px] truncate"
                        style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                      >
                        {w}
                      </div>
                    ))}
                  </div>
                  <p className="text-[12px] m-0" style={{ color: 'var(--fg-3)' }}>
                    {en
                      ? 'Ask Chat or a local agent to read and edit files here.'
                      : '在「会话」里让模型或本机智能体读写文件。'}
                  </p>
                </div>
              ) : useRemoteFs ? (
                <>
                  <input
                    ref={uploadInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const targetPath = joinRemotePath(curRemotePath, file.name);
                      if (remoteMode !== 'wss') {
                        const xhr = new XMLHttpRequest();
                        xhr.open(
                          'POST',
                          `/api/devices/${encodeURIComponent(dev.id)}/files/upload-stream?path=${encodeURIComponent(targetPath)}`,
                        );
                        const token = getAuthToken();
                        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
                        setFileProgress({ kind: 'up', name: file.name, pct: 0 });
                        xhr.upload.onprogress = (ev) => {
                          if (ev.lengthComputable) {
                            setFileProgress({ kind: 'up', name: file.name, pct: Math.round((ev.loaded / ev.total) * 100) });
                          }
                        };
                        xhr.onload = () => {
                          setFileProgress(null);
                          if (xhr.status >= 200 && xhr.status < 300) {
                            onAddAudit(dev.name, en ? `Upload ${file.name}` : `上传文件 ${file.name}`, 'ok');
                            onToast(en ? `Uploaded ${file.name}` : `已上传 ${file.name}`);
                            void loadRemoteDir(dev.id, curRemotePath);
                          } else {
                            onToast(en ? 'Upload failed' : '上传失败', 'err');
                          }
                        };
                        xhr.onerror = () => {
                          setFileProgress(null);
                          onToast(en ? 'Upload failed' : '上传失败', 'err');
                        };
                        xhr.send(file);
                        return;
                      }
                      if (file.size > 2 * 1024 * 1024) {
                        onToast(en ? 'Max 2MB per upload' : '单文件上限 2MB', 'warn');
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = async () => {
                        try {
                          const dataUrl = String(reader.result || '');
                          const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
                          await apiFetch(`/api/devices/${encodeURIComponent(dev.id)}/files/upload`, {
                            method: 'POST',
                            body: JSON.stringify({ path: targetPath, contentBase64: b64 }),
                          });
                          onAddAudit(dev.name, en ? `Upload ${file.name}` : `上传文件 ${file.name}`, 'ok');
                          onToast(en ? `Uploaded ${file.name}` : `已上传 ${file.name}`);
                          void loadRemoteDir(dev.id, curRemotePath);
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : en ? 'Upload failed' : '上传失败', 'err');
                        }
                      };
                      reader.readAsDataURL(file);
                    }}
                  />

                  <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--divider)' }}>
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span
                        className="px-1.5 py-0.5 rounded font-mono-tabular text-[10px] font-semibold shrink-0"
                        style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
                      >
                        {remoteMode === 'wss' ? 'WSS FS' : 'SFTP'}
                      </span>
                      <span className="font-mono-tabular text-[12px] truncate" style={{ color: 'var(--fg)' }}>
                        {curRemotePath}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => withUnlock(dev, () => void loadRemoteDir(dev.id, parentRemotePath(curRemotePath)))}
                        className="px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer"
                        style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                      >
                        {en ? 'Up' : '上级'}
                      </button>
                      <button
                        type="button"
                        onClick={() => withUnlock(dev, () => void loadRemoteDir(dev.id, curRemotePath))}
                        aria-label={en ? 'Refresh' : '刷新'}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-lg border cursor-pointer"
                        style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${remoteLoading ? 'sn-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {remoteError ? (
                    <div className="py-6 text-center space-y-2">
                      <AlertTriangle className="w-7 h-7 mx-auto" style={{ color: 'var(--err)' }} />
                      <div className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                        {en ? 'Remote filesystem unavailable' : '无法读取远程目录'}
                      </div>
                      <p className="text-[12px] font-mono-tabular m-0 break-all" style={{ color: 'var(--err)' }}>
                        {remoteError}
                      </p>
                      <div className="flex justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => withUnlock(dev, () => void loadRemoteDir(dev.id, curRemotePath))}
                          className="min-h-[38px] px-3 rounded-xl border text-[12.5px] font-medium cursor-pointer"
                          style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                        >
                          {en ? 'Retry' : '重试'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void runLiveDoctor(dev)}
                          className="min-h-[38px] px-3 rounded-xl text-[12.5px] font-semibold cursor-pointer"
                          style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
                        >
                          {en ? 'Doctor' : '连接诊断'}
                        </button>
                      </div>
                    </div>
                  ) : activeNode ? (
                    <>
                      <div className="flex gap-2 my-2">
                        <button
                          type="button"
                          onClick={() => withUnlock(dev, () => uploadInputRef.current?.click())}
                          className="min-h-[38px] px-3 rounded-xl border text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{en ? 'Upload' : '上传'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMkdirName('');
                            setMkdirErr('');
                            setMkdirOpen(true);
                          }}
                          className="min-h-[38px] px-3 rounded-xl border text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          <span>{en ? 'New Folder' : '新建文件夹'}</span>
                        </button>
                      </div>

                      {fileProgress && (
                        <div className="mb-2 space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono-tabular" style={{ color: 'var(--fg-3)' }}>
                            <span className="truncate">
                              {fileProgress.kind === 'up' ? (en ? 'Uploading ' : '上传 ') : (en ? 'Downloading ' : '下载 ')}
                              {fileProgress.name}
                            </span>
                            <span className="shrink-0 ml-2">{fileProgress.pct >= 0 ? `${fileProgress.pct}%` : '…'}</span>
                          </div>
                          <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--input)' }}>
                            <div
                              className="h-full transition-all"
                              style={{
                                width: fileProgress.pct >= 0 ? `${Math.max(2, fileProgress.pct)}%` : '100%',
                                background: 'var(--accent)',
                                opacity: fileProgress.pct >= 0 ? 1 : 0.4,
                              }}
                            />
                          </div>
                        </div>
                      )}

                      <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                        {activeNode.dirs.map((dir, i) => (
                          <div
                            key={`rd-${dir.name}-${i}`}
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              withUnlock(dev, () => void loadRemoteDir(dev.id, joinRemotePath(curRemotePath, dir.name)))
                            }
                            className="w-full min-h-[50px] py-2 flex items-center gap-2.5 text-left cursor-pointer"
                          >
                            <Folder className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
                            <div className="flex-1 min-w-0 font-mono-tabular text-[13.5px] truncate" style={{ color: 'var(--fg)' }}>
                              {dir.name}
                            </div>
                            <button
                              type="button"
                              aria-label={en ? `More for ${dir.name}` : `${dir.name} 更多操作`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEntryMenu({ name: dir.name, isDir: true, parent: curRemotePath });
                              }}
                              className="w-8 h-8 inline-flex items-center justify-center rounded-lg shrink-0 cursor-pointer"
                              style={{ color: 'var(--fg-3)' }}
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>
                            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
                          </div>
                        ))}
                        {activeNode.files.map((f, i) => (
                          <div
                            key={`rf-${f.name}-${i}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => setFileMenuIdx(i)}
                            className="w-full min-h-[50px] py-2 flex items-center gap-2.5 text-left cursor-pointer"
                          >
                            <FileText className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
                            <div className="flex-1 min-w-0">
                              <div className="font-mono-tabular text-[13.5px] truncate" style={{ color: 'var(--fg)' }}>
                                {f.name}
                              </div>
                              <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
                                {f.size} · {lz(lang, f.mtime)}
                              </div>
                            </div>
                            <button
                              type="button"
                              aria-label={en ? `More for ${f.name}` : `${f.name} 更多操作`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEntryMenu({ name: f.name, isDir: false, parent: curRemotePath });
                              }}
                              className="w-8 h-8 inline-flex items-center justify-center rounded-lg shrink-0 cursor-pointer"
                              style={{ color: 'var(--fg-3)' }}
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>
                            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
                          </div>
                        ))}
                        {!activeNode.dirs.length && !activeNode.files.length && (
                          <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
                            {en ? 'Empty directory' : '此目录为空'}
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
                      {remoteLoading ? (en ? 'Loading remote directory…' : '正在读取远程目录…') : (en ? 'Tap Refresh to load' : '点击刷新读取目录')}
                    </div>
                  )}
                </>
              ) : off || !activeNode ? (
                <div className="py-6 text-center space-y-2.5">
                  <AlertTriangle className="w-7 h-7 mx-auto" style={{ color: 'var(--fg-3)' }} />
                  <div className="text-[14px] font-semibold" style={{ color: 'var(--fg)' }}>
                    {en ? 'Device Offline' : '设备离线'}
                  </div>
                  <p className="text-[12.5px] m-0" style={{ color: 'var(--fg-2)' }}>
                    {en
                      ? 'Device offline.'
                      : '设备离线，暂时读不了文件。'}
                  </p>
                  <div className="flex justify-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={retryingOffline}
                      onClick={() => {
                        setRetryingOffline(true);
                        void (async () => {
                          try {
                            const res = onProbeDevice ? await onProbeDevice(dev.id) : { ok: false, latencyMs: 0 };
                            onToast(
                              res.ok
                                ? en
                                  ? `Reachable (${res.latencyMs}ms)`
                                  : `设备可达 (${res.latencyMs}ms)`
                                : en
                                  ? 'Still offline, check Doctor'
                                  : '设备仍离线，建议点开 Doctor 诊断',
                              res.ok ? 'ok' : 'err',
                            );
                          } finally {
                            setRetryingOffline(false);
                          }
                        })();
                      }}
                      className="min-h-[40px] px-3.5 rounded-xl border text-[13px] font-medium flex items-center gap-1.5 cursor-pointer"
                      style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${retryingOffline ? 'sn-spin' : ''}`} />
                      <span>{retryingOffline ? (en ? 'Retrying' : '重试中') : (en ? 'Retry' : '重试')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void runLiveDoctor(dev)}
                      className="min-h-[40px] px-3.5 rounded-xl text-[13px] font-semibold cursor-pointer"
                      style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
                    >
                      {en ? 'Diagnostics' : '查看诊断'}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Demo Breadcrumb */}
                  <div className="no-scrollbar flex items-center gap-1 overflow-x-auto pb-1 font-mono-tabular text-[12.5px]">
                    <button
                      type="button"
                      onClick={() => setFilePathMap((m) => ({ ...m, [dev.id]: [] }))}
                      className="min-h-[36px] px-2 rounded-lg cursor-pointer shrink-0"
                      style={{
                        color: 'var(--fg)',
                        fontWeight: fileIndices.length ? 500 : 600,
                      }}
                    >
                      {en ? 'Root' : '根目录'}
                    </button>
                    {fileIndices.map((dirIdx, pos) => {
                      let ptr = dev.files!;
                      for (let i = 0; i <= pos; i++) ptr = ptr.dirs[fileIndices[i]];
                      const isLast = pos === fileIndices.length - 1;
                      return (
                        <React.Fragment key={`${pos}-${dirIdx}`}>
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-3)' }} />
                          <button
                            type="button"
                            onClick={() => setFilePathMap((m) => ({ ...m, [dev.id]: fileIndices.slice(0, pos + 1) }))}
                            className="min-h-[36px] px-2 rounded-lg cursor-pointer shrink-0"
                            style={{
                              color: isLast ? 'var(--fg)' : 'var(--accent)',
                              fontWeight: isLast ? 600 : 500,
                            }}
                          >
                            {ptr.name}
                          </button>
                        </React.Fragment>
                      );
                    })}
                  </div>

                  {/* Demo Actions */}
                  <div className="flex gap-2 my-2">
                    <button
                      type="button"
                      onClick={() =>
                        withUnlock(dev, () => {
                          const nextName = `upload-${activeNode.files.length + 1}.log`;
                          onUpdateDevice(dev.id, (prev) => {
                            const clone = structuredClone(prev);
                            let n = clone.files!;
                            for (const idx of fileIndices) n = n.dirs[idx];
                            n.files.push({
                              name: nextName,
                              size: `${Math.ceil(Math.random() * 800 + 20)} KB`,
                              mtime: en ? 'Just now' : '刚刚',
                            });
                            return clone;
                          });
                          onAddAudit(dev.name, en ? `Stream upload ${nextName}` : `白名单流式上传 ${nextName}`, 'ok');
                          onToast(en ? `Uploaded ${nextName}` : `已上传 ${nextName}`);
                        })
                      }
                      className="min-h-[38px] px-3 rounded-xl border text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{en ? 'Upload' : '上传'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMkdirName('');
                        setMkdirErr('');
                        setMkdirOpen(true);
                      }}
                      className="min-h-[38px] px-3 rounded-xl border text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>{en ? 'New Folder' : '新建文件夹'}</span>
                    </button>
                  </div>

                  {/* Demo Entries */}
                  <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                    {activeNode.dirs.map((dir, i) => (
                      <button
                        key={`d-${dir.name}-${i}`}
                        type="button"
                        onClick={() =>
                          setFilePathMap((m) => ({
                            ...m,
                            [dev.id]: [...(m[dev.id] || []), i],
                          }))
                        }
                        className="w-full min-h-[52px] py-2 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <Folder className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <div className="flex-1 min-w-0">
                          <div className="font-mono-tabular text-[13.5px] truncate" style={{ color: 'var(--fg)' }}>
                            {dir.name}
                          </div>
                          <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
                            {en ? `Folder · ${dir.dirs.length + dir.files.length} items` : `目录 · ${dir.dirs.length + dir.files.length} 项`}
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
                      </button>
                    ))}
                    {activeNode.files.map((f, i) => (
                      <button
                        key={`f-${f.name}-${i}`}
                        type="button"
                        onClick={() => setFileMenuIdx(i)}
                        className="w-full min-h-[52px] py-2 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <FileText className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
                        <div className="flex-1 min-w-0">
                          <div className="font-mono-tabular text-[13.5px] truncate" style={{ color: 'var(--fg)' }}>
                            {f.name}
                          </div>
                          <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
                            {f.size} · {lz(lang, f.mtime)}
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
                      </button>
                    ))}
                    {!activeNode.dirs.length && !activeNode.files.length && (
                      <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
                        {en ? 'Empty directory' : '此目录为空'}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {section === 'machine' && (
            <MachinePanel
              key={dev.machineId}
              machineId={dev.machineId}
              lang={lang}
              onToast={onToast}
              onPurged={onBack}
              deviceId={dev.id}
              onBound={(machineId) => onUpdateDevice(dev.id, (d) => ({ ...d, machineId }))}
            />
          )}

          {section === 'sec' && (
            isLocalHost ? (
              <div className="rounded-2xl border p-4 text-[13px]" style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}>
                {en
                  ? 'Local hub host. Permissions follow the system user and Chat Control.'
                  : '本机节点，权限由系统账户和会话控制模式决定。'}
              </div>
            ) : (
            <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
                    {en ? 'Extended Execution' : '允许扩展执行（Agent 续聊）'}
                  </div>
                  <div className="text-[12px] mt-0.5" style={{ color: 'var(--fg-2)' }}>
                    {en
                      ? 'Allow Agents on this device to modify files and run commands'
                      : '开启后，这台机器上的 Agent 可以改文件并执行命令'}
                  </div>
                </div>
                <ToggleSwitch
                  checked={dev.sec.extExec}
                  disabled={off || dev.sec.revoked}
                  label={en ? 'Extended execution' : '允许扩展执行'}
                  onChange={(next) => {
                    if (next) {
                      setExtConfirmOpen(true);
                    } else {
                      onUpdateDevice(dev.id, (p) => ({ ...p, sec: { ...p.sec, extExec: false } }));
                      onAddAudit(dev.name, en ? 'Disabled extended exec' : '关闭扩展执行', 'ok');
                      onToast(en ? 'Extended exec disabled' : '已关闭扩展执行');
                    }
                  }}
                />
              </div>

              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
                    {en ? 'Read-only outside whitelist' : '白名单外只读'}
                  </div>
                  <div className="text-[12px] mt-0.5" style={{ color: 'var(--fg-2)' }}>
                    {en
                      ? 'Block writes to paths outside the allowed directories'
                      : '未列入白名单的路径一律禁止写入'}
                  </div>
                </div>
                <ToggleSwitch
                  checked={dev.sec.roOutside}
                  disabled={off || dev.sec.revoked}
                  label={en ? 'Read-only outside whitelist' : '白名单外只读'}
                  onChange={(next) => {
                    onUpdateDevice(dev.id, (p) => ({ ...p, sec: { ...p.sec, roOutside: next } }));
                    onToast(
                      next
                        ? (en ? 'Read-only outside whitelist on' : '已开启白名单外只读')
                        : (en ? 'Writes allowed outside whitelist' : '已放开白名单外写入'),
                      next ? 'ok' : 'warn',
                    );
                  }}
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setRenameVal(dev.name);
                  setRenameOpen(true);
                }}
                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div>
                  <div className="text-[14.5px]" style={{ color: 'var(--fg)' }}>
                    {en ? 'Rename Device' : '修改设备备注名'}
                  </div>
                  <div className="text-[12px] mt-0.5" style={{ color: 'var(--fg-2)' }}>
                    {en ? `Current: ${dev.name}` : `当前：${dev.name}`}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4" style={{ color: 'var(--fg-3)' }} />
              </button>

              <button
                type="button"
                onClick={() => setRevokeOpen(true)}
                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                style={{ color: 'var(--err)' }}
              >
                <div>
                  <div className="text-[14.5px] font-medium">{en ? 'Revoke Device Token' : '吊销设备令牌'}</div>
                  <div className="text-[12px] opacity-80 mt-0.5">
                    {en ? 'Disconnect immediately; re-pair to restore' : '立即断开连接，重新配对才能恢复'}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setRemoveOpen(true)}
                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                style={{ color: 'var(--err)' }}
              >
                <div>
                  <div className="text-[14.5px] font-medium">{en ? 'Remove Device' : '移除设备'}</div>
                  <div className="text-[12px] opacity-80 mt-0.5">
                    {en ? 'Remove from console only; device stays intact' : '仅从控制台移除，不动设备本身'}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            )
          )}
          </div>
        </div>

        {/* Doctor 5-step Diagnostics */}
        <BottomSheet
          open={doctorOpen}
          title={probingDoctor ? `Doctor · ${dev.name} (${en ? 'Probing…' : '测速中…'})` : `Doctor · ${dev.name}`}
          lang={lang}
          onClose={() => setDoctorOpen(false)}
        >
          <div className="space-y-2.5">
            {doctorSteps.map((st, idx) => (
              <div
                key={idx}
                className="rounded-xl border p-3"
                style={{ background: 'var(--input)', borderColor: st.ok ? 'var(--divider)' : 'var(--err)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                    {idx + 1}. {st.stage}
                  </span>
                  <span
                    className="text-[11px] font-mono-tabular px-2 py-0.5 rounded"
                    style={{
                      background: st.ok ? 'var(--ok-weak)' : 'var(--err-weak)',
                      color: st.ok ? 'var(--ok)' : 'var(--err)',
                    }}
                  >
                    {st.ok ? (en ? 'Pass' : '通过') : (en ? 'Fail' : '异常')}
                  </span>
                </div>
                <div className="mt-1 text-[12.5px]" style={{ color: 'var(--fg-2)' }}>
                  <strong style={{ color: 'var(--fg)' }}>{en ? 'Status: ' : '发生了什么：'}</strong>
                  {st.summary}
                </div>
                {st.why && (
                  <div className="mt-1 text-[12px]" style={{ color: 'var(--fg-2)' }}>
                    <strong>{en ? 'Cause: ' : '为什么：'}</strong>
                    {st.why}
                  </div>
                )}
                {st.next && (
                  <div className="mt-1 text-[12px] font-medium" style={{ color: 'var(--accent)' }}>
                    {en ? 'Next: ' : '下一步：'}{st.next}
                  </div>
                )}
              </div>
            ))}
          </div>
        </BottomSheet>

        {/* New Session Dialog */}
        <ConfirmDialog
          open={!!agentSessModal}
          title={en ? 'New Session' : '新建会话'}
          confirmLabel={en ? 'Start' : '启动会话'}
          lang={lang}
          onCancel={() => setAgentSessModal(null)}
          onConfirm={() => {
            if (!agentSessModal) return;
            setAgentSessModal(null);
            onCreateSession(dev.id, agentSessAgentId, '', agentSessCwd, agentSessResumeId || undefined);
          }}
        >
          <div className="space-y-3">
            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                Workspace
              </label>
              <select
                value={agentSessCwd}
                onChange={(e) => setAgentSessCwd(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13px]"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              >
                {(dev.workdirs.length
                  ? dev.workdirs
                  : [dev.os === 'Windows' ? `C:\\Users\\${dev.user}` : `/home/${dev.user || 'root'}`]
                ).map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                Agent
              </label>
              <select
                value={agentSessAgentId}
                onChange={(e) => {
                  setAgentSessAgentId(e.target.value);
                  setAgentSessResumeId('');
                  setClaudeSessList([]);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px]"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              >
                {CLI_AGENTS.filter((a) => a.runnable && devEnabledAgents.includes(a.id)).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            {['claude', 'pi', 'codex'].includes(agentSessAgentId) && claudeSessList.length > 0 && (
              <div>
                <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'Resume an existing session' : '继续已有的会话（可选）'}
                </label>
                <select
                  value={agentSessResumeId}
                  onChange={(e) => setAgentSessResumeId(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[12.5px]"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                >
                  <option value="">{en ? 'New session' : '新会话'}</option>
                  {claudeSessList.map((cs) => (
                    <option key={cs.id} value={cs.id}>
                      {(cs.preview || cs.id.slice(0, 8)).slice(0, 40)} · {cs.project.replace(/^-/, '')} · {new Date(cs.mtime).toLocaleString()}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </ConfirmDialog>

        <ConfirmDialog
          open={extConfirmOpen}
          title={en ? 'Enable extended execution?' : '开启扩展执行权限？'}
          description={
            en
              ? 'Agents on this device will be able to edit whitelisted files and execute commands. All actions are audited.'
              : '开启后，Agent 可修改白名单文件、执行命令，并记录审计日志。'
          }
          confirmLabel={en ? 'Enable' : '确认开启'}
          lang={lang}
          danger
          onCancel={() => setExtConfirmOpen(false)}
          onConfirm={() => {
            setExtConfirmOpen(false);
            onUpdateDevice(dev.id, (p) => ({ ...p, sec: { ...p.sec, extExec: true } }));
            onAddAudit(dev.name, en ? 'Extended exec enabled' : '允许扩展执行', 'warn');
            onToast(en ? 'Extended exec enabled' : '已开启扩展执行', 'warn');
          }}
        />

        <BottomSheet
          open={fileMenuIdx !== null && !!activeNode?.files[fileMenuIdx]}
          title={fileMenuIdx !== null && activeNode?.files[fileMenuIdx] ? activeNode.files[fileMenuIdx].name : ''}
          lang={lang}
          onClose={() => setFileMenuIdx(null)}
        >
          {fileMenuIdx !== null && activeNode?.files[fileMenuIdx] && (
            <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
              {useRemoteFs && (
                <button
                  type="button"
                  onClick={() => {
                    const fname = activeNode.files[fileMenuIdx].name;
                    const targetPath = joinRemotePath(curRemotePath, fname);
                    setFileMenuIdx(null);
                    withUnlock(dev, () => {
                      void (async () => {
                        try {
                          const data = await apiFetch<{ content: string; truncated: boolean }>(
                            `/api/devices/${encodeURIComponent(dev.id)}/files/read?path=${encodeURIComponent(targetPath)}`,
                          );
                          setFilePreview({ name: fname, content: data.content, truncated: data.truncated });
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : en ? 'Read failed' : '读取失败', 'err');
                        }
                      })();
                    });
                  }}
                  className="w-full min-h-[48px] text-left px-1 text-[14.5px] font-medium flex items-center justify-between cursor-pointer"
                  style={{ color: 'var(--fg)' }}
                >
                  <span className="inline-flex items-center gap-2">
                    <Eye className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>{en ? 'View Text Preview' : '预览文本内容'}</span>
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const fname = activeNode.files[fileMenuIdx].name;
                  setFileMenuIdx(null);
                  withUnlock(dev, () => {
                    void (async () => {
                      if (!useRemoteFs) {
                        onAddAudit(dev.name, en ? `Download ${fname}` : `白名单文件下载 ${fname}`, 'ok');
                        onToast(en ? `Downloading ${fname}` : `已开始下载 ${fname}`);
                        return;
                      }
                      const targetPath = joinRemotePath(curRemotePath, fname);
                      const token = getAuthToken();
                      if (isNativeApp()) {
                        // 原生 App：WebView 不会处理 Blob 下载，换成一次性链接交给系统下载管理器
                        try {
                          const { url } = await apiFetch<{ url: string }>(
                            `/api/devices/${encodeURIComponent(dev.id)}/files/download-token`,
                            { method: 'POST', body: JSON.stringify({ path: targetPath }) },
                          );
                          setFileProgress(null);
                          window.location.href = url;
                          onAddAudit(dev.name, en ? `Download ${fname}` : `远程下载 ${fname}`, 'ok');
                          onToast(en ? `Downloading ${fname}` : `已开始下载 ${fname}`);
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : en ? 'Download failed' : '下载失败', 'err');
                        }
                        return;
                      }
                      const xhr = new XMLHttpRequest();
                      xhr.open(
                        'GET',
                        `/api/devices/${encodeURIComponent(dev.id)}/files/download?path=${encodeURIComponent(targetPath)}`,
                      );
                      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
                      xhr.responseType = 'blob';
                      setFileProgress({ kind: 'down', name: fname, pct: 0 });
                      xhr.onprogress = (ev) => {
                        setFileProgress({
                          kind: 'down',
                          name: fname,
                          pct: ev.lengthComputable ? Math.round((ev.loaded / ev.total) * 100) : -1,
                        });
                      };
                      xhr.onload = () => {
                        setFileProgress(null);
                        if (xhr.status < 200 || xhr.status >= 300) {
                          onToast(en ? 'Download failed' : '下载失败', 'err');
                          return;
                        }
                        const url = URL.createObjectURL(xhr.response as Blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = fname;
                        document.body.appendChild(a);
                        a.click();
                        a.remove();
                        URL.revokeObjectURL(url);
                        onAddAudit(dev.name, en ? `Download ${fname}` : `远程下载 ${fname}`, 'ok');
                      };
                      xhr.onerror = () => {
                        setFileProgress(null);
                        onToast(en ? 'Download failed' : '下载失败', 'err');
                      };
                      xhr.send();
                    })();
                  });
                }}
                className="w-full min-h-[48px] text-left px-1 text-[14.5px] font-medium flex items-center justify-between cursor-pointer"
                style={{ color: 'var(--fg)' }}
              >
                <span className="inline-flex items-center gap-2">
                  <Download className="w-4 h-4" style={{ color: 'var(--fg-2)' }} />
                  <span>{en ? 'Download to device' : '下载到本机'}</span>
                </span>
                <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
                  {activeNode.files[fileMenuIdx].size}
                </span>
              </button>
              {!useRemoteFs && (
                <button
                  type="button"
                  onClick={() => {
                    const idx = fileMenuIdx;
                    setFileMenuIdx(null);
                    setFileDelIdx(idx);
                  }}
                  className="w-full min-h-[48px] text-left px-1 text-[14.5px] font-medium cursor-pointer"
                  style={{ color: 'var(--err)' }}
                >
                  {en ? 'Delete file' : '删除文件'}
                </button>
              )}
            </div>
          )}
        </BottomSheet>

        <BottomSheet
          open={!!filePreview}
          title={filePreview?.name || ''}
          lang={lang}
          onClose={() => setFilePreview(null)}
          rightSlot={
            filePreview ? (
              <button
                type="button"
                onClick={() => onCopy(filePreview.content, en ? 'Copied content' : '已复制内容')}
                className="px-2.5 py-1.5 text-[12px] font-semibold cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                {en ? 'Copy' : '复制'}
              </button>
            ) : null
          }
        >
          {filePreview && (
            <div className="space-y-2">
              {filePreview.truncated && (
                <div className="text-[11.5px]" style={{ color: 'var(--warn)' }}>
                  {en ? 'Large file truncated to 128KB preview' : '文件较大，仅展示前 128KB'}
                </div>
              )}
              <pre
                className="rounded-xl border p-3 text-[11.5px] leading-relaxed font-mono-tabular overflow-auto max-h-[420px] whitespace-pre-wrap break-all"
                style={{ background: 'var(--code-bg)', borderColor: 'var(--kbd-border)', color: 'var(--code-fg)' }}
              >
                {filePreview.content || (en ? '(empty file)' : '（空文件）')}
              </pre>
            </div>
          )}
        </BottomSheet>

        <ConfirmDialog
          open={fileDelIdx !== null && !!activeNode?.files[fileDelIdx]}
          title={en ? 'Delete file?' : '删除文件？'}
          description={
            fileDelIdx !== null && activeNode?.files[fileDelIdx] ? (
              <span>
                <span className="font-mono-tabular">{activeNode.files[fileDelIdx].name}</span>{' '}
                {en ? 'cannot be recovered and will be logged.' : '删除后无法恢复，并会写入审计记录。'}
              </span>
            ) : undefined
          }
          confirmLabel={en ? 'Delete' : '删除'}
          lang={lang}
          danger
          onCancel={() => setFileDelIdx(null)}
          onConfirm={() => {
            if (fileDelIdx === null || !activeNode?.files[fileDelIdx]) return;
            const targetName = activeNode.files[fileDelIdx].name;
            const idx = fileDelIdx;
            withUnlock(dev, () => {
              onUpdateDevice(dev.id, (prev) => {
                const clone = structuredClone(prev);
                let n = clone.files!;
                for (const i of fileIndices) n = n.dirs[i];
                n.files.splice(idx, 1);
                return clone;
              });
              onAddAudit(dev.name, en ? `Deleted ${targetName}` : `删除文件 ${targetName}`, 'warn');
              onToast(en ? 'Deleted' : '已删除');
              setFileDelIdx(null);
            });
          }}
        />

        <ConfirmDialog
          open={mkdirOpen}
          title={en ? 'New Folder' : '新建文件夹'}
          confirmLabel={en ? 'Create' : '创建'}
          lang={lang}
          onCancel={() => setMkdirOpen(false)}
          onConfirm={() => {
            const name = mkdirName.trim();
            if (!name) {
              setMkdirErr(en ? 'Folder name is required' : '文件夹名称不能为空');
              return;
            }
            if (activeNode?.dirs.some((d) => d.name === name)) {
              setMkdirErr(en ? 'Folder already exists' : '该目录已存在');
              return;
            }
            withUnlock(dev, () => {
              if (useRemoteFs) {
                void (async () => {
                  try {
                    await apiFetch(`/api/devices/${encodeURIComponent(dev.id)}/files/mkdir`, {
                      method: 'POST',
                      body: JSON.stringify({ path: joinRemotePath(curRemotePath, name) }),
                    });
                    onAddAudit(dev.name, en ? `Created folder ${name}` : `新建文件夹 ${name}`, 'ok');
                    onToast(en ? 'Created' : '已创建');
                    setMkdirOpen(false);
                    void loadRemoteDir(dev.id, curRemotePath);
                  } catch (err) {
                    setMkdirErr(err instanceof Error ? err.message : en ? 'Create failed' : '创建失败');
                  }
                })();
                return;
              }
              onUpdateDevice(dev.id, (prev) => {
                const clone = structuredClone(prev);
                let n = clone.files!;
                for (const idx of fileIndices) n = n.dirs[idx];
                n.dirs.push({ name, dirs: [], files: [] });
                return clone;
              });
              onAddAudit(dev.name, en ? `Created folder ${name}` : `新建文件夹 ${name}`, 'ok');
              onToast(en ? 'Created' : '已创建');
              setMkdirOpen(false);
            });
          }}
        >
          <div>
            <input
              value={mkdirName}
              onChange={(e) => {
                setMkdirName(e.target.value);
                setMkdirErr('');
              }}
              placeholder={en ? 'e.g. scripts' : '例如：scripts'}
              className="w-full min-h-[44px] px-3 rounded-xl border font-mono-tabular text-[13.5px] outline-none"
              style={{
                background: 'var(--input)',
                borderColor: mkdirErr ? 'var(--err)' : 'var(--divider)',
                color: 'var(--fg)',
              }}
            />
            {mkdirErr && (
              <div className="mt-1 text-[12px]" style={{ color: 'var(--err)' }}>
                {mkdirErr}
              </div>
            )}
          </div>
        </ConfirmDialog>

        <ConfirmDialog
          open={renameOpen}
          title={en ? 'Rename Device' : '修改设备备注名'}
          confirmLabel={en ? 'Save' : '保存'}
          lang={lang}
          onCancel={() => setRenameOpen(false)}
          onConfirm={() => {
            const val = renameVal.trim();
            if (!val) return;
            onUpdateDevice(dev.id, (p) => ({ ...p, name: val }));
            onToast(en ? 'Saved' : '已保存');
            setRenameOpen(false);
          }}
        >
          <input
            value={renameVal}
            onChange={(e) => setRenameVal(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border font-mono-tabular text-[13.5px] outline-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
        </ConfirmDialog>

        <ConfirmDialog
          open={revokeOpen}
          title={en ? 'Revoke device token?' : '吊销设备令牌？'}
          description={
            en
              ? `${dev.name} will disconnect immediately and must be connected again.`
              : `${dev.name} 会立即断开全部连接，需重新接入才能恢复。`
          }
          confirmLabel={en ? 'Revoke' : '吊销'}
          lang={lang}
          danger
          onCancel={() => setRevokeOpen(false)}
          onConfirm={() => {
            setRevokeOpen(false);
            onRevokeDevice(dev.id);
          }}
        />

        <BottomSheet
          open={!!entryMenu}
          title={entryMenu?.name || ''}
          lang={lang}
          onClose={() => setEntryMenu(null)}
        >
          <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
            <button
              type="button"
              onClick={() => {
                if (!entryMenu) return;
                setRenameValue(entryMenu.name);
                setRenameTarget({ name: entryMenu.name, parent: entryMenu.parent });
                setEntryMenu(null);
              }}
              className="w-full min-h-[46px] px-1 text-left text-[14px] cursor-pointer"
              style={{ color: 'var(--fg)' }}
            >
              {en ? 'Rename' : '重命名'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!entryMenu) return;
                setChmodValue('644');
                setChmodTarget({ name: entryMenu.name, parent: entryMenu.parent });
                setEntryMenu(null);
              }}
              className="w-full min-h-[46px] px-1 text-left text-[14px] cursor-pointer"
              style={{ color: 'var(--fg)' }}
            >
              {en ? 'Permissions' : '权限'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!entryMenu) return;
                setDeleteTarget(entryMenu);
                setEntryMenu(null);
              }}
              className="w-full min-h-[46px] px-1 text-left text-[14px] cursor-pointer"
              style={{ color: 'var(--err)' }}
            >
              {en ? 'Delete' : '删除'}
            </button>
          </div>
        </BottomSheet>

        <BottomSheet
          open={!!renameTarget}
          title={en ? 'Rename' : '重命名'}
          lang={lang}
          onClose={() => setRenameTarget(null)}
        >
          <div className="space-y-3 pb-2">
            <input
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <button
              type="button"
              disabled={fileOpBusy || !renameValue.trim() || renameValue.trim() === renameTarget?.name}
              onClick={() => {
                if (!renameTarget) return;
                const target = renameTarget;
                setRenameTarget(null);
                void runFileOp('rename', joinRemotePath(target.parent, target.name), {
                  to: joinRemotePath(target.parent, renameValue.trim()),
                });
              }}
              className="w-full min-h-[42px] rounded-xl font-semibold text-[13.5px] cursor-pointer disabled:opacity-40"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              {fileOpBusy ? (en ? 'Working…' : '处理中…') : (en ? 'Rename' : '重命名')}
            </button>
          </div>
        </BottomSheet>

        <BottomSheet
          open={!!chmodTarget}
          title={en ? 'Permissions' : '权限'}
          lang={lang}
          onClose={() => setChmodTarget(null)}
        >
          <div className="space-y-3 pb-2">
            <input
              value={chmodValue}
              onChange={(e) => setChmodValue(e.target.value.replace(/[^0-7]/g, '').slice(0, 4))}
              inputMode="numeric"
              placeholder="644"
              className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <button
              type="button"
              disabled={fileOpBusy || !/^[0-7]{3,4}$/.test(chmodValue)}
              onClick={() => {
                if (!chmodTarget) return;
                const target = chmodTarget;
                setChmodTarget(null);
                void runFileOp('chmod', joinRemotePath(target.parent, target.name), {
                  mode: Number(`0o${chmodValue}`),
                });
              }}
              className="w-full min-h-[42px] rounded-xl font-semibold text-[13.5px] cursor-pointer disabled:opacity-40"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              {en ? 'Apply' : '应用'}
            </button>
          </div>
        </BottomSheet>

        <ConfirmDialog
          open={!!deleteTarget}
          title={en ? 'Delete?' : '删除？'}
          description={
            deleteTarget
              ? en
                ? `${deleteTarget.name} will be removed from that computer.`
                : `会从远程电脑删除 ${deleteTarget.name}${deleteTarget.isDir ? '（整个目录）' : ''}。`
              : undefined
          }
          confirmLabel={en ? 'Delete' : '删除'}
          lang={lang}
          danger
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            const target = deleteTarget;
            setDeleteTarget(null);
            if (target) void runFileOp('remove', joinRemotePath(target.parent, target.name));
          }}
        />

        <ConfirmDialog
          open={removeOpen}
          title={en ? 'Remove device?' : '移除设备？'}
          description={
            en
              ? `Remove ${dev.name} from console; sessions and audit logs stay.`
              : `将 ${dev.name} 从面板移除，已有会话与审计记录保留。`
          }
          confirmLabel={en ? 'Remove' : '移除'}
          lang={lang}
          danger
          onCancel={() => setRemoveOpen(false)}
          onConfirm={() => {
            setRemoveOpen(false);
            onRemoveDevice(dev.id);
          }}
        />

        <BottomSheet
          open={!!cliViewer}
          title={cliViewer ? `${cliViewer.agent} · ${cliViewer.title}` : ''}
          lang={lang}
          onClose={() => setCliViewer(null)}
        >
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <input
                value={cliViewerQuery}
                onChange={(e) => setCliViewerQuery(e.target.value)}
                placeholder={en ? 'Search this session' : '在这个会话里搜索'}
                className="flex-1 min-h-[36px] px-3 rounded-xl border text-[13px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
              <button
                type="button"
                disabled={!cliViewerMsgs.length}
                onClick={() => {
                  const md = cliViewerMsgs.map((m) => `**${m.role}**\n\n${m.text}`).join('\n\n---\n\n');
                  const head = cliViewer ? `# ${cliViewer.agent} · ${cliViewer.title}\n\n${cliViewer.path}\n\n` : '';
                  onCopy(head + md, en ? 'Markdown copied' : 'Markdown 已复制');
                }}
                className="min-h-[36px] px-3 rounded-xl text-[12.5px] font-medium shrink-0 cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--input)', color: 'var(--accent)' }}
              >
                {en ? 'Copy Markdown' : '复制 Markdown'}
              </button>
            </div>
            {cliViewerTruncated && (
              <div className="text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Long session: showing the most recent part only.' : '会话较长，只显示最近的部分。'}
              </div>
            )}
            {cliViewerBusy ? (
              <div className="py-8 text-center text-[12.5px]" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Reading…' : '读取中…'}
              </div>
            ) : (
              <div className="space-y-2 max-h-[62vh] overflow-y-auto pr-1">
                {cliViewerMsgs
                  .filter((m) => !cliViewerQuery.trim() || m.text.toLowerCase().includes(cliViewerQuery.trim().toLowerCase()))
                  .map((m, i) => (
                    <div
                      key={i}
                      className="rounded-xl border p-2.5"
                      style={{ borderColor: 'var(--divider)', background: 'var(--input)' }}
                    >
                      <div
                        className="text-[10.5px] font-mono-tabular mb-1"
                        style={{ color: m.role === 'user' ? 'var(--fg)' : 'var(--fg-3)' }}
                      >
                        {m.role}
                      </div>
                      <div className="text-[12.5px] whitespace-pre-wrap break-words" style={{ color: 'var(--fg)' }}>
                        {m.text}
                      </div>
                    </div>
                  ))}
                {!cliViewerMsgs.length && (
                  <div className="py-6 text-center text-[12.5px]" style={{ color: 'var(--fg-3)' }}>
                    {en ? 'No readable messages' : '没有可读的消息'}
                  </div>
                )}
              </div>
            )}
          </div>
        </BottomSheet>
        {unlockDialog}
      </div>
    );
  }

  if ((route.view === 'detail' || route.view === 'term') && !currentDevice) {
    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader title={en ? 'Devices' : '设备'} lang={lang} onBack={onBack} />
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2">
          <div className="text-[14px] font-medium" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Device not found or removed' : '设备不存在或已移除'}
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- 4. Devices List Home ---------------- */
  const availableChannels = ['LAN', 'Tailscale', '公网', 'Relay', 'SSH', '离线'].filter((c) =>
    devices.some((d) => d.channel === c),
  );
  const filteredDevices = devices.filter((d) => channelFilter === 'all' || d.channel === channelFilter);
  const onlineCount = devices.filter((d) => d.status === 'online').length;

  return (
    <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
      <AppHeader
        lang={lang}
        title={
          <button
            type="button"
            onClick={() => setFilterSheetOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[44px] cursor-pointer"
            style={{ color: 'var(--fg)' }}
          >
            <span>{en ? 'Devices' : '设备'}</span>
            <ChevronDown className="w-4 h-4" style={{ color: channelFilter !== 'all' ? 'var(--fg)' : 'var(--fg-2)' }} />
            <span className="font-mono-tabular text-[12px] font-medium" style={{ color: 'var(--fg-2)' }}>
              {onlineCount}/{devices.length} {en ? 'online' : '在线'}
            </span>
          </button>
        }
        right={
          <div className="flex items-center">
            <button
              type="button"
              onClick={openMachines}
              aria-label={en ? 'Machines' : '机器列表'}
              className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
              style={{ color: 'var(--fg-2)' }}
            >
              <Server className="w-[20px] h-[20px]" />
            </button>
            <button
              type="button"
              onClick={() => setPairPanelOpen(true)}
              aria-label={en ? 'Pending pairing requests' : '待批准配对申请'}
              title={en ? 'Pending pairing requests' : '待批准配对申请'}
              className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
              style={{ color: 'var(--fg-2)' }}
            >
              <Shield className="w-[20px] h-[20px]" />
            </button>
            <button
              type="button"
              onClick={() => setManualPairOpen(true)}
              aria-label={en ? 'Enter controlled pairing string' : '录入被控端配对串'}
              title={en ? 'Enter controlled pairing string' : '录入被控端配对串'}
              className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
              style={{ color: 'var(--fg-2)' }}
            >
              <Link2 className="w-[20px] h-[20px]" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ tab: 'devices', view: 'add' })}
              aria-label={en ? 'Add device' : '添加设备'}
              className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
              style={{ color: 'var(--accent)' }}
            >
              <Plus className="w-[22px] h-[22px]" />
            </button>
          </div>
        }
      />

      <DeviceCodeCard en={en} onToast={onToast} />

      {/* 本机 hub 的配对码：让另一台 Sinan 作为被控端接入本机 */}
      {pairing?.code && (
        <div className="mx-3 md:mx-4 mt-2 rounded-xl border px-3 py-2 flex items-center gap-2 flex-wrap" style={{ borderColor: 'var(--divider)', background: 'var(--raised)' }}>
          <Link2 className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
          <span className="text-[10px]" style={{ color: 'var(--fg-3)' }}>
            {en ? 'Pairing code (let another Sinan connect here)' : '配对码（让另一台 Sinan 连接本机）'}
          </span>
          <span className="font-mono-tabular text-[14px] font-bold tracking-wider" style={{ color: 'var(--fg)' }}>
            {pairing.code}
          </span>
          <button
            type="button"
            onClick={() => onCopy(pairing.code, en ? 'Pairing code copied' : '配对码已复制')}
            className="w-7 h-7 grid place-items-center rounded-md cursor-pointer"
            style={{ background: 'var(--input)', color: 'var(--fg-2)' }}
            title={en ? 'Copy pairing code' : '复制配对码'}
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <span className="w-full text-[10px] leading-4" style={{ color: 'var(--fg-3)' }}>
            {en
              ? 'On the other computer: Sinan → Connect to another Sinan → pick this machine, then enter this code.'
              : '在另一台 Sinan 里点「连接到另一台 Sinan」→ 选中本机 → 填这个码（不是上方的识别码/验证码）'}
          </span>
        </div>
      )}

      <div className="px-4 md:px-6 pt-3">
        <button
          type="button"
          onClick={() => onNavigate({ tab: 'devices', view: 'connect' })}
          className="w-full max-w-5xl mx-auto min-h-[56px] px-4 rounded-2xl border flex items-center gap-3 text-left cursor-pointer"
          style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
        >
          <Link2 className="w-5 h-5 shrink-0" style={{ color: 'var(--fg-2)' }} />
          <span className="flex-1 min-w-0">
            <span className="block text-[13.5px] font-semibold" style={{ color: 'var(--fg)' }}>
              {en ? 'Connect this machine to another Sinan' : '把本机接入另一台 Sinan（本机作为被控端）'}
            </span>
            <span className="block text-[11px]" style={{ color: 'var(--fg-2)' }}>
              {en
                ? "Auto-discovers hubs on Tailscale / LAN — then enter that hub's pairing code"
                : '自动发现同一 Tailscale / 局域网里的 hub，填对方的配对码'}
            </span>
          </span>
          <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
        </button>
      </div>

      <BottomSheet
        open={machinesOpen}
        title={en ? 'Machines' : '机器列表'}
        lang={lang}
        onClose={() => setMachinesOpen(false)}
      >
        <div className="space-y-2">
          {machinesList.map((m) => {
            const dev = devices.find((d) => d.machineId === m.id);
            const pending = inbox?.items.find((i) => i.machineId === m.id);
            return (
              <div key={m.id} className="rounded-xl border p-3" style={{ borderColor: 'var(--divider)' }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13px] truncate" style={{ color: 'var(--fg)' }}>{m.name}</div>
                    <div className="text-[11px] truncate font-mono-tabular" style={{ color: 'var(--fg-2)' }}>
                      {m.id} · {m.role || 'unknown'} · {m.identityStrength}
                    </div>
                    <div className="text-[11px] mt-1" style={{ color: 'var(--fg-3)' }}>
                      {m.deviceCount} {en ? 'connection(s)' : '个连接'}
                      {pending?.pendingKnowledge ? ` · ${pending.pendingKnowledge} ${en ? 'proposed' : '待审'}` : ''}
                      {pending?.conflicts ? ` · ${pending.conflicts} ${en ? 'conflicts' : '冲突'}` : ''}
                    </div>
                  </div>
                  {dev && (
                    <button
                      type="button"
                      onClick={() => {
                        setMachinesOpen(false);
                        onNavigate({ tab: 'devices', view: 'detail', id: dev.id, section: 'machine' });
                      }}
                      className="shrink-0 min-h-[34px] px-3 rounded-lg border text-[12px] cursor-pointer"
                      style={{ borderColor: 'var(--divider)', color: 'var(--accent)' }}
                    >
                      {en ? 'Open' : '查看'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {!machinesList.length && (
            <div className="text-[12.5px]" style={{ color: 'var(--fg-2)' }}>
              {en ? 'No machines yet.' : '还没有机器。'}
            </div>
          )}
        </div>
      </BottomSheet>

      <BottomSheet
        open={pairPanelOpen}
        title={en ? 'Pending pairing requests' : '待批准的配对申请'}
        lang={lang}
        onClose={() => setPairPanelOpen(false)}
      >
        <div className="space-y-3">
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--fg-2)' }}>
            {en
              ? 'The controlled device connects out to this hub. Verify its name and fingerprint, then enter the password set there. Five wrong attempts invalidate the request and pause pairing for five minutes.'
              : '被控端主动外连到本机 hub。核对名称与指纹后输入其设置的口令；连续 5 次错误会作废申请并冷却 5 分钟。'}
          </p>
          {pendingPairs.map((item) => (
            <div key={item.id} className="rounded-xl border p-3 space-y-2" style={{ borderColor: 'var(--divider)' }}>
              <div className="text-[13px]" style={{ color: 'var(--fg)' }}>{item.name}</div>
              <div className="text-[11px] break-all font-mono-tabular" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Fingerprint' : '指纹'}: {item.identityFingerprint || item.fingerprint}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Requested' : '申请时间'}: {item.requestedAt}
                {item.attempts ? ` · ${item.attempts}/5 ${en ? 'failed attempts' : '次错误'}` : ''}
              </div>
              <input
                type="password"
                aria-label={en ? `Pairing password for ${item.name}` : `${item.name} 的配对口令`}
                value={pairPasswords[item.id] || ''}
                onChange={(e) => setPairPasswords((prev) => ({ ...prev, [item.id]: e.target.value }))}
                placeholder={en ? 'Password set on the controlled device' : '被控端设置的口令'}
                className="w-full min-h-[44px] px-3 rounded-xl border text-[13px]"
                style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
              <button
                type="button"
                disabled={pairBusy || !(pairPasswords[item.id] || '')}
                onClick={() => void approvePair(item.id)}
                className="min-h-[44px] w-full rounded-xl text-[13px] font-medium cursor-pointer disabled:opacity-50"
                style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {en ? 'Verify password and approve' : '验证口令并批准'}
              </button>
            </div>
          ))}
          {!pendingPairs.length && (
            <div className="text-[12.5px]" style={{ color: 'var(--fg-2)' }}>
              {en ? 'No pending requests. Start the agent on the controlled device after setting its pairing password.' : '暂无待批准申请。在被控端设置口令后启动 agent 即可提交申请。'}
            </div>
          )}
          {pairNotice && <div className="text-[12px]" style={{ color: 'var(--warn)' }}>{pairNotice}</div>}
        </div>
      </BottomSheet>

      <BottomSheet
        open={manualPairOpen}
        title={en ? 'Enter controlled pairing string' : '录入被控端配对串'}
        lang={lang}
        onClose={() => setManualPairOpen(false)}
      >
        <div className="space-y-3">
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--fg-2)' }}>
            {en
              ? 'Paste the pairing string generated by the controlled device, then enter the short code shown there. Verify the fingerprint before sending the invite back.'
              : '粘贴被控端生成的配对串并填入其短码；把返回的邀请串交给被控端前请核对指纹。'}
          </p>
          <textarea
            aria-label={en ? 'Controlled pairing string' : '被控端配对串'}
            value={manualPairing}
            onChange={(e) => setManualPairing(e.target.value)}
            rows={3}
            placeholder="sinan-pair://v1?host=..."
            className="w-full px-3 py-2 rounded-xl border font-mono-tabular text-[12px]"
            style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <input
            aria-label={en ? 'Short code' : '短码'}
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            maxLength={6}
            inputMode="numeric"
            placeholder={en ? 'Six-digit code' : '6 位短码'}
            className="w-full min-h-[44px] px-3 rounded-xl border font-mono-tabular text-[13px]"
            style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <button
            type="button"
            disabled={manualBusy || !manualPairing.trim() || !/^\d{6}$/.test(manualCode)}
            onClick={() => void acceptManualPairing()}
            className="min-h-[44px] w-full rounded-xl text-[13px] font-medium cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {en ? 'Verify and create invite' : '验签并生成邀请串'}
          </button>
          {manualResult && (
            <div className="rounded-xl border p-3 space-y-2" style={{ borderColor: 'var(--divider)' }}>
              <div className="text-[12px]" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Hub fingerprint (verify on B)' : 'Hub 指纹（在 B 端核对）'}:
              </div>
              <div className="text-[11px] break-all font-mono-tabular" style={{ color: 'var(--fg)' }}>
                {manualResult.hubFingerprint}
              </div>
              <textarea
                aria-label={en ? 'Hub invite' : 'Hub 邀请串'}
                readOnly
                value={manualResult.invite}
                rows={3}
                className="w-full px-3 py-2 rounded-xl border font-mono-tabular text-[12px] break-all"
                style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
              <button
                type="button"
                onClick={() => onCopy(manualResult.invite, en ? 'Invite copied' : '邀请串已复制')}
                className="min-h-[40px] px-4 rounded-xl border inline-flex items-center gap-2 text-[13px] cursor-pointer"
                style={{ borderColor: 'var(--divider)', color: 'var(--accent)' }}
              >
                <Copy className="w-4 h-4" />
                {en ? 'Copy invite' : '复制邀请串'}
              </button>
            </div>
          )}
          {pairNotice && <div className="text-[12px]" style={{ color: 'var(--fg-2)' }}>{pairNotice}</div>}
        </div>
      </BottomSheet>

      <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
        <div className="max-w-6xl mx-auto w-full space-y-3">
        {channelFilter !== 'all' && (
          <div>
            <button
              type="button"
              onClick={() => onChangeChannelFilter('all')}
              className="min-h-[34px] px-3 rounded-full border text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              style={{
                background: 'var(--selected-bg)',
                borderColor: 'var(--divider)',
                color: 'var(--fg)',
              }}
            >
              <span>{en ? `Channel: ${chLabel(lang, channelFilter)}` : `通道：${chLabel(lang, channelFilter)}`}</span>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {inbox && (inbox.pendingKnowledge > 0 || inbox.conflicts > 0) && (
          <div className="rounded-2xl border p-3.5 space-y-2" style={{ background: 'var(--raised)', borderColor: 'var(--warn)' }}>
            <div className="text-[12.5px] font-medium" style={{ color: 'var(--fg)' }}>
              {en ? 'Needs review' : '待处理'}
              <span className="ml-1.5 font-mono-tabular" style={{ color: 'var(--warn)' }}>
                {inbox.pendingKnowledge > 0 ? `${inbox.pendingKnowledge} ${en ? 'knowledge' : '条知识'}` : ''}
                {inbox.pendingKnowledge > 0 && inbox.conflicts > 0 ? ' · ' : ''}
                {inbox.conflicts > 0 ? `${inbox.conflicts} ${en ? 'conflicts' : '个冲突'}` : ''}
              </span>
            </div>
            {inbox.items.slice(0, 4).map((item) => {
              const dev = devices.find((d) => d.machineId === item.machineId);
              return (
                <div
                  key={item.machineId}
                  role={dev ? 'button' : undefined}
                  tabIndex={dev ? 0 : undefined}
                  onClick={() => {
                    if (dev) onNavigate({ tab: 'devices', view: 'detail', id: dev.id, section: 'machine' });
                  }}
                  onKeyDown={(e) => {
                    if (dev && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onNavigate({ tab: 'devices', view: 'detail', id: dev.id, section: 'machine' });
                    }
                  }}
                  className={`flex items-center justify-between gap-2 text-[12px] ${dev ? 'cursor-pointer' : ''}`}
                >
                  <span className="truncate" style={{ color: 'var(--fg-2)' }}>{item.name}</span>
                  <span className="flex items-center gap-2 shrink-0">
                    <span style={{ color: 'var(--fg-3)' }}>
                      {item.pendingKnowledge ? `${item.pendingKnowledge} ${en ? 'proposed' : '待审'}` : ''}
                      {item.pendingKnowledge && item.conflicts ? ' · ' : ''}
                      {item.conflicts ? `${item.conflicts} ${en ? 'conflict' : '冲突'}` : ''}
                    </span>
                    {dev && (
                      <button
                        type="button"
                        onClick={() => onNavigate({ tab: 'devices', view: 'detail', id: dev.id, section: 'machine' })}
                        className="min-h-[30px] px-2.5 rounded-lg border text-[11.5px] cursor-pointer"
                        style={{ borderColor: 'var(--divider)', color: 'var(--accent)' }}
                      >
                        {en ? 'Open' : '查看'}
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {filteredDevices.length ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 md:gap-3">
          {filteredDevices.map((d) => {
            const off = d.status === 'offline';
            const chStyle = channelBadgeStyle(d.channel);
            return (
              <div
                key={d.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (lpFired.current) {
                    lpFired.current = false;
                    return;
                  }
                  onNavigate({ tab: 'devices', view: 'detail', id: d.id, section: 'over' });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onNavigate({ tab: 'devices', view: 'detail', id: d.id, section: 'over' });
                  }
                }}
                onPointerDown={() => {
                  lpFired.current = false;
                  lpTimer.current = window.setTimeout(() => {
                    lpFired.current = true;
                    setLongPressDev(d);
                  }, 550);
                }}
                onPointerUp={() => {
                  if (lpTimer.current) window.clearTimeout(lpTimer.current);
                }}
                onPointerMove={() => {
                  if (lpTimer.current) window.clearTimeout(lpTimer.current);
                }}
                onPointerCancel={() => {
                  if (lpTimer.current) window.clearTimeout(lpTimer.current);
                }}
                className="rounded-2xl border px-3.5 py-2.5 select-none cursor-pointer active:scale-[0.988] transition-transform"
                style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
              >
                <div className="flex items-center gap-2 min-h-[26px]">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ background: off ? 'var(--offline)' : 'var(--ok)' }}
                  />
                  <span className="font-mono-tabular font-semibold text-[14.5px] truncate" style={{ color: 'var(--fg)' }}>
                    {d.name}
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-md font-mono-tabular text-[11px] font-semibold shrink-0"
                    style={{ background: chStyle.bg, color: chStyle.fg }}
                  >
                    {off
                      ? (en ? 'Offline' : '离线')
                      : d.latency == null
                        ? chLabel(lang, d.channel)
                        : `${chLabel(lang, d.channel)} · ${d.latency}ms`}
                  </span>
                  <span className="flex-1" />
                  <SignalBars status={d.status} latency={d.latency} lang={lang} />
                  <button
                    type="button"
                    aria-label={en ? `Open terminal for ${d.name}` : `打开 ${d.name} 终端`}
                    onClick={(e) => {
                      e.stopPropagation();
                      withUnlock(d, () => onNavigate({ tab: 'devices', view: 'term', id: d.id }));
                    }}
                    className="w-9 h-9 -mr-1.5 inline-flex items-center justify-center rounded-lg cursor-pointer"
                    style={{ color: 'var(--fg-2)' }}
                  >
                    <Terminal className="w-4 h-4" />
                  </button>
                </div>

                <div className="mt-1 flex items-center justify-between text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                  <span className="font-mono-tabular">
                    {d.os} · {lz(lang, d.arch)} · {d.agents.length} Agent
                  </span>
                  <span style={{ color: off ? 'var(--err)' : 'var(--fg-3)' }}>
                    {off && d.manual ? (en ? 'SSH fallback' : 'SSH 兜底') : (en ? lz(lang, d.lastActive) : `${d.lastActive}活跃`)}
                  </span>
                </div>
              </div>
            );
          })}
          </div>
        ) : (
          <div className="py-12 text-center space-y-2.5">
            <Activity className="w-8 h-8 mx-auto" style={{ color: 'var(--fg-3)' }} />
            {devices.length === 0 ? (
              <div className="max-w-md mx-auto text-center space-y-3">
                <div className="text-[15px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {en ? 'No devices yet' : '还没有设备'}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate({ tab: 'devices', view: 'add' })}
                  className="min-h-[40px] px-4 rounded-xl text-[13px] font-semibold cursor-pointer"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  {en ? 'Add device' : '添加设备'}
                </button>
              </div>
            ) : (
              <>
                <div className="text-[14.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {en ? 'No matching devices' : '无匹配设备'}
                </div>
                <button
                  type="button"
                  onClick={() => onChangeChannelFilter('all')}
                  className="min-h-[38px] px-4 rounded-xl border text-[13px] font-medium cursor-pointer"
                  style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                >
                  {en ? 'Clear Filter' : '清除筛选'}
                </button>
              </>
            )}
          </div>
        )}
        </div>
      </div>

      {/* Channel Filter Sheet */}
      <BottomSheet open={filterSheetOpen} title={en ? 'Filter by Channel' : '按连接通道筛选'} lang={lang} onClose={() => setFilterSheetOpen(false)}>
        <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
          <button
            type="button"
            onClick={() => {
              onChangeChannelFilter('all');
              setFilterSheetOpen(false);
            }}
            className="w-full min-h-[46px] flex items-center gap-2.5 text-left px-1 cursor-pointer"
            style={{ color: 'var(--fg)' }}
          >
            <Check
              className="w-4 h-4 shrink-0"
              style={{ color: 'var(--fg)', opacity: channelFilter === 'all' ? 1 : 0 }}
            />
            <span className="flex-1 text-[14.5px]">{en ? 'All Channels' : '全部通道'}</span>
            <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
              {devices.length}
            </span>
          </button>
          {availableChannels.map((c) => {
            const cnt = devices.filter((d) => d.channel === c).length;
            return (
              <button
                key={c}
                type="button"
                onClick={() => {
                  onChangeChannelFilter(c);
                  setFilterSheetOpen(false);
                }}
                className="w-full min-h-[46px] flex items-center gap-2.5 text-left px-1 cursor-pointer"
                style={{ color: 'var(--fg)' }}
              >
                <Check
                  className="w-4 h-4 shrink-0"
                  style={{ color: 'var(--fg)', opacity: channelFilter === c ? 1 : 0 }}
                />
                <span className="flex-1 text-[14.5px]">{chLabel(lang, c)}</span>
                <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
                  {cnt}
                </span>
              </button>
            );
          })}
        </div>
      </BottomSheet>

      {/* Long-press Remove Device */}
      <ConfirmDialog
        open={!!longPressDev}
        title={en ? 'Remove device?' : '移除设备？'}
        description={
          longPressDev
            ? (en
                ? `Remove ${longPressDev.name} from console; sessions and audit logs stay.`
                : `从面板移除 ${longPressDev.name}，会话和审计记录会保留。`)
            : undefined
        }
        confirmLabel={en ? 'Remove' : '移除'}
        lang={lang}
        danger
        onCancel={() => setLongPressDev(null)}
        onConfirm={() => {
          if (longPressDev) onRemoveDevice(longPressDev.id);
          setLongPressDev(null);
        }}
      />
      {unlockDialog}
    </div>
  );
};
