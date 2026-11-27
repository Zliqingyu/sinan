import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const repoRoot = path.resolve(import.meta.dirname, '..');
const inputDir = path.resolve(process.argv[2] || path.join(repoRoot, 'artifacts'));
const outDir = path.join(repoRoot, 'release');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const version = String(pkg.version || '0.0.0');

// 打 tag 发布时，tag 名必须与 package.json 版本一致，避免旧版本产物被贴上错误版本号。
if (process.env.GITHUB_REF_TYPE === 'tag') {
  const tag = process.env.GITHUB_REF_NAME || '';
  if (tag !== `v${version}`) {
    throw new Error(`Tag ${tag || '(missing)'} does not match package.json version ${version}`);
  }
}

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

if (!fs.existsSync(inputDir)) {
  throw new Error(`产物目录不存在：${inputDir}（先下载 CI artifacts）`);
}
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const all = walk(inputDir);
function pick(pattern, label) {
  const hits = all.filter((file) => pattern.test(file));
  if (hits.length !== 1) {
    throw new Error(`${label} 产物数量应为 1，实际 ${hits.length}：${hits.map((f) => path.basename(f)).join(', ')}`);
  }
  return hits[0];
}

const wanted = [
  [/sinan-android-apk[\\/].*\.apk$/, `sinan-${version}-android.apk`, 'Android APK'],
  [
    /sinan-desktop-windows-latest[\\/].*\.exe$/,
    `sinan-${version}-windows-x64-setup.exe`,
    'Windows 安装包',
  ],
  [
    /sinan-desktop-macos-latest[\\/].*\.dmg$/,
    `sinan-${version}-macos-universal.dmg`,
    'macOS 安装包',
  ],
  [
    /sinan-desktop-ubuntu-latest[\\/].*\.AppImage$/,
    `sinan-${version}-linux-x86_64.AppImage`,
    'Linux 桌面包',
  ],
  [
    /sinan-server[\\/]sinan-server-.*-linux\.tar\.gz$/,
    `sinan-server-${version}-linux.tar.gz`,
    'Linux 服务器包',
  ],
  [
    /sinan-server[\\/]sinan-server-.*-macos\.tar\.gz$/,
    `sinan-server-${version}-macos.tar.gz`,
    'macOS 服务器包',
  ],
  [
    /sinan-server[\\/]sinan-server-.*-windows\.zip$/,
    `sinan-server-${version}-windows.zip`,
    'Windows 服务器包',
  ],
];

const files = [];
for (const [pattern, name, label] of wanted) {
  const source = pick(pattern, label);
  const target = path.join(outDir, name);
  fs.copyFileSync(source, target);
  files.push({ name, size: fs.statSync(target).size, source: path.relative(inputDir, source) });
}

const smoke = all.find((file) => /sinan-android-smoke[\\/].*\.png$/.test(file));
if (smoke) {
  fs.mkdirSync(path.join(outDir, 'evidence'), { recursive: true });
  fs.copyFileSync(smoke, path.join(outDir, 'evidence', 'android-smoke.png'));
}

const notes = path.join(repoRoot, 'docs', 'RELEASE-NOTES-0.7.0.md');
if (fs.existsSync(notes)) {
  fs.copyFileSync(notes, path.join(outDir, 'RELEASE-NOTES.md'));
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const sums = files.map((file) => `${sha256(path.join(outDir, file.name))}  ${file.name}`);
fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), `${sums.join('\n')}\n`);

let commit = process.env.GITHUB_SHA || '';
if (!commit) {
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    commit = 'unknown';
  }
}

const manifest = {
  name: 'Sinan',
  version,
  commit,
  builtAt: new Date().toISOString(),
  files: files.map((file, index) => ({
    name: file.name,
    size: file.size,
    sha256: sums[index].split(/\s+/)[0],
  })),
};
fs.writeFileSync(path.join(outDir, 'RELEASE.json'), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`release ready: ${outDir}`);
for (const line of sums) console.log(line);
