// 目标电脑上运行的零依赖 agent 脚本（Node 18+）。
// 只是一个字符串常量，原样写到 ~/.sinan-agent/agent.mjs 执行。
export const AGENT_MJS_SCRIPT = `#!/usr/bin/env node
// Sinan Agent · Zero-dependency cross-platform WSS probe (Node.js 18+)
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import readline from 'node:readline';

const args = process.argv.slice(2);
function getArg(name) {
  const idx = args.indexOf('--' + name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : '';
}

const HUB_URLS = args.reduce((acc, a, i) => (a === '--hub' && args[i + 1] ? acc.concat(args[i + 1]) : acc), []);
if (!HUB_URLS.length && process.env.SINAN_HUB) HUB_URLS.push(process.env.SINAN_HUB);
const HUB_URL = HUB_URLS[0] || '';
const PAIR_CODE = getArg('code') || process.env.SINAN_CODE || '';
const STDIO = args.includes('--stdio');
if (STDIO) {
  const toErr = (...a) => process.stderr.write(a.map((x) => String(x)).join(' ') + '\\n');
  console.log = toErr;
  console.info = toErr;
}
const CFG_DIR = process.env.SINAN_AGENT_CONFIG_DIR || path.join(os.homedir(), '.sinan-agent');
const CFG_FILE = path.join(CFG_DIR, 'config.json');

// 被控端稳定身份：Ed25519 私钥留在 identity.json（600），握手只上报公钥、指纹与签名
const IDENTITY_FILE = path.join(CFG_DIR, 'identity.json');
const IDENTITY_CHALLENGE_PREFIX = 'sinan-agent-identity-v1|';
function loadOrCreateIdentity() {
  try {
    const saved = JSON.parse(fs.readFileSync(IDENTITY_FILE, 'utf8'));
    if (saved && typeof saved.privateKey === 'string' && typeof saved.publicKey === 'string' && typeof saved.fingerprint === 'string') return saved;
  } catch {}
  const keys = crypto.generateKeyPairSync('ed25519');
  const der = keys.publicKey.export({ type: 'spki', format: 'der' });
  const id = {
    privateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: der.toString('base64'),
    fingerprint: crypto.createHash('sha256').update(der).digest('hex'),
  };
  try {
    fs.mkdirSync(CFG_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(IDENTITY_FILE, JSON.stringify(id, null, 2), { mode: 0o600, flag: 'wx' });
    fs.chmodSync(IDENTITY_FILE, 0o600);
    return id;
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      try {
        const published = JSON.parse(fs.readFileSync(IDENTITY_FILE, 'utf8'));
        if (published && published.privateKey && published.publicKey && published.fingerprint) return published;
      } catch {}
    }
    console.error('[sinan-agent] identity write failed:', err && err.message ? err.message : err);
    return id;
  }
}
const DEVICE_IDENTITY = loadOrCreateIdentity();
function identityFields(hub) {
  const fields = {
    identityPublicKey: DEVICE_IDENTITY.publicKey,
    identityFingerprint: DEVICE_IDENTITY.fingerprint,
    identitySignature: '',
  };
  try {
    const challenge = IDENTITY_CHALLENGE_PREFIX + hub;
    fields.identitySignature = crypto.sign(null, Buffer.from(challenge, 'utf8'), crypto.createPrivateKey(DEVICE_IDENTITY.privateKey)).toString('base64');
  } catch (err) {
    console.error('[sinan-agent] identity signature failed:', err && err.message ? err.message : err);
  }
  return fields;
}

// 持久机器身份：首次生成后写入文件；临时文件 + 原子 link 发布，避免并发覆盖或半截文件
const NODE_ID_FILE = path.join(CFG_DIR, 'machine-id');
const NODE_ID_RE = /^m_[0-9a-f]{32}$/;
function legacyHostId() {
  return 'm_' + crypto.createHash('sha1').update(os.hostname()).digest('hex').slice(0, 8);
}
function readNodeIdFile() {
  try {
    const v = fs.readFileSync(NODE_ID_FILE, 'utf8').trim();
    if (NODE_ID_RE.test(v)) return { status: 'ok', id: v };
    return { status: 'invalid' };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { status: 'missing' };
    return { status: 'unreadable', error: err };
  }
}
function publishNodeId(id) {
  const tmp = NODE_ID_FILE + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
  let tmpFileClosed = false;
  try {
    fs.mkdirSync(CFG_DIR, { recursive: true, mode: 0o700 });
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, id);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
      tmpFileClosed = true;
    }
    try {
      // 同目录硬链接：原子发布，且已存在时不会覆盖并发写入者
      fs.linkSync(tmp, NODE_ID_FILE);
      return true;
    } catch (err) {
      if (err && err.code === 'EEXIST') return true;
      // 文件系统不支持硬链接：fail closed，不直接创建最终文件（避免并发读到空/半截文件）
      if (err && ['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(err.code)) {
        console.error(
          '[sinan-agent] machine-id hardlink unsupported (' + err.code + '); identity not persisted'
        );
        return false;
      }
      throw err;
    }
  } catch (err) {
    console.error(
      '[sinan-agent] machine-id write failed:',
      err && err.message ? err.message : err
    );
    return false;
  } finally {
    if (tmpFileClosed) {
      try {
        fs.unlinkSync(tmp);
      } catch {}
    }
  }
}
function loadOrCreateNodeId() {
  const current = readNodeIdFile();
  if (current.status === 'ok') return { status: 'persistent', id: current.id };
  if (current.status === 'invalid') {
    console.error(
      '[sinan-agent] machine-id invalid; using legacy hostname id for this run (file left untouched)'
    );
    return { status: 'legacy', id: legacyHostId() };
  }
  if (current.status === 'unreadable') {
    console.error(
      '[sinan-agent] machine-id unreadable; using legacy hostname id for this run:',
      current.error && current.error.message ? current.error.message : current.error
    );
    return { status: 'legacy', id: legacyHostId() };
  }
  const id = 'm_' + crypto.randomBytes(16).toString('hex');
  const written = publishNodeId(id);
  const after = readNodeIdFile();
  if (after.status === 'ok') {
    if (written && after.id !== id) {
      console.error('[sinan-agent] machine-id adopted from concurrent writer');
    }
    return { status: 'persistent', id: after.id };
  }
  // 写入后仍无法读回有效值：不能宣称身份已持久化，退回弱身份且不上报 agentNodeId
  console.error('[sinan-agent] machine-id not verifiable after write; using legacy hostname id for this run');
  return { status: 'legacy', id: legacyHostId() };
}
const AGENT_IDENTITY = loadOrCreateNodeId();
const AGENT_NODE_ID = AGENT_IDENTITY.status === 'persistent' ? AGENT_IDENTITY.id : '';

function normalizeCfg(raw) {
  if (raw && Array.isArray(raw.hubs)) return raw;
  if (raw && raw.hub) return { hubs: [{ hub: raw.hub, deviceId: raw.deviceId, deviceToken: raw.deviceToken }] };
  return { hubs: [] };
}

function upsertHub(cfg, entry) {
  const hubs = (cfg.hubs || []).filter((h) => h.hub !== entry.hub);
  hubs.push({ ...(cfg.hubs || []).find((h) => h.hub === entry.hub), ...entry });
  cfg.hubs = hubs;
  return cfg;
}

function loadCfg() {
  try {
    return normalizeCfg(JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')));
  } catch {
    return { hubs: [] };
  }
}

function saveCfg(cfg) {
  fs.mkdirSync(CFG_DIR, { recursive: true });
  fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

// Tailscale 临时配对端点：内联实现与 server/agentPairListener.ts 对齐（agent.mjs 不能 import TS 模块）
const PAIR_LISTEN = getArg('pair-listen') || process.env.SINAN_PAIR_LISTEN || '';
const PAIR_PRINT = args.includes('--pair-print');
const PAIR_PORT = Number(getArg('pair-port')) || 0;
const PAIR_TIMEOUT_MS = 10 * 60 * 1000;
const PAIR_INFO = PAIR_LISTEN ? {
  name: os.hostname(),
  host: PAIR_LISTEN,
  publicKey: DEVICE_IDENTITY.publicKey,
  fingerprint: DEVICE_IDENTITY.fingerprint,
  shortCode: String(crypto.randomInt(0, 1000000)).padStart(6, '0'),
  expiresAt: Date.now() + PAIR_TIMEOUT_MS,
} : null;
function isTailnetPairAddress(ip) {
  const parts = String(ip).split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}
function printPairInfo() {
  console.error('[sinan-agent] pairingInfo ' + JSON.stringify(PAIR_INFO));
}
function startPairEndpoint() {
  return new Promise((resolve, reject) => {
    if (!PAIR_INFO || !isTailnetPairAddress(PAIR_INFO.host)) {
      reject(new Error('Tailscale pairing endpoint must bind a 100.64.0.0/10 address'));
      return;
    }
    if (PAIR_PRINT) { printPairInfo(); resolve(null); return; }
    let timer = null;
    let confirmed = false;
    let server;
    const closeAndResolve = (result) => {
      if (timer) clearTimeout(timer);
      try { server.close(); } catch {}
      resolve(result);
    };
    const send = (res, status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    server = http.createServer(async (req, res) => {
      const route = (req.url || '/').split('?')[0];
      if (req.method === 'GET' && route === '/api/pairing/v2/info') {
        send(res, 200, { ...PAIR_INFO, channels: [], endpoints: [] });
        return;
      }
      if (req.method === 'POST' && route === '/api/pairing/v2/confirm') {
        if (confirmed) { send(res, 409, { error: 'Pairing already confirmed' }); return; }
        let raw = '';
        try {
          raw = await new Promise((ok, bad) => {
            let size = 0;
            req.setEncoding('utf8');
            req.on('data', (chunk) => {
              size += chunk.length;
              if (size > 4096) { bad(new Error('body too large')); req.destroy(); } else raw += chunk;
            });
            req.on('end', () => ok(raw));
            req.on('error', bad);
          });
        } catch { send(res, 400, { error: 'Invalid confirmation body' }); return; }
        let body = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch { send(res, 400, { error: 'Invalid confirmation body' }); return; }
        const code = String(body.shortCode || '');
        if (!/^\\d{6}$/.test(code) || code !== PAIR_INFO.shortCode) {
          send(res, 400, { error: '短码不匹配，确认失败' });
          return;
        }
        if (body.fingerprint && body.fingerprint !== PAIR_INFO.fingerprint) {
          send(res, 400, { error: '公钥指纹不匹配，确认失败' });
          return;
        }
        if (PAIR_INFO.expiresAt <= Date.now()) {
          send(res, 400, { error: '配对串已过期' });
          return;
        }
        confirmed = true;
        const hub = String(body.hub || '').trim();
        const token = String(body.token || '').trim();
        if (hub && token) {
          const cfg = loadCfg();
          upsertHub(cfg, { hub, deviceId: String(body.deviceId || ''), pairCode: token });
          saveCfg(cfg);
        }
        send(res, 200, { ok: true, fingerprint: PAIR_INFO.fingerprint, shortCode: PAIR_INFO.shortCode });
        res.once('finish', () => closeAndResolve({ hub, token }));
        return;
      }
      send(res, 404, { error: 'Not found' });
    });
    server.once('error', reject);
    server.listen(PAIR_PORT, PAIR_INFO.host, () => {
      printPairInfo();
      timer = setTimeout(() => closeAndResolve(null), PAIR_TIMEOUT_MS);
      if (timer.unref) timer.unref();
    });
  });
}

// 断线期间的结果只放内存，重连后补发；进程重启就丢（不落盘）

function detectBin(bin) {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    execFile(cmd, [bin], { timeout: 1500 }, (err, stdout) => {
      if (err || !stdout.trim()) resolve(null);
      else resolve(stdout.trim().split(/\\r?\\n/)[0]);
    });
  });
}

async function detectAgents() {
  const candidates = [
    { name: 'Claude Code', bin: 'claude' },
    { name: 'Codex', bin: 'codex' },
    { name: 'Gemini CLI', bin: 'gemini' },
    { name: 'pi', bin: 'pi' },
  ];
  const found = [];
  for (const c of candidates) {
    const p = await detectBin(c.bin);
    if (p) found.push({ name: c.name, ver: 'installed', path: p, state: 'ok' });
  }
  return found;
}

// Lightweight RFC6455 WebSocket client using Node core http/https (no npm install needed)
function connectWs(urlStr, outbox) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const isSecure = u.protocol === 'wss:';
    const mod = isSecure ? https : http;
    const key = crypto.randomBytes(16).toString('base64');
    const req = mod.request({
      hostname: u.hostname,
      port: u.port || (isSecure ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });
    req.on('error', reject);
    req.on('upgrade', (res, socket, head) => {
      let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
      const listeners = { message: [], close: [] };
      const sendFrame = (opcode, payloadBuf) => {
        const mask = crypto.randomBytes(4);
        const len = payloadBuf.length;
        let header;
        if (len < 126) {
          header = Buffer.alloc(6);
          header[0] = 0x80 | opcode;
          header[1] = 0x80 | len;
          mask.copy(header, 2);
        } else if (len < 65536) {
          header = Buffer.alloc(8);
          header[0] = 0x80 | opcode;
          header[1] = 0x80 | 126;
          header.writeUInt16BE(len, 2);
          mask.copy(header, 4);
        } else {
          header = Buffer.alloc(14);
          header[0] = 0x80 | opcode;
          header[1] = 0x80 | 127;
          header.writeBigUInt64BE(BigInt(len), 2);
          mask.copy(header, 10);
        }
        const masked = Buffer.alloc(len);
        for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i % 4];
        socket.write(Buffer.concat([header, masked]));
      };

      let sessionKey = null;
      const api = {
        setSessionKey: (k) => { sessionKey = k; },
        flushOutbox: () => {
          for (const ev of outbox.events) api.sendJson(ev);
        },
        sendJson: (obj) => {
          try {
            let payload = obj;
            if (obj && obj.type === 'sinan:event' && !obj.id) {
              obj.id = 'ev-' + Date.now().toString(36) + '-' + (++outbox.seq);
              outbox.events.push(obj);
              if (outbox.events.length > 500) outbox.events.shift();
            }
            if (sessionKey) {
              const iv = crypto.randomBytes(12);
              const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
              const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
              payload = {
                type: 'enc',
                iv: iv.toString('base64'),
                ct: ct.toString('base64'),
                tag: cipher.getAuthTag().toString('base64'),
              };
            }
            sendFrame(0x1, Buffer.from(JSON.stringify(payload), 'utf8'));
          } catch {
            // socket already closed; close handler will reconnect
          }
        },
        close: () => {
          try { sendFrame(0x8, Buffer.alloc(0)); } catch {}
          socket.destroy();
        },
        onMessage: (fn) => listeners.message.push(fn),
        onClose: (fn) => listeners.close.push(fn),
      };

      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          const b0 = buf[0];
          const b1 = buf[1];
          const opcode = b0 & 0x0f;
          let len = b1 & 0x7f;
          let offset = 2;
          if (len === 126) {
            if (buf.length < 4) return;
            len = buf.readUInt16BE(2);
            offset = 4;
          } else if (len === 127) {
            if (buf.length < 10) return;
            len = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          if (buf.length < offset + len) return;
          const payload = buf.subarray(offset, offset + len);
          buf = buf.subarray(offset + len);
          if (opcode === 0x8) {
            api.close();
            return;
          }
          if (opcode === 0x9) {
            sendFrame(0xA, payload);
            continue;
          }
          if (opcode === 0x1) {
            let text = payload.toString('utf8');
            if (sessionKey) {
              try {
                const outer = JSON.parse(text);
                if (outer && outer.type === 'enc') {
                  const decipher = crypto.createDecipheriv(
                    'aes-256-gcm',
                    sessionKey,
                    Buffer.from(String(outer.iv || ''), 'base64'),
                  );
                  decipher.setAuthTag(Buffer.from(String(outer.tag || ''), 'base64'));
                  const plain = Buffer.concat([
                    decipher.update(Buffer.from(String(outer.ct || ''), 'base64')),
                    decipher.final(),
                  ]).toString('utf8');
                  text = plain;
                }
              } catch {
                return;
              }
            }
            try {
              const peek = JSON.parse(text);
              if (peek && peek.type === 'ack' && typeof peek.id === 'string') {
                for (let i = outbox.events.length - 1; i >= 0; i--) {
                  if (outbox.events[i].id === peek.id) outbox.events.splice(i, 1);
                }
              }
            } catch {}
            listeners.message.forEach((fn) => fn(text));
          }
        }
      });
      socket.on('close', () => listeners.close.forEach((fn) => fn()));
      socket.on('error', () => listeners.close.forEach((fn) => fn()));
      resolve(api);
    });
    req.end();
  });
}

const pendingApprovals = new Map();
const runningChildren = new Map();
const termSessions = new Map();

function runShellCommand(ws, sessionId, toolId, cmd, cwd, tag) {
  const start = Date.now();
  const isWin = process.platform === 'win32';
  const shellBin = isWin ? 'cmd.exe' : '/bin/sh';
  const shellArgs = isWin ? ['/c', cmd] : ['-lc', cmd];
  const child = spawn(shellBin, shellArgs, { cwd: cwd || os.homedir(), env: process.env });
  runningChildren.set(sessionId, child);
  let out = '';

  child.stdout.on('data', (d) => {
    out += d.toString('utf8');
    if (out.length > 16000) out = out.slice(-16000);
    ws.sendJson({ type: 'sinan:event', sessionId, kind: 'tool_update', toolId, state: 'running', out });
  });
  child.stderr.on('data', (d) => {
    out += d.toString('utf8');
    if (out.length > 16000) out = out.slice(-16000);
    ws.sendJson({ type: 'sinan:event', sessionId, kind: 'tool_update', toolId, state: 'running', out });
  });
  child.on('close', (code) => {
    runningChildren.delete(sessionId);
    const ms = ((Date.now() - start) / 1000).toFixed(1) + 's';
    ws.sendJson({
      type: 'sinan:event',
      sessionId,
      kind: 'tool_update',
      toolId,
      state: code === 0 ? 'done' : 'fail',
      ms,
      out: out || (code === 0 ? '(exit 0)' : '(exit ' + code + ')'),
    });
    ws.sendJson({
      type: 'sinan:event',
      sessionId,
      kind: 'agent_chunk',
      tag,
      text: code === 0 ? 'Command completed (' + ms + ').' : 'Exited with code ' + code + '.',
    });
  });
}

async function handleFs(action, msg) {
  const target = path.resolve(msg.path || os.homedir());
  if (action === 'list') {
    const entries = fs.readdirSync(target, { withFileTypes: true });
    const dirs = [];
    const files = [];
    for (const e of entries) {
      if (e.isDirectory()) dirs.push({ name: e.name, dirs: [], files: [] });
      else {
        let st;
        try { st = fs.statSync(path.join(target, e.name)); } catch { st = null; }
        files.push({
          name: e.name,
          size: st ? (st.size < 1024 ? st.size + ' B' : (st.size / 1024).toFixed(1) + ' KB') : '—',
          mtime: st ? st.mtime.toISOString().slice(5, 16).replace('T', ' ') : '—',
        });
      }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a.name.localeCompare(b.name));
    return { path: target, node: { name: path.basename(target) || '/', dirs, files } };
  }
  if (action === 'read') {
    const raw = fs.readFileSync(target);
    if (msg.encoding === 'base64') {
      const cap = 24 * 1024 * 1024;
      const sliced = raw.length > cap ? raw.subarray(0, cap) : raw;
      return { contentBase64: sliced.toString('base64'), size: raw.length, truncated: raw.length > cap };
    }
    const truncated = raw.length > 512 * 1024;
    return { content: raw.subarray(0, 512 * 1024).toString('utf8'), truncated };
  }
  if (action === 'mkdir') {
    fs.mkdirSync(target, { recursive: true });
    return { ok: true };
  }
  if (action === 'write') {
    fs.writeFileSync(target, Buffer.from(msg.contentBase64 || '', 'base64'));
    return { ok: true };
  }
  if (action === 'rename') {
    if (!msg.to) throw new Error('Missing target path');
    fs.renameSync(target, path.resolve(msg.to));
    return { ok: true };
  }
  if (action === 'remove') {
    fs.rmSync(target, { recursive: true, force: true });
    return { ok: true };
  }
  if (action === 'chmod') {
    fs.chmodSync(target, Number(msg.mode) || 0o644);
    return { ok: true };
  }
  throw new Error('Unknown FS action');
}

function geminiSessionIndex(binPath, cwd, id) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(binPath, ['--list-sessions'], { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      resolve(null);
      return;
    }
    let out = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      resolve(null);
    }, 15000);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { out += d.toString('utf8'); });
    child.on('close', () => {
      clearTimeout(timer);
      for (const line of out.split('\\n')) {
        const m = line.match(/^\\s*(\\d+)\\.\\s.*\\[([^\\]]+)\\]/);
        if (!m) continue;
        const sid = m[2].trim();
        if (sid === id || sid.startsWith(id) || id.startsWith(sid)) {
          resolve(Number(m[1]));
          return;
        }
      }
      resolve(null);
    });
  });
}

function scheduleRetry(hubUrl, delayMs) {
  setTimeout(() => {
    void startLink(hubUrl).catch((err) => {
      console.error('[sinan-agent] retry failed:', err && err.message ? err.message : err);
      scheduleRetry(hubUrl, 5000);
    });
  }, delayMs);
}

function connectStdio(outbox) {
  const listeners = { message: [], close: [] };
  let sessionKey = null;
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const raw = line.trim();
    if (!raw) return;
    for (const fn of listeners.message) {
      try { fn(raw); } catch {}
    }
  });
  rl.on('close', () => {
    for (const fn of listeners.close) {
      try { fn(); } catch {}
    }
  });
  const api = {
    setSessionKey: (k) => { sessionKey = k; },
    flushOutbox: () => { for (const ev of outbox.events) api.sendJson(ev); },
    sendJson: (obj) => {
      try {
        let payload = obj;
        if (obj && obj.type === 'sinan:event' && !obj.id) {
          obj.id = 'ev-' + Date.now().toString(36) + '-' + (++outbox.seq);
          outbox.events.push(obj);
          if (outbox.events.length > 500) outbox.events.shift();
        }
        if (sessionKey) {
          const iv = crypto.randomBytes(12);
          const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
          const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
          payload = { type: 'enc', iv: iv.toString('base64'), ct: ct.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
        }
        process.stdout.write(JSON.stringify(payload) + '\\n');
      } catch {}
    },
    close: () => { try { process.stdin.pause(); } catch {} process.exit(0); },
    onMessage: (fn) => listeners.message.push(fn),
    onClose: (fn) => listeners.close.push(fn),
  };
  return Promise.resolve(api);
}

function encodePiProject(cwd) {
  const clean = cwd.replace(/\\/+$/, '');
  return '--' + clean.replace(/^\\//, '').replace(/\\//g, '-') + '--';
}

function latestCliSessionId(bin, cwd, sinceMs) {
  try {
    if (bin === 'pi') {
      const dir = path.join(os.homedir(), '.pi', 'agent', 'sessions', encodePiProject(cwd));
      let best = null;
      for (const n of fs.readdirSync(dir)) {
        if (!n.endsWith('.jsonl')) continue;
        const full = path.join(dir, n);
        const st = fs.statSync(full);
        if (st.mtimeMs < sinceMs - 5000) continue;
        if (!best || st.mtimeMs > best.mtime) best = { full, mtime: st.mtimeMs, name: n };
      }
      if (!best) return '';
      try {
        const first = JSON.parse(fs.readFileSync(best.full, 'utf8').split('\\n')[0]);
        if (first && first.id) return String(first.id);
      } catch {}
      const m = best.name.match(/_([0-9a-f-]{20,})\.jsonl$/i);
      return m ? m[1] : '';
    }
    if (bin === 'codex') {
      const base = path.join(os.homedir(), '.codex', 'sessions');
      let best = null;
      for (const rel of fs.readdirSync(base, { recursive: true })) {
        if (!rel.endsWith('.jsonl')) continue;
        const full = path.join(base, rel);
        const st = fs.statSync(full);
        if (st.mtimeMs < sinceMs - 5000) continue;
        if (!best || st.mtimeMs > best.mtime) best = { mtime: st.mtimeMs, name: rel };
      }
      if (!best) return '';
      const m = best.name.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      return m ? m[1] : '';
    }
  } catch {}
  return '';
}

async function startLink(hub) {
  const cfg = loadCfg();
  const entry = (cfg.hubs || []).find((h) => h.hub === hub) || {};
  const agents = await detectAgents();
  const workdirs = [process.cwd(), os.homedir()].filter((v, i, a) => a.indexOf(v) === i);

  console.log('[sinan-agent] Connecting to', hub);
  const outbox = { events: [], seq: 0 };
  const ws = STDIO ? await connectStdio(outbox) : await connectWs(hub, outbox);
  let hbTimer = null;
  let livenessTimer = null;
  let lastMsgAt = Date.now();
  const devKeys = crypto.generateKeyPairSync('x25519');
  const devPub = devKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  let pendingKey = null;
  let noCreds = false;
  let authFailed = false;

  const effectivePairCode = PAIR_CODE || String(entry.pairCode || '');
  if (effectivePairCode && !entry.deviceToken) {
    ws.sendJson({
      type: 'pair',
      code: effectivePairCode,
      hostname: os.hostname(),
      os: process.platform,
      arch: process.arch,
      user: os.userInfo().username,
      ...(AGENT_NODE_ID ? { agentNodeId: AGENT_NODE_ID } : {}),
      ...identityFields(hub),
      workdirs,
      agents,
      agentVer: 'sinan-agent-mjs 1.1.0',
      uptime: Math.floor(os.uptime() / 60) + 'm',
    });
  } else if (entry.deviceToken) {
    console.log('[sinan-agent] Using saved device token for', entry.deviceId || '(unknown)');
    ws.sendJson({
      type: 'hello',
      deviceToken: entry.deviceToken,
      ...(AGENT_NODE_ID ? { agentNodeId: AGENT_NODE_ID } : {}),
      ...identityFields(hub),
      workdirs,
      agents,
      uptime: Math.floor(os.uptime() / 60) + 'm',
    });
  } else {
    console.error('[sinan-agent] No token for', hub, '— provide --code to pair it');
    noCreds = true;
    ws.close();
    return;
  }

  ws.onMessage(async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    lastMsgAt = Date.now();

    if (msg.type === 'paired' || msg.type === 'welcome') {
      if (msg.type === 'paired') {
        const next = loadCfg();
        upsertHub(next, { hub, deviceId: msg.deviceId, deviceToken: msg.deviceToken, pairCode: '' });
        saveCfg(next);
        console.log('[sinan-agent] Paired as', msg.deviceId);
      } else {
        console.log('[sinan-agent] Online as', msg.deviceId);
      }
      ws.flushOutbox();
      if (msg.hubPub && msg.sid) {
        try {
          const peer = crypto.createPublicKey({
            key: Buffer.from(String(msg.hubPub), 'base64'),
            format: 'der',
            type: 'spki',
          });
          const shared = crypto.diffieHellman({ privateKey: devKeys.privateKey, publicKey: peer });
          const binding = crypto
            .createHash('sha256')
            .update(String(msg.deviceToken || entry.deviceToken || ''))
            .digest('hex');
          pendingKey = Buffer.from(
            crypto.hkdfSync(
              'sha256',
              shared,
              Buffer.from(String(msg.sid)),
              Buffer.from('sinan-agent-v1|' + binding),
              32,
            ),
          );
          ws.sendJson({ type: 'session:key', devicePub: devPub });
        } catch {
          console.log('[sinan-agent] session key setup failed, staying on TLS only');
        }
      }
    } else if (msg.type === 'session:ok') {
      if (pendingKey) {
        ws.setSessionKey(pendingKey);
        console.log('[sinan-agent] session encrypted (X25519 + AES-GCM)');
      }
      ws.flushOutbox();
    } else if (msg.type === 'session:error') {
      console.log('[sinan-agent] hub rejected session key, staying on TLS only');
    } else if (msg.type === 'error') {
      console.error('[sinan-agent] Error:', msg.message);
      if (/Unauthorized|Invalid or expired|already active/i.test(String(msg.message || ''))) {
        authFailed = true;
      }
    } else if (msg.type === 'fs:req') {
      try {
        const data = await handleFs(msg.action, msg);
        ws.sendJson({ type: 'fs:res', reqId: msg.reqId, data });
      } catch (err) {
        ws.sendJson({ type: 'fs:res', reqId: msg.reqId, error: err.message });
      }
    } else if (msg.type === 'exec:req') {
      const cmd = String(msg.command || '');
      const cwd = msg.cwd ? String(msg.cwd) : os.homedir();
      const timeoutMs = Math.max(1000, Math.min(30000, Number(msg.timeoutMs) || 15000));
      const isWin = process.platform === 'win32';
      const shellBin = isWin ? 'cmd.exe' : '/bin/sh';
      const shellArgs = isWin ? ['/c', cmd] : ['-lc', cmd];
      try {
        const child = spawn(shellBin, shellArgs, { cwd, env: process.env });
        let out = '';
        let done = false;
        const t = setTimeout(() => {
          if (done) return;
          done = true;
          try { child.kill('SIGTERM'); } catch {}
          ws.sendJson({ type: 'exec:res', reqId: msg.reqId, data: { exitCode: null, output: out + '\\n[Timed out]' } });
        }, timeoutMs);
        child.stdout.on('data', (d) => {
          out += d.toString('utf8');
          if (out.length > 16000) out = out.slice(-16000);
        });
        child.stderr.on('data', (d) => {
          out += d.toString('utf8');
          if (out.length > 16000) out = out.slice(-16000);
        });
        child.on('error', (err) => {
          clearTimeout(t);
          if (!done) {
            done = true;
            ws.sendJson({ type: 'exec:res', reqId: msg.reqId, error: err.message });
          }
        });
        child.on('close', (code) => {
          clearTimeout(t);
          if (!done) {
            done = true;
            ws.sendJson({ type: 'exec:res', reqId: msg.reqId, data: { exitCode: code, output: out.trim() } });
          }
        });
      } catch (err) {
        ws.sendJson({ type: 'exec:res', reqId: msg.reqId, error: err.message });
      }
    } else if (msg.type === 'agent:req') {
      const binMap = { claude: 'claude', codex: 'codex', gemini: 'gemini', pi: 'pi', kimi: 'kimi', omp: 'omp', opencode: 'opencode', grok: 'grok', copilot: 'copilot', agy: 'agy', mcode: 'mcode', dsh: 'dsh', hermes: 'hermes' };
      const bin = binMap[msg.agentId] || '';
      const binPath = bin ? await detectBin(bin) : null;
      if (!binPath) {
        ws.sendJson({ type: 'agent:res', reqId: msg.reqId, error: 'Agent not installed on this computer' });
        return;
      }
      const cliArgs = bin === 'claude'
        ? ['-p', String(msg.prompt || ''), '--output-format', 'text']
        : [String(msg.prompt || '')];
      const child = spawn(binPath, cliArgs, { cwd: msg.cwd || os.homedir(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      const timer = setTimeout(() => {
        try { child.kill('SIGTERM'); } catch {}
      }, Math.min(Number(msg.timeoutMs) || 180000, 600000));
      child.stdout.on('data', (d) => {
        out += d.toString('utf8');
        if (out.length > 32000) out = out.slice(-32000);
      });
      child.stderr.on('data', (d) => {
        out += d.toString('utf8');
        if (out.length > 32000) out = out.slice(-32000);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        ws.sendJson({ type: 'agent:res', reqId: msg.reqId, data: { output: out.slice(0, 32000), exitCode: code } });
      });
    } else if (msg.type === 'term:open') {
      const id = String(msg.id || '');
      if (!id) return;
      const cols = Math.max(20, Math.min(300, Number(msg.cols) || 80));
      const rows = Math.max(8, Math.min(120, Number(msg.rows) || 24));
      try {
        const env = { ...process.env, TERM: 'xterm-256color', COLUMNS: String(cols), LINES: String(rows) };
        const home = os.homedir();
        let child;
        if (process.platform === 'win32') {
          child = spawn('powershell.exe', ['-NoLogo', '-NoProfile'], { env, cwd: home });
        } else {
          const shell = process.env.SHELL || '/bin/bash';
          const hasScript = fs.existsSync('/usr/bin/script') || fs.existsSync('/bin/script');
          if (hasScript && process.platform === 'darwin') {
            child = spawn('script', ['-q', '/dev/null', shell, '-l'], { env, cwd: home });
          } else if (hasScript) {
            child = spawn('script', ['-qfec', shell + ' -l', '/dev/null'], { env, cwd: home });
          } else {
            child = spawn(shell, ['-l'], { env, cwd: home });
          }
        }
        const decoder = new StringDecoder('utf8');
        const sendOut = (d) => ws.sendJson({ type: 'term:data', id, data: decoder.write(d) });
        child.stdout.on('data', sendOut);
        child.stderr.on('data', sendOut);
        child.on('error', (err) => ws.sendJson({ type: 'term:data', id, data: '\\r\\n' + err.message + '\\r\\n' }));
        child.on('close', () => {
          termSessions.delete(id);
          try { ws.sendJson({ type: 'term:exit', id }); } catch {}
        });
        termSessions.set(id, child);
        ws.sendJson({ type: 'term:ready', id });
      } catch (err) {
        ws.sendJson({ type: 'term:data', id, data: '\\r\\n' + err.message + '\\r\\n' });
        ws.sendJson({ type: 'term:exit', id });
      }
    } else if (msg.type === 'term:input') {
      const child = termSessions.get(String(msg.id || ''));
      if (child && child.stdin.writable && typeof msg.data === 'string') child.stdin.write(msg.data);
    } else if (msg.type === 'term:close') {
      const id = String(msg.id || '');
      const child = termSessions.get(id);
      if (child) { try { child.kill('SIGHUP'); } catch {} }
      termSessions.delete(id);
      try { ws.sendJson({ type: 'term:exit', id }); } catch {}
    } else if (msg.type === 'sinan:exec') {
      const { sessionId, prompt, cwd, agentId, agentTag } = msg;
      const toolId = 't-' + Date.now().toString(36);
      const clean = String(prompt || '').trim();
      const shellCmd = clean.startsWith('/sh ') ? clean.slice(4).trim() : clean.startsWith('!') ? clean.slice(1).trim() : '';

      if (shellCmd) {
        const needsApproval = /\\b(rm|mv|chmod|chown|systemctl|docker\\s+system\\s+prune|kill)\\b/.test(shellCmd);
        if (needsApproval) {
          pendingApprovals.set(toolId, { sessionId, cmd: shellCmd, cwd, tag: agentTag });
          ws.sendJson({
            type: 'sinan:event',
            sessionId,
            kind: 'tool_start',
            toolId,
            name: 'Shell',
            cmd: shellCmd,
            wait: true,
            out: 'Awaiting mobile approval before execution',
          });
        } else {
          ws.sendJson({ type: 'sinan:event', sessionId, kind: 'tool_start', toolId, name: 'Shell', cmd: shellCmd });
          runShellCommand(ws, sessionId, toolId, shellCmd, cwd, agentTag);
        }
        return;
      }

      // Check if selected CLI agent exists locally (claude / codex / gemini / pi)
      const binMap = { claude: 'claude', codex: 'codex', gemini: 'gemini', pi: 'pi', kimi: 'kimi', omp: 'omp', opencode: 'opencode', grok: 'grok', copilot: 'copilot', agy: 'agy', mcode: 'mcode', dsh: 'dsh', hermes: 'hermes' };
      const bin = binMap[agentId] || '';
      const binPath = bin ? await detectBin(bin) : null;
      if (binPath) {
        let cliArgs;
        if (bin === 'claude') {
          cliArgs = ['-p', clean, '--output-format', 'stream-json', '--include-partial-messages', '--verbose'];
          if (msg.resumeId) cliArgs.push('--resume', String(msg.resumeId));
        } else if (bin === 'pi') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('--session', String(msg.resumeId));
        } else if (bin === 'codex') {
          cliArgs = msg.resumeId
            ? ['exec', 'resume', String(msg.resumeId), clean]
            : ['exec', clean];
        } else if (bin === 'gemini') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) {
            const rid = String(msg.resumeId);
            if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rid)) {
              cliArgs.push('--resume', rid);
            } else {
              const idx = await geminiSessionIndex(binPath, msg.cwd || os.homedir(), rid);
              if (!idx) {
                ws.sendJson({
                  type: 'sinan:event',
                  sessionId,
                  kind: 'tool_update',
                  toolId,
                  state: 'fail',
                  out: '在当前项目里找不到这个 Gemini 会话，可能工作目录不对',
                });
                return;
              }
              cliArgs.push('--resume', String(idx));
            }
          }
        } else if (bin === 'kimi') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('--session', String(msg.resumeId));
        } else if (bin === 'omp') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('--resume', String(msg.resumeId));
        } else if (bin === 'opencode') {
          cliArgs = ['run'];
          if (msg.resumeId) cliArgs.push('--session', String(msg.resumeId));
          cliArgs.push(clean);
        } else if (bin === 'grok') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('-r', String(msg.resumeId));
        } else if (bin === 'copilot') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('-r', String(msg.resumeId));
        } else if (bin === 'agy') {
          cliArgs = ['-p', clean];
          if (msg.resumeId) cliArgs.push('--conversation', String(msg.resumeId));
        } else if (bin === 'mcode') {
          cliArgs = ['exec'];
          if (msg.resumeId) cliArgs.push('--session', String(msg.resumeId));
          cliArgs.push(clean);
        } else if (bin === 'dsh') {
          cliArgs = ['headless'];
          if (msg.resumeId) cliArgs.push('--session-id', String(msg.resumeId));
          cliArgs.push(clean);
        } else if (bin === 'hermes') {
          cliArgs = ['-z', clean];
          if (msg.resumeId) cliArgs.push('--resume', String(msg.resumeId));
        } else {
          cliArgs = [clean];
        }
        ws.sendJson({
          type: 'sinan:event',
          sessionId,
          kind: 'tool_start',
          toolId,
          name: agentTag || bin,
          cmd: bin + ' ' + JSON.stringify(clean),
        });
        const startTs = Date.now();
        const child = spawn(binPath, cliArgs, { cwd: cwd || os.homedir(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
        runningChildren.set(sessionId, child);
        let output = '';
        let streamedText = '';
        let pendingText = '';
        let flushTimer = null;
        let sawPartial = false;
        let reportedSessionId = '';
        const flushText = () => {
          if (!pendingText) return;
          const piece = pendingText;
          pendingText = '';
          streamedText += piece;
          ws.sendJson({ type: 'sinan:event', sessionId, kind: 'agent_chunk', tag: agentTag || bin, text: piece, append: true });
        };
        const queueText = (t) => {
          pendingText += t;
          if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; flushText(); }, 200);
        };
        const handleLine = (line) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          if (bin === 'claude') {
            try {
              const evt = JSON.parse(trimmed);
              if (evt && evt.session_id && !reportedSessionId) {
                reportedSessionId = String(evt.session_id);
                ws.sendJson({ type: 'sinan:event', sessionId, kind: 'session_id', resumeId: reportedSessionId });
              }
              if (evt && evt.type === 'stream_event' && evt.event && evt.event.type === 'content_block_delta' && evt.event.delta && typeof evt.event.delta.text === 'string') {
                sawPartial = true;
                queueText(evt.event.delta.text);
                return;
              }
              if (sawPartial) return;
              if (evt && evt.type === 'assistant' && evt.message && Array.isArray(evt.message.content)) {
                queueText(evt.message.content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join(''));
                return;
              }
              if (evt && evt.type === 'result' && typeof evt.result === 'string') {
                queueText(evt.result);
                return;
              }
              return;
            } catch {
              // not JSON, treat as plain text
            }
          }
          queueText(trimmed + '\\n');
        };
        let stdoutBuf = '';
        child.stdout.on('data', (d) => {
          const chunk = d.toString('utf8');
          output += chunk;
          stdoutBuf += chunk;
          let idx;
          while ((idx = stdoutBuf.indexOf('\\n')) >= 0) {
            handleLine(stdoutBuf.slice(0, idx));
            stdoutBuf = stdoutBuf.slice(idx + 1);
          }
        });
        child.stderr.on('data', (d) => { output += d.toString('utf8'); });
        child.on('close', (code) => {
          if (stdoutBuf.trim()) handleLine(stdoutBuf);
          if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
          flushText();
          runningChildren.delete(sessionId);
          if (!reportedSessionId) {
            const found = latestCliSessionId(bin, msg.cwd || os.homedir(), startTs);
            if (found) {
              reportedSessionId = found;
              ws.sendJson({ type: 'sinan:event', sessionId, kind: 'session_id', resumeId: found });
            }
          }
          const ms = ((Date.now() - startTs) / 1000).toFixed(1) + 's';
          ws.sendJson({
            type: 'sinan:event',
            sessionId,
            kind: 'tool_update',
            toolId,
            state: code === 0 ? 'done' : 'fail',
            ms,
            out: output.slice(0, 8000) || ('(exit ' + code + ')'),
          });
          if (!streamedText) {
            ws.sendJson({
              type: 'sinan:event',
              sessionId,
              kind: 'agent_chunk',
              tag: agentTag || bin,
              text: output.trim() || ('Exited with code ' + code),
            });
          }
        });
      } else {
        // Run directly as command if user typed shell-like command or show hint
        ws.sendJson({ type: 'sinan:event', sessionId, kind: 'tool_start', toolId, name: 'Shell', cmd: clean });
        runShellCommand(ws, sessionId, toolId, clean, cwd, agentTag || 'Shell');
      }
    } else if (msg.type === 'agent:sessions') {
      try {
        let wanted = String(msg.agent || 'claude');
        const out = [];
        const textOf = (c) => {
          if (typeof c === 'string') return c;
          if (Array.isArray(c)) return c.map((x) => (x && (x.text || x.thinking)) || '').join(' ');
          return '';
        };
        const previewOf = (file, agent) => {
          try {
            if (agent === 'gemini') {
              const data = JSON.parse(fs.readFileSync(file, 'utf8'));
              const msgs = Array.isArray(data.messages) ? data.messages : [];
              const first = msgs.find((m) => m && m.type === 'user');
              return String((first && (first.content || first.text)) || '').replace(/\\s+/g, ' ').trim().slice(0, 200);
            }
            const buf = fs.readFileSync(file).subarray(0, 262144).toString('utf8');
            for (const line of buf.split('\\n')) {
              if (!line.trim()) continue;
              let d;
              try { d = JSON.parse(line); } catch { continue; }
              if (agent === 'claude') {
                if (d.type === 'queue-operation' && d.content) return String(d.content).replace(/\\s+/g, ' ').trim().slice(0, 200);
                if (d.type === 'user' && d.message) {
                  const t = textOf(d.message.content);
                  if (t.trim()) return t.replace(/\\s+/g, ' ').trim().slice(0, 200);
                }
              } else if (agent === 'pi') {
                if (d.type === 'message' && d.message && d.message.role === 'user') {
                  const t = textOf(d.message.content);
                  if (t.trim()) return t.replace(/\\s+/g, ' ').trim().slice(0, 200);
                }
              } else if (agent === 'grok') {
                try {
                  const sum = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'summary.json'), 'utf8'));
                  const t = String(sum.title || sum.summary || '');
                  if (t.trim()) return t.replace(/\s+/g, ' ').trim().slice(0, 200);
                } catch {}
              }
              if (agent === 'grok' || agent === 'kimi' || agent === 'copilot' || agent === 'dsh' || agent === 'omp') {
                const cand =
                  (d.message && d.message.content) ||
                  (d.payload && (d.payload.message || d.payload.text)) ||
                  d.text ||
                  d.content;
                const role = (d.message && d.message.role) || (d.payload && d.payload.role) || d.role;
                if (role === 'user' && cand) {
                  const t = textOf(cand);
                  if (t.trim()) return t.replace(/\s+/g, ' ').trim().slice(0, 200);
                }
              } else if (agent === 'codex') {
                if (d.type === 'event_msg' && d.payload && d.payload.type === 'user_message') {
                  return String(d.payload.message || '').replace(/\\s+/g, ' ').trim().slice(0, 200);
                }
                if (d.type === 'response_item' && d.payload && d.payload.role === 'user') {
                  const t = textOf(d.payload.content);
                  if (t.trim()) return t.replace(/\\s+/g, ' ').trim().slice(0, 200);
                }
              }
            }
          } catch {}
          return '';
        };
        const listDir = (dir) => {
          try { return fs.readdirSync(dir); } catch { return []; }
        };
        const cwdOf = (file) => {
          try {
            const fd = fs.openSync(file, 'r');
            const raw = Buffer.alloc(262144);
            const n = fs.readSync(fd, raw, 0, raw.length, 0);
            fs.closeSync(fd);
            const buf = raw.subarray(0, n).toString('utf8');
            for (const line of buf.split('\\n')) {
              if (!line.trim()) continue;
              try {
                const d = JSON.parse(line);
                const cwd = d && typeof d.cwd === 'string' ? d.cwd : '';
                if (cwd && path.isAbsolute(cwd)) return cwd;
              } catch {}
            }
          } catch {}
          return '';
        };
        const resumeFor = (agent, id) => {
          if (agent === 'claude') return 'claude --resume ' + id;
          if (agent === 'pi') return 'pi --session ' + id;
          if (agent === 'codex') return 'codex resume ' + id;
          if (agent === 'opencode') return 'opencode -s ' + id;
          if (agent === 'grok') return 'grok --resume ' + id;
          if (agent === 'copilot') return 'copilot --resume=' + id;
          if (agent === 'kimi') return 'kimi --session ' + id;
          if (agent === 'mcode') return 'mcode --session ' + id;
          if (agent === 'omp') return 'omp --resume ' + id;
          if (agent === 'agy') return 'agy --conversation ' + id;
          if (agent === 'dsh') return 'dsh headless --session-id ' + id;
          if (agent === 'hermes') return 'hermes --resume ' + id;
          if (agent === 'gemini') return 'gemini --resume ' + id;
          return null;
        };
        const add = (file, project, id) => {
          let st = null;
          try { st = fs.statSync(file); } catch { st = null; }
          if (!st) return;
          out.push({
            id,
            agent: wanted,
            project,
            mtime: st.mtimeMs,
            size: st.size,
            preview: previewOf(file, wanted),
            cwd: cwdOf(file),
            resumeCommand: resumeFor(wanted, id),
            sourcePath: file,
          });
        };
        const scanClaude = () => {
          const base = path.join(os.homedir(), '.claude', 'projects');
          for (const proj of listDir(base)) {
            const dir = path.join(base, proj);
            for (const n of listDir(dir)) {
              if (n.endsWith('.jsonl')) add(path.join(dir, n), proj, n.slice(0, -6));
            }
          }
        };
        const scanPi = () => {
          const base = path.join(os.homedir(), '.pi', 'agent', 'sessions');
          for (const proj of listDir(base)) {
            const dir = path.join(base, proj);
            for (const n of listDir(dir)) {
              if (!n.endsWith('.jsonl') || n.endsWith('.acp.json')) continue;
              const full = path.join(dir, n);
              let id = n.replace(/\.jsonl$/, '');
              try {
                const d = JSON.parse(fs.readFileSync(full, 'utf8').split('\\n')[0]);
                if (d && d.id) id = String(d.id);
              } catch {}
              add(full, proj, id);
            }
          }
        };
        const scanCodex = () => {
          const walk = (dir, depth) => {
            if (depth > 4) return;
            let entries = [];
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
            for (const e of entries) {
              const full = path.join(dir, e.name);
              if (e.isDirectory()) walk(full, depth + 1);
              else if (e.name.endsWith('.jsonl')) {
                const m = e.name.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
                add(full, 'codex', m ? m[1] : e.name.replace(/\.jsonl$/, ''));
              }
            }
          };
          walk(path.join(os.homedir(), '.codex', 'sessions'), 0);
          walk(path.join(os.homedir(), '.codex', 'archived_sessions'), 0);
        };
        const scanGemini = () => {
          const base = path.join(os.homedir(), '.gemini', 'tmp');
          for (const proj of listDir(base)) {
            const dir = path.join(base, proj, 'chats');
            for (const n of listDir(dir)) {
              if (!n.endsWith('.json') && !n.endsWith('.jsonl')) continue;
              const m = n.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
              add(path.join(dir, n), proj, m ? m[1] : n.replace(/\.jsonl?$/, ''));
            }
          }
        };
        const scanGrok = () => {
          for (const sub of ['sessions', 'archived_sessions']) {
            const base = path.join(os.homedir(), '.grok', sub);
            for (const proj of listDir(base)) {
              const pdir = path.join(base, proj);
              for (const sid of listDir(pdir)) {
                const f = path.join(pdir, sid, 'updates.jsonl');
                if (fs.existsSync(f)) add(f, proj, sid);
              }
            }
          }
        };
        const scanKimi = () => {
          const base = path.join(os.homedir(), '.kimi-code', 'sessions');
          for (const ws of listDir(base)) {
            const wdir = path.join(base, ws);
            for (const sid of listDir(wdir)) {
              const agentsDir = path.join(wdir, sid, 'agents');
              for (const ag of listDir(agentsDir)) {
                const f = path.join(agentsDir, ag, 'wire.jsonl');
                if (fs.existsSync(f)) { add(f, ws, sid); break; }
              }
            }
          }
        };
        const scanCopilot = () => {
          const base = path.join(os.homedir(), '.copilot', 'session-state');
          for (const sid of listDir(base)) {
            const f = path.join(base, sid, 'events.jsonl');
            if (fs.existsSync(f)) add(f, 'copilot', sid);
          }
        };
        const scanDsh = () => {
          const base = path.join(os.homedir(), '.dsh', 'sessions');
          for (const proj of listDir(base)) {
            const pdir = path.join(base, proj);
            for (const sid of listDir(pdir)) {
              const dir = path.join(pdir, sid);
              const plain = path.join(dir, 'session.v4.jsonl');
              const packed = path.join(dir, 'session.v4.jsonl.zstd');
              if (fs.existsSync(plain)) add(plain, proj, sid);
              else if (fs.existsSync(packed)) add(packed, proj, sid);
            }
          }
        };
        const scanOpenCode = async () => {
          try {
            const dbPath = path.join(os.homedir(), '.local', 'share', 'opencode', 'opencode.db');
            if (!fs.existsSync(dbPath)) return;
            const { DatabaseSync } = await import('node:sqlite');
            const db = new DatabaseSync(dbPath, { readOnly: true });
            const hasV2 = Boolean(
              db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='session_v2'").get(),
            );
            const sql = hasV2
              ? "SELECT id, COALESCE(title,'') AS title, directory, time_created, time_updated FROM session_v2 ORDER BY time_updated DESC"
              : "SELECT id, COALESCE(title,'') AS title, directory, time_created, time_updated FROM session ORDER BY time_updated DESC";
            for (const r of db.prepare(sql).all()) {
              out.push({
                id: String(r.id),
                agent: 'opencode',
                project: String(r.directory || 'opencode'),
                mtime: Number(r.time_updated) || Date.now(),
                size: 0,
                preview: String(r.title || '').slice(0, 200),
                resumeCommand: resumeFor('opencode', String(r.id)),
              });
            }
            db.close();
          } catch {}
        };
        const scanOmp = () => {
          const base = path.join(os.homedir(), '.omp', 'sessions');
          for (const proj of listDir(base)) {
            const dir = path.join(base, proj);
            for (const n of listDir(dir)) {
              if (n.endsWith('.jsonl')) add(path.join(dir, n), proj, n.replace(/\.jsonl$/, ''));
            }
          }
        };
        const scanAgy = () => {
          const base = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'conversations');
          for (const n of listDir(base)) {
            if (n.endsWith('.db')) add(path.join(base, n), 'antigravity', n.replace(/\.db$/, ''));
          }
        };
        const scanMcode = async () => {
          try {
            const dbPath = path.join(os.homedir(), '.minimax-code', 'v2', 'sqlite', 'runtime-state.sqlite');
            if (!fs.existsSync(dbPath)) return;
            const { DatabaseSync } = await import('node:sqlite');
            const db = new DatabaseSync(dbPath, { readOnly: true });
            const rows = db
              .prepare(
                "SELECT session_id,title,workspace_dir,updated_at_ms FROM local_runtime_sessions WHERE visibility <> 'hidden' AND archived = 0 ORDER BY updated_at_ms DESC",
              )
              .all();
            for (const r of rows) {
              out.push({
                id: String(r.session_id),
                agent: 'mcode',
                project: String(r.workspace_dir || 'mcode'),
                mtime: Number(r.updated_at_ms) || Date.now(),
                size: 0,
                preview: String(r.title || '').slice(0, 200),
                resumeCommand: resumeFor('mcode', String(r.session_id)),
              });
            }
            db.close();
          } catch {}
        };
        const scanHermes = async () => {
          try {
            const dbPath = path.join(os.homedir(), '.hermes', 'state.db');
            if (!fs.existsSync(dbPath)) return;
            const { DatabaseSync } = await import('node:sqlite');
            const db = new DatabaseSync(dbPath, { readOnly: true });
            const cols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => String(c.name));
            const pick = (re) => cols.find((n) => re.test(n));
            const idCol = pick(/^id$|session_id/i);
            if (!idCol) {
              db.close();
              return;
            }
            const titleCol = pick(/title|summary|name/i);
            const timeCol = pick(/updated|last_active|time|created/i);
            for (const r of db.prepare('SELECT * FROM sessions ORDER BY rowid DESC LIMIT 500').all()) {
              const raw = timeCol ? r[timeCol] : null;
              const ms = typeof raw === 'number' ? (raw > 1e12 ? raw : raw * 1000) : raw ? Date.parse(String(raw)) : NaN;
              out.push({
                id: String(r[idCol]),
                agent: 'hermes',
                project: 'hermes',
                mtime: Number.isFinite(ms) ? ms : Date.now(),
                size: 0,
                preview: titleCol ? String(r[titleCol] || '').slice(0, 200) : '',
                resumeCommand: null,
              });
            }
            db.close();
          } catch {}
        };
        const scanners = {
          claude: scanClaude,
          pi: scanPi,
          codex: scanCodex,
          gemini: scanGemini,
          grok: scanGrok,
          kimi: scanKimi,
          copilot: scanCopilot,
          dsh: scanDsh,
          opencode: scanOpenCode,
          omp: scanOmp,
          agy: scanAgy,
          mcode: scanMcode,
          hermes: scanHermes,
        };
        const wantedList = wanted === 'all' ? Object.keys(scanners) : [wanted];
        for (const one of wantedList) {
          const fn = scanners[one];
          if (!fn) continue;
          if (one === 'opencode' || one === 'mcode' || one === 'hermes') {
            await fn();
          } else {
            wanted = one;
            await fn();
          }
        }
        wanted = String(msg.agent || 'claude');
        out.sort((a, b) => b.mtime - a.mtime);
        ws.sendJson({ type: 'agent:sessions:res', reqId: msg.reqId, data: out.slice(0, 500) });
      } catch (err) {
        ws.sendJson({ type: 'agent:sessions:res', reqId: msg.reqId, error: err.message });
      }
    } else if (msg.type === 'agent:session') {
      try {
        const file = String(msg.path || '');
        const agent = String(msg.agent || '');
        const limit = Math.min(Number(msg.limit) || 400, 2000);
        if (!file || !fs.existsSync(file)) throw new Error('会话文件不存在');
        const messages = [];
        let dropped = 0;
        let tailCut = false;
        const addMsg = (role, text, extra) => {
          const t = String(text || '').replace(/\\u0000/g, '').trim();
          if (!t) return;
          messages.push({ role, text: t.slice(0, 20000), ...(extra || {}) });
          if (messages.length > limit) { messages.shift(); dropped += 1; }
        };
        const textOfContent = (c) => {
          if (typeof c === 'string') return c;
          if (Array.isArray(c)) {
            return c
              .map((x) => {
                if (!x) return '';
                if (x.type === 'text' || x.type === 'input_text' || x.type === 'output_text') return x.text || '';
                if (x.type === 'tool_use') return '[tool] ' + (x.name || 'tool');
                if (x.type === 'tool_result') return '[tool result] ' + textOfContent(x.content);
                if (x.type === 'thinking') return '';
                return x.text || '';
              })
              .filter(Boolean)
              .join('\\n');
          }
          return '';
        };
        if (agent === 'gemini') {
          const data = JSON.parse(fs.readFileSync(file, 'utf8'));
          const list = Array.isArray(data.messages) ? data.messages : [];
          for (const m of list) {
            const role = m.type === 'user' ? 'user' : m.type === 'model' || m.type === 'assistant' ? 'assistant' : m.role || 'assistant';
            addMsg(role, typeof m.content === 'string' ? m.content : textOfContent(m.content));
          }
        } else {
          let raw = '';
          try {
            const st = fs.statSync(file);
            const maxBytes = 4 * 1024 * 1024;
            if (st.size > maxBytes) {
              tailCut = true;
              const fd = fs.openSync(file, 'r');
              const buf = Buffer.alloc(maxBytes);
              fs.readSync(fd, buf, 0, maxBytes, st.size - maxBytes);
              fs.closeSync(fd);
              raw = buf.toString('utf8');
              const nl = raw.indexOf('\\n');
              if (nl >= 0) raw = raw.slice(nl + 1);
            } else {
              raw = fs.readFileSync(file, 'utf8');
            }
          } catch {}
          for (const line of raw.split('\\n')) {
            if (!line.trim()) continue;
            let d;
            try { d = JSON.parse(line); } catch { continue; }
            if (agent === 'claude') {
              if ((d.type === 'user' || d.type === 'assistant') && d.message) {
                const hasToolResult = Array.isArray(d.message.content) && d.message.content.some((b) => b && b.type === 'tool_result');
                addMsg(hasToolResult ? 'tool' : d.type, textOfContent(d.message.content));
              }
            } else if (agent === 'pi') {
              if (d.type === 'message' && d.message) addMsg(d.message.role === 'user' ? 'user' : d.message.role === 'assistant' ? 'assistant' : 'system', textOfContent(d.message.content));
            } else if (agent === 'codex') {
              if (d.type === 'event_msg' && d.payload && d.payload.type === 'user_message') addMsg('user', d.payload.message);
              else if (d.type === 'event_msg' && d.payload && d.payload.type === 'agent_message') addMsg('assistant', d.payload.message);
              else if (d.type === 'response_item' && d.payload) {
                const p = d.payload;
                if (p.type === 'message' && p.role) addMsg(p.role === 'user' ? 'user' : 'assistant', textOfContent(p.content));
                else if (p.type === 'function_call') addMsg('assistant', '[tool] ' + (p.name || 'tool') + ' ' + String(p.arguments || '').slice(0, 500));
                else if (p.type === 'function_call_output') addMsg('tool', String(p.output || '').slice(0, 2000));
              }
            } else {
              const role =
                (d.message && d.message.role) || (d.payload && d.payload.role) || d.role || (d.type === 'user' ? 'user' : d.type === 'assistant' ? 'assistant' : '');
              const content = (d.message && d.message.content) || (d.payload && (d.payload.message || d.payload.content)) || d.content || d.text;
              if (role && content) addMsg(role === 'user' ? 'user' : role === 'assistant' ? 'assistant' : 'system', textOfContent(content));
            }
          }
        }
        ws.sendJson({
          type: 'agent:session:res',
          reqId: msg.reqId,
          data: { messages, truncated: tailCut || dropped > 0, agent },
        });
      } catch (err) {
        ws.sendJson({ type: 'agent:session:res', reqId: msg.reqId, error: err.message });
      }
    } else if (msg.type === 'sinan:approve') {
      const pending = Array.from(pendingApprovals.entries()).find(([, v]) => v.sessionId === msg.sessionId);
      if (!pending) return;
      const [toolId, info] = pending;
      pendingApprovals.delete(toolId);
      if (!msg.approve) {
        ws.sendJson({ type: 'sinan:event', sessionId: info.sessionId, kind: 'tool_update', toolId, state: 'fail', out: 'Rejected by user' });
        ws.sendJson({ type: 'sinan:event', sessionId: info.sessionId, kind: 'agent_chunk', tag: info.tag, text: 'Action canceled.' });
      } else {
        ws.sendJson({ type: 'sinan:event', sessionId: info.sessionId, kind: 'tool_update', toolId, state: 'running', out: 'Executing…' });
        runShellCommand(ws, info.sessionId, toolId, info.cmd, info.cwd, info.tag);
      }
    } else if (msg.type === 'sinan:stop') {
      const child = runningChildren.get(msg.sessionId);
      if (child) child.kill('SIGTERM');
    }

    if (!hbTimer && (msg.type === 'paired' || msg.type === 'welcome')) {
      hbTimer = setInterval(() => {
        ws.sendJson({
          type: 'heartbeat',
          ts: Date.now(),
          uptime: Math.floor(os.uptime() / 60) + 'm',
        });
      }, 15000);
      // 服务端 45 秒没任何回应（含 heartbeat:ack）就重连
      livenessTimer = setInterval(() => {
        if (Date.now() - lastMsgAt > 45000) {
          console.log('[sinan-agent] hub silent >45s, reconnecting...');
          try { ws.close(); } catch {}
        }
      }, 15000);
    }
  });

  ws.onClose(() => {
    if (hbTimer) clearInterval(hbTimer);
    if (livenessTimer) clearInterval(livenessTimer);
    if (STDIO) process.exit(0);
    if (noCreds || authFailed) {
      if (authFailed) console.error('[sinan-agent] Stopped retrying', hub, '— token/code problem, re-pair or revoke check');
      return;
    }
    console.log('[sinan-agent] Disconnected from', hub, '— retrying in 5s...');
    scheduleRetry(hub, 5000);
  });
}

const BOOT_CFG = loadCfg();
const TARGET_HUBS = HUB_URLS.length ? HUB_URLS : (BOOT_CFG.hubs || []).map((h) => h.hub);
if (PAIR_INFO) {
  const pairResult = await startPairEndpoint().catch((err) => {
    console.error('[sinan-agent] pairing endpoint failed:', err && err.message ? err.message : err);
    process.exit(1);
  });
  if (!pairResult) process.exit(0);
  console.log('[sinan-agent] Pairing confirmed; connecting to hub');
  const hubs = pairResult.hub ? [pairResult.hub] : (loadCfg().hubs || []).map((h) => h.hub);
  for (const hub of hubs.filter(Boolean)) {
    void startLink(hub).catch((err) => {
      console.error('[sinan-agent] Fatal for', hub, ':', err.message);
      scheduleRetry(hub, 5000);
    });
  }
} else if (STDIO) {
  const hub = TARGET_HUBS[0] || 'stdio://local';
  void startLink(hub).catch((err) => {
    console.error('[sinan-agent] Fatal (stdio):', err.message);
    process.exit(1);
  });
} else {
  if (!TARGET_HUBS.length) {
    console.error('Missing --hub wss://<host>/ws/agent');
    process.exit(1);
  }
  for (const hub of TARGET_HUBS) {
    void startLink(hub).catch((err) => {
      console.error('[sinan-agent] Fatal for', hub, ':', err.message);
      scheduleRetry(hub, 5000);
    });
  }
}
`;;
