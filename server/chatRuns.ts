import crypto from 'node:crypto';
import type { Request, Response } from 'express';

/**
 * 可续传的 SSE 运行。
 *
 * 一次生成（模型回答 / 本机 agent 回答）的生命周期不再绑在 HTTP 连接上：
 * 连接断了，生成继续；客户端拿着 runId + 最后一个事件 id 重新连上来，
 * 服务端先补发缺失的事件，再接上实时流。
 */

export interface SseSink {
  write(obj: unknown): void;
  end(): void;
}

interface RunEvent {
  id: number;
  data: string;
}

export interface ChatRun {
  id: string;
  events: RunEvent[];
  subscribers: Set<Response>;
  ended: boolean;
  nextId: number;
  createdAt: number;
  /** 没有订阅者时用来超时中止生成，避免关了页面还在烧 token */
  idleTimer: NodeJS.Timeout | null;
  onAbort: (() => void) | null;
}

const RUNS = new Map<string, ChatRun>();
const MAX_RUNS = 24;
/** 完成的 run 保留多久，方便断线后补上 done 事件 */
const DONE_TTL_MS = 10 * 60_000;
/** 没有任何客户端连着多久后中止生成 */
const IDLE_ABORT_MS = 10 * 60_000;
const HEARTBEAT_MS = 15_000;

export function sanitizeRunId(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value.trim())
    ? value.trim()
    : '';
}

export function newRunId(): string {
  return crypto.randomUUID();
}

export function getRun(id: string): ChatRun | null {
  return RUNS.get(id) || null;
}

function evictOldRuns() {
  if (RUNS.size <= MAX_RUNS) return;
  const done = [...RUNS.values()].filter((r) => r.ended).sort((a, b) => a.createdAt - b.createdAt);
  for (const run of done) {
    if (RUNS.size <= MAX_RUNS) break;
    RUNS.delete(run.id);
  }
}

export function createRun(id: string): ChatRun {
  const run: ChatRun = {
    id,
    events: [],
    subscribers: new Set(),
    ended: false,
    nextId: 0,
    createdAt: Date.now(),
    idleTimer: null,
    onAbort: null,
  };
  RUNS.set(id, run);
  evictOldRuns();
  return run;
}

export function runSink(run: ChatRun): SseSink {
  return {
    write: (obj) => emitRun(run, obj),
    end: () => finishRun(run),
  };
}

function broadcast(run: ChatRun, payload: string) {
  for (const res of run.subscribers) {
    try {
      res.write(payload);
    } catch {
      run.subscribers.delete(res);
    }
  }
}

export function emitRun(run: ChatRun, obj: unknown) {
  if (run.ended) return;
  const data = JSON.stringify(obj);
  const id = ++run.nextId;
  const last = run.events[run.events.length - 1];
  // delta 事件带的是累积全文，旧的直接丢掉，否则缓存会随回答长度平方增长
  if (last && last.data.startsWith('{"type":"delta"') && data.startsWith('{"type":"delta"')) {
    last.id = id;
    last.data = data;
  } else {
    run.events.push({ id, data });
  }
  broadcast(run, `id: ${id}\ndata: ${data}\n\n`);
}

function clearIdleTimer(run: ChatRun) {
  if (run.idleTimer) {
    clearTimeout(run.idleTimer);
    run.idleTimer = null;
  }
}

function armIdleTimer(run: ChatRun) {
  clearIdleTimer(run);
  if (run.ended || run.subscribers.size > 0) return;
  run.idleTimer = setTimeout(() => {
    if (run.ended || run.subscribers.size > 0) return;
    run.onAbort?.();
  }, IDLE_ABORT_MS);
  run.idleTimer.unref?.();
}

export function finishRun(run: ChatRun) {
  if (run.ended) return;
  run.ended = true;
  clearIdleTimer(run);
  for (const res of run.subscribers) {
    try {
      res.end();
    } catch {
      // ignore
    }
  }
  run.subscribers.clear();
  const ttl = setTimeout(() => {
    if (RUNS.get(run.id) === run) RUNS.delete(run.id);
  }, DONE_TTL_MS);
  ttl.unref?.();
}

export function abortRun(run: ChatRun) {
  run.onAbort?.();
  finishRun(run);
}

/** 客户端主动停止（不是断线）：中止上游，并让事件流收尾 */
export function stopRun(id: string): boolean {
  const run = RUNS.get(id);
  if (!run || run.ended) return false;
  abortRun(run);
  return true;
}

export function runEventCount(run: ChatRun): number {
  return run.events.length;
}

function lastEventIdOf(req: Request): number {
  const q = Number(req.query?.after ?? req.query?.lastEventId ?? NaN);
  if (Number.isFinite(q) && q >= 0) return Math.floor(q);
  const header = req.header('last-event-id');
  const n = Number(header);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

/**
 * 把一个 HTTP 响应接到 run 上：先补发 after 之后的事件，再持续推送。
 * 连接断开只是取消订阅，不会中止生成。
 */
export function attachRun(run: ChatRun, req: Request, res: Response): void {
  if (!res.headersSent) {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-Run-Id', run.id);
  }
  res.flushHeaders?.();

  const after = lastEventIdOf(req);
  for (const ev of run.events) {
    if (ev.id <= after) continue;
    try {
      res.write(`id: ${ev.id}\ndata: ${ev.data}\n\n`);
    } catch {
      return;
    }
  }

  if (run.ended) {
    try {
      res.end();
    } catch {
      // ignore
    }
    return;
  }

  run.subscribers.add(res);
  clearIdleTimer(run);

  const heartbeat = setInterval(() => {
    try {
      res.write(': keep-alive\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  const detach = () => {
    clearInterval(heartbeat);
    run.subscribers.delete(res);
    armIdleTimer(run);
  };
  req.on('close', detach);
  res.on('close', detach);
}
