import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

// 把 hub 打成一个 CJS 单文件，Electron 用 ELECTRON_RUN_AS_NODE 起它
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'desktop', 'build');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await build({
  entryPoints: [path.join(root, 'server.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: path.join(out, 'server.cjs'),
  // ssh2 里有原生 .node 探测，保持外部依赖由 desktop/node_modules 提供；
  // vite 只在 dev 里动态 import，永远不会走到。
  external: ['cpu-features', 'vite', 'electron', '*.node'],
  logLevel: 'info',
});

const dist = path.join(root, 'dist');
if (!fs.existsSync(dist)) {
  console.error('dist/ 不存在，先跑 npm run build');
  process.exit(1);
}
fs.cpSync(dist, path.join(out, 'dist'), { recursive: true });
console.log('desktop bundle ready:', out);
