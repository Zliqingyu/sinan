import type {
  ApiProviderConfig,
  ChatToolEvent,
  MemoryProposal,
  MemoryProposalTarget,
  PendingDeviceAction,
  WebSource,
} from '../src/types/sinan.ts';
import type { SseSink } from './chatRuns.ts';
import {
  createPendingDeviceAction,
  listComputerFiles,
  isLocalTargetId,
  listComputersSummary,
  readComputerFile,
  resolvePendingDeviceAction,
} from './computerTools.ts';
import { getDbHandle, getKv, listDevices } from './db.ts';
import { resolveDevice } from './machine/identity.ts';
import {
  machineToolFacts,
  machineToolGet,
  machineToolKnowledgeSearch,
  machineToolNotePropose,
} from './machine/tools.ts';
import {
  getAgentContext,
  getAgentGitStatus,
  noteToday,
  proposeMemory,
  readMemoryLines,
  recallMemorySmart,
  serverTime,
} from './livingMemory.ts';
import { callMcpTool, listMcpTools } from './mcpClient.ts';
import { listMcpServers } from './mcpServers.ts';
import { fetchWebPageText, searchInternet, searchWithProvider } from './webTools.ts';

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
  return 'default';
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

export function writeSse(sink: SseSink, obj: unknown) {
  sink.write(obj);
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
    case 'machine_get':
      return en ? 'Read machine registry' : '读取机器档案';
    case 'machine_facts':
      return en ? `Read facts: ${String(args.section || 'all')}` : `读取机器事实：${String(args.section || '全部')}`;
    case 'machine_knowledge_search':
      return en ? `Search machine knowledge: ${String(args.query || '')}` : `检索机器知识：${String(args.query || '')}`;
    case 'machine_note_propose':
      return en ? `Propose knowledge: ${String(args.title || args.path || '')}` : `提交知识提案：${String(args.title || args.path || '')}`;
    default:
      return name;
  }
}
function resolveDeviceMachineId(devId: string): string | null {
  if (!devId) return null;
  const direct = resolveDevice(getDbHandle(), devId);
  if (direct.status === 'resolved') return direct.machineId;
  const matches = listDevices().filter((d) => d.id === devId || d.name === devId);
  if (matches.length === 1) {
    const resolved = resolveDevice(getDbHandle(), matches[0].id);
    if (resolved.status === 'resolved') return resolved.machineId;
  }
  return null;
}

/** 会话绑定机器后，computer_* 默认只能操作该机器；跨机器/批量需显式不绑定机器。 */
function machineScopeError(boundMachineId: string | undefined, devId: string): string | null {
  if (!boundMachineId) return null;
  if (!devId) return 'machine_device_required';
  if (devId === '*' || devId.toLowerCase() === 'all') return 'machine_batch_not_allowed';
  const machineId = resolveDeviceMachineId(devId);
  if (machineId !== boundMachineId) return 'device_outside_bound_machine';
  return null;
}

export async function executeChatTool(
  name: string,
  args: Record<string, unknown>,
  defaultDeviceId: string | undefined,
  lang: 'zh' | 'en',
  res: SseSink,
  collectedSources: WebSource[],
  collectedTools: ChatToolEvent[],
  collectedProposals: MemoryProposal[],
  collectedActions: PendingDeviceAction[],
  provider: ApiProviderConfig,
  modelId: string,
  clientPlatform: 'pc' | 'mobile' = 'pc',
  boundMachineId?: string,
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
      {
        const denied = denyRead(chatControlMode());
        if (denied) return finish('error', denied, { error: 'chat control mode: off' });
      }
      const wanted = typeof args.server === 'string' ? args.server.trim() : '';
      // 手机端不跑本机 stdio MCP，只能看到远程 HTTP / SSE
      const servers = listMcpServers().filter((srv) => {
        if (!srv.enabled) return false;
        if (clientPlatform === 'mobile' && srv.transport !== 'http' && srv.transport !== 'sse') return false;
        return !wanted || srv.id === wanted || srv.name === wanted;
      });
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
      {
        const mode = chatControlMode();
        const denied = denyExec(mode);
        if (denied) return finish('error', denied, { error: `chat control mode: ${mode}` });
      }
      const wanted = String(args.server || '').trim();
      const srv = listMcpServers().find((s) => {
        if (!s.enabled) return false;
        if (clientPlatform === 'mobile' && s.transport !== 'http' && s.transport !== 'sse') return false;
        return s.id === wanted || s.name === wanted;
      });
      if (!srv) {
        return finish('error', 'MCP 服务不存在或当前设备不支持', {
          error: 'server not found or unsupported on mobile',
        });
      }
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
      const devices = listComputersSummary(clientPlatform !== 'mobile').filter(
        (c) => !boundMachineId || resolveDeviceMachineId(c.id) === boundMachineId,
      );
      return finish('done', `${devices.length} 台设备`, { devices });
    }

    if (name === 'computer_list_files') {
      {
        const denied = denyRead(chatControlMode());
        if (denied) return finish('error', denied, { error: 'chat control mode: off' });
      }
      const allowLocal = clientPlatform !== 'mobile';
      const devId = typeof args.device_id === 'string' && args.device_id ? args.device_id : defaultDeviceId;
      if (!allowLocal && isLocalTargetId(devId)) {
        return finish('error', '手机端不支持操作本机', { error: 'Mobile client cannot target PC local host' });
      }
      const scopeError = machineScopeError(boundMachineId, devId || '');
      if (scopeError) return finish('error', '超出绑定机器范围', { error: scopeError });
      const listing = await listComputerFiles(devId, String(args.path || '.'), allowLocal);
      const count = listing.node.dirs.length + listing.node.files.length;
      return finish('done', `${listing.deviceName} · ${count} 项`, listing);
    }

    if (name === 'computer_read_file') {
      {
        const denied = denyRead(chatControlMode());
        if (denied) return finish('error', denied, { error: 'chat control mode: off' });
      }
      const allowLocal = clientPlatform !== 'mobile';
      const devId = typeof args.device_id === 'string' && args.device_id ? args.device_id : defaultDeviceId;
      if (!allowLocal && isLocalTargetId(devId)) {
        return finish('error', '手机端不支持读取本机', { error: 'Mobile client cannot target PC local host' });
      }
      const scopeError = machineScopeError(boundMachineId, devId || '');
      if (scopeError) return finish('error', '超出绑定机器范围', { error: scopeError });
      const file = await readComputerFile(devId, String(args.path || ''), allowLocal);
      return finish('done', `${file.deviceName} · ${file.path}`, {
        ...file,
        content: file.content.slice(0, 8000),
      });
    }

    if (name === 'computer_run_command') {
      const allowLocal = clientPlatform !== 'mobile';
      const rawTarget = (typeof args.device_id === 'string' && args.device_id.trim()) || defaultDeviceId || '';
      if (!allowLocal && isLocalTargetId(rawTarget)) {
        return finish('error', '手机端不支持操作本机', { error: 'Mobile client cannot target PC local host' });
      }
      const scopeError = machineScopeError(boundMachineId, rawTarget);
      if (scopeError) return finish('error', '超出绑定机器范围', { error: scopeError });
      const all = rawTarget === '*' || rawTarget.toLowerCase() === 'all';
      const targets = all
        ? listComputersSummary(allowLocal)
            .filter(
              (c) =>
                !c.revoked &&
                (c.transport === 'wss-agent' || c.transport === 'ssh' || (allowLocal && c.transport === 'local-host')),
            )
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
        const action = createPendingDeviceAction(
          {
            deviceId: devId,
            kind: 'command',
            command: String(args.command || ''),
            cwd: typeof args.cwd === 'string' ? args.cwd : undefined,
            reason: typeof args.reason === 'string' ? args.reason : undefined,
          },
          allowLocal,
        );
        if (needsConfirmForExec(mode)) {
          created.push(action);
          collectedActions.push(action);
          writeSse(res, { type: 'device_action', action });
        } else {
          const done = await resolvePendingDeviceAction(action.id, true, allowLocal, 'policy');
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
      const allowLocal = clientPlatform !== 'mobile';
      const agentName = String(args.agent || 'claude');
      const prompt = String(args.prompt || '');
      if (!prompt) return finish('error', '缺少 prompt', { error: 'missing prompt' });
      const rawTarget = (typeof args.device_id === 'string' && args.device_id.trim()) || defaultDeviceId || '';
      if (!allowLocal && isLocalTargetId(rawTarget)) {
        return finish('error', '手机端不支持调用本机智能体', { error: 'Mobile client cannot target PC local host' });
      }
      const scopeError = machineScopeError(boundMachineId, rawTarget);
      if (scopeError) return finish('error', '超出绑定机器范围', { error: scopeError });
      const all = rawTarget === '*' || rawTarget.toLowerCase() === 'all';
      const targets = all
        ? listComputersSummary(allowLocal)
            .filter((c) => !c.revoked && (c.transport === 'wss-agent' || (allowLocal && c.transport === 'local-host')))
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
        const action = createPendingDeviceAction(
          {
            deviceId: devId,
            kind: 'run_agent',
            agent: agentName,
            command: prompt,
            cwd: typeof args.cwd === 'string' ? args.cwd : undefined,
            reason: typeof args.reason === 'string' ? args.reason : undefined,
          },
          allowLocal,
        );
        if (needsConfirmForExec(mode)) {
          created.push(action);
          collectedActions.push(action);
          writeSse(res, { type: 'device_action', action });
        } else {
          const done = await resolvePendingDeviceAction(action.id, true, allowLocal, 'policy');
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
      const allowLocal = clientPlatform !== 'mobile';
      const mode = chatControlMode();
      const denied = denyWrite(mode);
      if (denied) return finish('error', denied, { error: `chat control mode: ${mode}` });
      const devId = typeof args.device_id === 'string' && args.device_id ? args.device_id : defaultDeviceId;
      if (!allowLocal && isLocalTargetId(devId)) {
        return finish('error', '手机端不支持写入本机', { error: 'Mobile client cannot target PC local host' });
      }
      const scopeError = machineScopeError(boundMachineId, devId || '');
      if (scopeError) return finish('error', '超出绑定机器范围', { error: scopeError });
      const action = createPendingDeviceAction(
        {
          deviceId: devId,
          kind: 'write_file',
          path: String(args.path || ''),
          content: String(args.content || ''),
          reason: typeof args.reason === 'string' ? args.reason : undefined,
        },
        allowLocal,
      );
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
      const done = await resolvePendingDeviceAction(action.id, true, allowLocal, 'policy');
      collectedActions.push(done);
      writeSse(res, { type: 'device_action', action: done });
      return finish(
        done.status === 'done' ? 'done' : 'error',
        `${done.deviceName} · ${done.status === 'done' ? '已写入' : '写入失败'}`,
        { device: done.deviceName, status: done.status, output: (done.output || '').slice(0, 2000) },
      );
    }

    if (name === 'machine_get') {
      if (!boundMachineId) return finish('error', '会话未绑定机器', { error: 'machine_not_bound' });
      const summary = machineToolGet(boundMachineId) as { name?: string };
      return finish('done', summary.name || 'machine', summary);
    }

    if (name === 'machine_facts') {
      if (!boundMachineId) return finish('error', '会话未绑定机器', { error: 'machine_not_bound' });
      const section = typeof args.section === 'string' ? args.section : '';
      return finish('done', section || '全部 section', machineToolFacts(boundMachineId, section));
    }

    if (name === 'machine_knowledge_search') {
      if (!boundMachineId) return finish('error', '会话未绑定机器', { error: 'machine_not_bound' });
      const payload = machineToolKnowledgeSearch(
        boundMachineId,
        args.query,
        args.limit,
      ) as { docs: unknown[] };
      return finish('done', `${payload.docs.length} 条 approved 知识`, payload);
    }

    if (name === 'machine_note_propose') {
      if (!boundMachineId) return finish('error', '会话未绑定机器', { error: 'machine_not_bound' });
      return finish('done', '已提交知识提案', machineToolNotePropose(boundMachineId, args));
    }

    return finish('error', 'Unknown tool', { error: `Unknown tool: ${name}` });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Tool execution error';
    return finish('error', msg.slice(0, 60), { error: msg });
  }
}
