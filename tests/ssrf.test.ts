import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fetchUpstream } from '../server/upstream.ts';
import { fetchWebPageText } from '../server/webTools.ts';

async function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
  });
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

test('fetchUpstream does not follow a redirect to a blocked internal address', async () => {
  let internalHits = 0;
  const internal = http.createServer((_req, res) => {
    internalHits++;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('internal secret');
  });
  const internalPort = await listen(internal);
  const redirector = http.createServer((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${internalPort}/secret` });
    res.end();
  });
  const redirectPort = await listen(redirector);
  delete process.env.SINAN_ALLOW_PRIVATE_PROVIDERS;
  try {
    await assert.rejects(
      () => fetchUpstream(`http://127.0.0.1:${redirectPort}/start`, { method: 'POST', body: 'hi' }),
      /blocked|private/i,
    );
    assert.equal(internalHits, 0);
  } finally {
    await close(redirector);
    await close(internal);
  }
});

test('fetchUpstream still retries 429 responses', async () => {
  let hits = 0;
  const server = http.createServer((_req, res) => {
    hits++;
    res.writeHead(hits === 1 ? 429 : 200);
    res.end();
  });
  const port = await listen(server);
  process.env.SINAN_ALLOW_PRIVATE_PROVIDERS = '1';
  try {
    const resp = await fetchUpstream(`http://127.0.0.1:${port}/`, {}, 2);
    assert.equal(resp.status, 200);
    assert.equal(hits, 2);
  } finally {
    delete process.env.SINAN_ALLOW_PRIVATE_PROVIDERS;
    await close(server);
  }
});

test('cross-origin redirect does not forward provider credentials', async () => {
  let leaked: string | undefined;
  const target = http.createServer((req, res) => {
    leaked = req.headers.authorization;
    res.writeHead(200);
    res.end('ok');
  });
  const targetPort = await listen(target);
  const redirector = http.createServer((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/` });
    res.end();
  });
  const redirectPort = await listen(redirector);
  process.env.SINAN_ALLOW_PRIVATE_PROVIDERS = '1';
  try {
    const resp = await fetchUpstream(`http://127.0.0.1:${redirectPort}/`, {
      headers: { Authorization: 'Bearer SECRET' },
    });
    assert.equal(resp.status, 200);
    assert.equal(leaked, undefined);
  } finally {
    delete process.env.SINAN_ALLOW_PRIVATE_PROVIDERS;
    await close(redirector);
    await close(target);
  }
});

test('fetchUpstream connects to the DNS-validated address', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    res.end('pinned');
  });
  const port = await listen(server);
  process.env.SINAN_ALLOW_PRIVATE_PROVIDERS = '1';
  let lookups = 0;
  const lookup = (async () => {
    lookups++;
    return [{ address: '127.0.0.1', family: 4 }];
  }) as never;
  try {
    const resp = await fetchUpstream(`http://upstream.example.test:${port}/`, {}, 3, lookup);
    assert.equal(resp.status, 200);
    assert.equal(lookups, 1);
  } finally {
    delete process.env.SINAN_ALLOW_PRIVATE_PROVIDERS;
    await close(server);
  }
});

test('fetchWebPageText connects to the DNS-validated address', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><title>Pinned</title><body>ok</body></html>');
  });
  const port = await listen(server);
  process.env.SINAN_ALLOW_PRIVATE_PROVIDERS = '1';
  let lookups = 0;
  const lookup = (async () => {
    lookups++;
    return [{ address: '127.0.0.1', family: 4 }];
  }) as never;
  try {
    const page = await fetchWebPageText(`http://pinned.example.test:${port}/`, lookup);
    assert.equal(page.title, 'Pinned');
    assert.equal(lookups, 1);
  } finally {
    delete process.env.SINAN_ALLOW_PRIVATE_PROVIDERS;
    await close(server);
  }
});
