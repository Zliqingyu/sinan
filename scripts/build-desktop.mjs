import fs from 'node:fs';
import path from 'node:path';
import { bundleServer, repoRoot } from './lib/bundle-server.mjs';

// 把 hub 打成一个 CJS 单文件，Electron 用 ELECTRON_RUN_AS_NODE 起它
const out = await bundleServer(path.join(repoRoot, 'desktop', 'build'));
// electron-builder 默认读取 build/installer.nsh；bundleServer 会清空 build/，所以这里补回去。
fs.copyFileSync(
  path.join(repoRoot, 'desktop', 'installer.nsh'),
  path.join(repoRoot, 'desktop', 'build', 'installer.nsh'),
);
console.log('desktop bundle ready:', out);
