import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkgPath = path.join(root, 'package.json');
const versionJsonPath = path.join(root, 'public', 'version.json');
const tauriConfPath = path.join(root, 'src-tauri', 'tauri.conf.json');
const cargoTomlPath = path.join(root, 'src-tauri', 'Cargo.toml');

function bumpSemver(version, kind) {
  const parts = version.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  const [major = 1, minor = 0, patch = 0] = parts;
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const arg = process.argv[2];

let targetVersion = (pkg.version || '1.1.0').replace(/^v/i, '');
if (arg === 'patch' || arg === 'minor' || arg === 'major') {
  targetVersion = bumpSemver(targetVersion, arg);
} else if (arg && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(arg.replace(/^v/i, ''))) {
  targetVersion = arg.replace(/^v/i, '');
}

if (pkg.version !== targetVersion) {
  pkg.version = targetVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

let existingVersionJson = {};
try {
  if (fs.existsSync(versionJsonPath)) {
    existingVersionJson = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
  }
} catch {
  existingVersionJson = {};
}

const nextVersionJson = {
  version: targetVersion,
  publishedAt:
    existingVersionJson.version === targetVersion && existingVersionJson.publishedAt
      ? existingVersionJson.publishedAt
      : new Date().toISOString(),
  releaseNotes:
    process.argv[3] ||
    (existingVersionJson.version === targetVersion && existingVersionJson.releaseNotes) ||
    `CodeForge v${targetVersion}`,
};
fs.writeFileSync(versionJsonPath, JSON.stringify(nextVersionJson, null, 2) + '\n', 'utf8');

if (fs.existsSync(tauriConfPath)) {
  const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
  tauriConf.version = targetVersion;
  fs.writeFileSync(tauriConfPath, JSON.stringify(tauriConf, null, 2) + '\n', 'utf8');
}

if (fs.existsSync(cargoTomlPath)) {
  const cargoRaw = fs.readFileSync(cargoTomlPath, 'utf8');
  const updatedCargo = cargoRaw.replace(
    /^version\s*=\s*"[^"]+"/m,
    `version = "${targetVersion}"`,
  );
  fs.writeFileSync(cargoTomlPath, updatedCargo, 'utf8');
}

const appVersionTsPath = path.join(root, 'src', 'utils', 'appVersion.ts');
if (fs.existsSync(appVersionTsPath)) {
  const raw = fs.readFileSync(appVersionTsPath, 'utf8');
  const updated = raw.replace(
    /(export function getClientAppVersion\(\): string \{[\s\S]*?return\s+')[^']+(';)/,
    `$1${targetVersion}$2`,
  );
  if (updated !== raw) {
    fs.writeFileSync(appVersionTsPath, updated, 'utf8');
  }
}

const downloadPackagesPath = path.join(root, 'server', 'downloadPackages.ts');
if (fs.existsSync(downloadPackagesPath)) {
  const raw = fs.readFileSync(downloadPackagesPath, 'utf8');
  const updated = raw.replace(
    /(function resolveAppVersion\(\): string \{[\s\S]*?return\s+')[^']+(';)/,
    `$1${targetVersion}$2`,
  );
  if (updated !== raw) {
    fs.writeFileSync(downloadPackagesPath, updated, 'utf8');
  }
}

console.log(`Synced CodeForge version to v${targetVersion}`);
