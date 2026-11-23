import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import type {
  ApiProviderConfig,
  StandaloneSession,
  ChatAttachment,
  ChatToolEvent,
  MemoryProposal,
  MemoryProposalTarget,
  PendingDeviceAction,
  StandaloneMessage,
  WebSource,
} from '../src/types/sinan.ts';
import {
  createPendingDeviceAction,
  isLocalTargetId,
  listComputerFiles,
  listComputersSummary,
  readComputerFile,
  resolvePendingDeviceAction,
} from './computerTools.ts';
import { requestAgentFs } from './agentHub.ts';
import {
  type SseSink,
  attachRun,
  createRun,
  getRun,
  newRunId,
  runSink,
  sanitizeRunId,
} from './chatRuns.ts';
import { buildToolSpecs } from './toolSpecs.ts';
import { getEnabledSkillsPrompt } from './skills.ts';
import { fetchUpstream } from './upstream.ts';
import { summarizeForContext } from './contextSummary.ts';
import { anthropicAuthHeaders, gatewayBearer, gatewaySessionHeaders, normalizeBase } from './gateway.ts';
import { executeChatTool, writeSse } from './chatTools.ts';
import { assertSafeExternalUrl } from './crypto.ts';
import { getDbHandle, getKv, getProviderInternal, getStandaloneSession, upsertProvider, upsertStandaloneSession } from './db.ts';
import { machineExists, resolveDevice } from './machine/identity.ts';
import { isMachineLayerEnabled } from './machine/migrations.ts';
import { buildMachineBrief } from './machine/context.ts';
import { estimateTokens, modelContextTokens, parseImageAttachments } from './textUtils.ts';
import {
  getAgentContext,
  getAgentGitStatus,
  noteToday,
  proposeMemory,
  readMemoryLines,
  recallMemory,
  recallMemorySmart,
  serverTime,
  wakeAndBuildCompanionPrompt,
} from './livingMemory.ts';
import { fetchWebPageText, searchInternet, searchWithProvider } from './webTools.ts';
import { callMcpTool, listMcpTools } from './mcpClient.ts';
import { listMcpServers } from './mcpServers.ts';

interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimated?: boolean;
}

function noteUsage(usage: TokenUsage, evt: Record<string, unknown>): void {
  const u = evt.usage as
    | { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
    | undefined;
  if (u && (u.prompt_tokens || u.completion_tokens || u.total_tokens)) {
    usage.promptTokens = Math.max(usage.promptTokens, u.prompt_tokens || 0);
    usage.completionTokens = Math.max(usage.completionTokens, u.completion_tokens || 0);
    usage.totalTokens = Math.max(usage.totalTokens, u.total_tokens || (u.prompt_tokens || 0) + (u.completion_tokens || 0));
    usage.estimated = false;
    return;
  }
  const msg = evt.message as { usage?: { input_tokens?: number; output_tokens?: number } } | undefined;
  if (msg?.usage) {
    if (typeof msg.usage.input_tokens === 'number') usage.promptTokens = msg.usage.input_tokens;
    if (typeof msg.usage.output_tokens === 'number') usage.completionTokens = msg.usage.output_tokens;
    usage.totalTokens = usage.promptTokens + usage.completionTokens;
    usage.estimated = false;
    return;
  }
  const meta = evt.usageMetadata as
    | { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number }
    | undefined;
  if (meta) {
    usage.promptTokens = Math.max(usage.promptTokens, meta.promptTokenCount || 0);
    usage.completionTokens = Math.max(usage.completionTokens, meta.candidatesTokenCount || 0);
    usage.totalTokens = Math.max(usage.totalTokens, meta.totalTokenCount || 0);
    usage.estimated = false;
  }
}


function historyTokens(messages: StandaloneMessage[]): number {
  let lastUsage = -1;
  let total = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].usage?.totalTokens) {
      lastUsage = i;
      total = messages[i].usage!.totalTokens;
      break;
    }
  }
  if (lastUsage < 0) {
    for (const m of messages) total += estimateTokens(m.content) + 8;
    return total;
  }
  for (let i = lastUsage + 1; i < messages.length; i++) total += estimateTokens(messages[i].content) + 8;
  return total;
}

/**
 * 聊天目标是一台远端电脑时，把附件先推到那台机器的工作目录，
 * 这样模型后面调 computer_* 工具时路径是真实存在的。
 */
async function deliverAttachmentsToTarget(
  attachments: ChatAttachment[],
  targetDeviceId: string | undefined,
): Promise<void> {
  if (!targetDeviceId || isLocalTargetId(targetDeviceId)) return;
  const summary = listComputersSummary(true).find(
    (c) =>
      c.id === targetDeviceId || c.name.toLowerCase() === targetDeviceId.toLowerCase(),
  );
  if (!summary || summary.transport !== 'wss-agent' || summary.revoked) return;
  const workdir = summary.workdirs?.[0] || '';
  const isWin = workdir.includes('\\') || /^[A-Za-z]:/.test(workdir);
  for (const att of attachments) {
    if (!att.hubPath || att.remotePath) continue;
    try {
      const buf = fs.readFileSync(att.hubPath);
      if (buf.length > 64 * 1024 * 1024) continue;
      const sep = isWin ? '\\' : '/';
      const remote = workdir
        ? `${workdir.replace(/[\\/]+$/, '')}${sep}${att.name.replace(/[\\/]/g, '_')}`
        : att.name.replace(/[\\/]/g, '_');
      await requestAgentFs(summary.id, 'write', { path: remote, contentBase64: buf.toString('base64') });
      att.remotePath = remote;
    } catch {
      // 远端不在线或写入失败：退回只给 hub 路径
    }
  }
}

function buildMessagesPayload(
  history: StandaloneMessage[],
  systemPrompt: string,
  companionBlock: string,
  computerSummaryBlock: string,
  deepThinking: boolean,
  webSearch: boolean,
  modelId: string,
  contextWindow: number | undefined,
  contextSummary: string,
  attachments: ChatAttachment[],
  skillsBlock: string,
) {
  let lastSysIdx = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === 'system') {
      lastSysIdx = i;
      break;
    }
  }
  const activeSlice = lastSysIdx >= 0 ? history.slice(lastSysIdx + 1) : history;
  const recentAll = activeSlice.filter((m) => m.role === 'user' || m.role === 'assistant');
  // 用模型自己的上下文窗口，能放多少放多少；只有真的超了才丢最早的
  const budget = Math.max(8000, Math.floor(modelContextTokens(modelId, contextWindow) * 0.5));
  let used = 0;
  const recent: typeof recentAll = [];
  for (let i = recentAll.length - 1; i >= 0; i--) {
    const cost = estimateTokens(recentAll[i].content) + 8;
    if (recent.length && used + cost > budget) break;
    used += cost;
    recent.unshift(recentAll[i]);
  }

  const msgs = recent.map((m, idx) => {
    const isLastUser = idx === recent.length - 1 && m.role === 'user';
    if (isLastUser && attachments.length > 0) {
      const attNotes = attachments
        .map((a) => {
          const targetPath = a.remotePath || a.hubPath;
          let body = '';
          if (a.kind !== 'image' && a.hubPath) {
            try {
              const stat = fs.statSync(a.hubPath);
              if (stat.isFile() && stat.size <= 2 * 1024 * 1024) {
                body = fs.readFileSync(a.hubPath, 'utf8').slice(0, 50000);
              }
            } catch {
              // ignore
            }
          }
          const where = targetPath ? ` · path: ${targetPath}` : '';
          const inner = body || a.textSnippet;
          return inner
            ? `[File ${a.name} (${a.size})${where}]\n\`\`\`\n${inner}\n\`\`\``
            : `[Attachment: ${a.name} (${a.size}, ${a.kind})${where}]`;
        })
        .join('\n\n');
      return { role: m.role, content: `${m.content}\n\n${attNotes}` };
    }
    return { role: m.role, content: m.content };
  });

  const sysNotes = [
    companionBlock,
    systemPrompt ? `## 会话预设指令\n${systemPrompt}` : '',
    computerSummaryBlock,
    contextSummary ? `## 更早对话摘要（已压缩）\n${contextSummary}` : '',
    skillsBlock,
    deepThinking ? '思考策略：先仔细推理关键约束与依据，再给出清晰可执行的结论。' : '',
    webSearch
      ? '联网能力：已开启联网检索。涉及实时新闻、版本更新、未知网址或外部文档时，主动调用 web_search / web_fetch 核实并引用来源。'
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return { sysNotes, msgs };
}


export async function handleChatStreamRoute(req: Request, res: Response) {
  const {
    providerId,
    modelId,
    systemPrompt = '',
    deepThinking = false,
    webSearch = false,
    companionMode = true,
    targetDeviceId,
    temperature = 0.7,
    attachments = [],
    history = [],
    sessionId = '',
    lang = 'zh',
    machineId = '',
  } = req.body as {
    providerId: string;
    modelId: string;
    systemPrompt?: string;
    deepThinking?: boolean;
    webSearch?: boolean;
    companionMode?: boolean;
    targetDeviceId?: string;
    temperature?: number;
    attachments?: ChatAttachment[];
    history?: StandaloneMessage[];
    sessionId?: string;
    lang?: 'zh' | 'en';
    machineId?: string;
  };

  const clientPlatform: 'pc' | 'mobile' =
    String(req.headers['x-sinan-platform'] || '').toLowerCase() === 'mobile' ? 'mobile' : 'pc';

  await deliverAttachmentsToTarget(attachments, targetDeviceId);

  const provider = getProviderInternal(providerId);
  if (!provider) {
    res.status(404).json({ error: 'Provider not found' });
    return;
  }
  if (!provider.apiKey.trim()) {
    res.status(400).json({ error: 'NO_API_KEY' });
    return;
  }

  let validatedBase: URL;
  try {
    validatedBase = await assertSafeExternalUrl(provider.baseUrl);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unsafe baseUrl' });
    return;
  }

  const base = normalizeBase(validatedBase.toString());
  const lastUserMsg = [...history].reverse().find((m) => m.role === 'user')?.content || '';

  // 机器绑定：显式 machineId > 当前目标设备解析出的机器 > 已保存会话。
  // 用户在会话设置里改目标设备时，机器绑定应跟着目标走，而不是被旧会话锁死。
  let boundMachineId = typeof machineId === 'string' ? machineId.trim() : '';
  let targetMachineId = '';
  if (targetDeviceId) {
    const resolved = resolveDevice(getDbHandle(), targetDeviceId);
    if (resolved.status === 'resolved') targetMachineId = resolved.machineId;
  }
  if (!boundMachineId) boundMachineId = targetMachineId;
  if (!boundMachineId && sessionId) {
    boundMachineId = getStandaloneSession(sessionId)?.machineId || '';
  }
  if (boundMachineId && !machineExists(getDbHandle(), boundMachineId)) {
    boundMachineId = '';
  }

  const { systemBlock: companionBlock } = companionMode
    ? wakeAndBuildCompanionPrompt(lastUserMsg, lang)
    : { systemBlock: '' };

  const computers = listComputersSummary();
  const computerSummaryBlock = computers.length
    ? [
        '## 可用电脑设备 (Sinan Hub)',
        ...computers.map(
          (c) =>
            `- ${c.name} (id=${c.id}, os=${c.os}, status=${c.status}, transport=${c.transport}${
              c.workdirs.length ? `, workdirs=${c.workdirs.join(',')}` : ''
            })`,
        ),
        targetDeviceId ? `当前会话默认设备：${targetDeviceId}（只是默认值，不是限制）` : '',
        '规则：computer_list_files / computer_read_file 只读；computer_run_command / computer_write_file / computer_run_agent 会直接在已授权电脑上执行并把结果返回给你（用户可在设置里关闭 Chat 远程操作）。',
        '多机：device_id 可以填任意一台电脑的 id 或名字；需要同时操作多台时，对每台各调用一次工具；device_id 传 * 表示所有在线电脑（命令/agent 会逐台生成审批卡）。',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const machineBrief = boundMachineId
    ? buildMachineBrief(getDbHandle(), boundMachineId, lastUserMsg, lang)
    : '';
  const machineContextBlock = [computerSummaryBlock, machineBrief].filter(Boolean).join('\n\n');

  const contextOverride = provider.models.find((m) => m.id === modelId)?.contextWindow;
  let historyForModel: StandaloneMessage[] = history;
  let contextSummaryBlock = '';
  let contextLimitNotice: { summary: string; title: string } | null = null;
  if (sessionId) {
    const existing = getStandaloneSession(sessionId);
    const summary = existing?.contextSummary;
    if (summary?.text) {
      contextSummaryBlock = summary.text;
      const idx = summary.uptoMessageId
        ? history.findIndex((m) => m.id === summary.uptoMessageId)
        : -1;
      if (idx >= 0) historyForModel = history.slice(idx + 1);
    }
    const windowTokens = modelContextTokens(modelId, contextOverride);
    const reserve = Math.min(16384, Math.floor(windowTokens / 4));
    const keepRecent = Math.min(20000, Math.floor(windowTokens / 4));
    if (historyTokens(historyForModel) > windowTokens - reserve && historyForModel.length > 2) {
      let cut = historyForModel.length;
      let kept = 0;
      for (let i = historyForModel.length - 1; i >= 0; i--) {
        kept += estimateTokens(historyForModel[i].content) + 8;
        cut = i;
        if (kept >= keepRecent) break;
      }
      const older = historyForModel.slice(0, cut);
      if (older.length) {
        try {
          const summaryText = await summarizeForContext(
            provider,
            modelId,
            older,
            existing?.contextSummary?.text,
          );
          if (summaryText) {
            contextSummaryBlock = summaryText;
            historyForModel = historyForModel.slice(cut);
            const target: StandaloneSession = existing || {
              id: sessionId,
              title: (history.find((m) => m.role === 'user')?.content || '新会话').slice(0, 40),
              providerId,
              modelId,
              presetId: '',
              deepThinking: Boolean(deepThinking),
              webSearch: Boolean(webSearch),
              companionMode: Boolean(companionMode),
              targetDeviceId,
              machineId: boundMachineId || undefined,
              temperature,
              updatedAt: '刚刚',
              messages: [],
            };
            const nextCount = ((existing?.compactionCount ?? 0) + 1);
            upsertStandaloneSession({
              ...target,
              contextSummary: { text: summaryText, uptoMessageId: older[older.length - 1].id },
              compactionCount: nextCount,
            });
            const prefs = getKv<{ autoRotateChat?: boolean }>('prefs');
            if (prefs?.autoRotateChat && nextCount === 3) {
              // ChatGPT 式提示：不自动切走，交给前端弹卡片，用户点按钮才开新会话
              contextLimitNotice = {
                summary: summaryText,
                title: target.title.replace(/\s*\(续\)$/, ''),
              };
            }
          }
        } catch {
          // best-effort; buildMessagesPayload still trims if the provider fails
        }
      }
    }
  }

  const { sysNotes, msgs } = buildMessagesPayload(
    historyForModel,
    systemPrompt,
    companionBlock,
    machineContextBlock,
    deepThinking,
    webSearch,
    modelId,
    contextOverride,
    contextSummaryBlock,
    attachments,
    getEnabledSkillsPrompt(clientPlatform),
  );
  const clampedTemp = Math.max(0, Math.min(2, Number(temperature) || 0.7));

  // 生成和连接解耦：同一个 runId 重连时补发缺失事件，生成不因断线中断
  const requestedRunId = sanitizeRunId((req.body as { runId?: unknown }).runId);
  const existingRun = requestedRunId ? getRun(requestedRunId) : null;
  if (existingRun && !existingRun.ended) {
    attachRun(existingRun, req, res);
    return;
  }
  const run = createRun(requestedRunId || newRunId());
  const sink = runSink(run);
  attachRun(run, req, res);

  const ac = new AbortController();
  run.onAbort = () => ac.abort();
  const start = performance.now();

  const toolSpecs = buildToolSpecs({
    companionMode: Boolean(companionMode),
    webSearch: Boolean(webSearch),
    allowComputer: true,
    mcp: listMcpServers().some((srv) => srv.enabled),
    machine: Boolean(boundMachineId) && isMachineLayerEnabled(getDbHandle()),
  });

  const collectedSources: WebSource[] = [];
  const collectedTools: ChatToolEvent[] = [];
  const collectedProposals: MemoryProposal[] = [];
  const collectedActions: PendingDeviceAction[] = [];

  let fullContent = '';
  let fullReasoning = '';
  const usage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  // 服务端自己保存聊天记录：浏览器关闭/断网也不丢，下次打开从 sessions 加载
  const persistSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
  const lastUserForPersistence = [...(history as StandaloneMessage[])].reverse().find((m) => m.role === 'user');
  const userText = lastUserForPersistence?.content || '';
  let serverSes: StandaloneSession | null = persistSessionId
    ? getStandaloneSession(persistSessionId)
    : null;
  let assistantMsgId = '';
  if (persistSessionId) {
    if (!serverSes) {
      serverSes = {
        id: persistSessionId,
        title: (userText || '新会话').slice(0, 40),
        providerId,
        modelId,
        presetId: '',
        deepThinking: Boolean(deepThinking),
        webSearch: Boolean(webSearch),
        companionMode: Boolean(companionMode),
        targetDeviceId,
        machineId: boundMachineId || undefined,
        temperature,
        updatedAt: '刚刚',
        messages: [],
      };
    }
    assistantMsgId = `srv-a-${Date.now().toString(36)}`;
    const createdAt = new Date().toISOString();
    serverSes = {
      ...serverSes,
      providerId,
      modelId,
      machineId: boundMachineId || serverSes.machineId,
      updatedAt: '刚刚',
      messages: [
        ...serverSes.messages,
        { id: `srv-u-${createdAt}`, role: 'user', content: userText, createdAt },
      ],
    };
    upsertStandaloneSession(serverSes);
  }
  const saveServerSession = () => {
    if (!persistSessionId || !serverSes) return;
    const createdAt = new Date().toISOString();
    const others = serverSes.messages.filter((m: { id: string }) => m.id !== assistantMsgId);
    upsertStandaloneSession({
      ...serverSes,
      updatedAt: '刚刚',
      messages: [
        ...others,
        {
          id: assistantMsgId,
          role: 'assistant',
          content: fullContent,
          reasoning: fullReasoning || undefined,
          toolEvents: collectedTools.length ? [...collectedTools] : undefined,
          memoryProposals: collectedProposals.length ? [...collectedProposals] : undefined,
          deviceActions: collectedActions.length ? [...collectedActions] : undefined,
          providerId,
          modelId,
          durationMs: Math.round(performance.now() - start),
          usage: usage.totalTokens ? { ...usage } : undefined,
          createdAt,
        },
      ],
    });
  };
  const saveTimer = persistSessionId ? setInterval(saveServerSession, 2000) : null;

  const emitDone = () => {
    writeSse(sink, {
      type: 'done',
      content: fullContent,
      reasoning: fullReasoning || undefined,
      sources: collectedSources.length ? collectedSources : undefined,
      toolEvents: collectedTools.length ? collectedTools : undefined,
      memoryProposals: collectedProposals.length ? collectedProposals : undefined,
      deviceActions: collectedActions.length ? collectedActions : undefined,
      durationMs: Math.round(performance.now() - start),
      ...(contextLimitNotice ? { contextLimitReached: contextLimitNotice } : {}),
      usage: usage.totalTokens
        ? usage
        : {
            promptTokens: estimateTokens(sysNotes + msgs.map((m) => m.content).join('\n')),
            completionTokens: estimateTokens(fullContent),
            totalTokens:
              estimateTokens(sysNotes + msgs.map((m) => m.content).join('\n')) +
              estimateTokens(fullContent),
            estimated: true,
          },
    });
    if (saveTimer) clearInterval(saveTimer);
    saveServerSession();
    sink.end();
  };

  try {
    if (provider.protocol === 'openai-chat') {
      const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
      const extraHeaders = gatewaySessionHeaders(url, sessionId);
      await assertSafeExternalUrl(url);
      const loopMessages: Array<Record<string, unknown>> = [
        ...(sysNotes ? [{ role: 'system', content: sysNotes }] : []),
        ...msgs,
      ];
      {
        const images = parseImageAttachments(attachments);
        const last = loopMessages[loopMessages.length - 1];
        if (images.length && last && last.role === 'user') {
          last.content = [
            { type: 'text', text: String(last.content || '') },
            ...images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.data}` } })),
          ];
        }
      }
      let useTools = toolSpecs.length > 0;

      for (let step = 0; step < 6; step++) {
        const bodyObj: Record<string, unknown> = {
          model: modelId,
          stream: true,
          stream_options: { include_usage: true },
          temperature: clampedTemp,
          messages: loopMessages,
          ...(useTools
            ? {
                tools: toolSpecs.map((t) => ({
                  type: 'function',
                  function: { name: t.name, description: t.description, parameters: t.parameters },
                })),
                tool_choice: 'auto',
              }
            : {}),
        };

        const upstream = await fetchUpstream(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provider.apiKey}`,
            ...extraHeaders,
          },
          body: JSON.stringify(bodyObj),
          signal: ac.signal,
        });

        if (!upstream.ok || !upstream.body) {
          const errBody = await upstream.text().catch(() => '');
          if (useTools && step === 0 && (upstream.status === 400 || upstream.status === 422)) {
            useTools = false;
            if (webSearch && lastUserMsg) {
              const items = await searchInternet(lastUserMsg, 4);
              collectedSources.push(...items);
              if (items.length) {
                writeSse(sink, { type: 'sources', sources: collectedSources });
                loopMessages[0] = {
                  role: 'system',
                  content: `${sysNotes}\n\n## 预检索互联网参考\n${items
                    .map((i, k) => `${k + 1}. ${i.title} (${i.url}): ${i.snippet || ''}`)
                    .join('\n')}`,
                };
              }
            }
            continue;
          }
          writeSse(sink, {
            type: 'error',
            message: `HTTP ${upstream.status}${errBody ? `: ${errBody.slice(0, 260)}` : ''}`,
          });
          sink.end();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let stepText = '';
        const pendingCalls = new Map<number, { id: string; name: string; arguments: string }>();

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const raw = trimmed.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;
            let evt: Record<string, unknown>;
            try {
              evt = JSON.parse(raw) as Record<string, unknown>;
            } catch {
              continue;
            }
            noteUsage(usage, evt);
            const choices = evt.choices as
              | Array<{
                  delta?: {
                    content?: string;
                    reasoning_content?: string;
                    tool_calls?: Array<{
                      index?: number;
                      id?: string;
                      function?: { name?: string; arguments?: string };
                    }>;
                  };
                }>
              | undefined;
            const delta = choices?.[0]?.delta;
            if (delta?.reasoning_content) {
              fullReasoning += delta.reasoning_content;
              writeSse(sink, { type: 'delta', content: fullContent, reasoning: fullReasoning });
            }
            if (delta?.content) {
              stepText += delta.content;
              fullContent += delta.content;
              writeSse(sink, {
                type: 'delta',
                content: fullContent,
                reasoning: fullReasoning || undefined,
              });
            }
            if (Array.isArray(delta?.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0;
                const cur = pendingCalls.get(idx) || {
                  id: tc.id || `call_${step}_${idx}`,
                  name: '',
                  arguments: '',
                };
                if (tc.id) cur.id = tc.id;
                if (tc.function?.name) cur.name += tc.function.name;
                if (tc.function?.arguments) cur.arguments += tc.function.arguments;
                pendingCalls.set(idx, cur);
              }
            }
          }
        }

        if (pendingCalls.size === 0) {
          break;
        }

        const orderedCalls = Array.from(pendingCalls.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([, v]) => v);

        loopMessages.push({
          role: 'assistant',
          content: stepText || null,
          tool_calls: orderedCalls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: c.arguments || '{}' },
          })),
        });

        for (const call of orderedCalls) {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = call.arguments ? (JSON.parse(call.arguments) as Record<string, unknown>) : {};
          } catch {
            parsedArgs = {};
          }
          const resultStr = await executeChatTool(
            call.name,
            parsedArgs,
            targetDeviceId,
            lang,
            res,
            collectedSources,
            collectedTools,
            collectedProposals,
            collectedActions,
            provider,
            modelId,
            clientPlatform,
            boundMachineId || undefined,
          );
          loopMessages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: resultStr,
          });
        }
        if (stepText && fullContent && !fullContent.endsWith('\n')) {
          fullContent += '\n\n';
        }
      }

      emitDone();
      return;
    }

    if (provider.protocol === 'anthropic-messages') {
      const url = base.endsWith('/messages')
        ? base
        : base.endsWith('/v1')
          ? `${base}/messages`
          : `${base}/v1/messages`;
      await assertSafeExternalUrl(url);
      const loopMessages: Array<{ role: string; content: unknown }> = msgs.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      {
        const images = parseImageAttachments(attachments);
        const last = loopMessages[loopMessages.length - 1];
        if (images.length && last && last.role === 'user') {
          last.content = [
            { type: 'text', text: String(last.content || '') },
            ...images.map((img) => ({
              type: 'image',
              source: { type: 'base64', media_type: img.mime, data: img.data },
            })),
          ];
        }
      }
      let useTools = toolSpecs.length > 0;

      for (let step = 0; step < 6; step++) {
        const bodyObj: Record<string, unknown> = {
          model: modelId,
          max_tokens: 4096,
          stream: true,
          temperature: clampedTemp,
          ...(sysNotes ? { system: sysNotes } : {}),
          messages: loopMessages,
          ...(deepThinking ? { thinking: { type: 'enabled', budget_tokens: 2048 } } : {}),
          ...(useTools
            ? {
                tools: toolSpecs.map((t) => ({
                  name: t.name,
                  description: t.description,
                  input_schema: t.parameters,
                })),
              }
            : {}),
        };

        const upstream = await fetchUpstream(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...anthropicAuthHeaders(provider.apiKey),
            // opencode 网关要求带一个会话 id，否则 400 MissingSessionID
            ...(new URL(url).hostname.includes('opencode.ai')
              ? { 'x-opencode-session': sessionId || crypto.randomUUID() }
              : {}),
          },
          body: JSON.stringify(bodyObj),
          signal: ac.signal,
        });

        if (!upstream.ok || !upstream.body) {
          const errBody = await upstream.text().catch(() => '');
          if (useTools && step === 0 && (upstream.status === 400 || upstream.status === 422)) {
            useTools = false;
            continue;
          }
          writeSse(sink, {
            type: 'error',
            message: `HTTP ${upstream.status}${errBody ? `: ${errBody.slice(0, 260)}` : ''}`,
          });
          sink.end();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let stepText = '';
        const blocks = new Map<
          number,
          { type: string; id?: string; name?: string; inputJson: string; text: string }
        >();

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const raw = trimmed.slice(5).trim();
            if (!raw) continue;
            let evt: Record<string, unknown>;
            try {
              evt = JSON.parse(raw) as Record<string, unknown>;
            } catch {
              continue;
            }
            noteUsage(usage, evt);
            if (evt.type === 'content_block_start') {
              const idx = Number(evt.index ?? 0);
              const cb = evt.content_block as { type?: string; id?: string; name?: string } | undefined;
              blocks.set(idx, {
                type: cb?.type || 'text',
                id: cb?.id,
                name: cb?.name,
                inputJson: '',
                text: '',
              });
            } else if (evt.type === 'content_block_delta') {
              const idx = Number(evt.index ?? 0);
              const delta = evt.delta as {
                type?: string;
                text?: string;
                thinking?: string;
                partial_json?: string;
              };
              const cur = blocks.get(idx);
              if (delta?.type === 'thinking_delta' && delta.thinking) {
                fullReasoning += delta.thinking;
                writeSse(sink, { type: 'delta', content: fullContent, reasoning: fullReasoning });
              } else if (delta?.type === 'text_delta' && delta.text) {
                stepText += delta.text;
                fullContent += delta.text;
                if (cur) cur.text += delta.text;
                writeSse(sink, {
                  type: 'delta',
                  content: fullContent,
                  reasoning: fullReasoning || undefined,
                });
              } else if (delta?.type === 'input_json_delta' && delta.partial_json && cur) {
                cur.inputJson += delta.partial_json;
              }
            }
          }
        }

        const toolUses = Array.from(blocks.values()).filter((b) => b.type === 'tool_use' && b.name);
        if (toolUses.length === 0) {
          break;
        }

        const assistantContent: Array<Record<string, unknown>> = [];
        if (stepText) assistantContent.push({ type: 'text', text: stepText });
        const toolResults: Array<Record<string, unknown>> = [];

        for (const tu of toolUses) {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = tu.inputJson ? (JSON.parse(tu.inputJson) as Record<string, unknown>) : {};
          } catch {
            parsedArgs = {};
          }
          const callId = tu.id || `toolu_${Date.now().toString(36)}`;
          assistantContent.push({
            type: 'tool_use',
            id: callId,
            name: tu.name,
            input: parsedArgs,
          });
          const resultStr = await executeChatTool(
            tu.name!,
            parsedArgs,
            targetDeviceId,
            lang,
            res,
            collectedSources,
            collectedTools,
            collectedProposals,
            collectedActions,
            provider,
            modelId,
            clientPlatform,
            boundMachineId || undefined,
          );
          toolResults.push({
            type: 'tool_result',
            tool_use_id: callId,
            content: resultStr,
          });
        }

        loopMessages.push({ role: 'assistant', content: assistantContent });
        loopMessages.push({ role: 'user', content: toolResults });
        if (stepText && fullContent && !fullContent.endsWith('\n')) {
          fullContent += '\n\n';
        }
      }

      emitDone();
      return;
    }

    if (provider.protocol === 'openai-responses') {
      const url = base.endsWith('/responses') ? base : `${base}/responses`;
      const extraHeaders = gatewaySessionHeaders(url, sessionId);
      await assertSafeExternalUrl(url);
      const inputItems: Array<Record<string, unknown>> = msgs.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      {
        const images = parseImageAttachments(attachments);
        const last = inputItems[inputItems.length - 1];
        if (images.length && last && last.role === 'user') {
          last.content = [
            { type: 'input_text', text: String(last.content || '') },
            ...images.map((img) => ({ type: 'input_image', image_url: `data:${img.mime};base64,${img.data}` })),
          ];
        }
      }
      let useTools = toolSpecs.length > 0;

      for (let step = 0; step < 6; step++) {
        const bodyObj: Record<string, unknown> = {
          model: modelId,
          stream: true,
          ...(sysNotes ? { instructions: sysNotes } : {}),
          input: inputItems,
          ...(useTools
            ? {
                tools: toolSpecs.map((t) => ({
                  type: 'function',
                  name: t.name,
                  description: t.description,
                  parameters: t.parameters,
                })),
              }
            : {}),
        };

        const upstream = await fetchUpstream(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provider.apiKey}`,
            ...extraHeaders,
          },
          body: JSON.stringify(bodyObj),
          signal: ac.signal,
        });

        if (!upstream.ok || !upstream.body) {
          const errBody = await upstream.text().catch(() => '');
          if (useTools && step === 0 && (upstream.status === 400 || upstream.status === 422)) {
            useTools = false;
            continue;
          }
          writeSse(sink, {
            type: 'error',
            message: `HTTP ${upstream.status}${errBody ? `: ${errBody.slice(0, 260)}` : ''}`,
          });
          sink.end();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        const fnCalls: Array<{ call_id: string; name: string; arguments: string }> = [];

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const raw = trimmed.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;
            let evt: Record<string, unknown>;
            try {
              evt = JSON.parse(raw) as Record<string, unknown>;
            } catch {
              continue;
            }
            noteUsage(usage, evt);
            if (evt.type === 'response.output_text.delta' && typeof evt.delta === 'string') {
              fullContent += evt.delta;
              writeSse(sink, {
                type: 'delta',
                content: fullContent,
                reasoning: fullReasoning || undefined,
              });
            } else if (evt.type === 'response.reasoning_summary_text.delta' && typeof evt.delta === 'string') {
              fullReasoning += evt.delta;
              writeSse(sink, { type: 'delta', content: fullContent, reasoning: fullReasoning });
            } else if (evt.type === 'response.output_item.done') {
              const item = evt.item as
                | { type?: string; call_id?: string; name?: string; arguments?: string }
                | undefined;
              if (item?.type === 'function_call' && item.name) {
                fnCalls.push({
                  call_id: item.call_id || `fc_${Date.now().toString(36)}`,
                  name: item.name,
                  arguments: item.arguments || '{}',
                });
              }
            }
          }
        }

        if (fnCalls.length === 0) break;

        for (const fc of fnCalls) {
          inputItems.push({
            type: 'function_call',
            call_id: fc.call_id,
            name: fc.name,
            arguments: fc.arguments,
          });
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(fc.arguments) as Record<string, unknown>;
          } catch {
            parsedArgs = {};
          }
          const resultStr = await executeChatTool(
            fc.name,
            parsedArgs,
            targetDeviceId,
            lang,
            res,
            collectedSources,
            collectedTools,
            collectedProposals,
            collectedActions,
            provider,
            modelId,
            clientPlatform,
            boundMachineId || undefined,
          );
          inputItems.push({
            type: 'function_call_output',
            call_id: fc.call_id,
            output: resultStr,
          });
        }
        if (fullContent && !fullContent.endsWith('\n')) {
          fullContent += '\n\n';
        }
      }

      emitDone();
      return;
    }

    // Gemini Native
    const encodedModel = encodeURIComponent(modelId);
    const url = `${base}/models/${encodedModel}:streamGenerateContent?alt=sse&key=${encodeURIComponent(provider.apiKey)}`;
    const extraHeaders = { ...gatewayBearer(url, provider.apiKey), ...gatewaySessionHeaders(url, sessionId) };
    await assertSafeExternalUrl(url);
    const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = msgs.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    {
      const images = parseImageAttachments(attachments);
      const last = contents[contents.length - 1];
      if (images.length && last && last.role === 'user') {
        const text = String((last.parts[0] as { text?: string })?.text || '');
        last.parts = [
          { text },
          ...images.map((img) => ({ inline_data: { mime_type: img.mime, data: img.data } })),
        ];
      }
    }
    let useTools = toolSpecs.length > 0;

    for (let step = 0; step < 6; step++) {
      const bodyObj: Record<string, unknown> = {
        ...(sysNotes ? { systemInstruction: { parts: [{ text: sysNotes }] } } : {}),
        contents,
        generationConfig: { temperature: clampedTemp },
        ...(useTools
          ? {
              tools: [
                {
                  functionDeclarations: toolSpecs.map((t) => ({
                    name: t.name,
                    description: t.description,
                    parameters: t.parameters,
                  })),
                },
              ],
            }
          : {}),
      };

      const upstream = await fetchUpstream(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...extraHeaders },
        body: JSON.stringify(bodyObj),
        signal: ac.signal,
      });

      if (!upstream.ok || !upstream.body) {
        const errBody = await upstream.text().catch(() => '');
        if (useTools && step === 0 && (upstream.status === 400 || upstream.status === 422)) {
          useTools = false;
          continue;
        }
        writeSse(sink, {
          type: 'error',
          message: `HTTP ${upstream.status}${errBody ? `: ${errBody.slice(0, 260)}` : ''}`,
        });
        sink.end();
        return;
      }

      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const raw = trimmed.slice(5).trim();
          if (!raw) continue;
          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            continue;
          }
          noteUsage(usage, evt);
          const candidates = evt.candidates as
            | Array<{
                content?: {
                  parts?: Array<{
                    text?: string;
                    thought?: boolean;
                    functionCall?: { name?: string; args?: Record<string, unknown> };
                  }>;
                };
              }>
            | undefined;
          const parts = candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            if (part.functionCall?.name) {
              calls.push({
                name: part.functionCall.name,
                args: part.functionCall.args || {},
              });
            }
            if (!part.text) continue;
            if (part.thought) fullReasoning += part.text;
            else fullContent += part.text;
            writeSse(sink, {
              type: 'delta',
              content: fullContent,
              reasoning: fullReasoning || undefined,
            });
          }
        }
      }

      if (calls.length === 0) break;

      contents.push({
        role: 'model',
        parts: calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })),
      });
      const responseParts: Array<Record<string, unknown>> = [];
      for (const c of calls) {
        const resultStr = await executeChatTool(
          c.name,
          c.args,
          targetDeviceId,
          lang,
          res,
          collectedSources,
          collectedTools,
          collectedProposals,
          collectedActions,
          provider,
          modelId,
          clientPlatform,
          boundMachineId || undefined,
        );
        let parsedResp: Record<string, unknown> = { result: resultStr };
        try {
          parsedResp = JSON.parse(resultStr) as Record<string, unknown>;
        } catch {
          parsedResp = { result: resultStr };
        }
        responseParts.push({
          functionResponse: {
            name: c.name,
            response: parsedResp,
          },
        });
      }
      contents.push({ role: 'user', parts: responseParts });
      if (fullContent && !fullContent.endsWith('\n')) {
        fullContent += '\n\n';
      }
    }

    emitDone();
  } catch (err) {
    if (!ac.signal.aborted) {
      writeSse(sink, {
        type: 'error',
        message: err instanceof Error ? err.message : 'Upstream request failed',
      });
    }
    sink.end();
  }
}
