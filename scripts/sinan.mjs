#!/usr/bin/env node
// 司南命令行：给人和 AI 用，直接操作 hub。
//   SINAN_HUB=http://127.0.0.1:3000 SINAN_TOKEN=... node scripts/sinan.mjs devices
//   ... run "办公共享" -- ls -la
//   ... pf start "办公共享" 8080 10.8.0.34 5000
// 认证：优先 SINAN_TOKEN；没有就用 SINAN_PASSCODE 走登录。

const HUB = (process.env.SINAN_HUB || 'http://127.0.0.1:3000').replace(/\/+$/, '');
let token = (process.env.SINAN_TOKEN || '').trim();

async function api(path, init = {}) {
  if (!token) await login();
  const res = await fetch(`${HUB}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = typeof data === 'string' ? data.slice(0, 200) : data?.error || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

async function login() {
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

async function devices() {
  const data = await api('/api/bootstrap');
  return data.devices || [];
}

function pickDevice(list, needle) {
  const q = needle.toLowerCase();
  const hit =
    list.find((d) => d.id === needle) ||
    list.find((d) => d.name.toLowerCase() === q) ||
    list.find((d) => d.name.toLowerCase().includes(q));
  if (!hit) throw new Error(`找不到设备：${needle}`);
  return hit;
}

function printDevices(list, asJson) {
  if (asJson) {
    console.log(JSON.stringify(list, null, 2));
    return;
  }
  if (!list.length) {
    console.log('还没有电脑连上来。先生成配对码，再在目标电脑上跑安装命令。');
    return;
  }
  for (const d of list) {
    const state = d.agentConnected ? 'agent' : d.status === 'online' ? 'ssh' : 'offline';
    console.log(`${d.name.padEnd(22)} ${String(d.ip).padEnd(18)} ${state}`);
  }
}

const args = process.argv.slice(2);
const json = args.includes('--json');
const cmd = args.find((a) => !a.startsWith('-'));

function usage() {
  console.log(`用法:
  sinan doctor                           hub 自检
  sinan devices [--json]                 列出电脑
  sinan run <电脑> -- <命令...>           在某台电脑上执行命令
  sinan pf list                          当前转发
  sinan pf start <电脑> <本地端口> <目标地址> <目标端口> [名称]
  sinan pf stop  <电脑> <本地端口> <目标地址> <目标端口>
  sinan pair                             生成配对码和安装命令

环境变量: SINAN_HUB  SINAN_TOKEN  或  SINAN_PASSCODE`);
}

try {
  if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') {
    usage();
    process.exit(0);
  }

  if (cmd === 'doctor') {
    const res = await fetch(`${HUB}/api/system/doctor`).then((r) => r.json());
    if (json) console.log(JSON.stringify(res, null, 2));
    else {
      console.log(`司南 doctor · ${HUB}${res.version ? ` · v${res.version}` : ''}`);
      for (const c of res.checks) console.log(`${c.ok ? '✓' : '✗'} ${String(c.id).padEnd(10)} ${c.detail}`);
    }
    process.exit(res.ok ? 0 : 1);
  }

  if (cmd === 'devices') {
    printDevices(await devices(), json);
    process.exit(0);
  }

  if (cmd === 'pair') {
    const data = await api('/api/pairing/refresh', { method: 'POST', body: '{}' });
    console.log(`配对码 ${data.code}（一次性）`);
    console.log(data.commands?.linux || '');
    console.log(data.commands?.windows || '');
    process.exit(0);
  }

  if (cmd === 'run') {
    const dash = args.indexOf('--');
    if (dash < 0) throw new Error('命令要放在 -- 后面，例如：run 电脑 -- ls -la');
    const deviceArg = args[args.indexOf('run') + 1];
    const command = args.slice(dash + 1).join(' ');
    const list = await devices();
    const device = pickDevice(list, deviceArg);
    const res = await api(`/api/devices/${encodeURIComponent(device.id)}/run`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    });
    if (json) console.log(JSON.stringify(res, null, 2));
    else {
      if (res.output) process.stdout.write(res.output.endsWith('\n') ? res.output : res.output + '\n');
      if (res.exitCode) console.log(`[exit ${res.exitCode}]`);
    }
    process.exit(res.exitCode || 0);
  }

  if (cmd === 'pf') {
    const sub = args[args.indexOf('pf') + 1];
    if (sub === 'list') {
      const data = await api('/api/pf/status');
      if (json) console.log(JSON.stringify(data, null, 2));
      else if (!data.forwards.length) console.log('没有正在运行的转发');
      else for (const f of data.forwards) console.log(`${f.listening}  ${f.name}`);
      process.exit(0);
    }
    const list = await devices();
    if (sub === 'start') {
      const [, , devArg, bindPort, destHost, destPort, name] = args.slice(args.indexOf('pf'));
      const device = pickDevice(list, devArg);
      const rule = {
        kind: 'Local',
        name: name || `${bindPort}->${destHost}:${destPort}`,
        bindHost: '127.0.0.1',
        bindPort: String(bindPort),
        destHost,
        destPort: String(destPort),
        viaDeviceId: device.id,
      };
      const res = await api('/api/pf/start', {
        method: 'POST',
        body: JSON.stringify({ deviceId: device.id, rule }),
      });
      console.log(`已开启 ${res.listening}`);
      process.exit(0);
    }
    if (sub === 'stop') {
      const [, , devArg, bindPort, destHost, destPort] = args.slice(args.indexOf('pf'));
      const device = pickDevice(list, devArg);
      await api('/api/pf/stop', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: device.id,
          rule: { kind: 'Local', bindHost: '127.0.0.1', bindPort: String(bindPort), destHost, destPort },
        }),
      });
      console.log('已停止');
      process.exit(0);
    }
    usage();
    process.exit(2);
  }

  usage();
  process.exit(2);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
