import { useCallback } from 'react';
import type {
  ApiProviderConfig,
  ChatAttachment,
  LivingMemoryOverview,
  PromptPreset,
  StandaloneSession,
} from '../types/sinan';
import { apiUrl, getAuthToken } from '../utils/apiClient';
import {
  abortError,
  fetchMemoryOverview,
  newRunId,
  readSseBody,
  RESUME_DELAYS_MS,
  sleep,
  streamStandaloneChat,
  type SseCursor,
  type SseEvent,
} from '../utils/llmClient';

export interface StandaloneStreamingDeps {
  en: boolean;
  lang: 'zh' | 'en';
  presets: PromptPreset[];
  toast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  notifyHidden: (title: string, body: string) => void;
  providersRef: React.MutableRefObject<ApiProviderConfig[]>;
  standaloneRef: React.MutableRefObject<StandaloneSession[]>;
  standaloneAbortRef: React.MutableRefObject<AbortController | null>;
  setStandaloneSessions: React.Dispatch<React.SetStateAction<StandaloneSession[]>>;
  setStandaloneStreamingId: React.Dispatch<React.SetStateAction<string | null>>;
  persistStandaloneSession: (ses: StandaloneSession) => void;
  setMemoryOverview: React.Dispatch<React.SetStateAction<LivingMemoryOverview | null>>;
}

/** Chat 两条发送路径（模型 API / 本机 CLI agent），都支持断线续传 */
export function useStandaloneStreaming(deps: StandaloneStreamingDeps) {
  const {
    en,
    lang,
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
  } = deps;

const sendLocalAgentPrompt = useCallback(
  (
    ses: StandaloneSession,
    userText: string,
    historyOverride?: StandaloneSession['messages'],
    attachments?: ChatAttachment[],
  ) => {
    const userMsgId = `u-${Date.now().toString(36)}`;
    const assistantMsgId = `a-${Date.now().toString(36)}`;
    const nowStr = new Date().toLocaleTimeString(en ? 'en-US' : 'zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const base = historyOverride ?? [
      ...ses.messages,
      {
        id: userMsgId,
        role: 'user' as const,
        content: userText,
        attachments: attachments?.length ? attachments : undefined,
        createdAt: nowStr,
      },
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
      sendLocalAgentPrompt(ses, userText, existingHistoryOverride, attachments);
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
      lang: lang,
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
  [presets, toast, lang, en, persistStandaloneSession],
);

  return { sendLocalAgentPrompt, sendStandalonePrompt };
}
