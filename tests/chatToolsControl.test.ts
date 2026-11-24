import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-chat-control-'));
const db = await import('../server/db.ts');
const { executeChatTool } = await import('../server/chatTools.ts');

const sink = { write: () => undefined };

async function run(name: string): Promise<{ status: unknown; summary: unknown; error: unknown }> {
  const events: Array<{ status: unknown; summary: unknown }> = [];
  const raw = await executeChatTool(
    name,
    { server: 'whatever', tool: 'run', arguments: {} },
    undefined,
    'zh',
    sink as never,
    [],
    events as never,
    [],
    [],
    {} as never,
    'test-model',
  );
  const last = events[events.length - 1];
  return { status: last?.status, summary: last?.summary, error: JSON.parse(raw).error };
}

test('mcp_list_tools is denied when chat control is off', async () => {
  db.setKv('prefs', { chatControlMode: 'off' });
  const result = await run('mcp_list_tools');
  assert.equal(result.status, 'error');
  assert.match(String(result.summary), /Chat 远程操作已关闭/);
  assert.match(String(result.error), /chat control mode: off/);
});

test('mcp_call is denied when chat control is off or plan', async () => {
  for (const [mode, expected] of [
    ['off', /Chat 远程操作已关闭/],
    ['plan', /计划模式只能查看文件，不能执行/],
  ] as const) {
    db.setKv('prefs', { chatControlMode: mode });
    const result = await run('mcp_call');
    assert.equal(result.status, 'error', mode);
    assert.match(String(result.summary), expected);
    assert.equal(result.error, `chat control mode: ${mode}`);
  }
});
