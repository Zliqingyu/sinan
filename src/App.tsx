import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Cpu, MessagesSquare, SlidersHorizontal } from 'lucide-react';
import { OfflineIndicator } from './components/PWAInstallButton';
import { useSinanStreaming } from './hooks/useSinanStreaming';
import { useStandaloneStreaming } from './hooks/useStandaloneStreaming';
import { HubConnectScreen } from './components/HubConnectScreen';
import { AppShell, type AppShellNavItem } from './components/AppShell';
import { ToastHost } from './components/ToastHost';
import { INITIAL_AGENTS } from './data/mockData';
import type {
  ApiProviderConfig,
  AppPrefs,
  AuditEntry,
  ChatAttachment,
  ConnLog,
  Device,
  DeviceChannel,
  KeychainItem,
  KnownHost,
  LivingMemoryOverview,
  NetworkChannelConfig,
  PairingInfo,
  PortForwardRule,
  PromptPreset,
  RouteState,
  SessionMessage,
  SinanSession,
  SnippetItem,
  StandaloneMessage,
  StandaloneSession,
  TabId,
  ToastItem,
  WorkspaceMode,
} from './types/sinan';
import { matchesKind } from './utils/channels';
import { useIsMobileClient } from './utils/platform';
import { LOCAL_HOST_ID } from './data/cliAgents';
import {
  apiFetch,
  apiUrl,
  connectClientWs,
  needsHubSetup,
  setAuthToken,
  setUnauthorizedHandler,
  tokenKey,
} from './utils/apiClient';
import { migrateLegacyToken } from './utils/tokenScope';
import {
  buildSecret,
  buildSixDigitCode,
  clearPendingPair,
  getDeviceId,
  guessDeviceName,
  loadPendingPair,
  savePendingPair,
  type PendingPair,
} from './utils/clientPairing';
import {
  applyMemoryProposalApi,
  fetchMemoryOverview,
  rejectMemoryProposalApi,
  resolveDeviceActionApi,
} from './utils/llmClient';
import { DevicesTab } from './views/DevicesTab';
import { SettingsTab } from './views/SettingsTab';
import { SinanTab } from './views/SinanTab';
import { StandaloneTab } from './views/StandaloneTab';

const DEFAULT_PREFS: AppPrefs = {
  theme: 'dark',
  font: 'm',
  density: 'cozy',
  memFilters: true,
  lang: 'zh',
};

interface BootstrapPayload {
  version?: string;
  prefs: AppPrefs;
  chatTabEnabled: boolean;
  pairing: PairingInfo;
  devices: Device[];
  providers: ApiProviderConfig[];
  presets: PromptPreset[];
  standaloneSessions: StandaloneSession[];
  sinanSessions: SinanSession[];
  audits: AuditEntry[];
  keychain: KeychainItem[];
  pfRules: PortForwardRule[];
  snippets: SnippetItem[];
  knownHosts: KnownHost[];
  connLogs: ConnLog[];
  channels: NetworkChannelConfig[];
}

let notifyAllowed = true;

function notifyHidden(title: string, body: string) {
  if (!notifyAllowed) return;
  if (typeof Notification === 'undefined') return;
  if (!document.hidden || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body });
  } catch {
    // some browsers require a service worker; ignore
  }
}

export default function App() {
  // 打包成 App 后界面不和 hub 同源，第一次必须先填 hub 地址
  const [hubReady, setHubReady] = useState<boolean>(() => !needsHubSetup());
  const [authPhase, setAuthPhase] = useState<'checking' | 'locked' | 'ready'>('checking');
  const [tokenInput, setTokenInput] = useState('');
  const [pairRequest, setPairRequest] = useState<PendingPair | null>(null);
  const [pairName, setPairName] = useState(() => guessDeviceName());
  const [pairBusy, setPairBusy] = useState(false);
  const [pairError, setPairError] = useState('');
  const [prefs, setPrefs] = useState<AppPrefs>(DEFAULT_PREFS);
  const [chatTabEnabled, setChatTabEnabled] = useState<boolean>(true);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('agents');
  const isMobile = useIsMobileClient();
  const refreshLocalHost = useCallback(async () => {
    try {
      const r = await apiFetch<{
        host?: {
          id: string;
          hostname: string;
          os: Device['os'];
          arch: string;
          homedir: string;
          workdir: string;
          machineId?: string;
        };
        agents: Array<{ id: string; name: string; path: string }>;
      }>('/api/system/local-host');
      setLocalAgents(r.agents || []);
      if (r.host) setLocalHostMeta(r.host);
    } catch {
      setLocalAgents([]);
    }
  }, []);
  const [localHostMeta, setLocalHostMeta] = useState<{
    id: string;
    hostname: string;
    os: Device['os'];
    arch: string;
    homedir: string;
    workdir: string;
    machineId?: string;
  } | null>(null);
  const [appVersion, setAppVersion] = useState('0.0.0');
  const [devices, setDevices] = useState<Device[]>([]);
  const [sessions, setSessions] = useState<SinanSession[]>([]);
  const [audits, setAudits] = useState<AuditEntry[]>([]);
  const [keychain, setKeychain] = useState<KeychainItem[]>([]);
  const [pfRules, setPfRules] = useState<PortForwardRule[]>([]);
  const [snippets, setSnippets] = useState<SnippetItem[]>([]);
  const [knownHosts, setKnownHosts] = useState<KnownHost[]>([]);
  const [connLogs, setConnLogs] = useState<ConnLog[]>([]);
  const [pairing, setPairing] = useState<PairingInfo | null>(null);
  const [networkChannels, setNetworkChannels] = useState<NetworkChannelConfig[]>([]);


  const [providers, setProviders] = useState<ApiProviderConfig[]>([]);
  const [presets, setPresets] = useState<PromptPreset[]>([]);
  const [memoryOverview, setMemoryOverview] = useState<LivingMemoryOverview | null>(null);
  const [standaloneSessions, setStandaloneSessions] = useState<StandaloneSession[]>([]);
  const [activeStandaloneId, setActiveStandaloneId] = useState<string>(() => {
    try {
      return localStorage.getItem('sinan:lastChatId') || '';
    } catch {
      return '';
    }
  });

  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [sesFilter, setSesFilter] = useState<{ device: string; agent: string; q: string }>({
    device: 'all',
    agent: 'all',
    q: '',
  });

  const [route, setRoute] = useState<RouteState>({ tab: 'sinan', view: 'list' });
  const [hist, setHist] = useState<RouteState[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [streamingSessionId, setStreamingSessionId] = useState<string | null>(null);
  const sinanStreamTimers = useRef<number[]>([]);
  const sinanCancelled = useRef(false);

  const [standaloneStreamingId, setStandaloneStreamingId] = useState<string | null>(null);
  const [localAgents, setLocalAgents] = useState<Array<{ id: string; name: string; path: string }>>([]);
  const standaloneAbortRef = useRef<AbortController | null>(null);

  const providerSyncTimers = useRef<Record<string, number>>({});
  const devicesRef = useRef(devices);
  devicesRef.current = devices;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const standaloneRef = useRef(standaloneSessions);
  standaloneRef.current = standaloneSessions;
  const providersRef = useRef(providers);
  providersRef.current = providers;

  const en = prefs.lang === 'en';

  const toast = useCallback((text: string, kind: 'ok' | 'err' | 'warn' = 'ok') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2400);
  }, []);

  useEffect(() => {
    notifyAllowed = prefs.notifyHidden !== false;
  }, [prefs.notifyHidden]);

  useEffect(() => {
    if (authPhase !== 'ready') return;
    void refreshLocalHost();
  }, [authPhase, refreshLocalHost]);

  /* ---------------- Auth Check on Boot ---------------- */
  useEffect(() => {
    let active = true;
    const autoAuth = async () => {
      try {
        const saved = migrateLegacyToken(localStorage, tokenKey());
        if (saved) {
          setAuthToken(saved);
          setAuthPhase('ready');
          return;
        }
        const status = await fetch(apiUrl('/api/auth/status'));
        if (status.ok) {
          const info = (await status.json()) as { configured?: boolean };
          if (info.configured) {
            if (active) setAuthPhase('locked');
            return;
          }
        }
        const res = await fetch(apiUrl('/api/auth/auto'), { method: 'POST' });
        if (res.ok) {
          const data = (await res.json()) as { token?: string };
          if (data.token && active) {
            setAuthToken(data.token);
            setAuthPhase('ready');
            return;
          }
        }
      } catch {
        // ignore
      }
      if (active) setAuthPhase('locked');
    };
    setUnauthorizedHandler(() => {
      setAuthToken('');
      localStorage.removeItem(tokenKey());
      setAuthPhase('locked');
    });
    void autoAuth();
    return () => {
      active = false;
    };
  }, []);

  /* ---------------- Device pairing ---------------- */
  useEffect(() => {
    if (authPhase === 'locked') setPairRequest(loadPendingPair());
  }, [authPhase]);

  useEffect(() => {
    if (!pairRequest) return;
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch(apiUrl(`/api/client-pair/status/${pairRequest.requestId}`));
        if (!res.ok) return;
        const data = (await res.json()) as { status?: string };
        if (!alive) return;
        if (data.status === 'approved') {
          localStorage.setItem(tokenKey(), pairRequest.secret);
          setAuthToken(pairRequest.secret);
          clearPendingPair();
          setPairRequest(null);
          setPairError('');
          setAuthPhase('ready');
        } else if (data.status === 'unknown') {
          clearPendingPair();
          setPairRequest(null);
          setPairError(en ? 'Request expired; try again.' : '申请已过期，请重新发起。');
        }
      } catch {
        // hub 暂时不可达时继续轮询
      }
    };
    void poll();
    const timer = window.setInterval(poll, 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [pairRequest, en]);

  const requestDeviceAccess = async () => {
    if (pairBusy) return;
    setPairBusy(true);
    setPairError('');
    try {
      const secret = buildSecret();
      const code = buildSixDigitCode();
      const name = pairName.trim() || guessDeviceName();
      const res = await fetch(apiUrl('/api/client-pair/request'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: getDeviceId(), name, secret, code }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        request?: { id?: string };
        error?: string;
      };
      if (!res.ok || !data.request?.id) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const pending: PendingPair = {
        requestId: data.request.id,
        secret,
        code,
        name,
        createdAt: Date.now(),
      };
      savePendingPair(pending);
      setPairRequest(pending);
    } catch (err) {
      setPairError(err instanceof Error ? err.message : 'failed');
    } finally {
      setPairBusy(false);
    }
  };

  /* ---------------- Bootstrap & Client WS ---------------- */
  useEffect(() => {
    if (authPhase !== 'ready') return;
    let alive = true;

    void (async () => {
      try {
        const data = await apiFetch<BootstrapPayload>('/api/bootstrap');
        if (!alive) return;
        setPrefs({ ...DEFAULT_PREFS, ...(data.prefs || {}) });
        setChatTabEnabled(data.chatTabEnabled);
        if (data.pairing) setPairing(data.pairing);
        if (data.version) setAppVersion(data.version);
        setDevices(data.devices || []);
        setProviders(data.providers || []);
        setPresets(data.presets || []);
        if (data.standaloneSessions?.length) {
          setStandaloneSessions(data.standaloneSessions);
          setActiveStandaloneId((cur) => {
            if (data.standaloneSessions.some((s) => s.id === cur)) return cur;
            try {
              const saved = localStorage.getItem('sinan:lastChatId');
              if (saved && data.standaloneSessions.some((s) => s.id === saved)) return saved;
            } catch {
              // ignore
            }
            return data.standaloneSessions[0].id;
          });
        } else {
          setStandaloneSessions([]);
        }
        setSessions(data.sinanSessions || []);
        setAudits(data.audits || []);
        setKeychain(data.keychain || []);
        setPfRules((data.pfRules || []).map((r) => ({ ...r, enabled: false })));
        // 转发是运行时状态：以服务端实际在跑的为准，刷新页面也说实话
        void apiFetch<{ forwards: { listening: string }[] }>('/api/pf/status')
          .then((res) => {
            const live = new Set((res.forwards || []).map((f) => f.listening));
            setPfRules((cur) =>
              cur.map((r) => ({
                ...r,
                enabled: live.has(`${r.bindHost || '127.0.0.1'}:${r.bindPort || ''}`),
              })),
            );
          })
          .catch(() => {});
        setSnippets(data.snippets || []);
        setKnownHosts(data.knownHosts || []);
        setConnLogs(data.connLogs || []);
        setNetworkChannels(data.channels || []);
        void fetchMemoryOverview()
          .then((ov) => {
            if (alive) setMemoryOverview(ov);
          })
          .catch(() => {});
      } catch (err) {
        if (alive && err instanceof Error && err.message !== 'Unauthorized') {
          toast(err.message, 'err');
        }
      }
    })();

    const disconnectWs = connectClientWs((evt) => {
      if (!alive) return;
      if (evt.type === 'device:paired') {
        const dev = evt.payload as Device;
        setDevices((prev) => {
          const exists = prev.some((d) => d.id === dev.id);
          return exists ? prev.map((d) => (d.id === dev.id ? dev : d)) : [dev, ...prev];
        });
        setChannelFilter('all');
        setHist((prev) => prev.filter((r) => !(r.tab === 'devices' && r.view === 'add')));
        setRoute({ tab: 'devices', view: 'detail', id: dev.id, section: 'over' });
        toast(`${dev.name} connected`);
      } else if (evt.type === 'devices:updated') {
        setDevices(evt.payload as Device[]);
      } else if (evt.type === 'device:updated') {
        const dev = evt.payload as Device;
        const before = devicesRef.current.find((d) => d.id === dev.id);
        if (before && before.status === 'online' && dev.status === 'offline') {
          notifyHidden(en ? 'Computer offline' : '电脑离线', dev.name);
        }
        setDevices((prev) => prev.map((d) => (d.id === dev.id ? dev : d)));
      } else if (evt.type === 'sinan:session') {
        const ses = evt.payload as SinanSession;
        const before = sessionsRef.current.find((s) => s.id === ses.id);
        if (before && before.status !== ses.status) {
          if (ses.status === 'waiting') {
            notifyHidden(en ? 'Needs your approval' : '需要你确认', ses.name);
          } else if (before.status === 'running' && ses.status !== 'running') {
            notifyHidden(en ? 'Session finished' : '会话结束', ses.name);
          }
        }
        setSessions((prev) => {
          const exists = prev.some((s) => s.id === ses.id);
          return exists ? prev.map((s) => (s.id === ses.id ? ses : s)) : [ses, ...prev];
        });
        if (ses.status !== 'running') {
          setStreamingSessionId((cur) => (cur === ses.id ? null : cur));
        }
      } else if (evt.type === 'audits:updated') {
        setAudits(evt.payload as AuditEntry[]);
      } else if (evt.type === 'connlogs:updated') {
        setConnLogs(evt.payload as ConnLog[]);
      }
    });

    return () => {
      alive = false;
      disconnectWs();
    };
  }, [authPhase, toast]);

  /* ---------------- Theme / Typography Sync ---------------- */
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved =
        prefs.theme === 'system' ? (mq && mq.matches ? 'dark' : 'light') : prefs.theme;
      document.documentElement.setAttribute('data-theme-resolved', resolved);
    };
    apply();
    document.documentElement.setAttribute('data-font', prefs.font);
    document.documentElement.setAttribute('data-density', prefs.density);
    document.documentElement.lang = prefs.lang === 'en' ? 'en' : 'zh-CN';
    document.title = prefs.lang === 'en' ? 'Sinan · Mobile Remote Console' : '司南 Sinan · 移动端远程控制台';
    if (mq?.addEventListener) {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
    return undefined;
  }, [prefs.theme, prefs.font, prefs.density, prefs.lang]);

  useEffect(() => {
    if (!activeStandaloneId) return;
    try {
      localStorage.setItem('sinan:lastChatId', activeStandaloneId);
    } catch {
      // ignore
    }
  }, [activeStandaloneId]);

  const copyText = useCallback(
    (text: string, msg?: string) => {
      const okMsg = msg || (prefs.lang === 'en' ? 'Copied' : '已复制');
      const errMsg = prefs.lang === 'en' ? 'Copy failed' : '复制失败';
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(
          () => toast(okMsg),
          () => toast(errMsg, 'err'),
        );
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0;left:-999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        toast(okMsg);
      }
    },
    [toast, prefs.lang],
  );

  const addAudit = useCallback((dev: string, act: string, res: 'ok' | 'warn' | 'err' = 'ok') => {
    const entry: AuditEntry = { t: '刚刚', dev, act, res };
    setAudits((prev) => [entry, ...prev].slice(0, 50));
    void apiFetch('/api/audits', { method: 'POST', body: JSON.stringify(entry) }).catch(() => {});
  }, []);

  const persistDevice = useCallback((dev: Device) => {
    void apiFetch(`/api/devices/${encodeURIComponent(dev.id)}`, {
      method: 'PUT',
      body: JSON.stringify(dev),
    }).catch(() => {});
  }, []);

  const persistSinanSession = useCallback((ses: SinanSession) => {
    void apiFetch(`/api/sinan/sessions/${encodeURIComponent(ses.id)}`, {
      method: 'PUT',
      body: JSON.stringify(ses),
    }).catch(() => {});
  }, []);

  const persistStandaloneSession = useCallback((ses: StandaloneSession) => {
    void apiFetch(`/api/chat/sessions/${encodeURIComponent(ses.id)}`, {
      method: 'PUT',
      body: JSON.stringify(ses),
    }).catch(() => {});
  }, []);

  const updatePrefs = useCallback((patch: Partial<AppPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
    void apiFetch('/api/prefs', { method: 'PUT', body: JSON.stringify(patch) }).catch(() => {});
  }, []);

  const histRef = useRef<RouteState[]>([]);
  histRef.current = hist;

  const navigate = useCallback(
    (next: RouteState) => {
      setHist((prev) => [...prev.slice(-30), route]);
      if (next.tab === 'sinan' && next.view === 'chat') {
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== next.id) return s;
            const upd = { ...s, unread: 0 };
            persistSinanSession(upd);
            return upd;
          }),
        );
      }
      setRoute(next);
    },
    [route, persistSinanSession],
  );

  const replaceRoute = useCallback((next: RouteState) => {
    setRoute(next);
  }, []);

  const switchTab = useCallback((tab: TabId) => {
    setHist([]);
    if (tab === 'devices') setRoute({ tab: 'devices', view: 'list' });
    else if (tab === 'chat') {
      setWorkspaceMode('chat');
      setRoute({ tab: 'sinan', view: 'list' });
    } else if (tab === 'sinan') setRoute({ tab: 'sinan', view: 'list' });
    else setRoute({ tab: 'settings', view: 'list' });
  }, []);

  const goBack = useCallback(() => {
    const curHist = histRef.current;
    if (!curHist.length) {
      if (route.tab === 'chat') {
        setWorkspaceMode('chat');
        setRoute({ tab: 'sinan', view: 'list' });
      } else {
        setRoute({ tab: route.tab, view: 'list' } as RouteState);
      }
      return;
    }
    const next = curHist[curHist.length - 1];
    setHist(curHist.slice(0, -1));
    setRoute(next);
  }, [route.tab]);

  /* ---------------- 预设管理 ---------------- */
  const handleAddPreset = useCallback((name: string, prompt: string): PromptPreset => {
    const item: PromptPreset = { id: `preset-${Date.now().toString(36)}`, name, prompt };
    setPresets((prev) => [...prev, item]);
    void apiFetch('/api/presets', { method: 'POST', body: JSON.stringify(item) }).catch(() => {});
    return item;
  }, []);

  const handleUpdatePreset = useCallback((id: string, patch: Partial<PromptPreset>) => {
    setPresets((prev) => prev.map((pr) => (pr.id === id ? { ...pr, ...patch } : pr)));
    void apiFetch(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }).catch(() => {});
  }, []);

  const handleDeletePreset = useCallback((id: string) => {
    setPresets((prev) => (prev.length <= 1 ? prev : prev.filter((pr) => pr.id !== id)));
    void apiFetch(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  }, []);

  const {
    runSinanStream,
    handleStopSinanStream,
    handleCreateSinanSession,
    handleSendSinanMessage,
    handleToolDecision,
  } = useSinanStreaming({
    en,
    prefs,
    toast,
    addAudit,
    persistSinanSession,
    setSessions,
    setStreamingSessionId,
    streamingSessionId,
    sessionsRef,
    devicesRef,
    sinanCancelled,
    route,
    setRoute,
    setHist,
  });

  /* ---------------- Chat（多 API / 多模型）流式引擎 ---------------- */

  const { sendLocalAgentPrompt, sendStandalonePrompt } = useStandaloneStreaming({
    en,
    lang: prefs.lang,
    presets,
    toast,
    notifyHidden,
    providersRef,
    standaloneRef,
    standaloneAbortRef,
    setStandaloneSessions,
    setStandaloneStreamingId,
    persistStandaloneSession,
    setMemoryOverview,
  });

  const handleSyncProposalStatus = useCallback(
    (proposalId: string, status: 'applied' | 'rejected') => {
      setStandaloneSessions((prev) =>
        prev.map((ses) => {
          let changed = false;
          const nextMsgs = ses.messages.map((m) => {
            if (!m.memoryProposals?.some((p) => p.id === proposalId)) return m;
            changed = true;
            return {
              ...m,
              memoryProposals: m.memoryProposals.map((p) =>
                p.id === proposalId ? { ...p, status } : p,
              ),
            };
          });
          if (!changed) return ses;
          const upd = { ...ses, messages: nextMsgs };
          persistStandaloneSession(upd);
          return upd;
        }),
      );
    },
    [persistStandaloneSession],
  );

  const handleResolveMemoryProposal = useCallback(
    (sessionId: string, messageId: string, proposalId: string, approve: boolean) => {
      void (async () => {
        try {
          const res = approve
            ? await applyMemoryProposalApi(proposalId)
            : await rejectMemoryProposalApi(proposalId);
          setMemoryOverview(res.overview);
          setStandaloneSessions((prev) =>
            prev.map((ses) => {
              if (ses.id !== sessionId) return ses;
              const upd: StandaloneSession = {
                ...ses,
                messages: ses.messages.map((m) => {
                  if (m.id !== messageId || !m.memoryProposals) return m;
                  return {
                    ...m,
                    memoryProposals: m.memoryProposals.map((p) =>
                      p.id === proposalId ? res.proposal : p,
                    ),
                  };
                }),
              };
              persistStandaloneSession(upd);
              return upd;
            }),
          );
          toast(
            approve
              ? en
                ? 'Written to long-term memory'
                : '已确认写入长期记忆'
              : en
                ? 'Proposal ignored'
                : '已忽略该记忆提案',
          );
        } catch (err) {
          toast(err instanceof Error ? err.message : en ? 'Action failed' : '操作失败', 'err');
        }
      })();
    },
    [en, persistStandaloneSession, toast],
  );

  const handleStartRotatedSession = useCallback(
    (summary: string, title: string, from: StandaloneSession) => {
      const id = `s-${Date.now().toString(36)}`;
      const ses: StandaloneSession = {
        id,
        title: `${title.replace(/\s*\(续\)$/, '')} (续)`.slice(0, 60),
        providerId: from.providerId,
        modelId: from.modelId,
        presetId: from.presetId,
        deepThinking: from.deepThinking,
        webSearch: from.webSearch,
        companionMode: from.companionMode !== false,
        targetDeviceId: from.targetDeviceId,
        temperature: from.temperature,
        updatedAt: '刚刚',
        messages: [],
        contextSummary: { text: summary, uptoMessageId: '' },
        compactionCount: 0,
      };
      setStandaloneSessions((prev) => [ses, ...prev]);
      setActiveStandaloneId(id);
      persistStandaloneSession(ses);
      toast(en ? 'New chat started from the summary' : '已从摘要开启新会话');
    },
    [en, persistStandaloneSession],
  );

  const handleImportStandaloneSession = useCallback(
    (raw: unknown) => {
      const data = raw as Partial<StandaloneSession> & { messages?: StandaloneMessage[] };
      const prov =
        providersRef.current.find((p) => p.id === data.providerId) ||
        providersRef.current.find((p) => p.enabled && p.models.length > 0) ||
        providersRef.current[0];
      const id = `s-${Date.now().toString(36)}`;
      const messages = Array.isArray(data.messages)
        ? data.messages
            .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .map((m, i) => ({ ...m, id: `imp-${id}-${i}` }))
        : [];
      const ses: StandaloneSession = {
        id,
        title: (data.title || '导入的会话').slice(0, 60),
        providerId: prov?.id || '',
        modelId: data.modelId || prov?.models[0]?.id || '',
        presetId: data.presetId || '',
        deepThinking: Boolean(data.deepThinking),
        webSearch: Boolean(data.webSearch),
        companionMode: data.companionMode !== false,
        targetDeviceId: data.targetDeviceId,
        temperature: data.temperature,
        updatedAt: '刚刚',
        messages,
      };
      setStandaloneSessions((prev) => [ses, ...prev]);
      setActiveStandaloneId(id);
      persistStandaloneSession(ses);
      setRoute({ tab: 'chat', view: 'chat', id });
      toast(en ? 'Session imported' : '会话已导入');
    },
    [en, persistStandaloneSession],
  );

  const handleResolveDeviceAction = useCallback(
    (sessionId: string, messageId: string, actionId: string, approve: boolean) => {
      if (approve) {
        setStandaloneSessions((prev) =>
          prev.map((ses) => {
            if (ses.id !== sessionId) return ses;
            return {
              ...ses,
              messages: ses.messages.map((m) => {
                if (m.id !== messageId || !m.deviceActions) return m;
                return {
                  ...m,
                  deviceActions: m.deviceActions.map((a) =>
                    a.id === actionId ? { ...a, status: 'running' as const } : a,
                  ),
                };
              }),
            };
          }),
        );
      }

      void (async () => {
        try {
          const updated = await resolveDeviceActionApi(actionId, approve);
          setStandaloneSessions((prev) =>
            prev.map((ses) => {
              if (ses.id !== sessionId) return ses;
              const upd: StandaloneSession = {
                ...ses,
                messages: ses.messages.map((m) => {
                  if (m.id !== messageId || !m.deviceActions) return m;
                  return {
                    ...m,
                    deviceActions: m.deviceActions.map((a) =>
                      a.id === actionId ? updated : a,
                    ),
                  };
                }),
              };
              persistStandaloneSession(upd);
              return upd;
            }),
          );
          if (approve && (updated.status === 'done' || updated.status === 'failed')) {
            const label =
              updated.kind === 'run_agent'
                ? `运行 ${updated.agent || 'agent'}`
                : updated.kind === 'write_file'
                  ? '写入文件'
                  : '执行命令';
            const resultText = [
              '[电脑执行结果]',
              `设备：${updated.deviceName}`,
              `操作：${label}`,
              `状态：${updated.status}`,
              updated.exitCode !== undefined && updated.exitCode !== null
                ? `退出码：${updated.exitCode}`
                : '',
              '输出：',
              (updated.output || '(无输出)').slice(0, 4000),
              '',
              '请根据这个结果继续；如果任务已经完成，用一两句话总结。',
            ]
              .filter(Boolean)
              .join('\n');
            sendStandalonePrompt(sessionId, resultText);
          }
          toast(
            updated.status === 'done'
              ? en
                ? `${updated.deviceName} executed`
                : `${updated.deviceName} 执行完成`
              : updated.status === 'rejected'
                ? en
                  ? 'Action rejected'
                  : '已拒绝执行'
                : en
                  ? 'Execution failed'
                  : '执行失败',
            updated.status === 'failed' ? 'err' : updated.status === 'rejected' ? 'warn' : 'ok',
          );
        } catch (err) {
          setStandaloneSessions((prev) =>
            prev.map((ses) => {
              if (ses.id !== sessionId) return ses;
              return {
                ...ses,
                messages: ses.messages.map((m) => {
                  if (m.id !== messageId || !m.deviceActions) return m;
                  return {
                    ...m,
                    deviceActions: m.deviceActions.map((a) =>
                      a.id === actionId
                        ? {
                            ...a,
                            status: 'failed' as const,
                            output: err instanceof Error ? err.message : 'Action failed',
                          }
                        : a,
                    ),
                  };
                }),
              };
            }),
          );
          toast(err instanceof Error ? err.message : en ? 'Action failed' : '操作失败', 'err');
        }
      })();
    },
    [en, persistStandaloneSession, toast],
  );

  const handleStopStandaloneStream = useCallback(() => {
    standaloneAbortRef.current?.abort();
    standaloneAbortRef.current = null;
    setStandaloneStreamingId(null);
  }, []);

  const handleRegenerateStandalone = useCallback(
    (sessionId: string) => {
      const ses = standaloneRef.current.find((s) => s.id === sessionId);
      if (!ses || ses.messages.length === 0) return;
      let lastUserIdx = -1;
      for (let i = ses.messages.length - 1; i >= 0; i--) {
        if (ses.messages[i].role === 'user') {
          lastUserIdx = i;
          break;
        }
      }
      if (lastUserIdx === -1) return;
      const lastUser = ses.messages[lastUserIdx];
      const trimmedHistory = ses.messages.slice(0, lastUserIdx + 1);
      sendStandalonePrompt(sessionId, lastUser.content, trimmedHistory, lastUser.attachments);
    },
    [sendStandalonePrompt],
  );

  /* ---------------- 配对与真实探针 ---------------- */


  const handleProbeDevice = useCallback(
    async (id: string) => {
      try {
        const res = await apiFetch<{
          ok: boolean;
          latencyMs: number;
          error?: string;
          mode?: string;
          device?: Device;
        }>(`/api/devices/${encodeURIComponent(id)}/probe`, { method: 'POST' });
        if (res.device) {
          setDevices((prev) => prev.map((d) => (d.id === id ? res.device! : d)));
        }
        return { ok: res.ok, latencyMs: res.latencyMs, error: res.error, mode: res.mode };
      } catch (err) {
        return {
          ok: false,
          latencyMs: 0,
          error: err instanceof Error ? err.message : 'Probe error',
        };
      }
    },
    [],
  );

  const refreshPairingCode = useCallback(
    (opts?: { ttlDays?: number; ttlMinutes?: number; reusable?: boolean; permanent?: boolean }) => {
      void (async () => {
        try {
          const next = await apiFetch<PairingInfo>('/api/pairing/refresh', {
            method: 'POST',
            body: JSON.stringify(opts || { ttlDays: 365, reusable: true }),
          });
          setPairing(next);
          toast(en ? 'Pairing code updated' : '配对码已更新');
        } catch (err) {
          toast(err instanceof Error ? err.message : en ? 'Refresh failed' : '刷新失败', 'err');
        }
      })();
    },
    [toast, en],
  );

  const showTabbar =
    authPhase === 'ready' &&
    ((route.tab === 'devices' && route.view === 'list') ||
      (route.tab === 'sinan' && route.view === 'list') ||
      (route.tab === 'settings' && route.view === 'list'));

  const showSidebar =
    authPhase === 'ready' &&
    route.tab !== 'chat' &&
    !(route.tab === 'sinan' && route.view === 'chat') &&
    !(route.tab === 'devices' && route.view === 'term');

  const visibleLocalAgents = useMemo(() => {
    if (isMobile) return [];
    const enabled = prefs.localEnabledAgents;
    if (!enabled || !enabled.length) return localAgents;
    const set = new Set(enabled);
    return localAgents.filter((a) => set.has(a.id));
  }, [isMobile, localAgents, prefs.localEnabledAgents]);

  const localHostDevice = useMemo<Device | null>(() => {
    if (isMobile || !localHostMeta) return null;
    return {
      id: LOCAL_HOST_ID,
      machineId: localHostMeta.machineId || 'local',
      name: en ? `This PC (${localHostMeta.hostname})` : `本机 (${localHostMeta.hostname})`,
      os: localHostMeta.os,
      arch: localHostMeta.arch,
      channel: 'LAN',
      latency: 1,
      status: 'online',
      ip: '127.0.0.1',
      lastActive: '刚刚',
      user: 'local',
      port: '',
      keyId: '',
      workdirs: Array.from(new Set([localHostMeta.workdir, localHostMeta.homedir].filter(Boolean))),
      isReal: true,
      agentConnected: true,
      agentVer: appVersion || 'local',
      uptime: en ? 'Local Host' : '本机运行中',
      diag: en ? 'Local Sinan Hub Host' : '当前电脑（本机）',
      heartbeat: Array(24).fill(3),
      agents: visibleLocalAgents.map((a) => ({
        name: a.name,
        ver: 'local',
        path: a.path,
        state: 'ok' as const,
      })),
      sec: { extExec: true, roOutside: false, revoked: false },
      files: null,
      endpoints: [],
    };
  }, [isMobile, localHostMeta, en, appVersion, visibleLocalAgents]);

  const displayDevices = useMemo(
    () => (localHostDevice ? [localHostDevice, ...devices] : devices),
    [localHostDevice, devices],
  );

  const handleCreateLocalChatSession = useCallback(
    (agentId: string, initialPrompt?: string) => {
      if (isMobile) {
        toast(en ? 'Local agents are only available on PC' : '本机智能体仅 PC 端可用', 'warn');
        return;
      }
      const clean = (initialPrompt || '').trim();
      const agentObj =
        visibleLocalAgents.find((a) => a.id === agentId) || localAgents.find((a) => a.id === agentId);
      const newId = `chat-${Date.now().toString(36)}`;
      const created: StandaloneSession = {
        id: newId,
        title: clean ? (clean.length > 16 ? `${clean.slice(0, 16)}…` : clean) : agentObj?.name || agentId,
        localAgent: agentId,
        providerId: '',
        modelId: '',
        presetId: presets[0]?.id || 'general',
        deepThinking: false,
        webSearch: false,
        companionMode: true,
        targetDeviceId: LOCAL_HOST_ID,
        temperature: 0.7,
        updatedAt: '刚刚',
        messages: [],
      };
      setStandaloneSessions((prev) => [created, ...prev]);
      void apiFetch('/api/chat/sessions', { method: 'POST', body: JSON.stringify(created) }).catch(() => {});
      setActiveStandaloneId(newId);
      navigate({ tab: 'chat', view: 'chat', id: newId });
      if (clean) sendLocalAgentPrompt(created, clean);
    },
    [en, isMobile, localAgents, navigate, presets, sendLocalAgentPrompt, toast, visibleLocalAgents],
  );

  const onlineDevicesCount = displayDevices.filter((d) => d.status === 'online').length;
  const runningSessionsCount = sessions.filter((s) => s.status === 'running' || s.status === 'waiting').length;

  const navItems: AppShellNavItem[] = [
    {
      id: 'devices',
      label: en ? 'Devices' : '设备',
      badge: `${onlineDevicesCount}/${displayDevices.length}`,
      icon: Cpu,
    },
    {
      id: 'sinan',
      label: workspaceMode === 'chat' ? (en ? 'Chat' : '会话') : en ? 'Remote agents' : '远程智能体',
      badge: workspaceMode === 'agents' && runningSessionsCount > 0 ? runningSessionsCount : undefined,
      icon: workspaceMode === 'chat' ? MessagesSquare : Compass,
    },
    { id: 'settings', label: en ? 'Settings' : '设置', icon: SlidersHorizontal },
  ];

  if (!hubReady) {
    return (
      <HubConnectScreen
        lang={prefs.lang}
        onConnected={() => {
          setHubReady(true);
          window.location.reload();
        }}
      />
    );
  }

  return (
    <AppShell
      prefs={prefs}
      navItems={navItems}
      activeTab={route.tab}
      showSidebar={showSidebar}
      onSelectTab={switchTab}
      onUpdatePrefs={updatePrefs}
    >
      <div className="flex-1 min-h-0 flex flex-col relative" style={{ background: 'var(--bg)', color: 'var(--fg)' }}>
        {authPhase === 'checking' && (
          <div className="flex-1 grid place-items-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
            {en ? 'Loading Console…' : '正在加载控制台…'}
          </div>
        )}

        {authPhase === 'locked' && (
          <div className="flex-1 grid place-items-center p-6">
            <div className="w-full max-w-sm flex flex-col gap-4">
              <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const token = tokenInput.trim();
                  if (!token) return;
                  localStorage.setItem(tokenKey(), token);
                  setAuthToken(token);
                  setTokenInput('');
                  setAuthPhase('ready');
                }}
              >
                <div className="text-[13px]" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'API token (for MCP / scripts)' : 'API token（给 MCP / 脚本用）'}
                </div>
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(event) => setTokenInput(event.target.value)}
                  placeholder="API token"
                  className="w-full rounded-lg border px-3 py-2 text-[13px]"
                  style={{ borderColor: 'var(--line)', background: 'var(--bg-2)', color: 'var(--fg)' }}
                />
                <button
                  type="submit"
                  className="rounded-lg px-4 py-2 text-[13px] cursor-pointer"
                  style={{ background: 'var(--accent)', color: 'var(--bg)' }}
                >
                  {en ? 'Connect' : '连接'}
                </button>
              </form>

              <div className="flex items-center gap-3 text-[10.5px]" style={{ color: 'var(--fg-3)' }}>
                <div className="h-px flex-1" style={{ background: 'var(--line)' }} />
                {en ? 'or' : '或'}
                <div className="h-px flex-1" style={{ background: 'var(--line)' }} />
              </div>

              {pairRequest ? (
                <div
                  className="rounded-xl border p-4 text-center flex flex-col gap-2"
                  style={{ borderColor: 'var(--accent)', background: 'var(--accent-weak)' }}
                >
                  <div className="text-[13px]" style={{ color: 'var(--fg)' }}>
                    {en ? 'Approve this device on the hub' : '在 hub 上批准这台设备'}
                  </div>
                  <div
                    className="font-mono-tabular text-[30px] font-bold tracking-[0.3em]"
                    style={{ color: 'var(--accent)' }}
                  >
                    {pairRequest.code}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--fg-2)' }}>
                    {en ? 'Settings → Phone address → Device access' : '设置 → 手机连接地址 → 设备接入'}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                    {en ? 'Waiting for approval…' : '等待 hub 批准…'}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      clearPendingPair();
                      setPairRequest(null);
                      setPairError('');
                    }}
                    className="text-[11px] underline cursor-pointer"
                    style={{ color: 'var(--fg-3)' }}
                  >
                    {en ? 'Cancel' : '取消'}
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="text-[13px]" style={{ color: 'var(--fg-2)' }}>
                    {en ? 'This device is not paired yet' : '这台设备还没有接入'}
                  </div>
                  <input
                    value={pairName}
                    onChange={(event) => setPairName(event.target.value)}
                    placeholder={en ? 'Device name' : '设备名称'}
                    maxLength={60}
                    className="w-full rounded-lg border px-3 py-2 text-[13px]"
                    style={{ borderColor: 'var(--line)', background: 'var(--bg-2)', color: 'var(--fg)' }}
                  />
                  <button
                    type="button"
                    disabled={pairBusy}
                    onClick={() => void requestDeviceAccess()}
                    className="rounded-lg px-4 py-2 text-[13px] cursor-pointer disabled:opacity-40"
                    style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
                  >
                    {pairBusy ? '…' : en ? 'Request access' : '请求接入'}
                  </button>
                  <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                    {en
                      ? 'The device generates its own key; the hub only approves.'
                      : '密钥由这台设备自己生成，hub 只负责批准。'}
                  </div>
                  {pairError && (
                    <div className="text-[11px]" style={{ color: 'var(--danger, #e5484d)' }}>
                      {pairError}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {authPhase === 'ready' && route.tab === 'devices' && (
          <DevicesTab
            lang={prefs.lang}
            route={route}
            devices={displayDevices}
            pairing={pairing}
            onRefreshPairingCode={refreshPairingCode}
            prefs={prefs}
            isMobile={isMobile}
            onRefreshLocalHost={refreshLocalHost}
            onCreateLocalChat={handleCreateLocalChatSession}
            sessions={sessions}
            audits={audits}
            snippets={snippets}
            channelFilter={channelFilter}
            onChangeChannelFilter={setChannelFilter}
            onNavigate={navigate}
            onReplaceRoute={replaceRoute}
            onBack={goBack}
            onToast={toast}
            onCopy={copyText}
            enabledAgents={prefs.enabledAgents}
            onProbeDevice={handleProbeDevice}
            onUpdateDevice={(id, updater) =>
              setDevices((prev) =>
                prev.map((d) => {
                  if (d.id !== id) return d;
                  const upd = updater(d);
                  persistDevice(upd);
                  return upd;
                }),
              )
            }
            onRemoveDevice={(id) => {
              const target = devices.find((d) => d.id === id);
              setDevices((prev) => prev.filter((d) => d.id !== id));
              void apiFetch(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
              setHist((prev) => prev.filter((r) => !('id' in r && r.id === id)));
              if (target) {
                addAudit(target.name, en ? 'Device removed' : '设备移除', 'warn');
                toast(en ? `${target.name} removed` : `${target.name} 已移除`);
              }
              setRoute({ tab: 'devices', view: 'list' });
            }}
            onRevokeDevice={(id) => {
              const target = devices.find((d) => d.id === id);
              if (!target) return;
              void apiFetch<Device>(`/api/devices/${encodeURIComponent(id)}/revoke`, {
                method: 'POST',
              })
                .then((upd) => {
                  setDevices((prev) => prev.map((d) => (d.id === id ? upd : d)));
                })
                .catch(() => {});
              addAudit(target.name, en ? 'Revoke device token' : '吊销设备令牌', 'warn');
              toast(en ? 'Revoked' : '已吊销');
            }}
            onAddAudit={addAudit}
            onCreateSession={handleCreateSinanSession}
            onOpenSessionChat={(sesId) => navigate({ tab: 'sinan', view: 'chat', id: sesId })}
          />
        )}

        {authPhase === 'ready' && route.tab === 'sinan' && (
          <SinanTab
            lang={prefs.lang}
            route={route}
            workspaceMode={chatTabEnabled === false ? 'agents' : workspaceMode}
            onChangeWorkspaceMode={setWorkspaceMode}
            chatEnabled={chatTabEnabled !== false}
            devices={displayDevices}
            prefs={prefs}
            standaloneSessions={standaloneSessions}
            standaloneStreamingId={standaloneStreamingId}
            providers={providers}
            localAgents={visibleLocalAgents}
            onOpenStandaloneSession={(id) => {
              setActiveStandaloneId(id);
              setRoute({ tab: 'chat', view: 'chat', id });
            }}
            onCreateLocalChatSession={handleCreateLocalChatSession}
            onCreateStandaloneSession={() => {
              if (chatTabEnabled === false) {
                toast(en ? 'Enable Chat in Settings first' : '请先在设置里开启 Chat', 'warn');
                return;
              }
              const prov =
                providers.find((p) => p.enabled && (p.hasKey || p.apiKey.trim()) && p.models.length > 0) ||
                providers.find((p) => p.enabled && p.models.length > 0) ||
                providers[0];
              const localDefault = !isMobile ? visibleLocalAgents[0]?.id || '' : '';
              const mId = prov?.models[0]?.id || 'deepseek-chat';
              const newId = `chat-${Date.now().toString(36)}`;
              const supportsReasoning = Boolean(prov?.models.find((m) => m.id === mId)?.supportsReasoning);
              const created: StandaloneSession = {
                id: newId,
                title: en ? 'New Chat' : '新会话',
                localAgent: localDefault || undefined,
                providerId: localDefault ? '' : prov?.id || 'prov-deepseek',
                modelId: localDefault ? '' : mId,
                presetId: presets[0]?.id || 'general',
                deepThinking: localDefault ? false : supportsReasoning,
                webSearch: false,
                companionMode: true,
                targetDeviceId: !isMobile && localHostDevice ? LOCAL_HOST_ID : undefined,
                temperature: 0.7,
                updatedAt: '刚刚',
                messages: [],
              };
              setStandaloneSessions((prev) => [created, ...prev]);
              void apiFetch('/api/chat/sessions', { method: 'POST', body: JSON.stringify(created) }).catch(() => {});
              setActiveStandaloneId(newId);
              navigate({ tab: 'chat', view: 'chat', id: newId });
            }}
            onDeleteStandaloneSession={(id) => {
              setStandaloneSessions((prev) => prev.filter((s) => s.id !== id));
              void apiFetch(`/api/chat/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
              if (activeStandaloneId === id) {
                const next = standaloneSessions.find((ss) => ss.id !== id);
                setActiveStandaloneId(next?.id || '');
              }
            }}
            onOpenProvidersManager={() => navigate({ tab: 'settings', view: 'providers' })}
            agents={INITIAL_AGENTS}
            sessions={sessions}
            audits={audits}
            streamingSessionId={streamingSessionId}
            sesFilter={sesFilter}
            onChangeFilter={(patch) => setSesFilter((prev) => ({ ...prev, ...patch }))}
            onNavigate={navigate}
            onBack={goBack}
            onToast={toast}
            onCopy={copyText}
            onCreateSession={handleCreateSinanSession}
            onSendMessage={handleSendSinanMessage}
            onStopStream={handleStopSinanStream}
            onUpdateSessionFolder={(sesId, folder) =>
              setSessions((prev) =>
                prev.map((s) => {
                  if (s.id !== sesId) return s;
                  const upd = { ...s, folder };
                  persistSinanSession(upd);
                  return upd;
                }),
              )
            }
            onUpdateSessionCwd={(sesId, cwd) =>
              setSessions((prev) =>
                prev.map((s) => {
                  if (s.id !== sesId) return s;
                  const upd = { ...s, cwd };
                  persistSinanSession(upd);
                  return upd;
                }),
              )
            }
            onToolDecision={handleToolDecision}
            onDeleteSession={(sesId) => {
              setSessions((prev) => prev.filter((s) => s.id !== sesId));
              void apiFetch(`/api/sinan/sessions/${encodeURIComponent(sesId)}`, { method: 'DELETE' }).catch(() => {});
              toast(en ? 'Removed from list' : '已从列表移除');
            }}
          />
        )}

        {authPhase === 'ready' && route.tab === 'chat' && (
          <StandaloneTab
            lang={prefs.lang}
            sessions={standaloneSessions}
            activeSessionId={activeStandaloneId}
            providers={providers}
            presets={presets}
            devices={displayDevices}
            memoryOverview={memoryOverview}
            streamingId={standaloneStreamingId}
            localAgents={localAgents}
            onBack={goBack}
            onSelectSession={(id) => {
              setActiveStandaloneId(id);
              setRoute({ tab: 'chat', view: 'chat', id });
            }}
            onCreateSession={(providerId, modelId) => {
              const prov =
                providers.find((p) => p.id === providerId && p.enabled) ||
                providers.find((p) => p.enabled && (p.hasKey || p.apiKey.trim()) && p.models.length > 0) ||
                providers.find((p) => p.enabled && p.models.length > 0) ||
                providers[0];
              const localDefault = localAgents[0]?.id || '';
              const mId = modelId || prov?.models[0]?.id || 'deepseek-chat';
              const newId = `chat-${Date.now().toString(36)}`;
              const supportsReasoning = Boolean(
                prov?.models.find((m) => m.id === mId)?.supportsReasoning,
              );
              const created: StandaloneSession = {
                id: newId,
                title: en ? 'New Chat' : '新对话',
                localAgent: localDefault || undefined,
                providerId: localDefault ? '' : prov?.id || 'prov-deepseek',
                modelId: localDefault ? '' : mId,
                presetId: presets[0]?.id || 'general',
                deepThinking: localDefault ? false : supportsReasoning,
                webSearch: false,
                companionMode: true,
                temperature: 0.7,
                updatedAt: '刚刚',
                messages: [],
              };
              setStandaloneSessions((prev) => [created, ...prev]);
              void apiFetch('/api/chat/sessions', { method: 'POST', body: JSON.stringify(created) }).catch(() => {});
              setActiveStandaloneId(newId);
              setRoute({ tab: 'chat', view: 'chat', id: newId });
            }}
            onDeleteSession={(id) => {
              setStandaloneSessions((prev) => {
                const next = prev.filter((s) => s.id !== id);
                if (activeStandaloneId === id && next.length) {
                  setActiveStandaloneId(next[0].id);
                }
                return next;
              });
              void apiFetch(`/api/chat/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
              toast(en ? 'Deleted' : '已删除');
            }}
            onUpdateSession={(id, patch) =>
              setStandaloneSessions((prev) =>
                prev.map((s) => {
                  if (s.id !== id) return s;
                  const upd = { ...s, ...patch };
                  persistStandaloneSession(upd);
                  return upd;
                }),
              )
            }
            onAddPreset={handleAddPreset}
            onDeletePreset={handleDeletePreset}
            onSendMessage={(sesId, txt, atts, histOverride) =>
              sendStandalonePrompt(sesId, txt, histOverride, atts)
            }
            onStopStream={handleStopStandaloneStream}
            onRegenerateLast={handleRegenerateStandalone}
            onOpenProvidersManager={() => navigate({ tab: 'settings', view: 'providers' })}
            onMemoryOverviewChange={setMemoryOverview}
            onResolveMemoryProposal={handleResolveMemoryProposal}
            onSyncProposalStatus={handleSyncProposalStatus}
            chatControlMode={
              prefs.chatControlMode === 'full'
                ? 'bypassPermissions'
                : prefs.chatControlMode === 'readonly'
                  ? 'plan'
                  : prefs.chatControlMode || (prefs.allowChatDeviceControl === false ? 'off' : 'default')
            }
            onChangeChatControlMode={(next) => updatePrefs({ chatControlMode: next })}
            onImportSession={handleImportStandaloneSession}
            autoRotateChat={Boolean(prefs.autoRotateChat)}
            onToggleAutoRotateChat={(next) => updatePrefs({ autoRotateChat: next })}
            onStartRotatedSession={handleStartRotatedSession}
            onResolveDeviceAction={handleResolveDeviceAction}
            onCopy={copyText}
            onToast={toast}
          />
        )}

        {authPhase === 'ready' && route.tab === 'settings' && (
          <SettingsTab
            appVersion={appVersion}
            lang={prefs.lang}
            route={route}
            devices={displayDevices}
            sessions={sessions}
            localAgents={localAgents}
            onRefreshLocalAgents={refreshLocalHost}
            audits={audits}
            keychain={keychain}
            pfRules={pfRules}
            snippets={snippets}
            knownHosts={knownHosts}
            connLogs={connLogs}
            chatTabEnabled={chatTabEnabled}
            providers={providers}
            presets={presets}
            prefs={prefs}
            onNavigate={navigate}
            onBack={goBack}
            onToast={toast}
            onCopy={copyText}
            onToggleChatTab={(next) => {
              setChatTabEnabled(next);
              void apiFetch('/api/chat-tab', {
                method: 'PUT',
                body: JSON.stringify({ enabled: next }),
              }).catch(() => {});
            }}
            onUpdatePrefs={updatePrefs}
            onAddProvider={(p) => {
              setProviders((prev) => [...prev, p]);
              void apiFetch<ApiProviderConfig>('/api/providers', {
                method: 'POST',
                body: JSON.stringify(p),
              })
                .then((saved) => {
                  setProviders((prev) =>
                    prev.map((x) =>
                      x.id === saved.id
                        ? { ...x, hasKey: saved.hasKey, keyPreview: saved.keyPreview, apiKey: '' }
                        : x,
                    ),
                  );
                })
                .catch(() => {});
            }}
            onUpdateProvider={(id, patch) => {
              setProviders((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
              if (providerSyncTimers.current[id]) {
                window.clearTimeout(providerSyncTimers.current[id]);
              }
              providerSyncTimers.current[id] = window.setTimeout(() => {
                const latest = providersRef.current.find((x) => x.id === id);
                if (!latest) return;
                void apiFetch<ApiProviderConfig>(`/api/providers/${encodeURIComponent(id)}`, {
                  method: 'PUT',
                  body: JSON.stringify(latest),
                })
                  .then((saved) => {
                    setProviders((prev) =>
                      prev.map((x) =>
                        x.id === id ? { ...x, hasKey: saved.hasKey, keyPreview: saved.keyPreview } : x,
                      ),
                    );
                  })
                  .catch(() => {});
              }, 450);
            }}
            onDeleteProvider={(id) => {
              setProviders((prev) => prev.filter((p) => p.id !== id));
              void apiFetch(`/api/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
            }}
            onAddPreset={handleAddPreset}
            onUpdatePreset={handleUpdatePreset}
            onDeletePreset={handleDeletePreset}
            onSaveHost={(devId, patch) =>
              setDevices((prev) =>
                prev.map((d) => {
                  if (d.id !== devId) return d;
                  const upd: Device = {
                    ...d,
                    ...patch,
                    isReal: true,
                    hasPassword: Boolean(patch.password?.trim()) || d.hasPassword,
                  };
                  void apiFetch<Device>(`/api/devices/${encodeURIComponent(devId)}`, {
                    method: 'PUT',
                    body: JSON.stringify(upd),
                  })
                    .then((saved) => {
                      setDevices((cur) => cur.map((x) => (x.id === devId ? saved : x)));
                    })
                    .catch(() => {});
                  return upd;
                }),
              )
            }
            onAddManualHost={(host) => {
              const ch: DeviceChannel = host.channel || 'SSH';
              const initLatency = ch === 'LAN' ? 4 : ch === 'Tunnel' || ch === 'Tailscale' ? 36 : 24;
              const newHost: Device = {
                id: `manual-${Date.now().toString(36)}`,
                machineId: `m_${Date.now().toString(36)}`,
                name: host.name,
                os: 'Linux',
                arch: 'x86_64',
                channel: ch,
                latency: initLatency,
                status: 'online',
                ip: host.addr,
                lastActive: '刚刚',
                user: host.user,
                port: host.port,
                keyId: host.keyId,
                keyPath: host.keyPath,
                protocol: host.protocol,
                group: host.group,
                tags: host.tags,
                authType: host.authType,
                password: host.password,
                hasPassword: Boolean(host.password?.trim()),
                totpSecret: host.totpSecret,
                hasTotp: Boolean(host.totpSecret?.trim()),
                jumpHost: host.jumpHost,
                agentForwarding: host.agentForwarding,
                keepAliveSec: host.keepAliveSec,
                startupSnippet: host.startupSnippet,
                envVars: host.envVars,
                charset: host.charset,
                workdirs: [`/home/${host.user || 'root'}`],
                manual: true,
                isReal: true,
                agentVer: '—',
                uptime: '0 分钟',
                diag: `${host.protocol} 主机`,
                heartbeat: Array(24).fill(2),
                agents: [],
                sec: { extExec: false, roOutside: true, revoked: false },
                endpoints: [
                  {
                    label: host.protocol,
                    url: `${host.protocol.toLowerCase()}://${host.addr}:${host.port}`,
                    channel: ch,
                    active: true,
                    latencyMs: initLatency,
                  },
                ],
                files: null,
              };
              setDevices((prev) => [...prev, newHost]);
              void apiFetch<Device>('/api/devices', { method: 'POST', body: JSON.stringify(newHost) })
                .then((saved) => {
                  setDevices((cur) => cur.map((x) => (x.id === newHost.id ? saved : x)));
                })
                .catch(() => {});
              addAudit(host.name, en ? `Add ${host.protocol} host` : `添加 ${host.protocol} 主机`, 'ok');
              toast(en ? 'Added' : '已添加');
            }}
            onDeleteHost={(devId) => {
              const target = devices.find((d) => d.id === devId);
              setDevices((prev) => prev.filter((d) => d.id !== devId));
              void apiFetch(`/api/devices/${encodeURIComponent(devId)}`, { method: 'DELETE' }).catch(() => {});
              setHist((prev) => prev.filter((r) => !('id' in r && r.id === devId)));
              if (target) {
                addAudit(target.name, en ? 'Host removed' : '主机移除', 'warn');
                toast(en ? `Removed ${target.name}` : `已移除 ${target.name}`);
              }
            }}
            onConnectSsh={(devId) => navigate({ tab: 'devices', view: 'term', id: devId })}
            networkChannels={networkChannels}
            onAddNetworkChannel={(ch) => {
              const id = `net-${Date.now().toString(36)}`;
              const defaultLatency = ch.kind === 'direct' ? 3 : ch.kind === 'mesh' ? 34 : 76;
              const nextList: NetworkChannelConfig[] = [
                ...networkChannels,
                {
                  ...ch,
                  id,
                  status: ch.enabled ? 'connected' : 'disconnected',
                  latencyMs: ch.enabled ? defaultLatency : undefined,
                },
              ];
              setNetworkChannels(nextList);
              void apiFetch('/api/channels', { method: 'PUT', body: JSON.stringify(nextList) }).catch(() => {});
              addAudit(en ? 'Local' : '本机', en ? `Add channel ${ch.name}` : `添加通道 ${ch.name}`, 'ok');
              toast(
                ch.enabled
                  ? en
                    ? `Connected ${ch.name}`
                    : `已连接 ${ch.name}`
                  : en
                    ? `Saved ${ch.name}`
                    : `已保存 ${ch.name}`,
              );
            }}
            onToggleNetworkChannel={(id, enabled) => {
              const target = networkChannels.find((c) => c.id === id);
              const nextChannels = networkChannels.map((c) =>
                c.id === id
                  ? { ...c, enabled, status: enabled ? ('connected' as const) : ('disconnected' as const) }
                  : c,
              );
              setNetworkChannels(nextChannels);
              void apiFetch('/api/channels', { method: 'PUT', body: JSON.stringify(nextChannels) }).catch(() => {});
              if (target) {
                const enabledSet = new Set<string>(
                  nextChannels.filter((c) => c.enabled).map((c) => c.kind),
                );
                enabledSet.add('公网');
                enabledSet.add('SSH');
                setDevices((prev) =>
                  prev.map((d) => {
                    if (d.sec.revoked || d.id === 'node-linux-02') return d;
                    const activeEp = d.endpoints.find((ep) => ep.active);
                    if (enabled) {
                      const matchEp = d.endpoints.find((ep) => matchesKind(ep.channel, target.kind));
                      if (d.status === 'offline' && matchEp) {
                        const upd: Device = {
                          ...d,
                          status: 'online',
                          channel: matchEp.channel,
                          latency: matchEp.latencyMs ?? 42,
                          diag: `正常 · ${target.name}`,
                          endpoints: d.endpoints.map((ep) => ({ ...ep, active: ep === matchEp })),
                        };
                        persistDevice(upd);
                        return upd;
                      }
                      return d;
                    }
                    if (activeEp && !enabledSet.has(activeEp.channel)) {
                      const fallback = d.endpoints.find(
                        (ep) => enabledSet.has(ep.channel) && (ep.latencyMs !== undefined || ep.channel === 'SSH'),
                      );
                      const upd: Device = fallback
                        ? {
                            ...d,
                            channel: fallback.channel,
                            latency: fallback.latencyMs ?? 80,
                            endpoints: d.endpoints.map((ep) => ({ ...ep, active: ep === fallback })),
                          }
                        : {
                            ...d,
                            status: 'offline',
                            channel: '离线',
                            latency: null,
                            diag: `通道已关闭 · ${target.name}`,
                          };
                      persistDevice(upd);
                      return upd;
                    }
                    return d;
                  }),
                );
              }
              toast(
                enabled
                  ? en
                    ? `Enabled ${target?.name || ''}`
                    : `已启用 ${target?.name || ''}`
                  : en
                    ? `Disabled ${target?.name || ''}`
                    : `已关闭 ${target?.name || ''}`,
              );
            }}
            onProbeNetworkChannel={(id) => {
              const target = networkChannels.find((c) => c.id === id);
              if (!target) return;
              void apiFetch<{ latencyMs: number; channels: NetworkChannelConfig[] }>(
                `/api/channels/${encodeURIComponent(id)}/probe`,
                { method: 'POST' },
              )
                .then((res) => {
                  setNetworkChannels(res.channels);
                  toast(`${target.name} · ${res.latencyMs}ms`);
                })
                .catch(() => {
                  toast(en ? 'Probe failed' : '探测失败', 'err');
                });
            }}
            onDeleteNetworkChannel={(id) => {
              const target = networkChannels.find((c) => c.id === id);
              if (!target || target.builtin) return;
              const nextChannels = networkChannels.filter((c) => c.id !== id);
              setNetworkChannels(nextChannels);
              void apiFetch('/api/channels', { method: 'PUT', body: JSON.stringify(nextChannels) }).catch(() => {});
              addAudit(en ? 'Local' : '本机', en ? `Remove channel ${target.name}` : `移除通道 ${target.name}`, 'warn');
              toast(en ? 'Deleted' : '已删除');
            }}
            onAddEndpoint={(devId, endpoint) => {
              setDevices((prev) =>
                prev.map((d) => {
                  if (d.id !== devId) return d;
                  const nextEps = endpoint.active
                    ? [...d.endpoints.map((ep) => ({ ...ep, active: false })), endpoint]
                    : [...d.endpoints, endpoint];
                  const upd: Device = {
                    ...d,
                    endpoints: nextEps,
                    ...(endpoint.active
                      ? {
                          channel: endpoint.channel,
                          status: 'online',
                          latency: endpoint.latencyMs ?? d.latency ?? 35,
                        }
                      : {}),
                  };
                  persistDevice(upd);
                  return upd;
                }),
              );
              toast(en ? 'Endpoint added' : '已添加端点');
            }}
            onSelectEndpoint={(devId, epIdx) => {
              setDevices((prev) =>
                prev.map((d) => {
                  if (d.id !== devId) return d;
                  const chosen = d.endpoints[epIdx];
                  if (!chosen) return d;
                  const upd: Device = {
                    ...d,
                    status: 'online',
                    channel: chosen.channel,
                    latency: chosen.latencyMs ?? d.latency ?? 28,
                    endpoints: d.endpoints.map((ep, i) => ({ ...ep, active: i === epIdx })),
                  };
                  persistDevice(upd);
                  return upd;
                }),
              );
              toast(en ? 'Preferred channel updated' : '已切换首选通道');
            }}
            onProbeEndpoint={(devId, epIdx) => {
              void handleProbeDevice(devId).then((r) => {
                const rtt = r.latencyMs || 18;
                setDevices((prev) =>
                  prev.map((d) => {
                    if (d.id !== devId) return d;
                    const eps = d.endpoints.map((ep, i) => (i === epIdx ? { ...ep, latencyMs: rtt } : ep));
                    const isActive = eps[epIdx]?.active;
                    const upd: Device = { ...d, endpoints: eps, ...(isActive ? { latency: rtt } : {}) };
                    persistDevice(upd);
                    return upd;
                  }),
                );
                toast(r.ok ? `${rtt}ms` : r.error || (en ? 'Unreachable' : '不可达'), r.ok ? 'ok' : 'warn');
              });
            }}
            onDeleteEndpoint={(devId, epIdx) => {
              setDevices((prev) =>
                prev.map((d) => {
                  if (d.id !== devId || d.endpoints.length <= 1) return d;
                  const nextEps = d.endpoints.filter((_, i) => i !== epIdx);
                  if (!nextEps.some((ep) => ep.active) && nextEps[0]) {
                    nextEps[0] = { ...nextEps[0], active: true };
                  }
                  const activeEp = nextEps.find((ep) => ep.active) || nextEps[0];
                  const upd: Device = {
                    ...d,
                    endpoints: nextEps,
                    channel: activeEp.channel,
                    latency: activeEp.latencyMs ?? d.latency,
                  };
                  persistDevice(upd);
                  return upd;
                }),
              );
              toast(en ? 'Endpoint deleted' : '已删除通道');
            }}
            onAddKeychain={(item) => {
              void apiFetch<KeychainItem>('/api/keychain', { method: 'POST', body: JSON.stringify(item) })
                .then((saved) => {
                  setKeychain((prev) => [...prev, saved]);
                })
                .catch(() => {
                  setKeychain((prev) => [...prev, item]);
                });
              addAudit(en ? 'Local' : '本机', en ? `Add credential ${item.name}` : `添加凭据 ${item.name}`, 'ok');
              toast(en ? 'Added' : '已添加');
            }}
            onDeleteKeychain={(idx) => {
              setKeychain((prev) => prev.filter((_, i) => i !== idx));
              void apiFetch(`/api/keychain/${idx}`, { method: 'DELETE' }).catch(() => {});
              toast(en ? 'Deleted' : '已删除');
            }}
            onAddPf={(rule) => {
              const next = [...pfRules, rule];
              setPfRules(next);
              void apiFetch('/api/pf-rules', { method: 'PUT', body: JSON.stringify(next) }).catch(() => {});
              addAudit(en ? 'Local' : '本机', en ? `Add forwarding ${rule.name}` : `添加转发 ${rule.name}`, 'ok');
              if (!rule.viaDeviceId || !rule.enabled) {
                toast(en ? 'Added' : '已添加');
                return;
              }
              void apiFetch<{ listening: string }>('/api/pf/start', {
                method: 'POST',
                body: JSON.stringify({ deviceId: rule.viaDeviceId, rule }),
              })
                .then((r) => toast(`${rule.name} · ${r.listening}`))
                .catch((err) => {
                  const off = next.map((r) => (r.name === rule.name ? { ...r, enabled: false } : r));
                  setPfRules(off);
                  void apiFetch('/api/pf-rules', { method: 'PUT', body: JSON.stringify(off) }).catch(() => {});
                  toast(err instanceof Error ? err.message : 'Forward failed', 'err');
                });
            }}
            onTogglePf={(idx) => {
              const rule = pfRules[idx];
              const enable = !rule.enabled;
              const persist = (list: PortForwardRule[]) => {
                setPfRules(list);
                void apiFetch('/api/pf-rules', { method: 'PUT', body: JSON.stringify(list) }).catch(() => {});
              };
              persist(pfRules.map((r, i) => (i === idx ? { ...r, enabled: enable } : r)));
              if (!enable) {
                if (rule.viaDeviceId) {
                  void apiFetch('/api/pf/stop', {
                    method: 'POST',
                    body: JSON.stringify({ deviceId: rule.viaDeviceId, rule }),
                  }).catch(() => {});
                }
                return;
              }
              if (!rule.viaDeviceId) {
                toast(en ? 'Pick a computer for this rule first' : '这条规则还没选经由的电脑', 'err');
                persist(pfRules);
                return;
              }
              void apiFetch<{ listening: string }>('/api/pf/start', {
                method: 'POST',
                body: JSON.stringify({ deviceId: rule.viaDeviceId, rule: { ...rule, enabled: true } }),
              })
                .then((r) => toast(`${rule.name} · ${r.listening}`))
                .catch((err) => {
                  toast(err instanceof Error ? err.message : 'Forward failed', 'err');
                  persist(pfRules);
                });
            }}
            onDeletePf={(idx) => {
              const next = pfRules.filter((_, i) => i !== idx);
              setPfRules(next);
              void apiFetch('/api/pf-rules', { method: 'PUT', body: JSON.stringify(next) }).catch(() => {});
              toast(en ? 'Deleted' : '已删除');
            }}
            onAddSnippet={(item) => {
              const next = [...snippets, item];
              setSnippets(next);
              void apiFetch('/api/snippets', { method: 'PUT', body: JSON.stringify(next) }).catch(() => {});
              toast(en ? 'Added' : '已添加');
            }}
            onDeleteSnippet={(idx) => {
              const next = snippets.filter((_, i) => i !== idx);
              setSnippets(next);
              void apiFetch('/api/snippets', { method: 'PUT', body: JSON.stringify(next) }).catch(() => {});
              toast(en ? 'Deleted' : '已删除');
            }}
            onAddKnown={(item) => {
              const next = [...knownHosts, item];
              setKnownHosts(next);
              void apiFetch('/api/known-hosts', { method: 'PUT', body: JSON.stringify(next) }).catch(() => {});
              toast(en ? 'Added' : '已添加');
            }}
            onDeleteKnown={(idx) => {
              const next = knownHosts.filter((_, i) => i !== idx);
              setKnownHosts(next);
              void apiFetch('/api/known-hosts', { method: 'PUT', body: JSON.stringify(next) }).catch(() => {});
              toast(en ? 'Deleted' : '已删除');
            }}
            onClearLogs={() => {
              setConnLogs([]);
              void apiFetch('/api/conn-logs', { method: 'DELETE' }).catch(() => {});
              addAudit(en ? 'Local' : '本机', en ? 'Clear connection logs' : '清空连接日志', 'warn');
              toast(en ? 'Cleared' : '已清空');
            }}
            onStopSession={handleStopSinanStream}
            
          />
        )}

        {showTabbar && (
          <nav
            aria-label={en ? 'Bottom navigation' : '底部主导航'}
            className="grid md:hidden shrink-0 border-t"
            style={{
              gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))`,
              background: 'var(--raised)',
              borderColor: 'var(--divider)',
              paddingBottom: 'max(var(--safe-bottom), 8px)',
            }}
          >
            {navItems.map(({ id, label, icon: Icon }) => {
              const active = route.tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => switchTab(id)}
                  className="min-h-[58px] flex flex-col items-center justify-center gap-0.5 px-1 cursor-pointer active:scale-95 transition-transform"
                  style={{
                    color: active ? 'var(--fg)' : 'var(--fg-2)',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  <Icon className="w-[21px] h-[21px]" />
                  <span className="text-[11px] leading-tight whitespace-nowrap">{label}</span>
                  <span
                    className="w-1 h-1 rounded-full mt-0.5"
                    style={{ background: active ? 'var(--fg-2)' : 'transparent' }}
                  />
                </button>
              );
            })}
          </nav>
        )}

        <OfflineIndicator lang={prefs.lang} />
        <ToastHost toasts={toasts} hasTabbar={showTabbar} />
      </div>
    </AppShell>
  );
}
