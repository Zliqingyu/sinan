#!/usr/bin/env node
// 司南 MCP 服务器（stdio）：把 hub 的能力暴露给 Claude Code / Codex 等 agent。
// 配置：
//   claude mcp add sinan --env SINAN_HUB=http://127.0.0.1:3000 --env SINAN_TOKEN=... \
//     -- node /path/to/sinan/scripts/sinan-mcp.mjs

const HUB = (process.env.SINAN_HUB || 'http://127.0.0.1:3000').replace(/\/+$/, '');
let token = (process.env.SINAN_TOKEN || '').trim();

async function login() {
  if (token) return;
  const passcode = (process.env.SINAN_PASSCODE || '').trim();
  if (!passcode) throw new Error('需要 SINAN_TOKEN，或者 SINAN_PASSCODE');
  const status = await fetch(`${HUB}/api/auth/status`).then((r) => r.json());
  const path = status.configured ? '/api/auth/login' : '/api/auth/claim';
  const res = await fetch(`${HUB}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  if (!res.ok) throw new Error(`登录失败：HTTP ${res.status}`);
  token = (await res.json()).token;
}

async function api(path, init = {}) {
  if (!token) await login();
  const res = await fetch(`${HUB}${path}`, {
    ...init,
    signal: AbortSignal.timeout(60_000),
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!res.ok) throw new Error(typeof data === 'string' ? data.slice(0, 200) : data.error || `HTTP ${res.status}`);
  return data;
}

async function pickDevice(needle) {
  const { devices = [] } = await api('/api/bootstrap');
  const q = String(needle || '').toLowerCase();
  const hit =
    devices.find((d) => d.id === needle) ||
    devices.find((d) => d.name.toLowerCase() === q) ||
    devices.find((d) => d.name.toLowerCase().includes(q));
  if (!hit) throw new Error(`找不到设备：${needle}`);
  return hit;
}

const tools = [
  {
    name: 'sinan_devices',
    description: '列出司南里已配对的电脑，以及它们是否在线、走 agent 还是 SSH。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'sinan_run',
    description: '在一台已配对的电脑上执行 shell 命令，返回 stdout/stderr 和退出码。',
    inputSchema: {
      type: 'object',
      properties: {
        device: { type: 'string', description: '电脑名称或 id' },
        command: { type: 'string', description: '要执行的命令' },
        cwd: { type: 'string', description: '工作目录（可选）' },
        timeoutMs: { type: 'number', description: '超时毫秒，默认 30000' },
      },
      required: ['device', 'command'],
    },
  },
  {
    name: 'sinan_pf_list',
    description: '列出当前正在运行的端口转发。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'sinan_pf_start',
    description: '经某台电脑建立本地端口转发：127.0.0.1:本地端口 → 目标地址:端口。',
    inputSchema: {
      type: 'object',
      properties: {
        device: { type: 'string', description: '经由哪台电脑' },
        bindPort: { type: 'number', description: '本地监听端口' },
        destHost: { type: 'string', description: '目标地址（从这台电脑可达）' },
        destPort: { type: 'number', description: '目标端口' },
        name: { type: 'string', description: '规则名称（可选）' },
      },
      required: ['device', 'bindPort', 'destHost', 'destPort'],
    },
  },
  {
    name: 'sinan_health',
    description: 'hub 自检：数据库、密码、模型 key、在线电脑、记忆目录。',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function callTool(name, input) {
  if (name === 'sinan_devices') {
    const { devices = [] } = await api('/api/bootstrap');
    return devices.map((d) => ({
      id: d.id,
      name: d.name,
      ip: d.ip,
      online: d.status === 'online',
      agent: Boolean(d.agentConnected),
    }));
  }
  if (name === 'sinan_run') {
    const device = await pickDevice(input.device);
    return api(`/api/devices/${encodeURIComponent(device.id)}/run`, {
      method: 'POST',
      body: JSON.stringify({ command: input.command, cwd: input.cwd, timeoutMs: input.timeoutMs }),
    });
  }
  if (name === 'sinan_pf_list') return api('/api/pf/status');
  if (name === 'sinan_pf_start') {
    const device = await pickDevice(input.device);
    return api('/api/pf/start', {
      method: 'POST',
      body: JSON.stringify({
        deviceId: device.id,
        rule: {
          kind: 'Local',
          name: input.name || `${input.bindPort}->${input.destHost}:${input.destPort}`,
          bindHost: '127.0.0.1',
          bindPort: String(input.bindPort),
          destHost: input.destHost,
          destPort: String(input.destPort),
          viaDeviceId: device.id,
        },
      }),
    });
  }
  if (name === 'sinan_health') return api('/api/system/doctor');
  throw new Error(`未知工具：${name}`);
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (line) void handle(line);
  }
});

async function handle(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = msg;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'sinan', version: '0.1.0' },
      },
    });
    return;
  }
  if (method === 'notifications/initialized') return;
  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools } });
    return;
  }
  if (method === 'tools/call') {
    try {
      const result = await callTool(params?.name, params?.arguments || {});
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
      });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true },
      });
    }
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}
