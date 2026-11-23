import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  attachRun,
  createRun,
  finishRun,
  getRun,
  runSink,
  sanitizeRunId,
  stopRun,
} from '../server/chatRuns.ts';

class MockRes extends EventEmitter {
  chunks: string[] = [];
  headers: Record<string, string> = {};
  ended = false;
  headersSent = false;
  statusCode = 0;

  status(code: number) {
    this.statusCode = code;
    return this;
  }
  setHeader(k: string, v: string) {
    this.headers[k.toLowerCase()] = v;
  }
  flushHeaders() {
    this.headersSent = true;
  }
  write(chunk: string) {
    this.chunks.push(chunk);
    return true;
  }
  end() {
    this.ended = true;
  }
  body() {
    return this.chunks.join('');
  }
  /** 客户端断开 */
  disconnect() {
    this.emit('close');
  }
}

class MockReq extends EventEmitter {
  query: Record<string, unknown>;
  constructor(query: Record<string, unknown> = {}) {
    super();
    this.query = query;
  }
  header(name: string) {
    const map: Record<string, string> = { 'last-event-id': String(this.query['last-event-id'] ?? '') };
    return map[name.toLowerCase()] ?? '';
  }
}

const asReq = (q: Record<string, unknown> = {}) => new MockReq(q) as never;
const asRes = (r: MockRes) => r as never;

const id = () => `run-${Math.random().toString(36).slice(2, 10)}`;

test('runId 只接受安全字符', () => {
  assert.equal(sanitizeRunId('abcDEF123_-x'), 'abcDEF123_-x');
  assert.equal(sanitizeRunId('../../etc/passwd'), '');
  assert.equal(sanitizeRunId('short'), '');
  assert.equal(sanitizeRunId(42), '');
});

test('断线后重连：补发没收到的事件，之后继续实时推送', () => {
  const run = createRun(id());
  const sink = runSink(run);
  const first = new MockRes();
  attachRun(run, asReq(), asRes(first));

  sink.write({ type: 'delta', content: '你' });
  sink.write({ type: 'delta', content: '你好' });
  sink.write({ type: 'sources', sources: [{ title: 't', url: 'https://example.com' }] });
  first.disconnect();
  assert.equal(run.ended, false, '断线不会结束生成');

  // 客户端说：我收到 id=2（第二条 delta），请补 3 之后
  const second = new MockRes();
  attachRun(run, asReq({ after: '2' }), asRes(second));
  const replay = second.body();
  assert.match(replay, /id: 3/);
  assert.match(replay, /sources/);
  assert.doesNotMatch(replay, /你好/, '旧 delta 不该重发');

  // 重连后新事件继续到达
  sink.write({ type: 'delta', content: '你好呀' });
  assert.match(second.body(), /你好呀/);
});

test('delta 合并：缓存不随回答长度平方增长，且 id 单调递增', () => {
  const run = createRun(id());
  const sink = runSink(run);
  const res = new MockRes();
  attachRun(run, asReq(), asRes(res));
  for (let i = 1; i <= 100; i++) {
    sink.write({ type: 'delta', content: 'x'.repeat(i) });
  }
  assert.equal(run.events.length, 1, '连续 delta 只保留最新一条');
  assert.equal(run.events[0].id, 100, '合并后 id 仍是最新的，客户端不会漏事件');

  // 断线重连方问 after=100，什么都不该补
  const late = new MockRes();
  attachRun(run, asReq({ after: '100' }), asRes(late));
  assert.equal(late.body(), '');
});

test('完成后的 run 可以补到 done 事件，然后响应结束', () => {
  const run = createRun(id());
  const sink = runSink(run);
  const live = new MockRes();
  attachRun(run, asReq(), asRes(live));
  sink.write({ type: 'delta', content: '答案' });
  sink.write({ type: 'done', content: '答案' });
  sink.end();
  assert.equal(live.ended, true);

  const reconnect = new MockRes();
  attachRun(run, asReq({ after: '0' }), asRes(reconnect));
  assert.match(reconnect.body(), /"type":"done"/);
  assert.equal(reconnect.ended, true);
});

test('stop 会中止生成并结束所有订阅', () => {
  const runId = id();
  const run = createRun(runId);
  let aborted = false;
  run.onAbort = () => {
    aborted = true;
  };
  const res = new MockRes();
  attachRun(run, asReq(), asRes(res));
  assert.equal(stopRun(runId), true);
  assert.equal(aborted, true);
  assert.equal(res.ended, true);
  assert.equal(getRun(runId)!.ended, true);
  assert.equal(stopRun(runId), false, '重复 stop 返回 false');
  finishRun(run);
});
