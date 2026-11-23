import type { DatabaseSync } from 'node:sqlite';
import { recordMachineEvent } from './events.ts';

function durationMs(raw: unknown): number | undefined {
  const text = String(raw ?? '').trim();
  if (!text) return undefined;
  const match = text.match(/^([\d.]+)\s*(ms|s)?$/i);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  return Math.max(0, Math.round(match[2]?.toLowerCase() === 's' ? value * 1000 : value));
}

/**
 * Agent 上报的 sinan:event → Machine Event。
 * - 只接受已知结构；来源固定为 agent，trust=reported，风险固定 low。
 * - agent_chunk 文本、心跳、普通 running 状态不落库。
 * - 用消息 id 做持久去重。
 */
export function recordAgentSinanEvent(
  db: DatabaseSync,
  params: {
    deviceId: string;
    sessionId: string;
    agentTag?: string;
    msg: Record<string, unknown>;
  },
): void {
  try {
    const kind = String(params.msg.kind || '');
    const eventId = typeof params.msg.id === 'string' ? params.msg.id.trim() : '';
    const dedupeBase = eventId
      ? `agent:${params.deviceId}:${params.sessionId}:${eventId}`
      : '';
    const actorId = params.agentTag || params.sessionId || 'agent';
    const toolId = String(params.msg.toolId || '');
    const toolName = String(params.msg.name || params.msg.toolName || '');
    const occurredMs = Date.now();

    if (kind === 'tool_start') {
      recordMachineEvent(db, {
        deviceId: params.deviceId,
        actorType: 'agent',
        actorId,
        source: 'agent',
        kind: 'agent.tool.started',
        summary: 'Agent tool started',
        detail: { toolName, toolId },
        correlationId: params.sessionId,
        occurredMs,
        dedupeKey: dedupeBase ? `${dedupeBase}:tool-start` : '',
      });
      if (params.msg.wait) {
        recordMachineEvent(db, {
          deviceId: params.deviceId,
          actorType: 'agent',
          actorId,
          source: 'agent',
          kind: 'approval.proposed',
          summary: 'Agent proposed an approval request',
          detail: { toolId, toolName, wait: true },
          correlationId: params.sessionId,
          occurredMs,
          dedupeKey: dedupeBase ? `${dedupeBase}:approval-proposed` : '',
        });
      }
      return;
    }

    if (kind === 'tool_update') {
      const state = String(params.msg.state || '');
      if (state !== 'done' && state !== 'fail') return;
      recordMachineEvent(db, {
        deviceId: params.deviceId,
        actorType: 'agent',
        actorId,
        source: 'agent',
        kind: 'agent.tool.finished',
        executionResult: state === 'done' ? 'success' : 'failed',
        summary: 'Agent tool finished',
        detail: {
          toolName,
          toolId,
          state,
          durationMs: durationMs(params.msg.ms),
        },
        correlationId: params.sessionId,
        occurredMs,
        dedupeKey: dedupeBase ? `${dedupeBase}:tool-finished` : '',
      });
      return;
    }

    if (kind === 'sys' && params.msg.stopped) {
      recordMachineEvent(db, {
        deviceId: params.deviceId,
        actorType: 'agent',
        actorId,
        source: 'agent',
        kind: 'session.ended',
        summary: 'Agent session stopped',
        detail: { sessionId: params.sessionId, result: 'stopped' },
        correlationId: params.sessionId,
        occurredMs,
        // 会话结束是终态：同一设备/会话只保留一条，避免 agent 用新消息 id 重发
        dedupeKey: `session:${params.deviceId}:${params.sessionId}:ended`,
      });
    }
  } catch (err) {
    console.warn(
      '[machine-events] agent event hook failed:',
      err instanceof Error ? err.message : err,
    );
  }
}
