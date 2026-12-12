import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { bundleServer, repoRoot } from './lib/bundle-server.mjs';

const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const version = String(pkg.version || '0.0.0');
const releaseDir = path.join(repoRoot, 'release');
const stageName = `sinan-server-${version}`;
const stage = path.join(releaseDir, stageName);
const templateDir = path.join(repoRoot, 'packaging', 'server');

if (!fs.existsSync(templateDir)) {
  throw new Error(`缺少打包模板：${templateDir}`);
}

fs.mkdirSync(releaseDir, { recursive: true });
await bundleServer(stage);

// 启动脚本、服务安装脚本、说明文件
for (const entry of fs.readdirSync(templateDir)) {
  const target = entry === 'env.example' ? '.env.example' : entry;
  fs.cpSync(path.join(templateDir, entry), path.join(stage, target), { recursive: true });
}
fs.writeFileSync(path.join(stage, 'VERSION'), `${version}\n`);
for (const file of [
  'start.sh',
  'start.command',
  'install-service.sh',
  'install-service-macos.sh',
]) {
  fs.chmodSync(path.join(stage, file), 0o755);
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} 失败：${result.error?.message || `exit ${result.status}`}`);
  }
}

function makeTar(name) {
  // GNU tar 在 Linux 上把归档属主固定为 root；Windows/macOS 的 bsdtar 不支持这些参数。
  const ownerArgs =
    process.platform === 'linux' ? ['--owner=0', '--group=0', '--numeric-owner'] : [];
  run('tar', [...ownerArgs, '-czf', path.join('release', name), '-C', 'release', stageName], repoRoot);
  return path.join(releaseDir, name);
}

function makeZip(name) {
  const out = path.join(releaseDir, name);
  const zip = spawnSync('zip', ['-qr', out, stageName], { cwd: releaseDir, stdio: 'ignore' });
  if (!zip.error && zip.status === 0) return out;
  const py = spawnSync('python3', ['-m', 'zipfile', '-c', out, stageName], {
    cwd: releaseDir,
    stdio: 'inherit',
  });
  if (py.error || py.status !== 0) {
    throw new Error('创建 zip 需要 zip 或 python3');
  }
  return out;
}

// JS 打包本身跨平台；三份归档内容一致，只是方便按平台下载。
const artifacts = [
  makeTar(`sinan-server-${version}-linux.tar.gz`),
  makeTar(`sinan-server-${version}-macos.tar.gz`),
  makeZip(`sinan-server-${version}-windows.zip`),
];

const crypto = await import('node:crypto');
const sums = artifacts.map((file) => {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return `${hash}  ${path.basename(file)}`;
});
fs.writeFileSync(path.join(releaseDir, 'SHA256SUMS'), `${sums.join('\n')}\n`);

console.log(`\nserver package ready: ${stage}`);
for (const line of sums) console.log(line);
