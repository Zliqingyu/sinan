#!/usr/bin/env node
// 司南体检：连上 hub，逐项检查并给出退出码。
//   node scripts/doctor.mjs --hub http://192.168.1.10:3000
//   SINAN_HUB=http://127.0.0.1:3000 npm run doctor -- --json
// 退出码：0 全部通过；1 有检查未通过或连不上 hub。

const args = process.argv.slice(2);
let hub = process.env.SINAN_HUB || 'http://127.0.0.1:3000';
let json = false;
let timeout = 8000;

for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--hub') hub = args[++i] || hub;
  else if (a.startsWith('--hub=')) hub = a.slice(6);
  else if (a === '--json') json = true;
  else if (a === '--timeout') timeout = Number(args[++i]) || timeout;
  else if (a === '-h' || a === '--help') {
    console.log('用法: node scripts/doctor.mjs [--hub URL] [--json] [--timeout ms]');
    process.exit(0);
  } else {
    console.error(`未知参数: ${a}`);
    process.exit(2);
  }
}

hub = hub.replace(/\/+$/, '');

function fail(message, hint) {
  if (json) {
    console.log(JSON.stringify({ ok: false, hub, error: message, hint }, null, 2));
  } else {
    console.log(`\n✗ 连不上 ${hub}\n  ${message}`);
    if (hint) console.log(`  → ${hint}`);
  }
  process.exit(1);
}

let data;
try {
  const res = await fetch(`${hub}/api/system/doctor`, { signal: AbortSignal.timeout(timeout) });
  if (!res.ok) fail(`HTTP ${res.status}`, '确认地址指向司南 hub，而不是别的服务');
  data = await res.json();
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  fail(msg, 'hub 启动了吗？端口对吗？手机端先用局域网 IP 或 Tailscale 名字试试');
}

if (!data || !Array.isArray(data.checks)) fail('返回格式不对', '这个地址可能不是司南 hub');

if (json) {
  console.log(JSON.stringify({ hub, ...data }, null, 2));
} else {
  console.log(`\n司南 doctor · ${hub}${data.version ? ` · v${data.version}` : ''}\n`);
  for (const c of data.checks) {
    console.log(`${c.ok ? '✓' : '✗'} ${String(c.id).padEnd(10)} ${c.detail}`);
    if (!c.ok && c.hint) console.log(`  ${' '.repeat(11)}→ ${c.hint}`);
  }
  const failed = data.checks.filter((c) => !c.ok).length;
  console.log(
    failed === 0
      ? `\n全部 ${data.checks.length} 项通过。`
      : `\n${data.checks.length} 项检查，${failed} 项未通过。`,
  );
}

process.exit(data.ok ? 0 : 1);
