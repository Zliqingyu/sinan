#!/usr/bin/env node
/**
 * Sinan benchmark harness — reproducible numbers for the comparison page.
 *
 * Measures, on this machine:
 *   - cold start (spawn -> /api/health 200)
 *   - idle RSS after 10s
 *   - first-token latency and total time for one chat turn (through the real proxy)
 *   - built web bundle size
 *
 * The chat measurement needs a provider key (BYOK); nothing is stored:
 *   SINAN_BENCH_API_KEY   provider key
 *   SINAN_BENCH_BASE_URL  OpenAI-compatible base (default: opencode go)
 *   SINAN_BENCH_MODEL     model id (default: deepseek-v4.1-flash)
 *
 * Usage: node scripts/bench.mjs            (JSON on stdout)
 *        node scripts/bench.mjs --pretty   (human summary)
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.SINAN_BENCH_PORT || 4311);
const BASE = `http://127.0.0.1:${PORT}`;
const PRETTY = process.argv.includes('--pretty');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHealth(timeoutMs = 20000) {
  const started = performance.now();
  while (performance.now() - started < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return performance.now() - started;
    } catch {
      /* not up yet */
    }
    await sleep(100);
  }
  throw new Error('server did not become healthy');
}

async function rssKb(pid) {
  try {
    const { readFile } = await import('node:fs/promises');
    const txt = await readFile(`/proc/${pid}/status`, 'utf8');
    const m = txt.match(/^VmRSS:\s+(\d+)\s+kB/m);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

async function dirSize(dir) {
  let total = 0;
  try {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) total += await dirSize(p);
      else total += (await stat(p)).size;
    }
  } catch {
    return 0;
  }
  return total;
}

async function api(pathname, opts = {}, token) {
  const res = await fetch(BASE + pathname, {
    ...opts,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`${pathname} -> ${res.status}`);
  return res;
}

async function measureChat(token, providerId, modelId) {
  const started = performance.now();
  const res = await api(
    '/api/chat/stream',
    {
      method: 'POST',
      body: JSON.stringify({
        providerId,
        modelId,
        companionMode: false,
        webSearch: false,
        history: [{ role: 'user', content: '只回复两个字：收到' }],
      }),
    },
    token,
  );
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let firstToken = null;
  let doneAt = null;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const line = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (!line) continue;
      let evt;
      try {
        evt = JSON.parse(line.slice(6));
      } catch {
        continue;
      }
      if (evt.type === 'delta' && firstToken === null) firstToken = performance.now() - started;
      if (evt.type === 'done') doneAt = performance.now() - started;
    }
    if (doneAt !== null) break;
  }
  return { firstTokenMs: firstToken, totalMs: doneAt };
}

const dataDir = await mkdtemp(path.join(tmpdir(), 'sinan-bench-'));
const results = {
  at: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}/${process.arch}`,
  coldStartMs: null,
  idleRssMb: null,
  bundleBytes: await dirSize(path.resolve('dist')),
  chat: null,
};

let child;
try {
  child = spawn(process.execPath, ['server.ts'], {
    env: { ...process.env, PORT: String(PORT), SINAN_DATA_DIR: dataDir, NODE_ENV: 'production' },
    stdio: 'ignore',
  });
  results.coldStartMs = Math.round(await waitForHealth());
  await sleep(10000);
  const rss = await rssKb(child.pid);
  results.idleRssMb = rss ? Math.round((rss / 1024) * 10) / 10 : null;

  const passcode = 'bench-pass-123';
  let token;
  try {
    const claim = await api('/api/auth/claim', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    token = (await claim.json()).token;
  } catch {
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    token = (await login.json()).token;
  }

  const key = (process.env.SINAN_BENCH_API_KEY || '').trim();
  if (key) {
    const baseUrl = process.env.SINAN_BENCH_BASE_URL || 'https://opencode.ai/inference/go/openai/v1';
    const modelId = process.env.SINAN_BENCH_MODEL || 'deepseek-v4.1-flash';
    await api(
      '/api/providers',
      {
        method: 'POST',
        body: JSON.stringify({
          id: 'bench',
          name: 'bench',
          protocol: 'openai-chat',
          baseUrl,
          apiKey: key,
          enabled: true,
          models: [{ id: modelId }],
        }),
      },
      token,
    );
    results.chat = {
      model: modelId,
      baseUrl,
      ...(await measureChat(token, 'bench', modelId)),
    };
  }
} finally {
  if (child) child.kill('SIGTERM');
  await rm(dataDir, { recursive: true, force: true }).catch(() => {});
}

if (PRETTY) {
  console.log(`Sinan benchmark @ ${results.at} (Node ${results.node}, ${results.platform})`);
  console.log(`  cold start       ${results.coldStartMs} ms`);
  console.log(`  idle RSS         ${results.idleRssMb ?? 'n/a'} MB`);
  console.log(`  web bundle       ${(results.bundleBytes / 1024).toFixed(0)} KB`);
  if (results.chat) {
    console.log(`  first token      ${Math.round(results.chat.firstTokenMs ?? -1)} ms (${results.chat.model})`);
    console.log(`  full turn        ${Math.round(results.chat.totalMs ?? -1)} ms`);
  } else {
    console.log('  chat             skipped (set SINAN_BENCH_API_KEY)');
  }
} else {
  console.log(JSON.stringify(results, null, 2));
}
