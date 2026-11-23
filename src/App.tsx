import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Compass, Cpu, MessagesSquare, SlidersHorizontal } from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { HubConnectScreen } from './components/HubConnectScreen';
import { AppShell, type AppShellNavItem } from './components/AppShell';
import { ToastHost } from './components/ToastHost';
import {
  INITIAL_AGENTS,
  REPLY_SCRIPTS,
} from './data/mockData';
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
} from './types/sinan';
import { matchesKind } from './utils/channels';
import {
  apiFetch,
  apiUrl,
  getAuthToken,
  connectClientWs,
  needsHubSetup,
  setAuthToken,
  setUnauthorizedHandler,
} from './utils/apiClient';
import {
  applyMemoryProposalApi,
  fetchMemoryOverview,
  rejectMemoryProposalApi,
  abortError,
  readSseBody,
  resolveDeviceActionApi,
  RESUME_DELAYS_MS,
  newRunId,
  sleep,
  streamStandaloneChat,
  type SseCursor,
  type SseEvent,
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
  pairing: PairingInfo;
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
  const [authStatus, setAuthStatus] = useState<{ configured: boolean; envManaged: boolean }>({
    configured: true,
    envManaged: false,
  });

  const [prefs, setPrefs] = useState<AppPrefs>(DEFAULT_PREFS);
  const [chatTabEnabled, setChatTabEnabled] = useState<boolean>(true);
  const [appVersion, setAppVersion] = useState('0.0.0');
  const [devices, setDevices] = useState<Device[]>([]);
  const [sessions, setSessions] = useState<SinanSession[]>([]);
  const [audits, setAudits] = useState<AuditEntry[]>([]);
  const [keychain, setKeychain] = useState<KeychainItem[]>([]);
  const [pfRules, setPfRules] = useState<PortForwardRule[]>([]);
  const [snippets, setSnippets] = useState<SnippetItem[]>([]);
  const [knownHosts, setKnownHosts] = useState<KnownHost[]>([]);
  const [connLogs, setConnLogs] = useState<ConnLog[]>([]);
  const [pairing, setPairing] = useState<PairingInfo>({
    code: '------',
    ttl: '点击刷新生成',
    newDevice: '',
    commands: { windows: '', linux: '' },
    scriptPreview: { windows: '', linux: '' },
  });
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

  const [route, setRoute] = useState<RouteState>({ tab: 'devices', view: 'list' });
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
    void apiFetch<{ agents: Array<{ id: string; name: string; path: string }> }>('/api/system/local-agents')
      .then((r) => setLocalAgents(r.agents || []))
      .catch(() => setLocalAgents([]));
  }, [authPhase]);

  /* ---------------- Auth Check on Boot ---------------- */
  useEffect(() => {
    let active = true;

    const tryAutoAuth = async (): Promise<boolean> => {
      try {
        const res = await fetch(apiUrl('/api/auth/auto'), { method: 'POST' });
        if (!res.ok) return false;
        const data = (await res.json()) as { token?: string };
        if (data.token && active) {
          setAuthToken(data.token);
          setAuthPhase('ready');
          return true;
        }
      } catch {
        // fallback to locked
      }
      return false;
    };

    setUnauthorizedHandler(() => {
      setAuthToken('');
      void (async () => {
        try {
          const stRes = await fetch(apiUrl('/api/auth/status'));
          if (stRes.ok) {
            const st = (await stRes.json()) as { configured: boolean; envManaged: boolean; autoAuth?: boolean };
            if (active) setAuthStatus(st);
            if (!st.configured && st.autoAuth && (await tryAutoAuth())) {
              return;
            }
          }
        } catch {
          // ignore
        }
        if (active) setAuthPhase('locked');
      })();
    });

    void (async () => {
      try {
        const st = await apiFetch<{ configured: boolean; envManaged: boolean; autoAuth?: boolean }>('/api/auth/status');
        if (!active) return;
        setAuthStatus(st);
        if (!st.configured && st.autoAuth && (await tryAutoAuth())) {
          return;
        }
        if (active) setAuthPhase('locked');
      } catch {
        if (active) setAuthPhase('locked');
      }
    })();
    return () => {
      active = false;
    };
  }, []);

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
        if (data.pairing) setPairing(data.pairing);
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

  const switchTab = useCallback(
    (tab: TabId) => {
      if (tab === 'chat') {
        if (route.tab !== 'chat') {
          setHist((prev) => [...prev.slice(-30), route]);
        }
        setRoute({ tab: 'chat', view: 'chat', id: activeStandaloneId });
        return;
      }
      setHist([]);
      if (tab === 'devices') setRoute({ tab: 'devices', view: 'list' });
      else if (tab === 'sinan') setRoute({ tab: 'sinan', view: 'list' });
      else setRoute({ tab: 'settings', view: 'list' });
    },
    [activeStandaloneId, route],
  );

  const goBack = useCallback(() => {
    const curHist = histRef.current;
    if (!curHist.length) {
      if (route.tab === 'chat') {
        setRoute({ tab: 'devices', view: 'list' });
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

  /* ---------------- Sinan 会话引擎 ---------------- */
  const clearSinanTimers = () => {
    sinanStreamTimers.current.forEach((t) => window.clearTimeout(t));
    sinanStreamTimers.current = [];
  };

  const runSinanStream = useCallback(
    (sesId: string, userText: string, agentTag: string) => {
      clearSinanTimers();
      sinanCancelled.current = false;
      setStreamingSessionId(sesId);

      const matched = REPLY_SCRIPTS.find((r) => r.match.test(userText));
      const steps = matched
        ? matched.steps
        : [
            {
              agent:
                prefs.lang === 'en'
                  ? 'Command processed. Session stays active.'
                  : '已处理指令，会话保持运行中，可继续输入。',
            },
          ];

      let stepIdx = 0;

      const finish = () => {
        setStreamingSessionId(null);
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== sesId) return s;
            const upd: SinanSession = { ...s, status: 'running', updated: '刚刚' };
            persistSinanSession(upd);
            return upd;
          }),
        );
      };

      const runStep = () => {
        if (sinanCancelled.current) return;
        if (stepIdx >= steps.length) {
          finish();
          return;
        }
        const step = steps[stepIdx++];

        if ('agent' in step && step.agent) {
          const fullText = step.agent;
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sesId
                ? { ...s, messages: [...s.messages, { t: 'agent', tag: agentTag, text: '' }] }
                : s,
            ),
          );

          let pos = 0;
          const typeNext = () => {
            if (sinanCancelled.current) return;
            pos = Math.min(fullText.length, pos + 2 + Math.floor(Math.random() * 2));
            setSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sesId) return s;
                const msgs = [...s.messages];
                const last = msgs[msgs.length - 1];
                if (last && last.t === 'agent') {
                  msgs[msgs.length - 1] = { ...last, text: fullText.slice(0, pos) };
                }
                return { ...s, messages: msgs };
              }),
            );
            if (pos >= fullText.length) {
              const t = window.setTimeout(runStep, 220);
              sinanStreamTimers.current.push(t);
            } else {
              const t = window.setTimeout(typeNext, 20);
              sinanStreamTimers.current.push(t);
            }
          };
          const t = window.setTimeout(typeNext, 200);
          sinanStreamTimers.current.push(t);
        } else if ('tool' in step && step.tool) {
          const tool = step.tool;
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sesId
                ? {
                    ...s,
                    messages: [
                      ...s.messages,
                      { t: 'tool', name: tool.name, cmd: tool.cmd, state: 'running', ms: '', out: '' },
                    ],
                  }
                : s,
            ),
          );
          const t = window.setTimeout(() => {
            if (sinanCancelled.current) return;
            setSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sesId) return s;
                const msgs = [...s.messages];
                for (let i = msgs.length - 1; i >= 0; i--) {
                  const m = msgs[i];
                  if (m.t === 'tool' && m.state === 'running') {
                    msgs[i] = { ...m, state: 'done', ms: tool.ms, out: tool.out };
                    break;
                  }
                }
                return { ...s, messages: msgs };
              }),
            );
            const nextT = window.setTimeout(runStep, 240);
            sinanStreamTimers.current.push(nextT);
          }, 850);
          sinanStreamTimers.current.push(t);
        }
      };

      const initT = window.setTimeout(runStep, 260);
      sinanStreamTimers.current.push(initT);
    },
    [prefs.lang, persistSinanSession],
  );

  const handleStopSinanStream = useCallback(
    (sesId: string) => {
      if (streamingSessionId === sesId) {
        sinanCancelled.current = true;
        clearSinanTimers();
        setStreamingSessionId(null);
      }
      const s = sessionsRef.current.find((x) => x.id === sesId);
      const d = s ? devicesRef.current.find((x) => x.id === s.device) : undefined;
      if (d?.agentConnected) {
        void apiFetch(`/api/sinan/sessions/${encodeURIComponent(sesId)}/stop`, {
          method: 'POST',
        }).catch(() => {});
      }

      setSessions((prev) =>
        prev.map((ses) => {
          if (ses.id !== sesId) return ses;
          const msgs: SessionMessage[] = ses.messages.map((m) =>
            m.t === 'tool' && m.state === 'running'
              ? { ...m, state: 'fail', out: en ? 'Stopped' : '已停止' }
              : m,
          );
          msgs.push({ t: 'sys', text: en ? 'Stopped' : '已停止' });
          const upd: SinanSession = { ...ses, status: 'stopped', updated: '刚刚', messages: msgs };
          persistSinanSession(upd);
          return upd;
        }),
      );
      if (s) {
        addAudit(d?.name || s.device, en ? `Stop session ${s.name}` : `停止会话 ${s.name}`, 'warn');
      }
      toast(en ? 'Stopped' : '已停止');
    },
    [streamingSessionId, addAudit, toast, en, persistSinanSession],
  );

  const handleCreateSinanSession = useCallback(
    (devId: string, agentId: string, task: string, cwd?: string, resumeId?: string) => {
      const dev = devicesRef.current.find((d) => d.id === devId);
      const ag = INITIAL_AGENTS.find((a) => a.id === agentId);
      const id = `s-${Date.now().toString(36)}`;
      const cleanTask = task.trim();
      const title = cleanTask
        ? cleanTask.length > 14
          ? `${cleanTask.slice(0, 14)}…`
          : cleanTask
        : `${ag?.name || agentId} · ${dev?.name || devId}`;
      const messages: SessionMessage[] = [
        { t: 'sys', text: `${dev?.name || devId}${cwd ? ` · ${cwd}` : ''}` },
      ];
      if (cleanTask) {
        messages.push({ t: 'user', text: cleanTask });
      }
      const newSes: SinanSession = {
        id,
        name: title,
        device: devId,
        agent: agentId,
        cwd,
        resumeId,
        status: 'running',
        unread: 0,
        updated: '刚刚',
        messages,
      };
      setSessions((prev) => [newSes, ...prev]);
      addAudit(dev?.name || devId, en ? `Start session ${title}` : `启动会话 ${title}`, 'ok');
      setHist((prev) => [...prev.slice(-30), route]);
      setRoute({ tab: 'sinan', view: 'chat', id });

      void (async () => {
        try {
          await apiFetch('/api/sinan/sessions', { method: 'POST', body: JSON.stringify(newSes) });
          if (cleanTask && dev?.agentConnected) {
            setStreamingSessionId(id);
            await apiFetch(`/api/sinan/sessions/${encodeURIComponent(id)}/exec`, {
              method: 'POST',
              body: JSON.stringify({ prompt: cleanTask, agentTag: ag?.name || agentId }),
            });
            return;
          }
        } catch {
          // fall through to demo stream if offline
        }
        if (cleanTask) {
          runSinanStream(id, cleanTask, ag?.name || 'agent');
        }
      })();
    },
    [addAudit, runSinanStream, route, en],
  );

  const handleSendSinanMessage = useCallback(
    (sesId: string, text: string) => {
      const target = sessionsRef.current.find((s) => s.id === sesId);
      if (!target) return;
      const dev = devicesRef.current.find((d) => d.id === target.device);
      const ag = INITIAL_AGENTS.find((a) => a.id === target.agent);

      const nextSes: SinanSession = {
        ...target,
        name: target.messages.every((m) => m.t === 'sys')
          ? text.length > 14
            ? `${text.slice(0, 14)}…`
            : text
          : target.name,
        status: 'running',
        updated: '刚刚',
        messages: [...target.messages, { t: 'user', text }],
      };
      setSessions((prev) => prev.map((s) => (s.id === sesId ? nextSes : s)));

      if (dev?.agentConnected) {
        setStreamingSessionId(sesId);
        void (async () => {
          try {
            await apiFetch(`/api/sinan/sessions/${encodeURIComponent(sesId)}`, {
              method: 'PUT',
              body: JSON.stringify(nextSes),
            });
            const res = await apiFetch<{ dispatched: boolean }>(
              `/api/sinan/sessions/${encodeURIComponent(sesId)}/exec`,
              {
                method: 'POST',
                body: JSON.stringify({ prompt: text, agentTag: ag?.name || target.agent }),
              },
            );
            if (!res.dispatched) {
              runSinanStream(sesId, text, ag?.name || 'agent');
            }
          } catch {
            runSinanStream(sesId, text, ag?.name || 'agent');
          }
        })();
        return;
      }

      persistSinanSession(nextSes);
      runSinanStream(sesId, text, ag?.name || 'agent');
    },
    [runSinanStream, persistSinanSession],
  );

  const handleToolDecision = useCallback(
    (sesId: string, msgIdx: number, approve: boolean) => {
      const target = sessionsRef.current.find((s) => s.id === sesId);
      if (!target) return;
      const dev = devicesRef.current.find((d) => d.id === target.device);
      const ag = INITIAL_AGENTS.find((a) => a.id === target.agent);

      if (dev?.agentConnected) {
        void apiFetch(`/api/sinan/sessions/${encodeURIComponent(sesId)}/approve`, {
          method: 'POST',
          body: JSON.stringify({ approve }),
        }).catch(() => {});
        addAudit(
          dev.name,
          approve ? (en ? `Approve tool in ${target.name}` : `批准执行 ${target.name}`) : en ? 'Reject tool' : '拒绝执行',
          approve ? 'ok' : 'warn',
        );
        return;
      }

      if (!approve) {
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== sesId) return s;
            const msgs = [...s.messages];
            const m = msgs[msgIdx];
            if (m && m.t === 'tool') {
              msgs[msgIdx] = { ...m, state: 'fail', out: en ? 'Rejected' : '已拒绝' };
            }
            msgs.push({ t: 'sys', text: en ? 'Rejected' : '已拒绝' });
            msgs.push({
              t: 'agent',
              tag: ag?.name || 'agent',
              text: en ? 'Action canceled.' : '已取消该操作。',
            });
            const upd: SinanSession = { ...s, status: 'running', updated: '刚刚', messages: msgs };
            persistSinanSession(upd);
            return upd;
          }),
        );
        addAudit(target.device, en ? `Reject tool in ${target.name}` : `拒绝工具执行 ${target.name}`, 'warn');
        toast(en ? 'Rejected' : '已拒绝');
        return;
      }

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sesId) return s;
          const msgs = [...s.messages];
          const m = msgs[msgIdx];
          if (m && m.t === 'tool') {
            msgs[msgIdx] = { ...m, state: 'running' };
          }
          return { ...s, status: 'running', updated: '刚刚', messages: msgs };
        }),
      );
      addAudit(target.device, en ? `Approve tool in ${target.name}` : `批准工具执行 ${target.name}`, 'ok');

      window.setTimeout(() => {
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== sesId) return s;
            const msgs = [...s.messages];
            const m = msgs[msgIdx];
            if (m && m.t === 'tool') {
              msgs[msgIdx] = { ...m, state: 'done', ms: '4.2s', out: 'active' };
            }
            msgs.push({
              t: 'agent',
              tag: ag?.name || 'agent',
              text: en ? 'Execution completed.' : '执行完成。',
            });
            const upd: SinanSession = { ...s, status: 'running', updated: '刚刚', messages: msgs };
            persistSinanSession(upd);
            return upd;
          }),
        );
      }, 1100);
    },
    [addAudit, toast, en, persistSinanSession],
  );

  /* ---------------- Chat（多 API / 多模型）流式引擎 ---------------- */
  const sendLocalAgentPrompt = useCallback(
    (ses: StandaloneSession, userText: string, historyOverride?: StandaloneSession['messages']) => {
      const userMsgId = `u-${Date.now().toString(36)}`;
      const assistantMsgId = `a-${Date.now().toString(36)}`;
      const nowStr = new Date().toLocaleTimeString(en ? 'en-US' : 'zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const base = historyOverride ?? [
        ...ses.messages,
        { id: userMsgId, role: 'user' as const, content: userText, createdAt: nowStr },
      ];
      const title = ses.messages.length ? ses.title : userText.slice(0, 16) || ses.title;
      const optimistic: StandaloneSession = {
        ...ses,
        title,
        updatedAt: '刚刚',
        messages: [...base, { id: assistantMsgId, role: 'assistant', content: '', createdAt: nowStr }],
      };
      setStandaloneSessions((prev) => prev.map((s) => (s.id === ses.id ? optimistic : s)));
      persistStandaloneSession(optimistic);
      standaloneAbortRef.current?.abort();
      const ctrl = new AbortController();
      standaloneAbortRef.current = ctrl;
      setStandaloneStreamingId(ses.id);

      const apply = (content: string, agentSessionId: string, error?: string) => {
        setStandaloneSessions((prev) =>
          prev.map((s) => {
            if (s.id !== ses.id) return s;
            const upd: StandaloneSession = {
              ...s,
              agentSessionId: agentSessionId || s.agentSessionId,
              updatedAt: '刚刚',
              messages: s.messages.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content, ...(error ? { error } : {}) }
                  : m,
              ),
            };
            persistStandaloneSession(upd);
            return upd;
          }),
        );
      };

      void (async () => {
        const runId = newRunId();
        const token = getAuthToken();
        const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
        const requestBody = JSON.stringify({
          agent: ses.localAgent,
          prompt: userText,
          resumeId: ses.agentSessionId,
          runId,
        });
        let content = '';
        let sessionId = ses.agentSessionId || '';
        let finished = false;
        let fatal: Error | null = null;
        const cursor: SseCursor = { lastEventId: 0 };
        const handle = (evt: SseEvent): boolean => {
          if (evt.type === 'delta') {
            content = String(evt.content || content);
            apply(content, sessionId);
          } else if (evt.type === 'agent_session' && evt.id) {
            sessionId = String(evt.id);
          } else if (evt.type === 'done') {
            content = String(evt.content || content);
            finished = true;
            apply(content, sessionId);
            notifyHidden(en ? 'Reply ready' : '回复好了', content.replace(/\s+/g, ' ').slice(0, 100) || '...');
            return true;
          } else if (evt.type === 'error') {
            fatal = new Error(evt.message || 'agent failed');
            return true;
          }
          return false;
        };

        try {
          let usePost = true;
          let lastError: unknown = null;
          for (let attempt = 0; attempt <= RESUME_DELAYS_MS.length; attempt++) {
            if (ctrl.signal.aborted) throw abortError();
            let resp: globalThis.Response | null = null;
            try {
              resp = usePost
                ? await fetch(apiUrl('/api/local-agent/stream'), {
                    method: 'POST',
                    signal: ctrl.signal,
                    headers: { 'Content-Type': 'application/json', ...authHeaders },
                    body: requestBody,
                  })
                : await fetch(
                    apiUrl(`/api/chat/stream/${encodeURIComponent(runId)}?after=${cursor.lastEventId}`),
                    { signal: ctrl.signal, headers: authHeaders },
                  );
            } catch (err) {
              lastError = err;
            }
            if (resp) {
              if (resp.ok && resp.body) {
                usePost = false;
                try {
                  await readSseBody(resp.body, cursor, handle);
                } catch (err) {
                  if (ctrl.signal.aborted) throw err;
                  lastError = err;
                }
                if (finished || fatal) break;
              } else {
                const err = (await resp.json().catch(() => null)) as { error?: string } | null;
                lastError = new Error(err?.error || `HTTP ${resp.status}`);
                if (!usePost && resp.status === 404 && cursor.lastEventId === 0) {
                  usePost = true;
                } else {
                  break;
                }
              }
            }
            if (ctrl.signal.aborted) throw abortError();
            await sleep(RESUME_DELAYS_MS[Math.min(attempt, RESUME_DELAYS_MS.length - 1)]);
          }
          if (fatal) throw fatal;
          if (!finished) {
            throw lastError instanceof Error ? lastError : new Error('agent failed');
          }
        } catch (err) {
          if ((err as Error).name === 'AbortError') {
            if (ctrl.signal.aborted) {
              void fetch(apiUrl(`/api/chat/runs/${encodeURIComponent(runId)}/stop`), {
                method: 'POST',
                headers: authHeaders,
              }).catch(() => {});
            }
            apply(content, sessionId);
          } else {
            const message = err instanceof Error ? err.message : 'agent failed';
            apply('', ses.agentSessionId || '', message);
            toast(message, 'err');
          }
        } finally {
          setStandaloneStreamingId((cur) => (cur === ses.id ? null : cur));
        }
      })();
    },
    [en, notifyHidden, persistStandaloneSession, setStandaloneSessions, toast],
  );

  const sendStandalonePrompt = useCallback(
    (
      sessionId: string,
      userText: string,
      existingHistoryOverride?: StandaloneSession['messages'],
      attachments?: ChatAttachment[],
    ) => {
      const ses = standaloneRef.current.find((s) => s.id === sessionId);
      if (!ses) return;
      if (ses.localAgent) {
        sendLocalAgentPrompt(ses, userText, existingHistoryOverride);
        return;
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        void Notification.requestPermission().catch(() => {});
      }

      const provider =
        providersRef.current.find((p) => p.id === ses.providerId && p.enabled) ||
        providersRef.current.find((p) => p.enabled && p.models.length > 0) ||
        providersRef.current[0];
      if (!provider) {
        toast(en ? 'Configure API & model first' : '请先配置 API 与模型', 'err');
        return;
      }
      const model = provider.models.find((m) => m.id === ses.modelId) || provider.models[0];
      const modelId = model?.id || ses.modelId;
      const preset = presets.find((pr) => pr.id === ses.presetId) || presets[0];

      const userMsgId = `u-${Date.now().toString(36)}`;
      const assistantMsgId = `a-${Date.now().toString(36)}`;
      const nowStr = new Date().toLocaleTimeString(en ? 'en-US' : 'zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });

      const baseMessages = existingHistoryOverride ?? [
        ...ses.messages,
        {
          id: userMsgId,
          role: 'user' as const,
          content: userText,
          attachments,
          createdAt: nowStr,
        },
      ];

      const effectiveAttachments =
        attachments ??
        (existingHistoryOverride
          ? [...existingHistoryOverride].reverse().find((m) => m.role === 'user')?.attachments
          : undefined);

      const isFirstMessage = ses.messages.length === 0;
      const nextTitle = isFirstMessage
        ? userText.length > 16
          ? `${userText.slice(0, 16)}…`
          : userText
        : ses.title;

      const optimisticSes: StandaloneSession = {
        ...ses,
        title: nextTitle,
        providerId: provider.id,
        modelId,
        updatedAt: '刚刚',
        messages: [
          ...baseMessages,
          {
            id: assistantMsgId,
            role: 'assistant',
            content: '',
            providerId: provider.id,
            providerName: provider.name,
            modelId,
            createdAt: nowStr,
          },
        ],
      };

      setStandaloneSessions((prev) => prev.map((s) => (s.id === sessionId ? optimisticSes : s)));
      persistStandaloneSession(optimisticSes);

      standaloneAbortRef.current?.abort();
      const ctrl = new AbortController();
      standaloneAbortRef.current = ctrl;
      setStandaloneStreamingId(sessionId);

      void streamStandaloneChat({
        provider,
        modelId,
        systemPrompt: preset?.prompt || '',
        presetName: preset?.name || (en ? 'Default' : '默认'),
        deepThinking: ses.deepThinking,
        webSearch: Boolean(ses.webSearch),
        companionMode: ses.companionMode !== false,
        targetDeviceId: ses.targetDeviceId,
        temperature: ses.temperature ?? 0.7,
        attachments: effectiveAttachments,
        history: baseMessages,
        sessionId,
        userText,
        lang: prefs.lang,
        signal: ctrl.signal,
        callbacks: {
          onChunk: (content, reasoning) => {
            setStandaloneSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sessionId) return s;
                return {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantMsgId ? { ...m, content, reasoning } : m,
                  ),
                };
              }),
            );
          },
          onTool: (tool) => {
            setStandaloneSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sessionId) return s;
                return {
                  ...s,
                  messages: s.messages.map((m) => {
                    if (m.id !== assistantMsgId) return m;
                    const cur = m.toolEvents || [];
                    const idx = cur.findIndex((t) => t.id === tool.id);
                    const nextTools =
                      idx >= 0 ? cur.map((t, i) => (i === idx ? tool : t)) : [...cur, tool];
                    return { ...m, toolEvents: nextTools };
                  }),
                };
              }),
            );
          },
          onSources: (sources) => {
            setStandaloneSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sessionId) return s;
                return {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantMsgId ? { ...m, sources } : m,
                  ),
                };
              }),
            );
          },
          onProposal: (proposal) => {
            setStandaloneSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sessionId) return s;
                return {
                  ...s,
                  messages: s.messages.map((m) => {
                    if (m.id !== assistantMsgId) return m;
                    const cur = m.memoryProposals || [];
                    if (cur.some((p) => p.id === proposal.id)) return m;
                    return { ...m, memoryProposals: [...cur, proposal] };
                  }),
                };
              }),
            );
          },
          onDeviceAction: (action) => {
            if (action.status === 'pending') {
              notifyHidden(
                en ? 'Approval needed' : '需要确认',
                `${action.deviceName} · ${action.command || action.path || ''}`.slice(0, 120),
              );
            }
            setStandaloneSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sessionId) return s;
                return {
                  ...s,
                  messages: s.messages.map((m) => {
                    if (m.id !== assistantMsgId) return m;
                    const cur = m.deviceActions || [];
                    if (cur.some((a) => a.id === action.id)) return m;
                    return { ...m, deviceActions: [...cur, action] };
                  }),
                };
              }),
            );
          },
          onDone: (final) => {
            if (final.contextLimitReached) {
              const notice = final.contextLimitReached;
              setStandaloneSessions((prev) =>
                prev.map((s) => {
                  if (s.id !== sessionId) return s;
                  if (s.messages.some((m) => m.notice?.kind === 'context-limit')) return s;
                  const upd: StandaloneSession = {
                    ...s,
                    messages: [
                      ...s.messages,
                      {
                        id: `notice-${Date.now().toString(36)}`,
                        role: 'system',
                        content: '',
                        notice: { kind: 'context-limit', summary: notice.summary, title: notice.title },
                        createdAt: new Date().toISOString(),
                      },
                    ],
                  };
                  persistStandaloneSession(upd);
                  return upd;
                }),
              );
            }
            notifyHidden(
              en ? 'Reply ready' : '回复好了',
              (final.content || '').replace(/\s+/g, ' ').slice(0, 100) || '...',
            );
            setStandaloneStreamingId((cur) => (cur === sessionId ? null : cur));
            setStandaloneSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sessionId) return s;
                const upd: StandaloneSession = {
                  ...s,
                  updatedAt: '刚刚',
                  messages: s.messages.map((m) =>
                    m.id === assistantMsgId
                      ? {
                          ...m,
                          content: final.content,
                          reasoning: final.reasoning,
                          sources: final.sources ?? m.sources,
                          toolEvents: final.toolEvents ?? m.toolEvents,
                          memoryProposals: final.memoryProposals ?? m.memoryProposals,
                          deviceActions: final.deviceActions ?? m.deviceActions,
                          durationMs: final.durationMs,
                          usage: final.usage,
                        }
                      : m,
                  ),
                };
                persistStandaloneSession(upd);
                return upd;
              }),
            );
            if (ses.companionMode !== false) {
              void fetchMemoryOverview().then(setMemoryOverview).catch(() => {});
            }
          },
          onError: (errMsg) => {
            setStandaloneStreamingId((cur) => (cur === sessionId ? null : cur));
            setStandaloneSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sessionId) return s;
                const upd: StandaloneSession = {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === assistantMsgId ? { ...m, error: errMsg } : m,
                  ),
                };
                persistStandaloneSession(upd);
                return upd;
              }),
            );
          },
        },
      });
    },
    [presets, toast, prefs.lang, en, persistStandaloneSession],
  );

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
      const lastUserText = ses.messages[lastUserIdx].content;
      const trimmedHistory = ses.messages.slice(0, lastUserIdx + 1);
      sendStandalonePrompt(sessionId, lastUserText, trimmedHistory);
    },
    [sendStandalonePrompt],
  );

  /* ---------------- 配对与真实探针 ---------------- */
  const refreshPairingCode = useCallback((opts?: { ttlDays?: number; ttlMinutes?: number; reusable?: boolean }) => {
    void (async () => {
      try {
        const next = await apiFetch<PairingInfo>('/api/pairing/refresh', {
          method: 'POST',
          body: JSON.stringify(opts || {}),
        });
        setPairing(next);
        toast(next.ttl || (en ? 'Pairing code updated' : '配对码已更新'));
      } catch (err) {
        toast(err instanceof Error ? err.message : en ? 'Refresh failed' : '刷新失败', 'err');
      }
    })();
  }, [toast, en]);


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

  const showTabbar =
    authPhase === 'ready' &&
    ((route.tab === 'devices' && route.view === 'list') ||
      (route.tab === 'sinan' && route.view === 'list') ||
      (route.tab === 'settings' && route.view === 'list'));

  const showSidebar =
    authPhase === 'ready' &&
    route.tab !== 'chat' &&
    !(route.tab === 'devices' && route.view === 'term');

  const onlineDevicesCount = devices.filter((d) => d.status === 'online').length;
  const runningSessionsCount = sessions.filter((s) => s.status === 'running' || s.status === 'waiting').length;

  const navItems: AppShellNavItem[] = [
    {
      id: 'devices',
      label: en ? 'Devices' : '设备',
      badge: `${onlineDevicesCount}/${devices.length}`,
      icon: Cpu,
    },
    {
      id: 'sinan',
      label: en ? 'Remote agents' : '远程智能体',
      badge: runningSessionsCount > 0 ? runningSessionsCount : undefined,
      icon: Compass,
    },
    ...(chatTabEnabled ? [{ id: 'chat' as const, label: 'Chat', icon: MessagesSquare }] : []),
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
          <AuthGate
            lang={prefs.lang}
            configured={authStatus.configured}
            envManaged={authStatus.envManaged}
            onToggleLang={(l) => setPrefs((p) => ({ ...p, lang: l }))}
            onAuthenticated={(token) => {
              setAuthToken(token);
              setAuthPhase('ready');
            }}
          />
        )}

        {authPhase === 'ready' && route.tab === 'devices' && (
          <DevicesTab
            lang={prefs.lang}
            route={route}
            devices={devices}
            sessions={sessions}
            audits={audits}
            pairing={pairing}
            snippets={snippets}
            channelFilter={channelFilter}
            onChangeChannelFilter={setChannelFilter}
            onNavigate={navigate}
            onReplaceRoute={replaceRoute}
            onBack={goBack}
            onToast={toast}
            onCopy={copyText}
            onRefreshPairingCode={refreshPairingCode}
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
            devices={devices}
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
            onOpenAudit={() => navigate({ tab: 'settings', view: 'audit' })}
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
            devices={devices}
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
            devices={devices}
            sessions={sessions}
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
                    color: active ? 'var(--accent)' : 'var(--fg-2)',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  <Icon className="w-[21px] h-[21px]" />
                  <span className="text-[11px] leading-tight whitespace-nowrap">{label}</span>
                  <span
                    className="w-1 h-1 rounded-full mt-0.5"
                    style={{ background: active ? 'var(--accent)' : 'transparent' }}
                  />
                </button>
              );
            })}
          </nav>
        )}

        <ToastHost toasts={toasts} hasTabbar={showTabbar} />
      </div>
    </AppShell>
  );
}
