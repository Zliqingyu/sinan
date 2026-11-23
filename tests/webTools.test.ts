import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { assertSafeExternalUrl } from '../server/crypto.ts';
import { fetchWebPageText } from '../server/webTools.ts';

async function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
  });
}

test('web_fetch 手动跟随重定向并限制页面大小', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/final' });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<html><title>Final</title><body>${'x'.repeat(1024 * 1024)}</body></html>`);
  });
  const port = await listen(server);
  process.env.SINAN_ALLOW_PRIVATE_PROVIDERS = '1';
  try {
    const page = await fetchWebPageText(`http://127.0.0.1:${port}/redirect`);
    assert.equal(page.title, 'Final');
    assert.match(page.url, /\/final$/);
    assert.ok(page.text.length <= 7500);
  } finally {
    delete process.env.SINAN_ALLOW_PRIVATE_PROVIDERS;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('默认阻止 loopback / 私网地址', async () => {
  delete process.env.SINAN_ALLOW_PRIVATE_PROVIDERS;
  await assert.rejects(() => assertSafeExternalUrl('http://127.0.0.1:3000'), /private|blocked/i);
  await assert.rejects(() => assertSafeExternalUrl('http://192.168.1.2/'), /private|blocked/i);
});
