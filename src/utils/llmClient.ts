import type {
  ApiProviderConfig,
  ChatAttachment,
  ChatToolEvent,
  LivingMemoryOverview,
  MemoryProposal,
  PendingDeviceAction,
  StandaloneMessage,
  WebSource,
} from '../types/sinan';
import { apiFetch, apiUrl, getAuthToken } from './apiClient';

export interface StreamDonePayload {
  content: string;
  reasoning?: string;
  sources?: WebSource[];
  toolEvents?: ChatToolEvent[];
  memoryProposals?: MemoryProposal[];
  deviceActions?: PendingDeviceAction[];
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number; estimated?: boolean };
  contextLimitReached?: { summary: string; title: string };
  durationMs: number;
}

export interface StreamCallbacks {
  onChunk: (content: string, reasoning?: string) => void;
  onTool?: (tool: ChatToolEvent) => void;
  onSources?: (sources: WebSource[]) => void;
  onProposal?: (proposal: MemoryProposal) => void;
  onDeviceAction?: (action: PendingDeviceAction) => void;
  onDone: (final: StreamDonePayload) => void;
  onError: (message: string) => void;
}

function buildSimulatedReply(
  userText: string,
  provider: ApiProviderConfig,
  modelId: string,
  deepThinking: boolean,
  webSearch: boolean,
  attachments: ChatAttachment[],
  presetName: string,
  lang: 'zh' | 'en',
): { reasoning?: string; content: string; sources?: WebSource[] } {
  const lower = userText.toLowerCase();
  const en = lang === 'en';

  let reasoning: string | undefined;
  if (deepThinking || /reason|r1|o3|opus|sonnet|pro/i.test(modelId)) {
    reasoning = [
      `${provider.name} / ${modelId} (${presetName})`,
      webSearch
        ? en
          ? '1. Query web results and cross-check docs.'
          : '1. 检索实时网页结果并比对文档版本。'
        : en
          ? '1. Analyze constraints and context.'
          : '1. 分析问题结构与上下文约束。',
      attachments.length
        ? en
          ? `2. Read attachments: ${attachments.map((a) => a.name).join(', ')}.`
          : `2. 读取附件：${attachments.map((a) => a.name).join('、')}。`
        : en
          ? '2. Summarize answer and code.'
          : '2. 整理结论与可执行代码。',
    ].join('\n');
  }

  const sources: WebSource[] | undefined = webSearch
    ? [
        { title: 'MDN Web Docs · Fetch & Streaming SSE', url: 'https://developer.mozilla.org/docs/Web/API/Streams_API' },
        { title: 'SQLite WAL Mode Documentation', url: 'https://sqlite.org/wal.html' },
      ]
    : undefined;

  if (attachments.length > 0) {
    const fileList = attachments.map((a) => `- \`${a.name}\` (${a.size})`).join('\n');
    const firstSnippet = attachments.find((a) => a.textSnippet)?.textSnippet;
    return {
      reasoning,
      sources,
      content: en
        ? `Received attachments:\n${fileList}${firstSnippet ? `\n\nExcerpt:\n\`\`\`\n${firstSnippet.slice(0, 260)}\n\`\`\`` : ''}\n\nSpecify the task for these files.`
        : `已接收附件：\n${fileList}${firstSnippet ? `\n\n内容摘录：\n\`\`\`\n${firstSnippet.slice(0, 260)}\n\`\`\`` : ''}\n\n请说明需要基于以上文件执行的具体分析或修改。`,
    };
  }

  if (/sql|sqlite|wal|数据库|db/.test(lower)) {
    return {
      reasoning,
      sources,
      content: en
        ? `Recommended PRAGMA settings for SQLite concurrent writes:\n\n\`\`\`sql\nPRAGMA journal_mode = WAL;\nPRAGMA synchronous = NORMAL;\nPRAGMA busy_timeout = 5000;\nPRAGMA foreign_keys = ON;\n\`\`\``
        : `SQLite 单进程并发写入建议开启以下 PRAGMA：\n\n\`\`\`sql\nPRAGMA journal_mode = WAL;\nPRAGMA synchronous = NORMAL;\nPRAGMA busy_timeout = 5000;\nPRAGMA foreign_keys = ON;\n\`\`\``,
    };
  }

  return {
    reasoning,
    sources,
    content: en
      ? `Processed via **${provider.name}** \`${modelId}\`.\n\n- Offline preview fallback (no API key configured).\n- Add an API key in Settings → API & Models for live AI orchestration.`
      : `已通过 **${provider.name}** \`${modelId}\` 处理。\n\n- 当前未配置 API Key，使用离线预览回复。\n- 在「设置 → API 与模型」填入 Key 后可直连接口。`,
  };
}

function runSimulatedStream(
  userText: string,
  provider: ApiProviderConfig,
  modelId: string,
  deepThinking: boolean,
  webSearch: boolean,
  attachments: ChatAttachment[],
  presetName: string,
  lang: 'zh' | 'en',
  signal: AbortSignal,
  cb: StreamCallbacks,
) {
  const start = performance.now();
  const { reasoning, content, sources } = buildSimulatedReply(
    userText,
    provider,
    modelId,
    deepThinking,
    webSearch,
    attachments,
    presetName,
    lang,
  );
  let rIdx = 0;
  let cIdx = 0;
  let timer: number | undefined;

  const cleanup = () => {
    if (timer !== undefined) window.clearTimeout(timer);
  };

  signal.addEventListener('abort', () => {
    cleanup();
    cb.onDone({
      content: content.slice(0, cIdx),
      reasoning: reasoning ? reasoning.slice(0, rIdx) : undefined,
      sources,
      durationMs: Math.round(performance.now() - start),
    });
  });

  const step = () => {
    if (signal.aborted) return;

    if (reasoning && rIdx < reasoning.length) {
      rIdx = Math.min(reasoning.length, rIdx + 6);
      cb.onChunk('', reasoning.slice(0, rIdx));
      timer = window.setTimeout(step, 16);
      return;
    }

    if (cIdx < content.length) {
      cIdx = Math.min(content.length, cIdx + 6);
      cb.onChunk(content.slice(0, cIdx), reasoning);
      timer = window.setTimeout(step, 16);
      return;
    }

    cb.onDone({
      content,
      reasoning,
      sources,
      durationMs: Math.round(performance.now() - start),
    });
  };

  timer = window.setTimeout(step, 120);
}

async function attachmentForSend(a: ChatAttachment): Promise<ChatAttachment> {
  if (a.kind !== 'image' || !a.previewUrl || a.previewUrl.startsWith('data:')) return a;
  try {
    const blob = await fetch(a.previewUrl).then((r) => r.blob());
    if (blob.size > 2_500_000) {
      // base64 会膨胀 1/3，超过服务端 4MB 限制前主动降级为文字说明
      return { ...a, previewUrl: undefined, textSnippet: a.textSnippet || '(图片过大，未发送原图)' };
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(blob);
    });
    return { ...a, previewUrl: dataUrl };
  } catch {
    return a;
  }
}

async function runCompanionPreview(params: {
  userText: string;
  provider: ApiProviderConfig;
  modelId: string;
  deepThinking: boolean;
  webSearch: boolean;
  companionMode: boolean;
  targetDeviceId?: string;
  attachments: ChatAttachment[];
  presetName: string;
  lang: 'zh' | 'en';
  signal: AbortSignal;
  callbacks: StreamCallbacks;
}) {
  const {
    userText,
    provider,
    modelId,
    deepThinking,
    webSearch,
    companionMode,
    targetDeviceId,
    attachments,
    presetName,
    lang,
    signal,
    callbacks,
  } = params;

  const start = performance.now();
  try {
    const data = await apiFetch<{
      content: string;
      reasoning?: string;
      sources?: WebSource[];
      toolEvents?: ChatToolEvent[];
      memoryProposals?: MemoryProposal[];
      deviceActions?: PendingDeviceAction[];
      durationMs?: number;
    }>('/api/chat/companion-preview', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        userText,
        webSearch,
        companionMode,
        targetDeviceId,
        lang,
      }),
    });

    if (signal.aborted) return;
    data.toolEvents?.forEach((t) => callbacks.onTool?.(t));
    if (data.sources?.length) callbacks.onSources?.(data.sources);
    data.memoryProposals?.forEach((p) => callbacks.onProposal?.(p));
    data.deviceActions?.forEach((a) => callbacks.onDeviceAction?.(a));

    const content = data.content || '';
    const reasoning = deepThinking || data.reasoning ? data.reasoning : undefined;
    let pos = 0;
    const chunkSize = Math.max(8, Math.ceil(content.length / 24));

    await new Promise<void>((resolve) => {
      const tick = () => {
        if (signal.aborted) {
          resolve();
          return;
        }
        pos = Math.min(content.length, pos + chunkSize);
        callbacks.onChunk(content.slice(0, pos), reasoning);
        if (pos >= content.length) {
          resolve();
        } else {
          window.setTimeout(tick, 18);
        }
      };
      tick();
    });

    callbacks.onDone({
      content,
      reasoning,
      sources: data.sources,
      toolEvents: data.toolEvents,
      memoryProposals: data.memoryProposals,
      deviceActions: data.deviceActions,
      durationMs: data.durationMs ?? Math.round(performance.now() - start),
    });
  } catch {
    if (signal.aborted) {
      callbacks.onDone({
        content: lang === 'en' ? '(Stopped)' : '（已停止）',
        durationMs: Math.round(performance.now() - start),
      });
      return;
    }
    runSimulatedStream(
      userText,
      provider,
      modelId,
      deepThinking,
      webSearch,
      attachments,
      presetName,
      lang,
      signal,
      callbacks,
    );
  }
}

/** 断线重连的退避间隔（毫秒）；服务端生成不会因为断线停止 */
export const RESUME_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 8000];

export interface SseCursor {
  lastEventId: number;
}

export interface SseEvent {
  type?: string;
  content?: string;
  reasoning?: string;
  durationMs?: number;
  message?: string;
  id?: string;
  tool?: ChatToolEvent;
  sources?: WebSource[];
  proposal?: MemoryProposal;
  action?: PendingDeviceAction;
  toolEvents?: ChatToolEvent[];
  memoryProposals?: MemoryProposal[];
  deviceActions?: PendingDeviceAction[];
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number; estimated?: boolean };
  contextLimitReached?: { summary: string; title: string };
}

export function abortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 与 server/chatRuns.ts 的 sanitizeRunId 对应；不依赖 secure context 的 randomUUID */
export function newRunId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) {
    try {
      return c.randomUUID();
    } catch {
      // http 页面没有 randomUUID，退回 getRandomValues
    }
  }
  const bytes = new Uint8Array(12);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return `r${Date.now().toString(36)}${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** 读一条 SSE 流；用 45 秒没有数据判定连接死掉，交给上层重连 */
export async function readSseBody(
  body: ReadableStream<Uint8Array>,
  cursor: SseCursor,
  onEvent: (evt: SseEvent) => boolean,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const idle = 45_000;
  const readOnce = () =>
    new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SSE idle timeout')), idle);
      reader.read().then(
        (r) => {
          clearTimeout(timer);
          resolve(r);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });

  try {
    for (;;) {
      const { value, done } = await readOnce();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (!line || line.startsWith(':')) continue;
        if (line.startsWith('id:')) {
          const n = Number(line.slice(3).trim());
          if (Number.isFinite(n) && n >= 0) cursor.lastEventId = n;
          continue;
        }
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        let evt: SseEvent;
        try {
          evt = JSON.parse(raw) as SseEvent;
        } catch {
          continue;
        }
        if (onEvent(evt)) {
          await reader.cancel().catch(() => {});
          return;
        }
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  }
}

export async function streamStandaloneChat(params: {
  provider: ApiProviderConfig;
  modelId: string;
  systemPrompt: string;
  presetName: string;
  deepThinking: boolean;
  webSearch: boolean;
  companionMode?: boolean;
  targetDeviceId?: string;
  temperature?: number;
  lang?: 'zh' | 'en';
  attachments?: ChatAttachment[];
  history: StandaloneMessage[];
  sessionId?: string;
  userText: string;
  signal: AbortSignal;
  callbacks: StreamCallbacks;
}): Promise<void> {
  const {
    provider,
    modelId,
    systemPrompt,
    presetName,
    deepThinking,
    webSearch,
    companionMode = true,
    targetDeviceId,
    temperature = 0.7,
    lang = 'zh',
    attachments = [],
    history,
    sessionId,
    userText,
    signal,
    callbacks,
  } = params;

  const hasKey = Boolean(provider.hasKey || provider.apiKey.trim());
  if (!hasKey) {
    await runCompanionPreview({
      userText,
      provider,
      modelId,
      deepThinking,
      webSearch,
      companionMode,
      targetDeviceId,
      attachments,
      presetName,
      lang,
      signal,
      callbacks,
    });
    return;
  }

  const start = performance.now();
  const en = lang === 'en';
  const token = getAuthToken();
  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const runId = newRunId();
  try {
    const sendAttachments = await Promise.all((attachments || []).map(attachmentForSend));
    const requestBody = JSON.stringify({
      providerId: provider.id,
      modelId,
      systemPrompt,
      deepThinking,
      webSearch,
      companionMode,
      targetDeviceId,
      temperature,
      attachments: sendAttachments,
      history,
      sessionId,
      lang,
      runId,
    });

    let content = '';
    let reasoning = '';
    let sources: WebSource[] = [];
    const toolEvents: ChatToolEvent[] = [];
    const memoryProposals: MemoryProposal[] = [];
    const deviceActions: PendingDeviceAction[] = [];
    const cursor: SseCursor = { lastEventId: 0 };
    let finished = false;
    let fatal: Error | null = null;
    let donePayload: StreamDonePayload | null = null;

    const handleEvent = (evt: SseEvent): boolean => {
      if (evt.type === 'delta') {
        content = evt.content ?? content;
        reasoning = evt.reasoning ?? reasoning;
        callbacks.onChunk(content, reasoning || undefined);
      } else if (evt.type === 'tool' && evt.tool) {
        const idx = toolEvents.findIndex((t) => t.id === evt.tool!.id);
        if (idx >= 0) toolEvents[idx] = evt.tool;
        else toolEvents.push(evt.tool);
        callbacks.onTool?.(evt.tool);
      } else if (evt.type === 'sources' && Array.isArray(evt.sources)) {
        sources = evt.sources;
        callbacks.onSources?.(sources);
      } else if (evt.type === 'proposal' && evt.proposal) {
        if (!memoryProposals.some((p) => p.id === evt.proposal!.id)) {
          memoryProposals.push(evt.proposal);
        }
        callbacks.onProposal?.(evt.proposal);
      } else if (evt.type === 'device_action' && evt.action) {
        if (!deviceActions.some((a) => a.id === evt.action!.id)) {
          deviceActions.push(evt.action);
        }
        callbacks.onDeviceAction?.(evt.action);
      } else if (evt.type === 'done') {
        donePayload = {
          content: evt.content ?? content,
          reasoning: evt.reasoning || reasoning || undefined,
          sources: evt.sources?.length ? evt.sources : sources.length ? sources : undefined,
          toolEvents: evt.toolEvents?.length ? evt.toolEvents : toolEvents.length ? toolEvents : undefined,
          memoryProposals: evt.memoryProposals?.length
            ? evt.memoryProposals
            : memoryProposals.length
              ? memoryProposals
              : undefined,
          deviceActions: evt.deviceActions?.length
            ? evt.deviceActions
            : deviceActions.length
              ? deviceActions
              : undefined,
          durationMs: evt.durationMs ?? Math.round(performance.now() - start),
          usage: evt.usage,
          contextLimitReached: evt.contextLimitReached,
        };
        finished = true;
        return true;
      } else if (evt.type === 'error') {
        fatal = new Error(evt.message || (en ? 'Upstream error' : '上游请求失败'));
        return true;
      }
      return false;
    };

    let usePost = true;
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= RESUME_DELAYS_MS.length; attempt++) {
      if (signal.aborted) throw abortError();
      let resp: globalThis.Response | null = null;
      try {
        resp = usePost
          ? await fetch(apiUrl('/api/chat/stream'), {
              method: 'POST',
              signal,
              headers: { 'Content-Type': 'application/json', ...authHeaders },
              body: requestBody,
            })
          : await fetch(apiUrl(`/api/chat/stream/${encodeURIComponent(runId)}?after=${cursor.lastEventId}`), {
              signal,
              headers: authHeaders,
            });
      } catch (err) {
        lastError = err;
      }
      if (resp) {
        if (resp.ok && resp.body) {
          usePost = false;
          try {
            await readSseBody(resp.body, cursor, handleEvent);
          } catch (err) {
            if (signal.aborted) throw err;
            lastError = err;
          }
          if (finished || fatal) break;
        } else {
          const errJson = (await resp.json().catch(() => null)) as { error?: string } | null;
          if (errJson?.error === 'NO_API_KEY') {
            await runCompanionPreview({
              userText,
              provider,
              modelId,
              deepThinking,
              webSearch,
              companionMode,
              targetDeviceId,
              attachments,
              presetName,
              lang,
              signal,
              callbacks,
            });
            return;
          }
          lastError = new Error(errJson?.error || `HTTP ${resp.status}`);
          // 服务端没有这次生成（请求根本没到），退回 POST 重新开始
          if (!usePost && resp.status === 404 && cursor.lastEventId === 0) {
            usePost = true;
          } else if (!usePost || resp.status === 404 || resp.status === 410) {
            // 生成已过期或服务端拒绝，重试没有意义
            if (resp.status === 404 || resp.status === 410) break;
          } else {
            break;
          }
        }
      }
      if (signal.aborted) throw abortError();
      await sleep(RESUME_DELAYS_MS[Math.min(attempt, RESUME_DELAYS_MS.length - 1)]);
    }
    if (fatal) throw fatal;
    if (!finished) {
      throw lastError instanceof Error
        ? lastError
        : new Error(en ? 'Connection lost' : '连接中断');
    }
    callbacks.onDone(donePayload!);
  } catch (err) {
    if (signal.aborted) {
      // 用户主动停止：告诉服务端别再烧 token
      void fetch(apiUrl(`/api/chat/runs/${encodeURIComponent(runId)}/stop`), {
        method: 'POST',
        headers: authHeaders,
      }).catch(() => {});
      callbacks.onDone({
        content: en ? '(Stopped)' : '（已停止）',
        durationMs: Math.round(performance.now() - start),
      });
      return;
    }
    const msg = err instanceof Error ? err.message : en ? 'Request failed' : '请求失败';
    callbacks.onError(`${provider.name} ${en ? 'failed: ' : '请求失败：'}${msg}`);
  }
}

export async function testApiProvider(
  provider: ApiProviderConfig,
  lang: 'zh' | 'en' = 'zh',
): Promise<{ ok: boolean; detail: string; discoveredModels?: string[] }> {
  const en = lang === 'en';
  if (!provider.hasKey && !provider.apiKey.trim()) {
    return {
      ok: true,
      detail: en ? 'Config valid (no API key · preview mode)' : '配置有效（未填 Key · 伙伴预览模式）',
    };
  }

  try {
    const res = await apiFetch<{ ok: boolean; latencyMs: number; message: string }>(
      '/api/providers/test',
      {
        method: 'POST',
        body: JSON.stringify({ provider, lang }),
      },
    );
    return {
      ok: res.ok,
      detail: res.message,
    };
  } catch (err) {
    return {
      ok: false,
      detail: `${en ? 'Failed: ' : '连接失败：'}${err instanceof Error ? err.message : en ? 'Network error' : '网络异常'}`,
    };
  }
}

/* ---------------- Chat 电脑操作审批 & Living-Agent-OS API ---------------- */

export async function resolveDeviceActionApi(
  actionId: string,
  approve: boolean,
): Promise<PendingDeviceAction> {
  return apiFetch<PendingDeviceAction>('/api/chat/device-action', {
    method: 'POST',
    body: JSON.stringify({ actionId, approve }),
  });
}

export async function fetchMemoryOverview(): Promise<LivingMemoryOverview> {
  return apiFetch<LivingMemoryOverview>('/api/memory/overview');
}

export async function updateMemoryProfile(patch: {
  agentName?: string;
  userName?: string;
  enabled?: boolean;
  dreamEnabled?: boolean;
  dreamHour?: number;
  identity?: string;
  relationship?: string;
  coreValues?: string;
  voice?: string;
}): Promise<LivingMemoryOverview> {
  return apiFetch<LivingMemoryOverview>('/api/memory/profile', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export async function saveMemoryTodayApi(content: string): Promise<LivingMemoryOverview> {
  return apiFetch<LivingMemoryOverview>('/api/memory/today', {
    method: 'PUT',
    body: JSON.stringify({ content }),
  });
}

export async function saveMemoryLongtermApi(content: string): Promise<LivingMemoryOverview> {
  return apiFetch<LivingMemoryOverview>('/api/memory/longterm', {
    method: 'PUT',
    body: JSON.stringify({ content }),
  });
}

export async function addMemoryNoteApi(
  note: string,
): Promise<{ path: string; line: string; overview: LivingMemoryOverview }> {
  return apiFetch('/api/memory/note', {
    method: 'POST',
    body: JSON.stringify({ note }),
  });
}

export async function searchMemoryRecallApi(
  query: string,
  limit = 12,
): Promise<Array<{ file: string; line: number; text: string; score: number }>> {
  const res = await apiFetch<{ hits: Array<{ file: string; line: number; text: string; score: number }> }>(
    `/api/memory/recall?q=${encodeURIComponent(query)}&limit=${limit}`,
  );
  return res.hits || [];
}

export async function applyMemoryProposalApi(
  proposalId: string,
): Promise<{ proposal: MemoryProposal; overview: LivingMemoryOverview }> {
  return apiFetch(`/api/memory/proposals/${encodeURIComponent(proposalId)}/apply`, {
    method: 'POST',
  });
}

export async function rejectMemoryProposalApi(
  proposalId: string,
): Promise<{ proposal: MemoryProposal; overview: LivingMemoryOverview }> {
  return apiFetch(`/api/memory/proposals/${encodeURIComponent(proposalId)}/reject`, {
    method: 'POST',
  });
}

export async function runMemoryDreamApi(
  providerId?: string,
): Promise<{ summary: string; distilledBy: 'llm' | 'heuristic'; overview: LivingMemoryOverview }> {
  return apiFetch('/api/memory/dream', {
    method: 'POST',
    body: JSON.stringify({ providerId }),
  });
}
