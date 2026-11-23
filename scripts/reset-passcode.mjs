#!/usr/bin/env node
// 忘记控制台密码时，在本机 shell 里清掉 auth_config，下次打开重新设置。
// 用法：node scripts/reset-passcode.mjs [--data-dir ./data] [--yes]
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const args = process.argv.slice(2);
let dataDir = process.env.SINAN_DATA_DIR || path.join(process.cwd(), 'data');
let yes = false;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--data-dir') dataDir = args[++i] || dataDir;
  else if (args[i] === '--yes' || args[i] === '-y') yes = true;
  else if (args[i] === '-h' || args[i] === '--help') {
    console.log('用法: node scripts/reset-passcode.mjs [--data-dir DIR] [--yes]');
    process.exit(0);
  } else {
    console.error(`未知参数: ${args[i]}`);
    process.exit(2);
  }
}

if (process.env.SINAN_ADMIN_PASSCODE) {
  console.error('检测到 SINAN_ADMIN_PASSCODE 环境变量；请先移除它，否则密码仍由环境变量管理。');
  process.exit(1);
}

const dbPath = path.join(path.resolve(dataDir), 'sinan.db');
if (!fs.existsSync(dbPath)) {
  console.error(`数据库不存在: ${dbPath}`);
  process.exit(1);
}
if (!yes) {
  console.error('这会清空控制台密码。确认请加 --yes。');
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
try {
  const row = db.prepare('SELECT id FROM auth_config WHERE id = 1').get();
  db.prepare('DELETE FROM auth_config WHERE id = 1').run();
  console.log(row ? '控制台密码已清空，重新打开界面设置新密码。' : '本来就没有设置控制台密码。');
} finally {
  db.close();
}
