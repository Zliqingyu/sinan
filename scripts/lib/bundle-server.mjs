import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

export const repoRoot = path.resolve(import.meta.dirname, '..', '..');

/**
 * 把 hub 打成单个 CJS 文件，并把前端 dist 放到同目录。
 * 桌面版和服务器版共用，避免两份 esbuild 配置漂移。
 */
export async function bundleServer(outDir) {
  const dist = path.join(repoRoot, 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    throw new Error('dist/ 不存在，先跑 npm run build');
  }
  const version = String(
    JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version || '0.0.0',
  );

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  await build({
    entryPoints: [path.join(repoRoot, 'server.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: path.join(outDir, 'server.cjs'),
    // 单文件里没有 package.json；把构建版本烘进去，运行时 SINAN_VERSION 仍可覆盖。
    // 打包产物固定按生产模式跑，避免运行时误入 vite dev 分支。
    define: {
      'process.env.SINAN_BUILD_VERSION': JSON.stringify(version),
      'process.env.NODE_ENV': '"production"',
    },
    // ssh2 里有原生 .node 探测；cpu-features 是可选加速，缺失时 ssh2 会退回纯 JS。
    external: ['cpu-features', 'vite', 'electron', '*.node'],
    logLevel: 'info',
  });

  fs.cpSync(dist, path.join(outDir, 'dist'), { recursive: true });
  return outDir;
}
