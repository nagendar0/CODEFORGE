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
  installMode?: 'app' | 'archive';
  directBinaryUrl?: string;
}

function resolveAppVersion(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    if (parsed.version && typeof parsed.version === 'string') {
      return parsed.version.trim().replace(/^v/i, '');
    }
  } catch {
    // ignore read failure
  }
  return '1.2.0';
}

const APP_VERSION = resolveAppVersion();
const BUNDLE_CACHE_DIR = path.resolve(path.join(os.tmpdir(), 'codeforge-dist-bundle'));
const SOURCE_ARCHIVE_NAME = `CodeForge-${APP_VERSION}-source.tar.gz`;

let cachedSourceArchive: { filePath: string; sizeBytes: number; sha256: string } | null = null;
let inflightSourceBuild: Promise<{ filePath: string; sizeBytes: number; sha256: string }> | null = null;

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
      '.github',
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

export async function getDownloadManifest(_origin: string): Promise<DownloadPackageDescriptor[]> {
  const source = await ensureSourceArchive();

  return [
    {
      id: 'win',
      osLabel: 'Windows 10 / 11 (x64)',
      filename: `CodeForge_${APP_VERSION}_x64-setup.exe`,
      mimeType: 'application/octet-stream',
      version: APP_VERSION,
      formats: 'Standalone Desktop App (Creates Start Menu & Desktop Icon) · No Scripts',
      requirements: 'Windows 10 / 11 · Chrome or Edge (1-click install) · Native .exe via GitHub Release',
      sizeBytes: source.sizeBytes,
      sha256: source.sha256,
      installMode: 'app',
      launchSteps: [
        'Click "Install CodeForge App" to install the IDE directly onto Windows with a Start Menu and Desktop icon (no script required).',
        'Launch CodeForge anytime from your Desktop icon as a standalone window, or tag a release on GitHub to build the native .exe/.msi installer.',
      ],
    },
    {
      id: 'macos',
      osLabel: 'macOS 10.15+ (Apple Silicon & Intel)',
      filename: `CodeForge_${APP_VERSION}_universal.dmg`,
      mimeType: 'application/octet-stream',
      version: APP_VERSION,
      formats: 'Standalone Desktop App (Creates Dock & Launchpad Icon) · No Scripts',
      requirements: 'macOS 10.15+ · Chrome, Edge, or Safari (Add to Dock) · Native .dmg via GitHub Release',
      sizeBytes: source.sizeBytes,
      sha256: source.sha256,
      installMode: 'app',
      launchSteps: [
        'Click "Install CodeForge App" (or Safari File -> Add to Dock) to install the CodeForge IDE with a Dock icon.',
        'Open CodeForge directly from Spotlight or your Dock, or tag a release on GitHub to build the signed .dmg bundle.',
      ],
    },
    {
      id: 'linux',
      osLabel: 'Linux (Ubuntu, Debian, Fedora x64)',
      filename: `CodeForge_${APP_VERSION}_amd64.AppImage`,
      mimeType: 'application/octet-stream',
      version: APP_VERSION,
      formats: 'Standalone Desktop App (Creates App Launcher Icon) · No Scripts',
      requirements: 'x86_64 Linux · Chromium / Chrome / Edge · Native AppImage/.deb via GitHub Release',
      sizeBytes: source.sizeBytes,
      sha256: source.sha256,
      installMode: 'app',
      launchSteps: [
        'Click "Install CodeForge App" to add the CodeForge icon directly to your Desktop and Applications menu.',
        'Launch CodeForge as a standalone desktop window with local C++/Python execution, or trigger the GitHub Release workflow for .AppImage and .deb binaries.',
      ],
    },
    {
      id: 'source',
      osLabel: 'Portable Complete Archive',
      filename: SOURCE_ARCHIVE_NAME,
      mimeType: 'application/gzip',
      version: APP_VERSION,
      formats: 'Complete IDE + Tauri 2 Source Bundle (.tar.gz)',
      requirements: 'Any OS · Node 20+ (or Rust + Tauri 2 to compile native .exe/.dmg/.deb)',
      sizeBytes: source.sizeBytes,
      sha256: source.sha256,
      installMode: 'archive',
    launchSteps: [
      `Extract ${SOURCE_ARCHIVE_NAME} into any folder.`,
      'Run npm install && npm start to launch locally or npm run tauri:build for native binaries.',
    ],
    },
  ];
}

export async function syncStaticDownloadFiles(
  outDir: string,
  origin: string,
): Promise<DownloadPackageDescriptor[]> {
  const packages = await getDownloadManifest(origin);
  const source = await ensureSourceArchive();

  fs.mkdirSync(outDir, { recursive: true });
  for (const file of fs.readdirSync(outDir)) {
    const isOldScript =
      file.endsWith('.ps1') || file.endsWith('.sh') || file.endsWith('.command');
    const isStaleArchive =
      file.startsWith('CodeForge-') &&
      file.endsWith('-source.tar.gz') &&
      file !== SOURCE_ARCHIVE_NAME;
    const isStaleChecksums =
      file.startsWith('CodeForge-') &&
      file.endsWith('-SHA256SUMS.txt') &&
      file !== `CodeForge-${APP_VERSION}-SHA256SUMS.txt`;
    if (isOldScript || isStaleArchive || isStaleChecksums) {
      fs.rmSync(path.join(outDir, file), { force: true });
    }
  }
  fs.copyFileSync(source.filePath, path.join(outDir, SOURCE_ARCHIVE_NAME));

  const checksumsText = `${source.sha256}  ${SOURCE_ARCHIVE_NAME}\n`;
  fs.writeFileSync(path.join(outDir, `CodeForge-${APP_VERSION}-SHA256SUMS.txt`), checksumsText, 'utf8');
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ packages }, null, 2), 'utf8');

  return packages;
}
