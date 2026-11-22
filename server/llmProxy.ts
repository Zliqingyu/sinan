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
  listComputerFiles,
  listComputersSummary,
  readComputerFile,
  resolvePendingDeviceAction,
} from './computerTools.ts';
import { assertSafeExternalUrl } from './crypto.ts';
import { getKv, getProviderInternal, getStandaloneSession, upsertProvider, upsertStandaloneSession } from './db.ts';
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

function normalizeBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimated?: boolean;
}

// 429/5xx/网络错误重试两次；不切换供应商（跨协议形状不同，留给以后）
async function fetchUpstream(url: string, init: RequestInit, tries = 3): Promise<globalThis.Response> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const resp = await fetch(url, init);
      if ((resp.status === 429 || resp.status >= 500) && i < tries - 1) {
        await new Promise((r) => setTimeout(r, 400 * (i + 1)));
        continue;
      }
      return resp;
    } catch (err) {
      if (init.signal?.aborted) throw err;
      lastErr = err;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('upstream failed');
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

type ChatControlMode = 'off' | 'plan' | 'default' | 'acceptEdits' | 'bypassPermissions';

// 借鉴 pi / Claude Code 的权限模式：计划=只读；默认=执行前确认；自动接受编辑；完全放行
function chatControlMode(): ChatControlMode {
  const prefs = getKv<{ chatControlMode?: string; allowChatDeviceControl?: boolean }>('prefs');
  const raw = prefs?.chatControlMode;
  if (raw === 'off' || raw === 'plan' || raw === 'default' || raw === 'acceptEdits' || raw === 'bypassPermissions') {
    return raw;
  }
  if (raw === 'readonly') return 'plan';
  if (raw === 'full') return 'bypassPermissions';
  if (prefs?.allowChatDeviceControl === false) return 'off';
  return 'bypassPermissions';
}

function denyRead(mode: ChatControlMode): string | null {
  return mode === 'off' ? 'Chat 远程操作已关闭' : null;
}

function denyExec(mode: ChatControlMode): string | null {
  if (mode === 'off') return 'Chat 远程操作已关闭';
  if (mode === 'plan') return '计划模式只能查看文件，不能执行';
  return null;
}

function denyWrite(mode: ChatControlMode): string | null {
  if (mode === 'off') return 'Chat 远程操作已关闭';
  if (mode === 'plan') return '计划模式只能查看文件，不能写入';
  return null;
}

function needsConfirmForExec(mode: ChatControlMode): boolean {
  return mode === 'default' || mode === 'acceptEdits';
}

function needsConfirmForWrite(mode: ChatControlMode): boolean {
  return mode === 'default';
}

function writeSse(res: Response, obj: unknown) {
  if (!res.writableEnded) {
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  }
}

interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

function buildToolSpecs(opts: {
  companionMode: boolean;
  webSearch: boolean;
  allowComputer: boolean;
  mcp: boolean;
}): ToolSpec[] {
  const specs: ToolSpec[] = [];

  if (opts.companionMode) {
    specs.push(
      {
        name: 'memory_recall',
        description:
          'Search the Living Agent OS long-term memory (Brain/ and MemoryPack/) using keywords. Returns matching lines with file path and line numbers.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Keywords or phrase to recall (Chinese or English).' },
            limit: { type: 'number', description: 'Maximum hits (1-15).' },
            prefix: { type: 'string', description: 'Optional path prefix filter, e.g. Brain/Living or MemoryPack.' },
          },
          required: ['query'],
        },
      },
      {
        name: 'memory_read_lines',
        description: 'Read exact line range from a Living Agent OS markdown file returned by memory_recall.',
        parameters: {
          type: 'object',
          properties: {
            file: { type: 'string', description: 'Relative path such as Brain/Reflection.md or Brain/Today.md.' },
            start: { type: 'number', description: '1-based start line.' },
            end: { type: 'number', description: '1-based end line.' },
            context: { type: 'number', description: 'Extra context lines on each side.' },
          },
          required: ['file', 'start', 'end'],
        },
      },
      {
        name: 'memory_note_today',
        description:
          'Append a concise timestamped note to Brain/Today.md (short-lived daily working memory). Use for daily events, loose ends, or quick context.',
        parameters: {
          type: 'object',
          properties: {
            note: { type: 'string', description: 'One concise line summarizing what happened or needs follow-up.' },
          },
          required: ['note'],
        },
      },
      {
        name: 'memory_propose',
        description:
          'Create a durable long-term memory proposal for user confirmation. Use when learning lasting preferences, corrections, decisions, or relationship milestones.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Short proposal title.' },
            change: { type: 'string', description: 'Exact durable memory entry to record.' },
            future_effect: { type: 'string', description: 'How this should shape future behavior.' },
            target: {
              type: 'string',
              enum: ['reflection', 'continuity', 'correction', 'decision', 'knowledge', 'living'],
              description: 'Target durable memory file category.',
            },
            source_excerpt: { type: 'string', description: 'Optional quote from the conversation.' },
          },
          required: ['title', 'change', 'future_effect', 'target'],
        },
      },
      {
        name: 'agent_time',
        description:
          'Current server time with timezone. Call this before stating any specific time (now, today, how long since something).',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'agent_context',
        description:
          'Load the Agent OS context: home path, today date, today memory, recent living memory tail, and the configured agent/user names.',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'agent_git_status',
        description:
          'Check the Agent OS memory repository status (branch, uncommitted changes). Read-only.',
        parameters: { type: 'object', properties: {} },
      },
    );
  }

  if (opts.webSearch) {
    specs.push(
      {
        name: 'web_search',
        description:
          'Search the live internet for up-to-date information, docs, news, or facts. Uses the configured provider API key native search (Gemini grounding / Anthropic web_search) when available, otherwise DuckDuckGo.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query string.' },
            limit: { type: 'number', description: 'Result count (1-6).' },
          },
          required: ['query'],
        },
      },
      {
        name: 'web_fetch',
        description: 'Fetch and extract readable plain text from a specific public HTTP/HTTPS webpage URL.',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Public http:// or https:// URL.' },
          },
          required: ['url'],
        },
      },
    );
  }

  if (opts.allowComputer) {
    specs.push(
      {
        name: 'computer_list_devices',
        description: 'List paired/configured computers in Sinan and check whether each is online via WSS Agent or SSH.',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'computer_list_files',
        description: 'List directories and files on a connected computer (via WSS Agent or SFTP).',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Optional device ID or name; defaults to session target or active computer.' },
            path: { type: 'string', description: 'Directory path to inspect (defaults to workspace or home).' },
          },
        },
      },
      {
        name: 'computer_read_file',
        description: 'Read a text file from a connected computer.',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Optional device ID or name.' },
            path: { type: 'string', description: 'File path on the computer.' },
          },
          required: ['path'],
        },
      },
      {
        name: 'computer_run_command',
        description:
          'Run a shell command on a connected computer and return its output. Executes immediately when chat device control is enabled (user setting).',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Device id/name, or * for all online computers. Omit to use the session default.' },
            command: { type: 'string', description: 'Shell command to execute.' },
            cwd: { type: 'string', description: 'Optional working directory.' },
            reason: { type: 'string', description: 'Why this command is needed.' },
          },
          required: ['command', 'reason'],
        },
      },
      {
        name: 'computer_run_agent',
        description:
          'Run a coding agent installed on a connected computer (claude / codex / gemini / pi) with a prompt, and return its final output. Always creates an approval card first; the agent runs on the user\'s machine with their permissions.',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Device id/name, or * for all online computers (WSS only). Omit to use the session default.' },
            agent: { type: 'string', enum: ['claude', 'codex', 'gemini', 'pi'], description: 'Which CLI agent to run.' },
            prompt: { type: 'string', description: 'Instruction for that agent.' },
            cwd: { type: 'string', description: 'Optional working directory on that computer.' },
            reason: { type: 'string', description: 'Why this is needed.' },
          },
          required: ['agent', 'prompt', 'reason'],
        },
      },
      {
        name: 'computer_write_file',
        description:
          'Create or update a file on a connected computer and return the result. Executes immediately when chat device control is enabled.',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Optional device ID or name.' },
            path: { type: 'string', description: 'Target file path on the computer.' },
            content: { type: 'string', description: 'Full text content to write.' },
            reason: { type: 'string', description: 'Why this file change is needed.' },
          },
          required: ['path', 'content', 'reason'],
        },
      },
    );
  }

  if (opts.mcp) {
    specs.push(
      {
        name: 'mcp_list_tools',
        description:
          'List tools exposed by the user-configured MCP servers. Call this before mcp_call when you do not know the exact tool name.',
        parameters: {
          type: 'object',
          properties: {
            server: { type: 'string', description: 'Optional server name or id; omit for all enabled servers.' },
          },
        },
      },
      {
        name: 'mcp_call',
        description: 'Call a tool on a user-configured MCP server. Pass the tool name and a JSON arguments object.',
        parameters: {
          type: 'object',
          properties: {
            server: { type: 'string', description: 'Server name or id.' },
            tool: { type: 'string', description: 'Tool name exactly as returned by mcp_list_tools.' },
            arguments: { type: 'object', description: 'Arguments object for the tool.' },
          },
          required: ['server', 'tool'],
        },
      },
    );
  }

  return specs;
}

const SUMMARY_PROMPT = `你在为一段对话做上下文压缩，输出结构化摘要，供另一个模型继续工作。只输出摘要本身。
## 目标
## 约束与偏好
## 已完成
## 关键决定（含理由）
## 重要事实（路径、命令、错误信息、数据）
## 待办
每节保持简短；保留精确的文件路径、命令和报错原文。`;

const SUMMARY_UPDATE_PROMPT = `${SUMMARY_PROMPT}

你会收到 <previous-summary> 和新的对话消息。把新信息合并进已有摘要：
- 保留旧摘要里的全部关键信息
- 已完成的事项移到「已完成」；新决定补进「关键决定」
- 不要丢掉仍未完成的待办`;

async function providerText(
  provider: ApiProviderConfig,
  modelId: string,
  system: string,
  user: string,
): Promise<string> {
  const base = (await assertSafeExternalUrl(provider.baseUrl)).toString().replace(/\/+$/, '');
  if (provider.protocol === 'anthropic-messages') {
    const root = base.replace(/\/v1$/, '');
    const resp = await fetchUpstream(`${root}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...anthropicAuthHeaders(provider.apiKey),
      },
      body: JSON.stringify({
        model: modelId || 'claude-haiku-5-5',
        max_tokens: 2000,
        system,
        messages: [{ role: 'user', content: user }],
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!resp.ok) return '';
    const data = (await resp.json()) as { content?: { type?: string; text?: string }[] };
    return (data.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('').trim();
  }
  if (provider.protocol === 'gemini-native') {
    const root = base.replace(/\/(v1beta|v1)$/, '');
    const model = modelId || 'gemini-2.5-flash';
    const resp = await fetchUpstream(
      `${root}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!resp.ok) return '';
    const data = (await resp.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  }
  if (provider.protocol === 'openai-responses') {
    const root = /\/(v1|v4)$/.test(base) ? base : `${base}/v1`;
    const resp = await fetchUpstream(`${root}/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify({ model: modelId, instructions: system, input: user }),
      signal: AbortSignal.timeout(30000),
    });
    if (!resp.ok) return '';
    const data = (await resp.json()) as { output_text?: string };
    return (data.output_text || '').trim();
  }
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const resp = await fetchUpstream(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify({
      model: modelId || 'deepseek-chat',
      temperature: 0.2,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!resp.ok) return '';
  const data = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
  return (data.choices?.[0]?.message?.content || '').trim();
}

async function summarizeForContext(
  provider: ApiProviderConfig,
  modelId: string,
  messages: StandaloneMessage[],
  previousSummary?: string,
): Promise<string> {
  const transcript = messages.map((m) => `${m.role}: ${m.content}`).join('\n').slice(-32000);
  const user = previousSummary
    ? `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n新消息：\n${transcript}`
    : transcript;
  return providerText(provider, modelId, previousSummary ? SUMMARY_UPDATE_PROMPT : SUMMARY_PROMPT, user);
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
        .map((a) =>
          a.textSnippet
            ? `[File ${a.name} (${a.size})]\n\`\`\`\n${a.textSnippet}\n\`\`\``
            : `[Attachment: ${a.name} (${a.size}, ${a.kind})]`,
        )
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
    deepThinking ? '思考策略：先仔细推理关键约束与依据，再给出清晰可执行的结论。' : '',
    webSearch
      ? '联网能力：已开启联网检索。涉及实时新闻、版本更新、未知网址或外部文档时，主动调用 web_search / web_fetch 核实并引用来源。'
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return { sysNotes, msgs };
}

function toolDisplayLabel(name: string, args: Record<string, unknown>, lang: 'zh' | 'en'): string {
  const en = lang === 'en';
  switch (name) {
    case 'memory_recall':
      return en ? `Recall: ${String(args.query || '')}` : `检索记忆：${String(args.query || '')}`;
    case 'memory_read_lines':
      return en ? `Read ${String(args.file || '')}` : `读取记忆：${String(args.file || '')}`;
    case 'memory_note_today':
      return en ? 'Note in Today.md' : '记入今日记忆';
    case 'memory_propose':
      return en ? `Propose: ${String(args.title || '')}` : `长期记忆提案：${String(args.title || '')}`;
    case 'agent_time':
      return en ? 'Check time' : '查看时间';
    case 'agent_context':
      return en ? 'Load Agent OS context' : '读取 Agent OS 上下文';
    case 'agent_git_status':
      return en ? 'Check memory repo' : '检查记忆仓库状态';
    case 'mcp_list_tools':
      return en ? 'List MCP tools' : '列出 MCP 工具';
    case 'mcp_call':
      return en ? `MCP: ${String(args.tool || '')}` : `MCP 调用：${String(args.tool || '')}`;
    case 'web_search':
      return en ? `Web Search: ${String(args.query || '')}` : `联网搜索：${String(args.query || '')}`;
    case 'web_fetch':
      return en ? `Read URL: ${String(args.url || '')}` : `读取网页：${String(args.url || '')}`;
    case 'computer_list_devices':
      return en ? 'List Computers' : '检查已连电脑';
    case 'computer_list_files':
      return en ? `List Files: ${String(args.path || '.')}` : `查看电脑目录：${String(args.path || '.')}`;
    case 'computer_read_file':
      return en ? `Read File: ${String(args.path || '')}` : `读取电脑文件：${String(args.path || '')}`;
    case 'computer_run_command':
      return en ? `Request Cmd: ${String(args.command || '')}` : `申请执行命令：${String(args.command || '')}`;
    case 'computer_write_file':
      return en ? `Request Write: ${String(args.path || '')}` : `申请写入文件：${String(args.path || '')}`;
    case 'computer_run_agent':
      return en ? `Run ${String(args.agent || 'agent')}: ${String(args.prompt || '')}` : `让电脑上的 ${String(args.agent || 'agent')} 执行：${String(args.prompt || '')}`;
    default:
      return name;
  }
}

async function executeChatTool(
  name: string,
  args: Record<string, unknown>,
  defaultDeviceId: string | undefined,
  lang: 'zh' | 'en',
  res: Response,
  collectedSources: WebSource[],
  collectedTools: ChatToolEvent[],
  collectedProposals: MemoryProposal[],
  collectedActions: PendingDeviceAction[],
  provider: ApiProviderConfig,
  modelId: string,
): Promise<string> {
  const toolId = `tl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const evt: ChatToolEvent = {
    id: toolId,
    name,
    label: toolDisplayLabel(name, args, lang),
    status: 'running',
  };
  collectedTools.push(evt);
  writeSse(res, { type: 'tool', tool: evt });

  const finish = (status: ChatToolEvent['status'], summary: string, payload: unknown): string => {
    const idx = collectedTools.findIndex((t) => t.id === toolId);
    const updated: ChatToolEvent = { ...evt, status, summary };
    if (idx >= 0) collectedTools[idx] = updated;
    writeSse(res, { type: 'tool', tool: updated });
    return JSON.stringify(payload);
  };

  try {
    if (name === 'memory_recall') {
      const hits = await recallMemorySmart(
        String(args.query || ''),
        typeof args.limit === 'number' ? args.limit : 6,
        typeof args.prefix === 'string' ? args.prefix : undefined,
      );
      return finish('done', `${hits.length} 条命中`, { hits });
    }

    if (name === 'memory_read_lines') {
      const data = readMemoryLines(
        String(args.file || ''),
        Number(args.start) || 1,
        Number(args.end) || 30,
        Number(args.context) || 2,
      );
      return finish('done', `${data.startLine}-${data.endLine} 行`, data);
    }

    if (name === 'memory_note_today') {
      const out = noteToday(String(args.note || ''));
      return finish('done', '已写入 Today.md', out);
    }

    if (name === 'memory_propose') {
      const proposal = proposeMemory({
        title: String(args.title || '记忆更新'),
        change: String(args.change || ''),
        futureEffect: String(args.future_effect || ''),
        target: (String(args.target || 'continuity') as MemoryProposalTarget),
        sourceExcerpt: typeof args.source_excerpt === 'string' ? args.source_excerpt : undefined,
      });
      collectedProposals.push(proposal);
      writeSse(res, { type: 'proposal', proposal });
      return finish('awaiting_approval', '等待确认写入长期记忆', {
        proposalId: proposal.id,
        status: 'pending_user_confirmation',
        note: 'Proposal card shown to user. Wait for user confirmation on the card.',
      });
    }

    if (name === 'agent_time') {
      const t = serverTime();
      return finish('done', t.iso.slice(11, 19), t);
    }

    if (name === 'agent_context') {
      const ctx = getAgentContext();
      return finish('done', ctx.todayDate, ctx);
    }

    if (name === 'agent_git_status') {
      const s = getAgentGitStatus();
      return finish('done', s.ok ? (s.clean ? '工作区干净' : `${s.changed?.length || 0} 处未提交`) : '不是 git 仓库', s);
    }

    if (name === 'mcp_list_tools') {
      const wanted = typeof args.server === 'string' ? args.server.trim() : '';
      const servers = listMcpServers().filter(
        (srv) => srv.enabled && (!wanted || srv.id === wanted || srv.name === wanted),
      );
      const out: Array<{ server: string; tools?: { name: string; description?: string }[]; error?: string }> = [];
      for (const srv of servers) {
        try {
          const tools = await listMcpTools(srv);
          out.push({ server: srv.name, tools: tools.map((t) => ({ name: t.name, description: t.description })) });
        } catch (err) {
          out.push({ server: srv.name, error: err instanceof Error ? err.message : 'failed' });
        }
      }
      return finish('done', `${out.length} 个 MCP 服务`, { servers: out });
    }

    if (name === 'mcp_call') {
      const wanted = String(args.server || '').trim();
      const srv = listMcpServers().find(
        (s) => s.enabled && (s.id === wanted || s.name === wanted),
      );
      if (!srv) return finish('error', 'MCP 服务不存在', { error: 'server not found' });
      const tool = String(args.tool || '').trim();
      if (!tool) return finish('error', '缺少工具名', { error: 'missing tool' });
      const toolArgs =
        args.arguments && typeof args.arguments === 'object'
          ? (args.arguments as Record<string, unknown>)
          : {};
      try {
        const result = await callMcpTool(srv, tool, toolArgs);
        const text = JSON.stringify(result ?? null);
        return finish('done', `${srv.name} · ${tool}`, {
          result: text.length > 20000 ? `${text.slice(0, 20000)}…` : result,
        });
      } catch (err) {
        return finish('error', 'MCP 调用失败', { error: err instanceof Error ? err.message : 'failed' });
      }
    }

    if (name === 'web_search') {
      const q = String(args.query || '');
      const n = Number(args.limit) || 5;
      // 先用用户自己的 API key 原生搜索, 不支持或失败再退回 DuckDuckGo
      let items = await searchWithProvider(provider, modelId, q, n);
      const native = items.length > 0;
      if (!native) items = await searchInternet(q, n);
      for (const s of items) {
        if (!collectedSources.some((x) => x.url === s.url)) {
          collectedSources.push(s);
        }
      }
      if (collectedSources.length) {
        writeSse(res, { type: 'sources', sources: collectedSources });
      }
      return finish('done', `${items.length} 条结果${native ? '（API 自带搜索）' : ''}`, {
        results: items,
        source: native ? 'provider' : 'duckduckgo',
      });
    }

    if (name === 'web_fetch') {
      const page = await fetchWebPageText(String(args.url || ''));
      if (!collectedSources.some((x) => x.url === page.url)) {
        collectedSources.push({ title: page.title, url: page.url });
        writeSse(res, { type: 'sources', sources: collectedSources });
      }
      return finish('done', page.title.slice(0, 40), page);
    }

    if (name === 'computer_list_devices') {
      const devices = listComputersSummary();
      return finish('done', `${devices.length} 台设备`, { devices });
    }

    if (name === 'computer_list_files') {
      {
        const denied = denyRead(chatControlMode());
        if (denied) return finish('error', denied, { error: 'chat control mode: off' });
      }
      const devId = typeof args.device_id === 'string' && args.device_id ? args.device_id : defaultDeviceId;
      const listing = await listComputerFiles(devId, String(args.path || '.'));
      const count = listing.node.dirs.length + listing.node.files.length;
      return finish('done', `${listing.deviceName} · ${count} 项`, listing);
    }

    if (name === 'computer_read_file') {
      {
        const denied = denyRead(chatControlMode());
        if (denied) return finish('error', denied, { error: 'chat control mode: off' });
      }
      const devId = typeof args.device_id === 'string' && args.device_id ? args.device_id : defaultDeviceId;
      const file = await readComputerFile(devId, String(args.path || ''));
      return finish('done', `${file.deviceName} · ${file.path}`, {
        ...file,
        content: file.content.slice(0, 8000),
      });
    }

    if (name === 'computer_run_command') {
      const rawTarget = (typeof args.device_id === 'string' && args.device_id.trim()) || defaultDeviceId || '';
      const all = rawTarget === '*' || rawTarget.toLowerCase() === 'all';
      const targets = all
        ? listComputersSummary()
            .filter((c) => !c.revoked && (c.transport === 'wss-agent' || c.transport === 'ssh'))
            .map((c) => c.id)
        : [rawTarget];
      if (!targets.length) {
        return finish('error', '没有在线电脑', { error: 'no online computers' });
      }
      const mode = chatControlMode();
      const denied = denyExec(mode);
      if (denied) return finish('error', denied, { error: `chat control mode: ${mode}` });

      const created: PendingDeviceAction[] = [];
      for (const devId of targets) {
        const action = createPendingDeviceAction({
          deviceId: devId,
          kind: 'command',
          command: String(args.command || ''),
          cwd: typeof args.cwd === 'string' ? args.cwd : undefined,
          reason: typeof args.reason === 'string' ? args.reason : undefined,
        });
        if (needsConfirmForExec(mode)) {
          created.push(action);
          collectedActions.push(action);
          writeSse(res, { type: 'device_action', action });
        } else {
          const done = await resolvePendingDeviceAction(action.id, true);
          collectedActions.push(done);
          writeSse(res, { type: 'device_action', action: done });
          created.push(done);
        }
      }
      if (needsConfirmForExec(mode)) {
        return finish('awaiting_approval', `${created.length} 台 · 等待确认`, {
          actionIds: created.map((a) => a.id),
          devices: created.map((a) => ({ id: a.id, deviceName: a.deviceName })),
          status: 'pending_user_approval',
          instruction:
            'Approval cards are shown. Tell the user which computers will run the command and ask them to confirm each card.',
        });
      }
      return finish(
        created.every((r) => r.status === 'done') ? 'done' : 'error',
        `${created.length} 台已执行`,
        { results: created.map((r) => ({ device: r.deviceName, status: r.status, exitCode: r.exitCode, output: (r.output || '').slice(0, 4000) })) },
      );
    }

    if (name === 'computer_run_agent') {
      const agentName = String(args.agent || 'claude');
      const prompt = String(args.prompt || '');
      if (!prompt) return finish('error', '缺少 prompt', { error: 'missing prompt' });
      const rawTarget = (typeof args.device_id === 'string' && args.device_id.trim()) || defaultDeviceId || '';
      const all = rawTarget === '*' || rawTarget.toLowerCase() === 'all';
      const targets = all
        ? listComputersSummary()
            .filter((c) => !c.revoked && c.transport === 'wss-agent')
            .map((c) => c.id)
        : [rawTarget];
      if (!targets.length) {
        return finish('error', '没有在线电脑', { error: 'no online wss computers' });
      }
      const mode = chatControlMode();
      const denied = denyExec(mode);
      if (denied) return finish('error', denied, { error: `chat control mode: ${mode}` });

      const created: PendingDeviceAction[] = [];
      for (const devId of targets) {
        const action = createPendingDeviceAction({
          deviceId: devId,
          kind: 'run_agent',
          agent: agentName,
          command: prompt,
          cwd: typeof args.cwd === 'string' ? args.cwd : undefined,
          reason: typeof args.reason === 'string' ? args.reason : undefined,
        });
        if (needsConfirmForExec(mode)) {
          created.push(action);
          collectedActions.push(action);
          writeSse(res, { type: 'device_action', action });
        } else {
          const done = await resolvePendingDeviceAction(action.id, true);
          collectedActions.push(done);
          writeSse(res, { type: 'device_action', action: done });
          created.push(done);
        }
      }
      if (needsConfirmForExec(mode)) {
        return finish('awaiting_approval', `${created.length} 台 · ${agentName} 等待确认`, {
          actionIds: created.map((a) => a.id),
          devices: created.map((a) => ({ id: a.id, deviceName: a.deviceName })),
          status: 'pending_user_approval',
          instruction:
            'Approval cards are shown. Tell the user which computers will run the agent and ask them to confirm each card.',
        });
      }
      return finish(
        created.every((r) => r.status === 'done') ? 'done' : 'error',
        `${created.length} 台 · ${agentName} 已执行`,
        { results: created.map((r) => ({ device: r.deviceName, status: r.status, exitCode: r.exitCode, output: (r.output || '').slice(0, 4000) })) },
      );
    }

    if (name === 'computer_write_file') {
      const mode = chatControlMode();
      const denied = denyWrite(mode);
      if (denied) return finish('error', denied, { error: `chat control mode: ${mode}` });
      const devId = typeof args.device_id === 'string' && args.device_id ? args.device_id : defaultDeviceId;
      const action = createPendingDeviceAction({
        deviceId: devId,
        kind: 'write_file',
        path: String(args.path || ''),
        content: String(args.content || ''),
        reason: typeof args.reason === 'string' ? args.reason : undefined,
      });
      if (needsConfirmForWrite(mode)) {
        collectedActions.push(action);
        writeSse(res, { type: 'device_action', action });
        return finish('awaiting_approval', `${action.deviceName} · 等待确认写入`, {
          actionId: action.id,
          deviceName: action.deviceName,
          status: 'pending_user_approval',
          instruction: 'An approval card is shown. Explain the file edit and ask the user to confirm.',
        });
      }
      const done = await resolvePendingDeviceAction(action.id, true);
      collectedActions.push(done);
      writeSse(res, { type: 'device_action', action: done });
      return finish(
        done.status === 'done' ? 'done' : 'error',
        `${done.deviceName} · ${done.status === 'done' ? '已写入' : '写入失败'}`,
        { device: done.deviceName, status: done.status, output: (done.output || '').slice(0, 2000) },
      );
    }

    return finish('error', 'Unknown tool', { error: `Unknown tool: ${name}` });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Tool execution error';
    return finish('error', msg.slice(0, 60), { error: msg });
  }
}

// 第三方网关（opencode）额外的头：Bearer + 会话 id；官方端点不需要
function gatewaySessionHeaders(url: string, sessionId?: string): Record<string, string> {
  if (!url.includes('opencode.ai')) return {};
  return { 'x-opencode-session': sessionId || crypto.randomUUID() };
}

function gatewayBearer(url: string, apiKey: string): Record<string, string> {
  return url.includes('opencode.ai') ? { authorization: `Bearer ${apiKey}` } : {};
}

// 第三方 Anthropic 兼容网关（如 opencode）认 Authorization: Bearer；官方 Anthropic 只认 x-api-key
function anthropicAuthHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
  };
  if (!apiKey.startsWith('sk-ant-')) headers.authorization = `Bearer ${apiKey}`;
  return headers;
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
  };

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
    computerSummaryBlock,
    deepThinking,
    webSearch,
    modelId,
    contextOverride,
    contextSummaryBlock,
    attachments,
  );
  const clampedTemp = Math.max(0, Math.min(2, Number(temperature) || 0.7));

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const ac = new AbortController();
  req.on('close', () => ac.abort());
  const start = performance.now();

  const toolSpecs = buildToolSpecs({
    companionMode: Boolean(companionMode),
    webSearch: Boolean(webSearch),
    allowComputer: true,
    mcp: listMcpServers().some((srv) => srv.enabled),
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
    writeSse(res, {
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
    res.end();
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
                writeSse(res, { type: 'sources', sources: collectedSources });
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
          writeSse(res, {
            type: 'error',
            message: `HTTP ${upstream.status}${errBody ? `: ${errBody.slice(0, 260)}` : ''}`,
          });
          res.end();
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
              writeSse(res, { type: 'delta', content: fullContent, reasoning: fullReasoning });
            }
            if (delta?.content) {
              stepText += delta.content;
              fullContent += delta.content;
              writeSse(res, {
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
          writeSse(res, {
            type: 'error',
            message: `HTTP ${upstream.status}${errBody ? `: ${errBody.slice(0, 260)}` : ''}`,
          });
          res.end();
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
                writeSse(res, { type: 'delta', content: fullContent, reasoning: fullReasoning });
              } else if (delta?.type === 'text_delta' && delta.text) {
                stepText += delta.text;
                fullContent += delta.text;
                if (cur) cur.text += delta.text;
                writeSse(res, {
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
          writeSse(res, {
            type: 'error',
            message: `HTTP ${upstream.status}${errBody ? `: ${errBody.slice(0, 260)}` : ''}`,
          });
          res.end();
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
              writeSse(res, {
                type: 'delta',
                content: fullContent,
                reasoning: fullReasoning || undefined,
              });
            } else if (evt.type === 'response.reasoning_summary_text.delta' && typeof evt.delta === 'string') {
              fullReasoning += evt.delta;
              writeSse(res, { type: 'delta', content: fullContent, reasoning: fullReasoning });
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
        writeSse(res, {
          type: 'error',
          message: `HTTP ${upstream.status}${errBody ? `: ${errBody.slice(0, 260)}` : ''}`,
        });
        res.end();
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
            writeSse(res, {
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
      writeSse(res, {
        type: 'error',
        message: err instanceof Error ? err.message : 'Upstream request failed',
      });
    }
    res.end();
  }
}

export async function handleCompanionPreviewRoute(req: Request, res: Response) {
  const {
    userText = '',
    webSearch = false,
    companionMode = true,
    targetDeviceId,
    lang = 'zh',
  } = req.body as {
    userText?: string;
    webSearch?: boolean;
    companionMode?: boolean;
    targetDeviceId?: string;
    lang?: 'zh' | 'en';
  };
  const en = lang === 'en';
  const start = performance.now();

  const toolEvents: ChatToolEvent[] = [];
  let sources: WebSource[] = [];
  const memoryProposals: MemoryProposal[] = [];
  const deviceActions: PendingDeviceAction[] = [];

  const text = userText.trim();
  const lines: string[] = [];
  const reasoningParts: string[] = [];

  // 1. Real Living-Agent-OS wake & recall
  if (companionMode) {
    const { recalledHits } = wakeAndBuildCompanionPrompt(text, lang);
    toolEvents.push({
      id: `tl-mem-${Date.now().toString(36)}`,
      name: 'memory_recall',
      label: en ? `Recall: ${text.slice(0, 24)}` : `唤醒并检索记忆`,
      status: 'done',
      summary: en ? `${recalledHits.length} hits` : `${recalledHits.length} 条命中`,
    });
    reasoningParts.push(
      en
        ? `1. Woke Living-Agent-OS memory home (${recalledHits.length} recall hits).`
        : `1. 已唤醒 Living-Agent-OS 记忆主页（检索命中 ${recalledHits.length} 条）。`,
    );

    if (recalledHits.length > 0) {
      lines.push(
        en
          ? `**Recalled from memory:**\n${recalledHits.map((h) => `- \`${h.file}:${h.line}\` ${h.text}`).join('\n')}`
          : `**从长期记忆中想起：**\n${recalledHits.map((h) => `- \`${h.file}:${h.line}\` ${h.text}`).join('\n')}`,
      );
    }

    // Detect explicit remember/preference intent -> create real reviewable proposal or Today note
    if (/记住|偏好|喜欢|以后|别再|习惯|remember|prefer/i.test(text)) {
      const prop = proposeMemory({
        title: text.slice(0, 32),
        change: text,
        futureEffect: en
          ? 'Apply this user preference in future conversations.'
          : '在后续所有对话中记住并遵循主人的这条偏好/约定。',
        target: 'continuity',
        sourceExcerpt: text,
      });
      memoryProposals.push(prop);
      toolEvents.push({
        id: `tl-prop-${Date.now().toString(36)}`,
        name: 'memory_propose',
        label: en ? 'Propose durable memory' : '生成长期记忆提案',
        status: 'awaiting_approval',
        summary: prop.targetPath,
      });
      lines.push(
        en
          ? 'I drafted a durable memory proposal below — click **Confirm** to write it into `MemoryPack/`.'
          : '我已整理好一条长期记忆提案，点击下方卡片的**「确认写入长期记忆」**就会永久写进记忆库。',
      );
    } else if (text.length >= 6) {
      noteToday(`对话记录：${text.slice(0, 120)}`);
      toolEvents.push({
        id: `tl-note-${Date.now().toString(36)}`,
        name: 'memory_note_today',
        label: en ? 'Append Today.md' : '记入今日工作记忆',
        status: 'done',
        summary: 'Brain/Today.md',
      });
    }
  }

  // 2. Real Live Internet Search when webSearch is ON
  if (webSearch && text) {
    sources = await searchInternet(text, 4);
    toolEvents.push({
      id: `tl-web-${Date.now().toString(36)}`,
      name: 'web_search',
      label: en ? `Web search: ${text.slice(0, 24)}` : `实时联网搜索`,
      status: sources.length ? 'done' : 'error',
      summary: en ? `${sources.length} sources` : `${sources.length} 个来源`,
    });
    reasoningParts.push(
      en
        ? `2. Queried live web search (${sources.length} sources returned).`
        : `2. 已实时检索互联网（获取 ${sources.length} 个来源）。`,
    );
    if (sources.length) {
      lines.push(
        en
          ? `**Live Internet Results:**\n${sources
              .map((s, i) => `${i + 1}. [${s.title}](${s.url})${s.snippet ? ` — ${s.snippet}` : ''}`)
              .join('\n')}`
          : `**实时联网检索结果：**\n${sources
              .map((s, i) => `${i + 1}. **${s.title}**${s.snippet ? ` — ${s.snippet}` : ''}`)
              .join('\n')}`,
      );
    }
  }

  // 3. Real Computer Status / Action check
  if (/电脑|主机|设备|文件|目录|命令|磁盘|进程|cpu|内存|ls|pwd|df|computer|file|device|shell|run/i.test(text)) {
    const devs = listComputersSummary();
    const target =
      (targetDeviceId ? devs.find((d) => d.id === targetDeviceId) : null) ||
      devs.find((d) => d.transport !== 'demo') ||
      devs[0];
    toolEvents.push({
      id: `tl-dev-${Date.now().toString(36)}`,
      name: 'computer_list_devices',
      label: en ? 'Inspect Sinan computers' : '检查司南电脑节点',
      status: 'done',
      summary: target ? `${target.name} (${target.transport})` : `${devs.length} devices`,
    });
    reasoningParts.push(
      en
        ? `3. Inspected ${devs.length} configured computers (${target?.name || 'none'} active).`
        : `3. 已检查 ${devs.length} 台电脑节点（目标：${target?.name || '暂无'}）。`,
    );

    if (target) {
      if (target.transport !== 'demo' && /查看|列出|目录|files|ls/i.test(text)) {
        try {
          const listing = await listComputerFiles(target.id, '.');
          const dirs = listing.node.dirs.slice(0, 8).map((d) => `📁 ${d.name}/`);
          const files = listing.node.files.slice(0, 8).map((f) => `📄 ${f.name} (${f.size})`);
          lines.push(
            en
              ? `**Files on \`${target.name}\` (\`${listing.path}\`):**\n${[...dirs, ...files].join('\n') || '(empty)'}`
              : `**电脑 \`${target.name}\` 目录 (\`${listing.path}\`)：**\n${[...dirs, ...files].join('\n') || '（空目录）'}`,
          );
        } catch (err) {
          lines.push(
            en
              ? `Tried inspecting \`${target.name}\`: ${err instanceof Error ? err.message : 'unavailable'}`
              : `尝试读取 \`${target.name}\` 目录失败：${err instanceof Error ? err.message : '连接不可用'}`,
          );
        }
      } else if (/执行|运行|磁盘|状态|df|uname|ps|uptime|cmd/i.test(text)) {
        const sampleCmd = /磁盘|df/i.test(text) ? 'df -h' : 'uname -a && uptime';
        const act = createPendingDeviceAction({
          deviceId: target.id,
          kind: 'command',
          command: sampleCmd,
          reason: en ? 'Inspect host system status' : '查看电脑实时运行状态',
        });
        deviceActions.push(act);
        toolEvents.push({
          id: `tl-act-${Date.now().toString(36)}`,
          name: 'computer_run_command',
          label: `${target.name} · ${sampleCmd}`,
          status: 'awaiting_approval',
          summary: en ? 'Awaiting approval' : '等待批准执行',
        });
      } else {
        lines.push(
          en
            ? `Currently visible computer: **${target.name}** (\`${target.transport}\`, status: \`${target.status}\`).${
                target.transport === 'demo'
                  ? ' Add a real computer via Devices → Add (WSS Agent / SSH) for live commands & file edits.'
                  : ''
              }`
            : `当前识别到电脑节点：**${target.name}**（通道：\`${target.transport}\`，状态：\`${target.status}\`）。${
                target.transport === 'demo'
                  ? '（目前还是演示节点，在「设备 → 添加」配对真实电脑 WSS Agent 或 SSH 后即可真机操作）'
                  : ''
              }`,
        );
      }
    }
  }

  if (lines.length === 0) {
    lines.push(
      en
        ? `I'm here! Memory home is awake and today's context has been noted.\n\n- **No LLM API key is filled yet**, so conversational reasoning is in preview mode.\n- Add any provider key in **Settings → API & Models** (DeepSeek / OpenAI / Anthropic / OpenRouter / Kimi / etc.) to enable full multi-step AI conversations with live web search and computer control.`
        : `我在呢！Living-Agent-OS 记忆主页已唤醒，你的这句对话也已记入今日工作记忆（\`Brain/Today.md\`）。\n\n- **当前供应商尚未填写 API Key**，对话生成处于本地预览模式（但**长期记忆检索/提案、实时联网搜索、电脑节点检查**均已真实生效）。\n- 在「设置 → API 与模型」填入任意一家供应商的 Key 后，即可由大模型自主规划多轮记忆回忆、联网调研与电脑操作。`,
    );
  }

  res.json({
    content: lines.join('\n\n'),
    reasoning: reasoningParts.length ? reasoningParts.join('\n') : undefined,
    sources: sources.length ? sources : undefined,
    toolEvents: toolEvents.length ? toolEvents : undefined,
    memoryProposals: memoryProposals.length ? memoryProposals : undefined,
    deviceActions: deviceActions.length ? deviceActions : undefined,
    durationMs: Math.round(performance.now() - start),
  });
}

export async function testProviderConnection(
  provider: ApiProviderConfig,
  lang: 'zh' | 'en' = 'zh',
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const en = lang === 'en';
  const stored = getProviderInternal(provider.id);
  const apiKey = provider.apiKey?.trim() || stored?.apiKey || '';
  const baseUrl = normalizeBase(provider.baseUrl || stored?.baseUrl || '');

  if (!baseUrl) {
    return { ok: false, latencyMs: 0, message: en ? 'Missing Base URL' : '缺少 Base URL' };
  }
  if (!apiKey) {
    return {
      ok: false,
      latencyMs: 0,
      message: en ? 'Enter API key to run live check' : '请先填写 API Key 再执行连通测试',
    };
  }

  try {
    await assertSafeExternalUrl(baseUrl);
  } catch (err) {
    return {
      ok: false,
      latencyMs: 0,
      message: err instanceof Error ? err.message : 'Unsafe URL',
    };
  }

  const start = performance.now();
  try {
    let url = '';
    const headers: Record<string, string> = {};
    let method: 'GET' | 'POST' = 'GET';
    let body: string | undefined;

    if (provider.protocol === 'openai-chat' || provider.protocol === 'openai-responses') {
      url = `${baseUrl}/models`;
      headers.Authorization = `Bearer ${apiKey}`;
      Object.assign(headers, gatewaySessionHeaders(url));
    } else if (provider.protocol === 'anthropic-messages') {
      url = baseUrl.endsWith('/messages')
        ? baseUrl
        : baseUrl.endsWith('/v1')
          ? `${baseUrl}/messages`
          : `${baseUrl}/v1/messages`;
      method = 'POST';
      headers['Content-Type'] = 'application/json';
      Object.assign(headers, anthropicAuthHeaders(apiKey));
      Object.assign(headers, gatewaySessionHeaders(url));
      body = JSON.stringify({
        model: provider.models[0]?.id || 'claude-sonnet-4-5',
        max_tokens: 4,
        messages: [{ role: 'user', content: 'ping' }],
      });
    } else {
      // Gemini 没有稳定的 models 列表接口（自建网关常见 404），用一次 1 token 的生成请求探活
      const model = provider.models[0]?.id || 'gemini-2.5-flash';
      url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      method = 'POST';
      headers['Content-Type'] = 'application/json';
      Object.assign(headers, gatewayBearer(url, apiKey));
      Object.assign(headers, gatewaySessionHeaders(url));
      body = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 1 } });
    }

    await assertSafeExternalUrl(url);
    const res = await fetch(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(10000),
    });
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      upsertProvider({ id: provider.id, lastTested: `${latencyMs}ms`, lastTestOk: false });
      return {
        ok: false,
        latencyMs,
        message: `HTTP ${res.status} ${txt.slice(0, 120)}`.trim(),
      };
    }
    upsertProvider({ id: provider.id, lastTested: `${latencyMs}ms`, lastTestOk: true });
    return {
      ok: true,
      latencyMs,
      message: en ? `Connected · ${latencyMs}ms` : `连接成功 · ${latencyMs}ms`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    upsertProvider({ id: provider.id, lastTested: 'ERR', lastTestOk: false });
    return {
      ok: false,
      latencyMs,
      message: err instanceof Error ? err.message : en ? 'Connection failed' : '连接失败',
    };
  }
}
