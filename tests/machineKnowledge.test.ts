import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Device } from '../src/types/sinan.ts';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-knowledge-'));
const dbModule = await import('../server/db.ts');
const migrations = await import('../server/machine/migrations.ts');
const knowledge = await import('../server/machine/knowledge.ts');
const context = await import('../server/machine/context.ts');

function device(id: string): Device {
  return {
    id,
    machineId: 'm_knowledge1234',
    name: id,
    os: 'Linux',
    arch: 'x86_64',
    channel: 'SSH',
    latency: 10,
    status: 'online',
    ip: '192.0.2.30',
    lastActive: '刚刚',
    user: 'root',
    port: '22',
    keyId: '',
    workdirs: ['/root'],
    manual: true,
    isReal: true,
    agentConnected: false,
    agentVer: '—',
    uptime: '—',
    diag: '',
    heartbeat: Array(24).fill(0),
    agents: [],
    sec: { extExec: false, roOutside: true, revoked: false },
    endpoints: [],
    files: null,
  };
}

const handle = dbModule.getDbHandle();
const dev = device('knowledge-device');
dbModule.upsertDevice(dev, { isReal: true });
const result = migrations.runMachineMigrations(handle);
assert.equal(result.status, 'ok');
assert.equal(result.knowledgeStatus, 'ok');
const { backfillUnboundDevices } = await import('../server/machine/identity.ts');
const backfill = backfillUnboundDevices(handle);
assert.ok(backfill.created + backfill.bound >= 1);
const machineId = (
  handle.prepare('SELECT machine_id FROM devices WHERE id = ?').get(dev.id) as {
    machine_id: string;
  }
).machine_id;
assert.match(machineId, /^m_[0-9a-f]{32}$/);

test('知识错误码到 HTTP 状态映射', () => {
  assert.equal(knowledge.knowledgeErrorStatus('invalid_path'), 400);
  assert.equal(knowledge.knowledgeErrorStatus('unsafe_path'), 400);
  assert.equal(knowledge.knowledgeErrorStatus('machine_not_found'), 404);
  assert.equal(knowledge.knowledgeErrorStatus('knowledge_conflict'), 409);
  assert.equal(knowledge.knowledgeErrorStatus('knowledge_unavailable'), 503);
  assert.equal(knowledge.knowledgeErrorStatus('knowledge_failed'), 500);
});

test('知识路径拒绝绝对路径、..、反斜杠、非 Markdown 和控制字符', () => {
  for (const bad of ['/etc/passwd.md', '../escape.md', 'a/../../b.md', 'a\\b.md', 'x.txt', 'a//b.md', 'a/\u0001b.md']) {
    assert.throws(
      () =>
        knowledge.writeKnowledge(handle, machineId, {
          path: bad,
          content: 'body',
          actor: 'user',
        }),
      (err: unknown) =>
        err instanceof knowledge.KnowledgePathError || err instanceof knowledge.KnowledgeError,
      bad,
    );
  }
});

test('知识路径拒绝符号链接逃逸', () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-knowledge-outside-'));
  const root = path.join(dbModule.getDataDir(), 'machines', machineId);
  fs.mkdirSync(root, { recursive: true });
  fs.symlinkSync(outside, path.join(root, 'link.md'));
  assert.throws(
    () => knowledge.readKnowledge(handle, machineId, 'link.md'),
    /symbolic|unsafe/i,
  );
});

test('普通写入只能是 proposed，base_hash 冲突返回 409 语义', () => {
  const created = knowledge.writeKnowledge(handle, machineId, {
    path: 'runbooks/deploy.md',
    title: '部署方式',
    content: 'Docker Compose，配置在 /srv/app',
    actor: 'user',
    risk: 'normal',
  });
  assert.equal(created.status, 'proposed');
  assert.equal(created.origin, 'user');
  assert.equal(created.title, '部署方式');

  assert.throws(
    () =>
      knowledge.writeKnowledge(handle, machineId, {
        path: 'runbooks/deploy.md',
        content: 'changed',
        baseHash: 'wrong',
        actor: 'user',
      }),
    (err: unknown) => err instanceof knowledge.KnowledgeError && err.code === 'knowledge_conflict',
  );

  const updated = knowledge.writeKnowledge(handle, machineId, {
    path: 'runbooks/deploy.md',
    content: 'Docker Compose，配置在 /srv/app\n新增一行',
    baseHash: created.contentHash,
    actor: 'user',
  });
  assert.notEqual(updated.contentHash, created.contentHash);
  assert.equal(updated.status, 'proposed');
});

test('Agent 提案强制 origin=agent/status=proposed，客户端 approved 被忽略', () => {
  const doc = knowledge.writeKnowledge(handle, machineId, {
    path: 'notes/agent.md',
    content: '---\ntitle: Agent note\norigin: user\nstatus: approved\nrisk: dangerous\n---\n推测内容',
    actor: 'agent',
    origin: 'user',
    risk: 'dangerous',
  });
  assert.equal(doc.origin, 'agent');
  assert.equal(doc.status, 'proposed');
  assert.equal(doc.risk, 'dangerous');
  const raw = fs.readFileSync(
    path.join(dbModule.getDataDir(), 'machines', machineId, 'notes', 'agent.md'),
    'utf8',
  );
  assert.match(raw, /status: proposed/);
});

test('用户 API 不能伪装成 Agent 来源', () => {
  const doc = knowledge.writeKnowledge(handle, machineId, {
    path: 'notes/user-origin.md',
    title: 'user origin',
    content: 'user content',
    actor: 'user',
    origin: 'agent',
  });
  assert.equal(doc.origin, 'user');
  assert.equal(doc.status, 'proposed');
});

test('approve 携带错误 baseHash 时拒绝覆盖', () => {
  assert.throws(
    () => knowledge.approveKnowledge(handle, machineId, 'runbooks/deploy.md', 'owner', 'wrong'),
    (err: unknown) => err instanceof knowledge.KnowledgeError && err.code === 'knowledge_conflict',
  );
});

test('approve 是唯一产生 approved 的路径，并记录 verified_by', () => {
  const approved = knowledge.approveKnowledge(handle, machineId, 'runbooks/deploy.md', 'owner');
  assert.equal(approved.status, 'approved');
  assert.equal(approved.verifiedBy, 'owner');
  assert.ok(approved.verifiedMs && approved.verifiedMs > 0);
  const listed = knowledge.listKnowledge(handle, machineId);
  const found = listed.find((d) => d.path === 'runbooks/deploy.md');
  assert.equal(found?.status, 'approved');
  assert.equal(found?.verifiedBy, 'owner');
});

test('归档与删除知识会同步更新文件、索引和检索', () => {
  const created = knowledge.writeKnowledge(handle, machineId, {
    path: 'notes/archive-me.md',
    title: 'Archive me',
    content: 'temporary knowledge',
    actor: 'user',
  });
  const archived = knowledge.archiveKnowledge(handle, machineId, created.path, created.contentHash);
  assert.equal(archived.status, 'archived');
  assert.equal(knowledge.readKnowledge(handle, machineId, created.path).status, 'archived');
  assert.equal(
    context.visibleKnowledge(handle, machineId, 'temporary').some((d) => d.path === created.path),
    false,
  );

  const removed = knowledge.deleteKnowledge(handle, machineId, created.path);
  assert.equal(removed.deleted, true);
  const file = path.join(dbModule.getDataDir(), 'machines', machineId, 'notes', 'archive-me.md');
  assert.equal(fs.existsSync(file), false);
  assert.throws(() => knowledge.readKnowledge(handle, machineId, created.path), /not found/i);
});

test('FTS 搜索与 rebuild 可用', () => {
  knowledge.writeKnowledge(handle, machineId, {
    path: 'runbooks/troubleshooting.md',
    title: '日志增长',
    content: '上次部署因日志文件增长失败',
    actor: 'user',
  });
  const hits = knowledge.searchKnowledge(handle, machineId, '日志');
  assert.ok(hits.some((d) => d.path === 'runbooks/troubleshooting.md'));
  const rebuilt = knowledge.rebuildKnowledgeIndex(handle, machineId);
  assert.equal(rebuilt.dirty, 0);
  assert.ok(rebuilt.indexed >= 3);
  const again = knowledge.searchKnowledge(handle, machineId, 'Docker');
  assert.ok(again.some((d) => d.path === 'runbooks/deploy.md'));
});
