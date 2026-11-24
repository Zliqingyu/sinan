import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Device } from '../src/types/sinan.ts';
import {
  getMachineEventsInitStatus,
  getMachineInitStatus,
  runMachineMigrations,
} from '../server/machine/migrations.ts';
import {
  AGENT_EVENT_RATE_LIMIT,
  cleanupMachineEvents,
  clearMachineEvents,
  createSingleOutcomeTracker,
  eventsSchemaValid,
  eventsTableAvailable,
  listMachineEvents,
  recordMachineEvent,
} from '../server/machine/events.ts';

function device(id: string): Device {
  return {
    id,
    machineId: 'm_abcd1234',
    name: id,
    os: 'Linux',
    arch: 'x86_64',
    channel: 'SSH',
    latency: 10,
    status: 'online',
    ip: '192.0.2.10',
    lastActive: '刚刚',
    user: 'root',
    port: '22',
    keyId: '',
    workdirs: ['/root'],
    manual: true,
    isReal: true,
    agentConnected: true,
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

function setup(): { db: DatabaseSync; machineId: string; deviceId: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-events-'));
  const db = new DatabaseSync(path.join(dir, 'test.db'));
  db.exec(`
    CREATE TABLE devices (
      id TEXT PRIMARY KEY, data TEXT NOT NULL,
      password_enc TEXT NOT NULL DEFAULT '', totp_enc TEXT NOT NULL DEFAULT '',
      agent_token_hash TEXT NOT NULL DEFAULT '', is_real INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
  `);
  const d = device('dev-events');
  db.prepare('INSERT INTO devices (id, data, is_real, sort_order) VALUES (?, ?, 1, 1)').run(
    d.id,
    JSON.stringify(d),
  );
  assert.equal(runMachineMigrations(db).status, 'ok');
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get(d.id) as {
    machine_id: string;
  };
  assert.match(row.machine_id, /^m_[0-9a-f]{32}$/);
  return { db, machineId: row.machine_id, deviceId: d.id };
}

test('事件写入、排序与稳定游标分页', () => {
  const { db, deviceId } = setup();
  const now = Date.now();
  for (let i = 0; i < 5; i++) {
    const r = recordMachineEvent(db, {
      deviceId,
      actorType: 'agent',
      source: 'agent',
      kind: 'agent.tool.started',
      summary: `tool ${i}`,
      detail: { toolName: `tool-${i}`, toolId: `t-${i}` },
      occurredMs: now - i * 1000,
      dedupeKey: `agent:evt-${i}`,
    });
    assert.equal(r.ok, true);
  }
  const page1 = listMachineEvents(db, (db.prepare('SELECT machine_id FROM devices WHERE id = ?').get(deviceId) as { machine_id: string }).machine_id, { limit: 2 });
  assert.equal(page1.events.length, 2);
  assert.equal(page1.events[0].summary, 'tool 0');
  assert.ok(page1.next);
  const page2 = listMachineEvents(db, page1.events[0].machineId, {
    limit: 2,
    beforeTs: page1.next!.beforeTs,
    beforeId: page1.next!.beforeId,
  });
  assert.equal(page2.events.length, 2);
  assert.equal(page2.events[0].summary, 'tool 2');
});

test('machineId 与 deviceId 不一致时拒绝写入，防止串机', () => {
  const { db, deviceId } = setup();
  const second = device('dev-events-2');
  db.prepare('INSERT INTO devices (id, data, is_real, sort_order) VALUES (?, ?, 1, 2)').run(
    second.id,
    JSON.stringify(second),
  );
  // 手动给第二台设备建立另一台机器，避免 weak hit 冲突
  const now = Date.now();
  db.prepare(
    "INSERT INTO machines (id,name,role,identity_strength,tags_json,env,policy_json,created_ms,updated_ms) VALUES ('m_other','other','unknown','weak','[]','','{}',?,?)",
  ).run(now, now);
  db.prepare('UPDATE devices SET machine_id = ? WHERE id = ?').run('m_other', second.id);
  const r = recordMachineEvent(db, {
    machineId: 'm_other',
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'mismatch',
  });
  assert.equal(r.ok, false);
});

test('同一时间戳下分页不丢不重', () => {
  const { db, deviceId, machineId } = setup();
  const ts = Date.now() - 10_000;
  for (let i = 0; i < 4; i++) {
    recordMachineEvent(db, {
      deviceId,
      actorType: 'agent',
      source: 'agent',
      kind: 'agent.tool.started',
      summary: `same-ts-${i}`,
      occurredMs: ts,
      dedupeKey: `same-ts-${i}`,
    });
  }
  const seen = new Set<string>();
  let cursor: { beforeTs: number; beforeId: string } | null = null;
  for (let page = 0; page < 5; page++) {
    const r = listMachineEvents(db, machineId, { kind: 'agent.tool.started', limit: 2, ...(cursor || {}) });
    for (const ev of r.events) {
      assert.equal(seen.has(ev.id), false, '分页不能重复');
      seen.add(ev.id);
    }
    if (!r.next) break;
    cursor = r.next;
  }
  assert.equal(seen.size, 4);
});

test('事件迁移单独失败时 Step 1 身份仍可用，事件层降级', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-events-migfail-'));
  const db = new DatabaseSync(path.join(dir, 'test.db'));
  db.exec(`
    CREATE TABLE devices (
      id TEXT PRIMARY KEY, data TEXT NOT NULL,
      password_enc TEXT NOT NULL DEFAULT '', totp_enc TEXT NOT NULL DEFAULT '',
      agent_token_hash TEXT NOT NULL DEFAULT '', is_real INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    -- 预先放一张结构不完整的 machine_events，模拟事件迁移失败
    CREATE TABLE machine_events (id TEXT PRIMARY KEY);
  `);
  const d = device('events-fail-dev');
  db.prepare('INSERT INTO devices (id, data, is_real, sort_order) VALUES (?, ?, 1, 1)').run(
    d.id,
    JSON.stringify(d),
  );
  const result = runMachineMigrations(db);
  assert.equal(result.status, 'ok');
  assert.equal(result.eventsStatus, 'failed');
  assert.equal(getMachineInitStatus().status, 'ok');
  assert.equal(getMachineEventsInitStatus().status, 'failed');
  assert.equal(eventsSchemaValid(db), false);
  const row = db.prepare('SELECT machine_id FROM devices WHERE id = ?').get(d.id) as {
    machine_id: string;
  };
  assert.match(row.machine_id, /^m_[0-9a-f]{32}$/, 'Step 1 回填仍然完成');
  const r = recordMachineEvent(db, {
    deviceId: d.id,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'x',
  });
  assert.equal(r.ok, false);
});

test('未解析设备、未知 kind、非法 source 不写事件', () => {
  const { db, deviceId } = setup();
  const unbound = recordMachineEvent(db, {
    deviceId: 'missing-device',
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'x',
  });
  assert.equal(unbound.ok, false);
  const unknown = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'unknown.kind',
    summary: 'x',
  });
  assert.equal(unknown.ok, false);
  const badSource = recordMachineEvent(db, {
    deviceId,
    actorType: 'agent',
    source: 'agent',
    kind: 'file.uploaded',
    summary: 'x',
  });
  assert.equal(badSource.ok, false);
});

test('Agent 事件固定 reported，不能声明风险/严重度', () => {
  const { db, deviceId } = setup();
  const r = recordMachineEvent(db, {
    deviceId,
    actorType: 'agent',
    source: 'agent',
    kind: 'agent.tool.finished',
    severity: 'critical',
    riskLevel: 'critical',
    summary: 'done',
    detail: { toolName: 'shell', toolId: 't', state: 'done' },
    dedupeKey: 'agent:evt-risk',
  });
  assert.equal(r.ok, true);
  const ev = listMachineEvents(db, (db.prepare('SELECT machine_id FROM devices WHERE id = ?').get(deviceId) as { machine_id: string }).machine_id, { limit: 1 }).events[0];
  assert.equal(ev.trust, 'reported');
  assert.equal(ev.riskLevel, 'low');
  assert.equal(ev.severity, 'warning');
  assert.equal(ev.category, 'agent');
});

test('持久 dedupe：同一 key 重复写入只保留一条', () => {
  const { db, deviceId } = setup();
  const input = {
    deviceId,
    actorType: 'user' as const,
    source: 'user' as const,
    kind: 'file.uploaded' as const,
    summary: 'upload a.txt',
    detail: { path: '/tmp/a.txt', size: 10, transport: 'sftp' },
    dedupeKey: 'file:upload:a',
  };
  const a = recordMachineEvent(db, input);
  const b = recordMachineEvent(db, input);
  assert.equal(a.ok && b.ok, true);
  assert.equal(a.ok && a.deduped, false);
  assert.equal(b.ok && b.deduped, true);
  const count = db.prepare('SELECT COUNT(*) c FROM machine_events').get() as { c: number };
  assert.equal(count.c, 1);
});

test('字段白名单与脱敏：未知字段丢弃、敏感值打码', () => {
  const { db, deviceId } = setup();
  const r = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'token=abc123 uploaded file',
    detail: {
      path: '/tmp/password=abc123.txt',
      size: 10,
      transport: 'sftp',
      password: 'secret',
      nested: { token: 'x' },
      unknownField: 'drop',
    },
    dedupeKey: 'redact:1',
  });
  assert.equal(r.ok, true);
  const ev = listMachineEvents(db, (db.prepare('SELECT machine_id FROM devices WHERE id = ?').get(deviceId) as { machine_id: string }).machine_id, { limit: 1 }).events[0];
  assert.doesNotMatch(ev.summary, /abc123/);
  assert.match(ev.summary, /\*\*\*/);
  assert.equal('password' in ev.detail, false, '未声明字段直接丢弃');
  assert.equal('nested' in ev.detail, false);
  assert.equal('unknownField' in ev.detail, false);
  assert.doesNotMatch(String(ev.detail.path), /abc123/);
  assert.match(String(ev.detail.path), /\*\*\*/);
});

test('Agent 时间被 clamp，server 事件使用服务端时间', () => {
  const { db, deviceId, machineId } = setup();
  const future = Date.now() + 60 * 60_000;
  recordMachineEvent(db, {
    deviceId,
    actorType: 'agent',
    source: 'agent',
    kind: 'agent.tool.started',
    summary: 'future',
    occurredMs: future,
    dedupeKey: 'time:future',
  });
  const agentEv = listMachineEvents(db, machineId, { kind: 'agent.tool.started', limit: 1 }).events[0];
  assert.ok(agentEv.occurredMs <= Date.now() + 60_000);
  assert.equal(agentEv.timeSource, 'derived');

  recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'now',
    occurredMs: 1,
    dedupeKey: 'time:server',
  });
  const serverEv = listMachineEvents(db, machineId, { kind: 'file.uploaded', limit: 1 }).events[0];
  assert.ok(serverEv.occurredMs > 1_000_000_000_000);
  assert.equal(serverEv.timeSource, 'server');
});

test('保留策略：high 365 天；清理尊重 retain_until', () => {
  const { db, deviceId, machineId } = setup();
  const now = Date.now();
  const high = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'server',
    kind: 'execution.command.completed',
    riskLevel: 'high',
    executionResult: 'success',
    summary: 'high risk command',
    dedupeKey: 'ret:high',
  });
  assert.equal(high.ok, true);
  const highEv = listMachineEvents(db, machineId, { kind: 'execution.command.completed', limit: 1 }).events[0];
  assert.equal(highEv.retentionDays, 365);

  const old = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'old',
    dedupeKey: 'ret:old',
  });
  assert.equal(old.ok, true);
  const oldId = old.ok ? old.id : '';
  db.prepare('UPDATE machine_events SET occurred_ms = ? WHERE id = ?').run(now - 100 * 86400000, oldId);

  const protectedEv = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'protected',
    dedupeKey: 'ret:protected',
    retainUntilMs: now + 86400000,
  });
  assert.equal(protectedEv.ok, true);
  const protectedId = protectedEv.ok ? protectedEv.id : '';
  db.prepare('UPDATE machine_events SET occurred_ms = ? WHERE id = ?').run(now - 100 * 86400000, protectedId);

  const removed = cleanupMachineEvents(db, now);
  assert.equal(removed, 1);
  const remaining = db.prepare('SELECT id FROM machine_events WHERE id = ?').get(protectedId);
  assert.ok(remaining, 'retain_until 保护期内不删除');
  const maintenance = listMachineEvents(db, machineId, { category: 'maintenance', limit: 5 }).events;
  assert.ok(maintenance.some((e) => e.kind === 'system.events_cleared'));
});

test('手动清理只删普通 Machine Events；高风险保留并写维护事件', () => {
  const { db, deviceId, machineId } = setup();
  recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'a',
    dedupeKey: 'clear:a',
  });
  recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'server',
    kind: 'execution.command.completed',
    riskLevel: 'critical',
    executionResult: 'success',
    summary: 'critical audit',
    dedupeKey: 'clear:critical',
  });
  const deleted = clearMachineEvents(db, machineId, Date.now() + 1000);
  assert.equal(deleted, 1);
  const events = listMachineEvents(db, machineId, { limit: 10 }).events;
  assert.ok(events.some((e) => e.kind === 'system.events_cleared'));
  assert.equal(events.filter((e) => e.kind === 'file.uploaded').length, 0);
  assert.equal(
    events.filter((e) => e.kind === 'execution.command.completed').length,
    1,
    '高风险审计不被手动清理删除',
  );
});

test('high/critical 保留期最低 365 天，普通事件默认 90 天', () => {
  const { db, deviceId, machineId } = setup();
  const high = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'server',
    kind: 'execution.command.completed',
    riskLevel: 'high',
    retentionDays: 1,
    summary: 'high',
    dedupeKey: 'ret:force-high',
  });
  assert.equal(high.ok, true);
  const critical = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'server',
    kind: 'execution.command.completed',
    riskLevel: 'critical',
    retentionDays: 10,
    summary: 'critical',
    dedupeKey: 'ret:force-critical',
  });
  assert.equal(critical.ok, true);
  const normal = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'normal',
    dedupeKey: 'ret:normal',
  });
  assert.equal(normal.ok, true);
  const byKey = new Map(
    listMachineEvents(db, machineId, { limit: 20 }).events.map((e) => [e.dedupeKey, e]),
  );
  assert.equal(byKey.get('ret:force-high')?.retentionDays, 365);
  assert.equal(byKey.get('ret:force-critical')?.retentionDays, 365);
  assert.equal(byKey.get('ret:normal')?.retentionDays, 90);
});

test('stop_requested 允许用户来源；session.ended 只允许服务端/Agent', () => {
  const { db, deviceId } = setup();
  const stopped = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'session.stop_requested',
    summary: 'stop requested',
    detail: { sessionId: 's1', reason: 'user' },
  });
  assert.equal(stopped.ok, true);
  const badEnd = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'session.ended',
    summary: 'user cannot declare ended',
    detail: { sessionId: 's1', result: 'stopped' },
  });
  assert.equal(badEnd.ok, false);
  const goodEnd = recordMachineEvent(db, {
    deviceId,
    actorType: 'agent',
    source: 'agent',
    kind: 'session.ended',
    summary: 'agent reported end',
    detail: { sessionId: 's1', result: 'stopped' },
  });
  assert.equal(goodEnd.ok, true);
});

test('手动清理尊重未到期的 retain_until', () => {
  const { db, deviceId, machineId } = setup();
  const now = Date.now();
  const retained = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'retained normal event',
    dedupeKey: 'clear:retained',
    retainUntilMs: now + 86400000,
  });
  assert.equal(retained.ok, true);
  const deleted = clearMachineEvents(db, machineId, now + 1000);
  assert.equal(deleted, 0);
  assert.equal(listMachineEvents(db, machineId, { kind: 'file.uploaded', limit: 5 }).events.length, 1);
});

test('retainUntilMs 不能超出事件保留窗口，100 年值也会被清理', () => {
  const { db, deviceId, machineId } = setup();
  const now = Date.now();
  const recorded = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'forever',
    dedupeKey: 'ret:forever',
    retainUntilMs: now + 100 * 365 * 86400000,
  });
  assert.equal(recorded.ok, true);
  const ev = listMachineEvents(db, machineId, { kind: 'file.uploaded', limit: 10 }).events.find(
    (e) => e.dedupeKey === 'ret:forever',
  )!;
  assert.ok(
    ev.retainUntilMs! <= ev.recordedMs + ev.retentionDays * 86400000,
    'retain_until 必须被夹紧到该事件的保留窗口内',
  );
  const removed = cleanupMachineEvents(db, ev.recordedMs + 91 * 86400000);
  assert.ok(removed >= 1, '到期的普通事件应被删除');
  assert.equal(
    listMachineEvents(db, machineId, { limit: 50 }).events.some(
      (e) => e.dedupeKey === 'ret:forever',
    ),
    false,
  );
});

test('非法 retentionDays 回退 90 天，不压成 1 天', () => {
  const { db, deviceId, machineId } = setup();
  recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'negative retention',
    retentionDays: -5,
    dedupeKey: 'ret:negative',
  });
  recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'zero retention',
    retentionDays: 0,
    dedupeKey: 'ret:zero',
  });
  const events = listMachineEvents(db, machineId, { kind: 'file.uploaded', limit: 10 }).events;
  assert.equal(events.find((e) => e.dedupeKey === 'ret:negative')?.retentionDays, 90);
  assert.equal(events.find((e) => e.dedupeKey === 'ret:zero')?.retentionDays, 90);
});

test('limit=0 按最小 1 条返回，而不是回退到 50', () => {
  const { db, deviceId, machineId } = setup();
  for (let i = 0; i < 3; i++) {
    recordMachineEvent(db, {
      deviceId,
      actorType: 'user',
      source: 'user',
      kind: 'file.uploaded',
      summary: `limit ${i}`,
      dedupeKey: `limit:${i}`,
    });
  }
  assert.equal(listMachineEvents(db, machineId, { limit: 0 }).events.length, 1);
});

test('Agent 事件限流：超过每分钟上限后拒绝写入', () => {
  const { db, deviceId, machineId } = setup();
  let ok = 0;
  let limited = 0;
  for (let i = 0; i < AGENT_EVENT_RATE_LIMIT + 5; i++) {
    const r = recordMachineEvent(db, {
      deviceId,
      actorType: 'agent',
      source: 'agent',
      kind: 'agent.tool.started',
      summary: `flood ${i}`,
      detail: { toolName: 'shell', toolId: `t-${i}` },
      dedupeKey: `flood:${i}`,
    });
    if (r.ok) ok++;
    else if (r.reason === 'rate_limited') limited++;
  }
  assert.equal(ok, AGENT_EVENT_RATE_LIMIT);
  assert.equal(limited, 5);
  const count = db
    .prepare("SELECT COUNT(*) as c FROM machine_events WHERE machine_id = ? AND kind = 'agent.tool.started'")
    .get(machineId) as { c: number };
  assert.equal(Number(count.c), AGENT_EVENT_RATE_LIMIT);
});

test('事件层不可用时 clearMachineEvents 抛出而不是假装删了 0 条', () => {
  const { db } = setup();
  db.exec('DROP TABLE machine_events');
  assert.throws(() => clearMachineEvents(db, 'm_any'), /events_unavailable/);
});

test('下载结果 tracker：成功与失败只落一个', () => {
  const outcomes: boolean[] = [];
  const a = createSingleOutcomeTracker((ok) => outcomes.push(ok));
  a.success();
  a.fail();
  assert.deepEqual(outcomes, [true]);

  const b = createSingleOutcomeTracker((ok) => outcomes.push(ok));
  b.fail();
  b.success();
  assert.deepEqual(outcomes, [true, false]);
});

test('事件表不可用时写入返回失败，不抛异常', () => {
  const { db, deviceId } = setup();
  db.exec('DROP TABLE machine_events');
  assert.equal(eventsTableAvailable(db), false);
  const r = recordMachineEvent(db, {
    deviceId,
    actorType: 'user',
    source: 'user',
    kind: 'file.uploaded',
    summary: 'x',
  });
  assert.equal(r.ok, false);
  assert.throws(() => listMachineEvents(db, 'm_any'), /events_unavailable/);
});
