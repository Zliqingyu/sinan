# Benchmark — Sinan vs. the usual suspects

The point of this page is the method, not the bragging: everything here can be re-run on your own machine with `node scripts/bench.mjs`.

**Measured 2026-11-21** on a VPS (Linux x64, Node v22.23.5), provider = z.ai `glm-5.3-flash` over the public internet.

## Our numbers

| Metric | Value | How |
|---|---|---|
| Cold start (spawn → `/api/health` 200) | **595–613 ms** | `scripts/bench.mjs` |
| Idle RSS (after 10 s, no requests) | **107–113 MB** | `/proc/<pid>/status` |
| Built web bundle (`dist/`, uncompressed) | **1.37 MB** (main JS 893 KB / 233 KB gzip) | `vite build` |
| First token, end-to-end through Sinan | **2.5–3.4 s** | SSE `delta` event |
| Same prompt, direct to the provider | **2.2–2.9 s** | streaming call, no proxy |
| Proxy overhead | **≈ 0.3–0.5 s** | difference above |
| Full turn (two-character reply) | **2.8–4.0 s** | SSE `done` event |

Provider latency dominates; the proxy itself is a few hundred milliseconds, including the companion/system prompt assembly.

## Competitors — not measured here (yet)

| Product | Kind | Why not measured |
|---|---|---|
| Chatbox | Electron desktop | needs a desktop session + manual provider setup |
| Cherry Studio | Electron desktop | same |
| Khoj | self-hosted server | needs Docker + embeddings + vector DB |
| LibreChat | self-hosted server | needs MongoDB |

I would rather leave these blank than publish invented numbers. If you install one of them, the same three metrics apply: **cold start, idle RSS, first-token latency with the same provider and prompt**.

## Reproduce

```bash
# 1. build the web bundle so the size number is meaningful
bun install && bun run build

# 2. run the harness (nothing is written outside a temp dir)
SINAN_BENCH_API_KEY=... \
SINAN_BENCH_BASE_URL=https://api.z.ai/api/coding/paas/v4 \
SINAN_BENCH_MODEL=glm-5.3-flash \
node scripts/bench.mjs --pretty
```

Without `SINAN_BENCH_API_KEY` it still reports cold start, idle RSS and bundle size; the chat rows are skipped.

## Caveats

- Numbers are network-bound. Run the competitor on the **same machine, same provider, same prompt** or the comparison means nothing.
- RSS is the Node server only; a desktop-shell build would add the UI process.
- The bench server uses `NODE_ENV=production` and a temporary `SINAN_DATA_DIR`, so it never touches your real database.
