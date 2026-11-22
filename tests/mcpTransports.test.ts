import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { callMcpTool, listMcpTools, type McpServerConfig } from '../server/mcpClient.ts';

function reply(msg: any) {
  if (msg.method === 'initialize') {
    return { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 't', version: '1' } };
  }
  if (msg.method === 'tools/list') return { tools: [{ name: 'echo' }] };
  if (msg.method === 'tools/call') return { content: [{ type: 'text', text: String(msg.params?.arguments?.text || '') }] };
  return {};
}

test('MCP HTTP transport sends protocol header and calls tools', async () => {
  const seen: string[] = [];
  let initialized = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const msg = JSON.parse(body || '{}');
      if (msg.method !== 'initialize' && initialized) seen.push(String(req.headers['mcp-protocol-version'] || ''));
      if (msg.method === 'initialize') initialized = true;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's1' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: msg.id === undefined ? undefined : reply(msg) }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  const cfg: McpServerConfig = {
    id: 't', name: 't', transport: 'http', command: '', args: [], env: {}, url, enabled: true,
  };
  assert.equal((await listMcpTools(cfg))[0].name, 'echo');
  const result = (await callMcpTool(cfg, 'echo', { text: 'hi' })) as { content: { text: string }[] };
  assert.equal(result.content[0].text, 'hi');
  assert.ok(seen.length >= 2 && seen.every((v) => v === '2024-11-05'), 'protocol header on later requests');
  server.close();
});

test('MCP legacy SSE transport lists and calls tools', async () => {
  let stream: http.ServerResponse | null = null;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://x');
    if (req.method === 'GET' && u.pathname === '/sse') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: endpoint\ndata: /message\n\n');
      stream = res;
      req.on('close', () => {
        if (stream === res) stream = null;
      });
      return;
    }
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const msg = JSON.parse(body || '{}');
      res.writeHead(202);
      res.end();
      if (msg.id !== undefined && stream) {
        stream.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: reply(msg) })}\n\n`);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const cfg: McpServerConfig = {
    id: 's', name: 's', transport: 'sse', command: '', args: [], env: {}, url: `${base}/sse`, enabled: true,
  };
  assert.equal((await listMcpTools(cfg))[0].name, 'echo');
  const result = (await callMcpTool(cfg, 'echo', { text: 'sse' })) as { content: { text: string }[] };
  assert.equal(result.content[0].text, 'sse');
  server.close();
});
