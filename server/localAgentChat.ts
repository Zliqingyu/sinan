import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  attachRun,
  createRun,
  getRun,
  newRunId,
  runSink,
  sanitizeRunId,
} from './chatRuns.ts';

const SPECS = [
  { id: 'claude', name: 'Claude Code', bin: 'claude' },
  { id: 'pi', name: 'pi', bin: 'pi' },
  { id: 'codex', name: 'Codex', bin: 'codex' },
  { id: 'gemini', name: 'Gemini CLI', bin: 'gemini' },
  { id: 'opencode', name: 'OpenCode', bin: 'opencode' },
  { id: 'grok', name: 'Grok Build', bin: 'grok' },
  { id: 'kimi', name: 'Kimi Code', bin: 'kimi' },
  { id: 'copilot', name: 'Copilot CLI', bin: 'copilot' },
  { id: 'dsh', name: 'DSH', bin: 'dsh' },
  { id: 'omp', name: 'Oh My Pi', bin: 'omp' },
  { id: 'agy', name: 'Antigravity CLI', bin: 'agy' },
  { id: 'mcode', name: 'MiniMax Code', bin: 'mcode' },
  { id: 'hermes', name: 'Hermes', bin: 'hermes' },
];

export interface LocalAgent {
  id: string;
  name: string;
  path: string;
}

function which(bin: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(process.platform === 'win32' ? 'where' : 'which', [bin], { timeout: 3000 }, (err, stdout) => {
      if (err || !stdout.trim()) resolve('');
      else resolve(stdout.trim().split(/\r?\n/)[0]);
    });
  });
}

export async function listLocalAgents(): Promise<LocalAgent[]> {
  const out: LocalAgent[] = [];
  for (const spec of SPECS) {
    const p = await which(spec.bin);
    if (p) out.push({ id: spec.id, name: spec.name, path: p });
  }
  return out;
}

function encodePiProject(cwd: string): string {
  const clean = cwd.replace(/\/+$/, '');
  return '--' + clean.replace(/^\//, '').replace(/\//g, '-') + '--';
}

function latestPiSession(cwd: string, sinceMs: number): string {
  try {
    const dir = path.join(os.homedir(), '.pi', 'agent', 'sessions', encodePiProject(cwd));
    let best: { full: string; mtime: number; name: string } | null = null;
    for (const n of fs.readdirSync(dir)) {
      if (!n.endsWith('.jsonl')) continue;
      const full = path.join(dir, n);
      const st = fs.statSync(full);
      if (st.mtimeMs < sinceMs - 5000) continue;
      if (!best || st.mtimeMs > best.mtime) best = { full, mtime: st.mtimeMs, name: n };
    }
    if (!best) return '';
    try {
      const first = JSON.parse(fs.readFileSync(best.full, 'utf8').split('\n')[0]);
      if (first && first.id) return String(first.id);
    } catch {
      // fall back to file name
    }
    const m = best.name.match(/_([0-9a-f-]{20,})\.jsonl$/i);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

function cliArgs(agentId: string, prompt: string, resumeId: string): string[] | null {
  if (agentId === 'claude') {
    return ['-p', prompt, '--output-format', 'stream-json', '--include-partial-messages', '--verbose', ...(resumeId ? ['--resume', resumeId] : [])];
  }
  if (agentId === 'pi') return ['-p', prompt, ...(resumeId ? ['--session', resumeId] : [])];
  if (agentId === 'codex') return resumeId ? ['exec', 'resume', resumeId, prompt] : ['exec', prompt];
  if (agentId === 'gemini') return ['-p', prompt, ...(resumeId ? ['--resume', resumeId] : [])];
  if (agentId === 'opencode') return ['run', ...(resumeId ? ['--session', resumeId] : []), prompt];
  if (agentId === 'grok') return ['-p', prompt, ...(resumeId ? ['-r', resumeId] : [])];
  if (agentId === 'kimi') return ['-p', prompt, ...(resumeId ? ['--session', resumeId] : [])];
  if (agentId === 'copilot') return ['-p', prompt, ...(resumeId ? ['-r', resumeId] : [])];
  if (agentId === 'omp') return ['-p', prompt, ...(resumeId ? ['--resume', resumeId] : [])];
  if (agentId === 'agy') return ['-p', prompt, ...(resumeId ? ['--conversation', resumeId] : [])];
  if (agentId === 'mcode') return ['exec', ...(resumeId ? ['--session', resumeId] : []), prompt];
  if (agentId === 'dsh') return ['headless', ...(resumeId ? ['--session-id', resumeId] : []), prompt];
  if (agentId === 'hermes') return ['-z', prompt, ...(resumeId ? ['--resume', resumeId] : [])];
  return null;
}

/** 用本机安装的 CLI agent 直接聊天；不经过模型 API。 */
export async function handleLocalAgentStream(req: Request, res: Response): Promise<void> {
  const agentId = String(req.body?.agent || '');
  let prompt = String(req.body?.prompt || '').trim();
  // 附件已经在 hub 上落盘，把路径交给本机 CLI Agent 自己读
  const rawAtts = Array.isArray(req.body?.attachments) ? (req.body.attachments as unknown[]) : [];
  const attLines = rawAtts
    .map((a) => (a && typeof a === 'object' ? (a as Record<string, unknown>) : null))
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a.hubPath === 'string' && a.hubPath))
    .map((a) => `- ${String(a.name || 'file')}${a.kind === 'image' ? ' (image)' : ''}: ${String(a.hubPath)}`);
  if (attLines.length) {
    prompt += `\n\n[附件已保存到本机，可直接读取]\n${attLines.join('\n')}`;
  }
  const resumeId = String(req.body?.resumeId || '').trim();
  const cwd = String(req.body?.cwd || '').trim() || os.homedir();
  if (!agentId || !prompt) {
    res.status(400).json({ error: 'Missing agent or prompt' });
    return;
  }
  const agent = (await listLocalAgents()).find((a) => a.id === agentId);
  if (!agent) {
    res.status(400).json({ error: 'Agent not installed on this computer' });
    return;
  }
  const args = cliArgs(agentId, prompt, resumeId);
  if (!args) {
    res.status(400).json({ error: 'Unsupported agent' });
    return;
  }

  // 与 /api/chat/stream 一样按 runId 续传：手机切后台/断线后能接回，不必重跑 agent
  const requestedRunId = sanitizeRunId(req.body?.runId);
  const existingRun = requestedRunId ? getRun(requestedRunId) : null;
  if (existingRun && !existingRun.ended) {
    attachRun(existingRun, req, res);
    return;
  }
  const run = createRun(requestedRunId || newRunId());
  const sink = runSink(run);
  attachRun(run, req, res);
  const send = (obj: unknown) => sink.write(obj);
  const started = Date.now();
  const child = spawn(agent.path, args, {
    cwd,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  let streamed = '';
  let sessionId = '';
  let buffer = '';
  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (agentId === 'claude') {
      try {
        const evt = JSON.parse(trimmed) as Record<string, unknown>;
        const sid = evt.session_id ? String(evt.session_id) : '';
        if (sid && !sessionId) {
          sessionId = sid;
          send({ type: 'agent_session', id: sid });
        }
        const event = evt.event as { type?: string; delta?: { type?: string; text?: string } } | undefined;
        if (event?.type === 'content_block_delta' && event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') {
          streamed += event.delta.text;
          send({ type: 'delta', content: streamed });
          return;
        }
        if (evt.type === 'assistant' && evt.message && Array.isArray((evt.message as { content?: unknown }).content)) {
          const text = ((evt.message as { content: Array<{ type?: string; text?: string }> }).content)
            .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text)
            .join('');
          if (text && !streamed) {
            streamed = text;
            send({ type: 'delta', content: streamed });
          }
        }
        return;
      } catch {
        // plain text below
      }
    }
    streamed += trimmed + '\n';
    send({ type: 'delta', content: streamed });
  };
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    output += chunk;
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      handleLine(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 1);
    }
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  const timer = setTimeout(() => {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }, 300_000);
  run.onAbort = () => {
    clearTimeout(timer);
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  };
  child.on('close', (code) => {
    clearTimeout(timer);
    if (buffer.trim()) handleLine(buffer);
    if (!sessionId && agentId === 'pi') {
      const found = latestPiSession(cwd, started);
      if (found) {
        sessionId = found;
        send({ type: 'agent_session', id: found });
      }
    }
    const content = streamed || output.trim();
    if (code === 0) send({ type: 'done', content });
    else send({ type: 'error', message: output.trim().slice(-500) || `Exited ${code}` });
    sink.end();
  });
  child.on('error', (err) => {
    clearTimeout(timer);
    send({ type: 'error', message: err.message });
    sink.end();
  });
}

export function getLocalHostMeta(): {
  id: string;
  hostname: string;
  os: 'Linux' | 'Windows' | 'macOS';
  arch: string;
  homedir: string;
  workdir: string;
} {
  const osName: 'Linux' | 'Windows' | 'macOS' =
    process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux';
  return {
    id: '__local__',
    hostname: os.hostname(),
    os: osName,
    arch: process.arch,
    homedir: os.homedir(),
    workdir: process.cwd(),
  };
}

/** 非流式调用本机 CLI Agent（供 Chat 工具 computer_run_agent 使用）。 */
export async function runLocalAgentOnce(
  agentId: string,
  prompt: string,
  cwd?: string,
  timeoutMs = 180_000,
): Promise<{ exitCode: number | null; output: string }> {
  const agent = (await listLocalAgents()).find((a) => a.id === agentId);
  if (!agent) {
    throw new Error(`本机未安装智能体 ${agentId}`);
  }
  const args = cliArgs(agentId, prompt, '');
  if (!args) {
    throw new Error(`不支持的智能体: ${agentId}`);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(agent.path, args, {
      cwd: cwd?.trim() || process.cwd() || os.homedir(),
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let rawOutput = '';
    let streamed = '';
    let buffer = '';

    const parseLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (agentId === 'claude') {
        try {
          const evt = JSON.parse(trimmed) as Record<string, unknown>;
          const event = evt.event as { type?: string; delta?: { type?: string; text?: string } } | undefined;
          if (event?.type === 'content_block_delta' && event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') {
            streamed += event.delta.text;
            return;
          }
          if (evt.type === 'assistant' && evt.message && Array.isArray((evt.message as { content?: unknown }).content)) {
            const text = (evt.message as { content: Array<{ type?: string; text?: string }> }).content
              .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
              .map((c) => c.text)
              .join('');
            if (text && !streamed) streamed = text;
          }
          return;
        } catch {
          // fall through
        }
      }
      streamed += trimmed + '\n';
    };

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      rawOutput += chunk;
      buffer += chunk;
      let idx: number;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        parseLine(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      rawOutput += chunk.toString('utf8');
    });

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }, timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (buffer.trim()) parseLine(buffer);
      resolve({
        exitCode: code,
        output: (streamed.trim() || rawOutput.trim()).slice(-12000),
      });
    });
  });
}
