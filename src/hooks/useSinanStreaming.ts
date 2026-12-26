import { useCallback } from 'react';
import { INITIAL_AGENTS } from '../data/mockData';
import type { Device, RouteState, SessionMessage, SinanSession } from '../types/sinan';
import { apiFetch } from '../utils/apiClient';

export interface SinanStreamingDeps {
  en: boolean;
  toast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  addAudit: (dev: string, act: string, res?: 'ok' | 'warn' | 'err') => void;
  persistSinanSession: (ses: SinanSession) => void;
  setSessions: React.Dispatch<React.SetStateAction<SinanSession[]>>;
  setStreamingSessionId: React.Dispatch<React.SetStateAction<string | null>>;
  streamingSessionId: string | null;
  sessionsRef: React.MutableRefObject<SinanSession[]>;
  devicesRef: React.MutableRefObject<Device[]>;
  route: RouteState;
  setRoute: (next: RouteState) => void;
  setHist: React.Dispatch<React.SetStateAction<RouteState[]>>;
}

/** Sinan 会话控制台：把消息交给真实设备上的 sinan-agent；不再本地伪造回复。 */
export function useSinanStreaming(deps: SinanStreamingDeps) {
  const {
    en,
    toast,
    addAudit,
    persistSinanSession,
    setSessions,
    setStreamingSessionId,
    streamingSessionId,
    sessionsRef,
    devicesRef,
    route,
    setRoute,
    setHist,
  } = deps;

  const markStopped = useCallback(
    (sesId: string, note: string) => {
      setStreamingSessionId(null);
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sesId) return s;
          const msgs: SessionMessage[] = s.messages.map((m) =>
            m.t === 'tool' && m.state === 'running' ? { ...m, state: 'fail', out: note } : m,
          );
          msgs.push({ t: 'sys', text: note });
          const upd: SinanSession = { ...s, status: 'stopped', updated: '刚刚', messages: msgs };
          persistSinanSession(upd);
          return upd;
        }),
      );
    },
    [persistSinanSession, setStreamingSessionId],
  );

  const handleStopSinanStream = useCallback(
    (sesId: string) => {
      if (streamingSessionId === sesId) setStreamingSessionId(null);
      const s = sessionsRef.current.find((x) => x.id === sesId);
      const d = s ? devicesRef.current.find((x) => x.id === s.device) : undefined;
      if (d?.agentConnected) {
        void apiFetch(`/api/sinan/sessions/${encodeURIComponent(sesId)}/stop`, {
          method: 'POST',
        }).catch(() => {});
      }
      markStopped(sesId, en ? 'Stopped' : '已停止');
      if (s) {
        addAudit(d?.name || s.device, en ? `Stop session ${s.name}` : `停止会话 ${s.name}`, 'warn');
      }
      toast(en ? 'Stopped' : '已停止');
    },
    [streamingSessionId, addAudit, toast, en, sessionsRef, devicesRef, markStopped, setStreamingSessionId],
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
      const messages: SessionMessage[] = [{ t: 'sys', text: `${dev?.name || devId}${cwd ? ` · ${cwd}` : ''}` }];
      if (cleanTask) messages.push({ t: 'user', text: cleanTask });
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
          if (!cleanTask) return;
          if (!dev?.agentConnected) {
            const msg = en
              ? 'No Sinan Agent connected to this device. Join an agent first or use Terminal.'
              : '设备未接入 Sinan Agent，无法执行；请先接入 Agent 或使用终端。';
            markStopped(id, msg);
            toast(msg, 'warn');
            return;
          }
          setStreamingSessionId(id);
          await apiFetch(`/api/sinan/sessions/${encodeURIComponent(id)}/exec`, {
            method: 'POST',
            body: JSON.stringify({ prompt: cleanTask, agentTag: ag?.name || agentId }),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : en ? 'Failed to run session' : '执行会话失败';
          markStopped(id, msg);
          toast(msg, 'err');
        }
      })();
    },
    [addAudit, route, en, toast, markStopped, devicesRef, setHist, setRoute, setSessions, setStreamingSessionId],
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
      if (!dev?.agentConnected) {
        persistSinanSession(nextSes);
        const msg = en
          ? 'No Sinan Agent connected to this device. Join an agent first or use Terminal.'
          : '设备未接入 Sinan Agent，无法执行；请先接入 Agent 或使用终端。';
        markStopped(sesId, msg);
        toast(msg, 'warn');
        return;
      }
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
            const msg = en ? 'Device agent is offline' : '设备 Agent 不在线';
            markStopped(sesId, msg);
            toast(msg, 'warn');
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : en ? 'Failed to send' : '发送失败';
          markStopped(sesId, msg);
          toast(msg, 'err');
        }
      })();
    },
    [en, toast, persistSinanSession, markStopped, devicesRef, sessionsRef, setSessions, setStreamingSessionId],
  );

  const handleToolDecision = useCallback(
    (sesId: string, _msgIdx: number, approve: boolean) => {
      const target = sessionsRef.current.find((s) => s.id === sesId);
      if (!target) return;
      const dev = devicesRef.current.find((d) => d.id === target.device);
      if (!dev?.agentConnected) {
        toast(en ? 'Device agent is offline' : '设备 Agent 不在线', 'warn');
        return;
      }
      void apiFetch(`/api/sinan/sessions/${encodeURIComponent(sesId)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ approve }),
      }).catch(() => {});
      addAudit(
        dev.name,
        approve
          ? en ? `Approve tool in ${target.name}` : `批准执行 ${target.name}`
          : en ? 'Reject tool' : '拒绝执行',
        approve ? 'ok' : 'warn',
      );
    },
    [addAudit, toast, en, devicesRef, sessionsRef],
  );

  return {
    handleStopSinanStream,
    handleCreateSinanSession,
    handleSendSinanMessage,
    handleToolDecision,
  };
}
