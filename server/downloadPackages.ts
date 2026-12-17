import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export type DownloadTargetId = 'win' | 'macos' | 'linux' | 'source';

export interface DownloadPackageDescriptor {
  id: DownloadTargetId;
  osLabel: string;
  filename: string;
  mimeType: string;
  version: string;
  formats: string;
  requirements: string;
  sizeBytes: number;
  sha256: string;
  launchSteps: string[];
}

const APP_VERSION = '1.0.0';
const BUNDLE_CACHE_DIR = path.resolve(path.join(os.tmpdir(), 'codeforge-dist-bundle'));
const SOURCE_ARCHIVE_NAME = `CodeForge-${APP_VERSION}-source.tar.gz`;

let cachedSourceArchive: { filePath: string; sizeBytes: number; sha256: string } | null = null;
let inflightSourceBuild: Promise<{ filePath: string; sizeBytes: number; sha256: string }> | null = null;

function sanitizeOrigin(rawOrigin: string): string {
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    // ignore invalid origin
  }
  return 'http://localhost:3000';
}

function buildWindowsScript(origin: string, sourcePath = '/api/download/package/source'): string {
  const sourceUrl = `${sanitizeOrigin(origin)}${sourcePath}`;
  return `# CodeForge Desktop v${APP_VERSION} — Windows Installer & Builder
# Offline-first Multi-Language IDE (Tauri 2 + Monaco + Local Compilers)
$ErrorActionPreference = "Stop"

$InstallDir = Join-Path $env:LOCALAPPDATA "CodeForge"
$SourceArchive = Join-Path $env:TEMP "CodeForge-${APP_VERSION}-source.tar.gz"
$SourceUrl = "${sourceUrl}"

Write-Host "=== CodeForge v${APP_VERSION} Windows Desktop Setup ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Installing Node.js LTS via winget..."
    winget install --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
  } else {
    throw "Node.js 20+ is required. Install from https://nodejs.org and re-run this script."
  }
}

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Installing Rust toolchain via winget (needed for native Tauri binary)..."
    winget install --id Rustlang.Rustup --silent --accept-package-agreements --accept-source-agreements
  } else {
    throw "Rust toolchain is required. Install from https://rustup.rs and re-run this script."
  }
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Write-Host "Downloading CodeForge Desktop source package..."
Invoke-WebRequest -Uri $SourceUrl -OutFile $SourceArchive

Write-Host "Extracting package into $InstallDir..."
tar -xzf $SourceArchive -C $InstallDir

Push-Location $InstallDir
try {
  Write-Host "Installing workspace packages..."
  npm install
  Write-Host "Building native Windows desktop installer (NSIS / MSI)..."
  npm run tauri:build
  Write-Host "Done! Installers are ready under $InstallDir\\src-tauri\\target\\release\\bundle" -ForegroundColor Green
} finally {
  Pop-Location
}
`;
}

function buildMacosScript(origin: string, sourcePath = '/api/download/package/source'): string {
  const sourceUrl = `${sanitizeOrigin(origin)}${sourcePath}`;
  return `#!/usr/bin/env bash
# CodeForge Desktop v${APP_VERSION} — macOS Setup & .dmg/.app Builder
set -euo pipefail

INSTALL_DIR="$HOME/Applications/CodeForge-Source"
ARCHIVE="/tmp/CodeForge-${APP_VERSION}-source.tar.gz"
SOURCE_URL="${sourceUrl}"

echo "=== CodeForge v${APP_VERSION} macOS Desktop Setup ==="

if ! xcode-select -p >/dev/null 2>&1; then
  echo "Xcode Command Line Tools are required. Launching installer..."
  xcode-select --install || true
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "Installing Node.js via Homebrew..."
    brew install node
  else
    echo "Please install Node.js 20+ (https://nodejs.org) or Homebrew first." >&2
    exit 1
  fi
fi

if ! command -v cargo >/dev/null 2>&1; then
  echo "Installing Rust toolchain (rustup)..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

mkdir -p "$INSTALL_DIR"
echo "Downloading CodeForge Desktop source bundle..."
curl -fL "$SOURCE_URL" -o "$ARCHIVE"
tar -xzf "$ARCHIVE" -C "$INSTALL_DIR"

cd "$INSTALL_DIR"
npm install
npm run tauri:build

echo "Build complete! macOS .app and .dmg bundles are located at:"
echo "  $INSTALL_DIR/src-tauri/target/release/bundle"
`;
}

function buildLinuxScript(origin: string, sourcePath = '/api/download/package/source'): string {
  const sourceUrl = `${sanitizeOrigin(origin)}${sourcePath}`;
  return `#!/usr/bin/env bash
# CodeForge Desktop v${APP_VERSION} — Linux Setup & .AppImage/.deb Builder
set -euo pipefail

INSTALL_DIR="$HOME/.local/share/codeforge-desktop"
ARCHIVE="/tmp/CodeForge-${APP_VERSION}-source.tar.gz"
SOURCE_URL="${sourceUrl}"

echo "=== CodeForge v${APP_VERSION} Linux Desktop Setup ==="

if command -v apt-get >/dev/null 2>&1; then
  echo "Ensuring build and WebKitGTK dependencies (Debian/Ubuntu)..."
  sudo apt-get update
  sudo apt-get install -y build-essential curl g++ python3 libwebkit2gtk-4.1-dev libssl-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev
elif command -v dnf >/dev/null 2>&1; then
  sudo dnf install -y gcc-c++ python3 webkit2gtk4.1-devel openssl-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ not found. Installing via NodeSource or package manager..." >&2
  exit 1
fi

if ! command -v cargo >/dev/null 2>&1; then
  echo "Installing Rust toolchain..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

mkdir -p "$INSTALL_DIR"
echo "Downloading CodeForge Desktop source bundle..."
curl -fL "$SOURCE_URL" -o "$ARCHIVE"
tar -xzf "$ARCHIVE" -C "$INSTALL_DIR"

cd "$INSTALL_DIR"
npm install
npm run tauri:build

echo "Build complete! AppImage and .deb packages are located at:"
echo "  $INSTALL_DIR/src-tauri/target/release/bundle"
`;
}

export async function ensureSourceArchive(): Promise<{
  filePath: string;
  sizeBytes: number;
  sha256: string;
}> {
  if (cachedSourceArchive && fs.existsSync(cachedSourceArchive.filePath)) {
    return cachedSourceArchive;
  }
  if (inflightSourceBuild) {
    return inflightSourceBuild;
  }

  inflightSourceBuild = (async () => {
    fs.mkdirSync(BUNDLE_CACHE_DIR, { recursive: true });
    const outPath = path.resolve(BUNDLE_CACHE_DIR, SOURCE_ARCHIVE_NAME);
    const tmpPath = `${outPath}.tmp-${process.pid}-${Date.now()}`;
    if (!outPath.startsWith(BUNDLE_CACHE_DIR + path.sep)) {
      throw new Error('Invalid bundle archive path');
    }

    const rootDir = process.cwd();
    const candidates = [
      'package.json',
      'README.md',
      'index.html',
      'metadata.json',
      'tsconfig.json',
      'vite.config.ts',
      'public',
      'server.ts',
      'server',
      'src',
      'src-tauri',
    ].filter((entry) => fs.existsSync(path.join(rootDir, entry)));

    const tarArgs = [
      '--exclude=src-tauri/target',
      '--exclude=node_modules',
      '--exclude=dist',
      '--exclude=.git',
      '--exclude=public/downloads',
      '--exclude=public/assets/aistudio',
      '-czf',
      tmpPath,
      ...candidates,
    ];

    await new Promise<void>((resolve, reject) => {
      const child = spawn('tar', tarArgs, {
        cwd: rootDir,
        shell: false,
        stdio: 'ignore',
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0 && fs.existsSync(tmpPath)) {
          resolve();
        } else {
          reject(new Error(`tar exited with code ${code}`));
        }
      });
    });

    fs.renameSync(tmpPath, outPath);
    const buf = fs.readFileSync(outPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const result = { filePath: outPath, sizeBytes: buf.length, sha256 };
    cachedSourceArchive = result;
    return result;
  })().finally(() => {
    inflightSourceBuild = null;
  });

  return inflightSourceBuild;
}

export function buildInstallerPayload(
  target: Exclude<DownloadTargetId, 'source'>,
  origin: string,
  sourcePath = '/api/download/package/source',
): { filename: string; mimeType: string; content: Buffer; sha256: string } {
  const script =
    target === 'win'
      ? buildWindowsScript(origin, sourcePath)
      : target === 'macos'
        ? buildMacosScript(origin, sourcePath)
        : buildLinuxScript(origin, sourcePath);
  const filename =
    target === 'win'
      ? `CodeForge-Setup-${APP_VERSION}-Windows.ps1`
      : target === 'macos'
        ? `CodeForge-Setup-${APP_VERSION}-macOS.command`
        : `CodeForge-Setup-${APP_VERSION}-Linux.sh`;
  const mimeType =
    target === 'win' ? 'text/plain; charset=utf-8' : 'application/x-sh; charset=utf-8';
  const content = Buffer.from(script, 'utf8');
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  return { filename, mimeType, content, sha256 };
}

export async function getDownloadManifest(
  origin: string,
  sourcePath = '/api/download/package/source',
): Promise<DownloadPackageDescriptor[]> {
  const win = buildInstallerPayload('win', origin, sourcePath);
  const macos = buildInstallerPayload('macos', origin, sourcePath);
  const linux = buildInstallerPayload('linux', origin, sourcePath);
  const source = await ensureSourceArchive();

  return [
    {
      id: 'win',
      osLabel: 'Windows 10 / 11 (x64)',
      filename: win.filename,
      mimeType: win.mimeType,
      version: APP_VERSION,
      formats: 'PowerShell Setup · Builds NSIS (.exe) & MSI',
      requirements: 'Windows 10/11 64-bit · Node 20+ & Rust (auto-installed via winget)',
      sizeBytes: win.content.length,
      sha256: win.sha256,
      launchSteps: [
        'Right-click the downloaded .ps1 file and select "Run with PowerShell".',
        'The script verifies Node.js + Rust, pulls the offline bundle, and builds the native .exe/.msi.',
      ],
    },
    {
      id: 'macos',
      osLabel: 'macOS 10.15+ (Apple Silicon & Intel)',
      filename: macos.filename,
      mimeType: macos.mimeType,
      version: APP_VERSION,
      formats: 'macOS Command Installer · Builds .app & .dmg',
      requirements: 'macOS 10.15+ · Xcode CLT, Homebrew/Node 20+ & Rustup',
      sizeBytes: macos.content.length,
      sha256: macos.sha256,
      launchSteps: [
        'Run chmod +x CodeForge-Setup-1.0.0-macOS.command in Terminal.',
        'Execute ./CodeForge-Setup-1.0.0-macOS.command to compile and package CodeForge.app.',
      ],
    },
    {
      id: 'linux',
      osLabel: 'Linux (Ubuntu, Debian, Fedora x64)',
      filename: linux.filename,
      mimeType: linux.mimeType,
      version: APP_VERSION,
      formats: 'Shell Setup · Builds AppImage & .deb',
      requirements: 'x86_64 Linux · WebKitGTK 4.1, Node 20+ & Cargo',
      sizeBytes: linux.content.length,
      sha256: linux.sha256,
      launchSteps: [
        'Run chmod +x CodeForge-Setup-1.0.0-Linux.sh in your terminal.',
        'Execute ./CodeForge-Setup-1.0.0-Linux.sh to build the AppImage and .deb packages.',
      ],
    },
    {
      id: 'source',
      osLabel: 'Portable Complete Archive',
      filename: SOURCE_ARCHIVE_NAME,
      mimeType: 'application/gzip',
      version: APP_VERSION,
      formats: 'Complete Source Tarball (.tar.gz) · Web + Tauri 2 Desktop',
      requirements: 'Any OS · Run npm install && npm start or npm run tauri:build',
      sizeBytes: source.sizeBytes,
      sha256: source.sha256,
      launchSteps: [
        'Extract with tar -xzf CodeForge-1.0.0-source.tar.gz into a new folder.',
        'Run npm install && npm start for the local IDE or npm run tauri:build for desktop binaries.',
      ],
    },
  ];
}

export async function syncStaticDownloadFiles(
  outDir: string,
  origin: string,
): Promise<DownloadPackageDescriptor[]> {
  const staticSourcePath = `/downloads/${SOURCE_ARCHIVE_NAME}`;
  const packages = await getDownloadManifest(origin, staticSourcePath);
  const source = await ensureSourceArchive();

  fs.mkdirSync(outDir, { recursive: true });
  for (const target of ['win', 'macos', 'linux'] as const) {
    const payload = buildInstallerPayload(target, origin, staticSourcePath);
    fs.writeFileSync(path.join(outDir, payload.filename), payload.content);
  }
  fs.copyFileSync(source.filePath, path.join(outDir, SOURCE_ARCHIVE_NAME));

  const checksumsText = packages.map((p) => `${p.sha256}  ${p.filename}`).join('\n') + '\n';
  fs.writeFileSync(path.join(outDir, `CodeForge-${APP_VERSION}-SHA256SUMS.txt`), checksumsText, 'utf8');
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ packages }, null, 2), 'utf8');

  return packages;
}
