import { useCallback, useRef } from 'react';
import { INITIAL_AGENTS, REPLY_SCRIPTS } from '../data/mockData';
import type { AppPrefs, Device, RouteState, SessionMessage, SinanSession } from '../types/sinan';
import { apiFetch } from '../utils/apiClient';

export interface SinanStreamingDeps {
  en: boolean;
  prefs: AppPrefs;
  toast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  addAudit: (dev: string, act: string, res?: 'ok' | 'warn' | 'err') => void;
  persistSinanSession: (ses: SinanSession) => void;
  setSessions: React.Dispatch<React.SetStateAction<SinanSession[]>>;
  setStreamingSessionId: React.Dispatch<React.SetStateAction<string | null>>;
  streamingSessionId: string | null;
  sessionsRef: React.MutableRefObject<SinanSession[]>;
  devicesRef: React.MutableRefObject<Device[]>;
  sinanCancelled: React.MutableRefObject<boolean>;
  route: RouteState;
  setRoute: (next: RouteState) => void;
  setHist: React.Dispatch<React.SetStateAction<RouteState[]>>;
}

/** Sinan 会话控制台的模拟流式引擎（本地编排，不经过模型） */
export function useSinanStreaming(deps: SinanStreamingDeps) {
  const {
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
  } = deps;
  const sinanStreamTimers = useRef<number[]>([]);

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

  return {
    runSinanStream,
    handleStopSinanStream,
    handleCreateSinanSession,
    handleSendSinanMessage,
    handleToolDecision,
  };
}
