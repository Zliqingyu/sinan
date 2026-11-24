import path from 'node:path';
import { bundleServer, repoRoot } from './lib/bundle-server.mjs';

// 把 hub 打成一个 CJS 单文件，Electron 用 ELECTRON_RUN_AS_NODE 起它
const out = await bundleServer(path.join(repoRoot, 'desktop', 'build'));
console.log('desktop bundle ready:', out);
