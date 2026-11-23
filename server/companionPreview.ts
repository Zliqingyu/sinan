import type { Request, Response } from 'express';
import type {
  ApiProviderConfig,
  ChatToolEvent,
  MemoryProposal,
  PendingDeviceAction,
  WebSource,
} from '../src/types/sinan.ts';
import { createPendingDeviceAction, listComputerFiles, listComputersSummary } from './computerTools.ts';
import { assertSafeExternalUrl } from './crypto.ts';
import { getProviderInternal, upsertProvider } from './db.ts';
import { anthropicAuthHeaders, gatewayBearer, gatewaySessionHeaders, normalizeBase } from './gateway.ts';
import { estimateTokens } from './textUtils.ts';
import { noteToday, proposeMemory, wakeAndBuildCompanionPrompt } from './livingMemory.ts';
import { searchInternet } from './webTools.ts';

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
