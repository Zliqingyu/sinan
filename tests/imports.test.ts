import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-import-test-'));

const mcp = await import('../server/mcpServers.ts');
const skills = await import('../server/skills.ts');

test('MCP 导入：Claude / Cursor 的 mcpServers 映射', () => {
  const list = mcp.parseMcpImportPayload(
    JSON.stringify({
      mcpServers: {
        fetch: { command: 'uvx', args: ['mcp-server-fetch'], env: { TOKEN: 'x' } },
        remote: { url: 'https://example.com/mcp' },
      },
    }),
  );
  assert.equal(list.length, 2);
  const fetchSrv = list.find((s) => s.name === 'fetch')!;
  assert.equal(fetchSrv.transport, 'stdio');
  assert.equal(fetchSrv.command, 'uvx');
  assert.deepEqual(fetchSrv.args, ['mcp-server-fetch']);
  const remote = list.find((s) => s.name === 'remote')!;
  assert.equal(remote.transport, 'http');
  assert.match(remote.url, /example\.com/);
});

test('MCP 导入：Chatbox deep link 解出 server', () => {
  const payload = Buffer.from(JSON.stringify({ name: 'chatbox-srv', url: 'https://mcp.example.com/sse' })).toString('base64');
  const list = mcp.parseMcpImportPayload(`chatbox://mcp/install?server=${encodeURIComponent(payload)}`);
  assert.equal(list.length, 1);
  assert.equal(list[0].transport, 'sse');
  assert.equal(list[0].name, 'chatbox-srv');
});

test('MCP 导入：直接粘贴 URL', () => {
  const list = mcp.parseMcpImportPayload('https://mcp.example.com/sse');
  assert.equal(list[0].transport, 'sse');
  assert.throws(() => mcp.parseMcpImportPayload('file:///etc/passwd'), /Invalid|JSON/);
});

test('MCP 导入：手机端跳过 stdio，只保留远程', () => {
  const cands = mcp.parseMcpImportPayload(
    JSON.stringify({
      mcpServers: {
        local: { command: 'node', args: ['x.js'] },
        remote: { url: 'https://example.com/mcp' },
      },
    }),
  );
  const { imported, skippedLocal } = mcp.importMcpCandidates(cands, 'mobile');
  assert.equal(imported.length, 1);
  assert.equal(imported[0].transport, 'http');
  assert.equal(skippedLocal.length, 1);
  assert.deepEqual(skippedLocal, ['local']);
});

test('Skills：frontmatter 解析', () => {
  const parsed = skills.parseFrontmatter('---\nname: 代码审查\ndescription: review code\n---\n\n# body\ntext');
  assert.equal(parsed.name, '代码审查');
  assert.equal(parsed.description, 'review code');
  assert.match(parsed.body, /# body/);
});

test('Skills：Magpie library.json 与 Markdown 导入解析', () => {
  const json = skills.parseSkillTextImport(
    JSON.stringify({ skills: [{ name: 'Deploy', content: 'run deploy', description: 'ship it' }] }),
  );
  assert.equal(json.length, 1);
  assert.equal(json[0].name, 'Deploy');

  const md = skills.parseSkillTextImport('# My Skill\n\nDo the thing', 'my-skill.md');
  assert.equal(md.length, 1);
  assert.equal(md[0].name, 'My Skill');
});

test('Skills：手机端不能装到本地目录', () => {
  assert.throws(
    () =>
      skills.commitSkillImport({
        items: [{ slug: 'x', name: 'X', description: '', content: 'body' }],
        target: 'local',
        platform: 'mobile',
      }),
    /手机端/,
  );
});

test('Skills：本地目录导入不覆盖已有同名 Skill（Magpie 式冲突保护）', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-skill-home-'));
  const prevHome = process.env.HOME;
  process.env.HOME = home;
  try {
    const first = skills.commitSkillImport({
      items: [{ slug: 'demo', name: 'Demo', description: '', content: 'v1' }],
      target: 'local',
      platform: 'pc',
    });
    assert.equal(first.imported.length, 1);
    const file = path.join(home, '.claude', 'skills', 'demo', 'SKILL.md');
    assert.match(fs.readFileSync(file, 'utf8'), /v1/);

    const second = skills.commitSkillImport({
      items: [{ slug: 'demo', name: 'Demo', description: '', content: 'v2' }],
      target: 'local',
      platform: 'pc',
    });
    // 同名时改名为 demo-2，不覆盖用户已有文件
    assert.notEqual(second.imported[0].path, file);
    assert.match(fs.readFileSync(file, 'utf8'), /v1/);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
