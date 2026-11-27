import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

function stagedRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-release-version-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.copyFileSync(
    path.join(root, 'scripts', 'package-release.mjs'),
    path.join(dir, 'scripts', 'package-release.mjs'),
  );
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '0.7.0-beta.8' }));
  fs.writeFileSync(path.join(dir, 'docs', 'RELEASE-NOTES-0.7.0.md'), 'notes');
  const artifacts = path.join(dir, 'artifacts');
  for (const [sub, name] of [
    ['sinan-android-apk', 'app.apk'],
    ['sinan-desktop-windows-latest', 'app.exe'],
    ['sinan-desktop-macos-latest', 'app.dmg'],
    ['sinan-desktop-ubuntu-latest', 'app.AppImage'],
    ['sinan-server-linux-installer', 'sinan-server-0.7.0-beta.8-linux-amd64.deb'],
    ['sinan-server-macos-installer', 'sinan-server-0.7.0-beta.8-macos.pkg'],
    ['sinan-server-windows-installer', 'sinan-server-0.7.0-beta.8-windows-x64-setup.exe'],
  ]) {
    const target = path.join(artifacts, sub, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `stub ${name}`);
  }
  return dir;
}

function packageRelease(dir: string, refName: string) {
  return spawnSync(process.execPath, [path.join(dir, 'scripts', 'package-release.mjs')], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF_NAME: refName,
      GITHUB_SHA: 'testcommit',
    },
  });
}

test('tagged release is rejected when the tag version differs from package.json', () => {
  const dir = stagedRepo();
  const result = packageRelease(dir, 'v0.7.0-beta.9');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /version/i);
});

test('tagged release with matching version still assembles the manifest', () => {
  const dir = stagedRepo();
  const result = packageRelease(dir, 'v0.7.0-beta.8');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'release', 'RELEASE.json'), 'utf8'));
  assert.equal(manifest.version, '0.7.0-beta.8');
});
