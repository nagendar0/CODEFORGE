import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  FileArchive,
  Laptop,
  Play,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { LANGUAGES } from '../../data/languages';
import type { DownloadPackageDescriptor, DownloadTargetId } from '../../types/ide';

import heroImg from '../../assets/images/hero_codeforge_workspace_1797487980768.jpg';
import compilerImg from '../../assets/images/feature_native_compiler_1797487980352.jpg';
import studioImg from '../../assets/images/feature_offline_studio_1797487980785.jpg';

interface LandingPageProps {
  onLaunchIde: () => void;
}

const HERO_IMG = heroImg;
const COMPILER_IMG = compilerImg;
const STUDIO_IMG = studioImg;

const FALLBACK_PACKAGES: DownloadPackageDescriptor[] = [
  {
    id: 'win',
    osLabel: 'Windows 10 / 11 (x64)',
    filename: 'CodeForge-Setup-1.0.0-Windows.ps1',
    mimeType: 'text/plain; charset=utf-8',
    version: '1.0.0',
    formats: 'PowerShell Setup · Builds NSIS (.exe) & MSI',
    requirements: 'Windows 10/11 64-bit · Node 20+ & Rust (auto-installed via winget)',
    sizeBytes: 1750,
    sha256: 'Computed on download manifest fetch',
    launchSteps: [
      'Right-click the downloaded .ps1 file and select "Run with PowerShell".',
      'The script verifies Node.js + Rust, pulls the offline bundle, and builds the native .exe/.msi.',
    ],
  },
  {
    id: 'macos',
    osLabel: 'macOS 10.15+ (Apple Silicon & Intel)',
    filename: 'CodeForge-Setup-1.0.0-macOS.command',
    mimeType: 'application/x-sh; charset=utf-8',
    version: '1.0.0',
    formats: 'macOS Command Installer · Builds .app & .dmg',
    requirements: 'macOS 10.15+ · Xcode CLT, Homebrew/Node 20+ & Rustup',
    sizeBytes: 1380,
    sha256: 'Computed on download manifest fetch',
    launchSteps: [
      'Run chmod +x CodeForge-Setup-1.0.0-macOS.command in Terminal.',
      'Execute ./CodeForge-Setup-1.0.0-macOS.command to compile and package CodeForge.app.',
    ],
  },
  {
    id: 'linux',
    osLabel: 'Linux (Ubuntu, Debian, Fedora x64)',
    filename: 'CodeForge-Setup-1.0.0-Linux.sh',
    mimeType: 'application/x-sh; charset=utf-8',
    version: '1.0.0',
    formats: 'Shell Setup · Builds AppImage & .deb',
    requirements: 'x86_64 Linux · WebKitGTK 4.1, Node 20+ & Cargo',
    sizeBytes: 1460,
    sha256: 'Computed on download manifest fetch',
    launchSteps: [
      'Run chmod +x CodeForge-Setup-1.0.0-Linux.sh in your terminal.',
      'Execute ./CodeForge-Setup-1.0.0-Linux.sh to build the AppImage and .deb packages.',
    ],
  },
  {
    id: 'source',
    osLabel: 'Portable Complete Archive',
    filename: 'CodeForge-1.0.0-source.tar.gz',
    mimeType: 'application/gzip',
    version: '1.0.0',
    formats: 'Complete Source Tarball (.tar.gz) · Web + Tauri 2 Desktop',
    requirements: 'Any OS · Run npm install && npm start or npm run tauri:build',
    sizeBytes: 185000,
    sha256: 'Computed on download manifest fetch',
    launchSteps: [
      'Extract with tar -xzf CodeForge-1.0.0-source.tar.gz into a new folder.',
      'Run npm install && npm start for the local IDE or npm run tauri:build for desktop binaries.',
    ],
  },
];

function detectClientPlatform(): DownloadTargetId {
  if (typeof navigator === 'undefined') return 'linux';
  const ua = `${navigator.userAgent} ${navigator.platform}`.toLowerCase();
  if (ua.includes('win')) return 'win';
  if (ua.includes('mac') || ua.includes('darwin')) return 'macos';
  if (ua.includes('linux') || ua.includes('x11')) return 'linux';
  return 'source';
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function ShowcaseImage({
  src,
  alt,
  aspectClass,
  fallbackTitle,
}: {
  src: string;
  alt: string;
  aspectClass: string;
  fallbackTitle: string;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      className={`relative w-full overflow-hidden rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] ${aspectClass}`}
    >
      {!failed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-gradient-to-br from-slate-900 via-slate-950 to-sky-950 text-center">
          <Laptop className="w-8 h-8 text-sky-400 mb-3" />
          <p className="text-sm font-medium text-slate-200">{fallbackTitle}</p>
        </div>
      )}
    </div>
  );
}

export function LandingPage({ onLaunchIde }: LandingPageProps) {
  const detectedOs = useMemo(() => detectClientPlatform(), []);
  const [selectedTarget, setSelectedTarget] = useState<DownloadTargetId>(detectedOs);
  const [packages, setPackages] = useState<DownloadPackageDescriptor[]>(FALLBACK_PACKAGES);
  const [manifestReady, setManifestReady] = useState(false);
  const [downloadingId, setDownloadingId] = useState<DownloadTargetId | null>(null);
  const [downloadedId, setDownloadedId] = useState<DownloadTargetId | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  const saveBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const buildFallbackScript = (target: Exclude<DownloadTargetId, 'source'>, origin: string): string => {
    const sourceUrl = `${origin}/downloads/CodeForge-1.0.0-source.tar.gz`;
    if (target === 'win') {
      return `# CodeForge Desktop v1.0.0 — Windows Installer & Builder
$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $env:LOCALAPPDATA "CodeForge"
$SourceArchive = Join-Path $env:TEMP "CodeForge-1.0.0-source.tar.gz"
$SourceUrl = "${sourceUrl}"
Write-Host "=== CodeForge v1.0.0 Windows Desktop Setup ===" -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  winget install --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
}
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
  winget install --id Rustlang.Rustup --silent --accept-package-agreements --accept-source-agreements
}
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Invoke-WebRequest -Uri $SourceUrl -OutFile $SourceArchive
tar -xzf $SourceArchive -C $InstallDir
Push-Location $InstallDir
try {
  npm install
  npm run tauri:build
} finally {
  Pop-Location
}
`;
    }
    if (target === 'macos') {
      return `#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="$HOME/Applications/CodeForge-Source"
ARCHIVE="/tmp/CodeForge-1.0.0-source.tar.gz"
SOURCE_URL="${sourceUrl}"
mkdir -p "$INSTALL_DIR"
curl -fL "$SOURCE_URL" -o "$ARCHIVE"
tar -xzf "$ARCHIVE" -C "$INSTALL_DIR"
cd "$INSTALL_DIR"
npm install
npm run tauri:build
`;
    }
    return `#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="$HOME/.local/share/codeforge-desktop"
ARCHIVE="/tmp/CodeForge-1.0.0-source.tar.gz"
SOURCE_URL="${sourceUrl}"
mkdir -p "$INSTALL_DIR"
curl -fL "$SOURCE_URL" -o "$ARCHIVE"
tar -xzf "$ARCHIVE" -C "$INSTALL_DIR"
cd "$INSTALL_DIR"
npm install
npm run tauri:build
`;
  };

  useEffect(() => {
    let cancelled = false;
    async function loadManifest() {
      const candidates = ['/api/download/manifest', '/downloads/manifest.json'];
      for (const endpoint of candidates) {
        try {
          const res = await fetch(endpoint);
          const contentType = res.headers.get('content-type') ?? '';
          if (res.ok && contentType.includes('application/json')) {
            const data = (await res.json()) as { packages?: DownloadPackageDescriptor[] };
            if (!cancelled && data?.packages && data.packages.length > 0) {
              setPackages(data.packages);
              setManifestReady(true);
              return;
            }
          }
        } catch {
          // try next manifest endpoint
        }
      }
      if (!cancelled) {
        setManifestReady(true);
      }
    }
    void loadManifest();
    return () => {
      cancelled = true;
    };
  }, []);

  const activePackage = useMemo(
    () => packages.find((p) => p.id === selectedTarget) ?? packages[0],
    [packages, selectedTarget],
  );

  const detectedPackage = useMemo(
    () => packages.find((p) => p.id === detectedOs) ?? packages[0],
    [packages, detectedOs],
  );

  const systemsLanguages = useMemo(
    () => LANGUAGES.filter((l) => l.category === 'systems'),
    [],
  );
  const generalLanguages = useMemo(
    () => LANGUAGES.filter((l) => l.category === 'general'),
    [],
  );

  const triggerDownload = async (target: DownloadTargetId) => {
    setSelectedTarget(target);
    setDownloadingId(target);
    setDownloadError(null);
    const pkg = packages.find((p) => p.id === target);
    const fallbackName = pkg?.filename ?? `CodeForge-1.0.0-${target}`;

    try {
      const apiRes = await fetch(`/api/download/package/${encodeURIComponent(target)}`);
      const apiType = (apiRes.headers.get('content-type') ?? '').toLowerCase();
      if (apiRes.ok && !apiType.includes('text/html')) {
        const blob = await apiRes.blob();
        const disposition = apiRes.headers.get('Content-Disposition') ?? '';
        const nameMatch = disposition.match(/filename="([^"]+)"/);
        saveBlob(blob, nameMatch?.[1] ?? fallbackName);
        setDownloadedId(target);
        return;
      }

      const staticRes = await fetch(`/downloads/${encodeURIComponent(fallbackName)}`);
      const staticType = (staticRes.headers.get('content-type') ?? '').toLowerCase();
      if (staticRes.ok && !staticType.includes('text/html')) {
        if (target === 'source') {
          const blob = await staticRes.blob();
          saveBlob(blob, fallbackName);
        } else {
          const rawText = await staticRes.text();
          const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
          const patched = rawText.replace(/http:\/\/localhost:3000/g, origin);
          saveBlob(new Blob([patched], { type: pkg?.mimeType ?? 'text/plain; charset=utf-8' }), fallbackName);
        }
        setDownloadedId(target);
        return;
      }

      if (target !== 'source') {
        const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
        const script = buildFallbackScript(target, origin);
        saveBlob(new Blob([script], { type: pkg?.mimeType ?? 'text/plain; charset=utf-8' }), fallbackName);
        setDownloadedId(target);
        return;
      }

      throw new Error(`Download failed (${staticRes.status || apiRes.status})`);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Unable to download package.');
    } finally {
      setDownloadingId(null);
    }
  };

  const triggerChecksumsDownload = async () => {
    const filename = 'CodeForge-1.0.0-SHA256SUMS.txt';
    for (const endpoint of ['/api/download/package/checksums', `/downloads/${filename}`]) {
      try {
        const res = await fetch(endpoint);
        const type = (res.headers.get('content-type') ?? '').toLowerCase();
        if (res.ok && !type.includes('text/html')) {
          const blob = await res.blob();
          saveBlob(blob, filename);
          return;
        }
      } catch {
        // try next source
      }
    }
    const text = packages.map((p) => `${p.sha256}  ${p.filename}`).join('\n') + '\n';
    saveBlob(new Blob([text], { type: 'text/plain; charset=utf-8' }), filename);
  };

  const handleCopySha = async () => {
    if (!activePackage) return;
    try {
      await navigator.clipboard.writeText(activePackage.sha256);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const primaryOsShortName =
    detectedPackage.id === 'win'
      ? 'Windows'
      : detectedPackage.id === 'macos'
        ? 'macOS'
        : detectedPackage.id === 'linux'
          ? 'Linux'
          : 'Desktop Archive';

  return (
    <div className="min-h-screen bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] overflow-x-hidden">
      {/* Zone 1 / Zone 2 / Zone 3 — Top Bar Contract */}
      <header className="sticky top-0 z-40 border-b border-[var(--cf-border)] bg-[var(--cf-bg-panel)]/95 backdrop-blur-sm">
        <div className="max-w-[1200px] mx-auto flex items-center justify-between gap-8 px-6 py-4">
          {/* Zone 1: Single text wordmark */}
          <a
            href="#top"
            style={{ fontFamily: "'Outfit', 'Plus Jakarta Sans', sans-serif" }}
            className="text-lg font-bold tracking-tight text-[var(--cf-text-primary)] whitespace-nowrap shrink-0"
          >
            CodeForge
          </a>

          {/* Zone 2: 4 single-line nav links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[var(--cf-text-muted)]"
          >
            <a
              href="#features"
              className="hover:text-[var(--cf-text-primary)] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#downloads"
              className="hover:text-[var(--cf-text-primary)] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Downloads
            </a>
            <a
              href="#benchmarks"
              className="hover:text-[var(--cf-text-primary)] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Performance
            </a>
            <button
              type="button"
              onClick={onLaunchIde}
              className="hover:text-[var(--cf-text-primary)] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Web IDE
            </button>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <a
              href="#downloads"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download App</span>
            </a>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Split */}
        <section className="max-w-[1200px] mx-auto px-6 pt-12 pb-10 lg:pt-16 lg:pb-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-5 flex flex-col justify-between gap-8">
              <div className="space-y-5">
                <p className="text-xs font-medium text-[var(--cf-text-muted)]">
                  Desktop Release 1.0.0 · Tauri 2 Native Shell · Windows, macOS &amp; Linux
                </p>

                <h1
                  style={{
                    fontFamily: "'Outfit', 'Plus Jakarta Sans', sans-serif",
                    fontSize: 'clamp(2.25rem, 3.8vw, 3.45rem)',
                    textWrap: 'balance',
                  }}
                  className="font-bold leading-[1.08] tracking-tight text-[var(--cf-text-primary)]"
                >
                  Compile, debug, and run locally without cloud latency.
                </h1>

                <p className="text-base leading-relaxed text-[var(--cf-text-muted)] max-w-[60ch]">
                  CodeForge pairs Monaco editing with your native C++, C, Python, Rust, Go, and
                  eight additional compilers. Step through variables line by line, save snippets to
                  SQLite, and work completely offline.
                </p>
              </div>

              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void triggerDownload(detectedPackage.id)}
                    disabled={downloadingId === detectedPackage.id}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {downloadingId === detectedPackage.id
                        ? 'Preparing Installer...'
                        : `Download for ${primaryOsShortName}`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onLaunchIde}
                    className="inline-flex items-center gap-2 px-4 py-3 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] hover:bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)] text-sm font-medium transition-colors whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 fill-current" />
                    <span>Open Web IDE</span>
                  </button>
                </div>

                <p className="text-xs text-[var(--cf-text-muted)]">
                  C++ &amp; Python built-in · Local binary cache ·{' '}
                  <a
                    href="#downloads"
                    className="text-sky-600 dark:text-sky-400 hover:underline underline-offset-4"
                  >
                    View all platforms &amp; SHA-256 checksums
                  </a>
                </p>
              </div>
            </div>

            <div className="lg:col-span-7 flex">
              <ShowcaseImage
                src={HERO_IMG}
                alt="CodeForge workstation running multi-language desktop compiler and terminal output"
                aspectClass="aspect-video lg:aspect-auto lg:h-full min-h-[280px]"
                fallbackTitle="CodeForge Desktop Compiler Workstation"
              />
            </div>
          </div>

          {/* 4-Column Proof Strip */}
          <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 border-y border-[var(--cf-border)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--cf-border)]">
            <div className="py-5 pr-4">
              <div className="text-2xl font-bold font-mono tabular-nums text-[var(--cf-text-primary)]">
                601 ms
              </div>
              <div className="text-xs text-[var(--cf-text-muted)] mt-1">
                Fresh C++20 compile with precompiled headers
              </div>
            </div>
            <div className="py-5 lg:px-6 pl-4">
              <div className="text-2xl font-bold font-mono tabular-nums text-[var(--cf-text-primary)]">
                10 ms
              </div>
              <div className="text-xs text-[var(--cf-text-muted)] mt-1">
                Repeat C++ execution via SHA-256 binary cache
              </div>
            </div>
            <div className="py-5 lg:px-6 pr-4">
              <div className="text-2xl font-bold font-mono tabular-nums text-[var(--cf-text-primary)]">
                13
              </div>
              <div className="text-xs text-[var(--cf-text-muted)] mt-1">
                Systems and general programming languages
              </div>
            </div>
            <div className="py-5 lg:pl-6 pl-4">
              <div className="text-2xl font-bold font-mono tabular-nums text-[var(--cf-text-primary)]">
                100%
              </div>
              <div className="text-xs text-[var(--cf-text-muted)] mt-1">
                Offline execution, SQLite snippets, zero telemetry
              </div>
            </div>
          </div>
        </section>

        {/* Core Capabilities Bento Grid */}
        <section id="features" className="max-w-[1200px] mx-auto px-6 py-12 lg:py-16">
          <div className="max-w-2xl mb-10">
            <h2
              style={{
                fontFamily: "'Outfit', 'Plus Jakarta Sans', sans-serif",
                textWrap: 'balance',
              }}
              className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--cf-text-primary)]"
            >
              Built for deterministic speed from first keystroke to executable.
            </h2>
            <p className="text-sm sm:text-base text-[var(--cf-text-muted)] mt-2.5 leading-relaxed">
              Every toolchain component runs locally on your CPU, cutting compile overhead and keeping
              your code, inputs, and snippets under your control.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Card 01 */}
            <article className="lg:col-span-7 rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] p-6 grid grid-cols-1 sm:grid-cols-12 gap-6 items-center">
              <div className="sm:col-span-6 space-y-3">
                <h3 className="text-base font-semibold text-[var(--cf-text-primary)]">
                  01. Pre-Warmed Native Execution
                </h3>
                <p className="text-sm text-[var(--cf-text-muted)] leading-relaxed">
                  CodeForge pre-warms GCC precompiled headers on launch and caches compiled
                  executables by source hash. Changing custom stdin re-runs C++ binaries in ~10 ms
                  without recompiling.
                </p>
                <p className="text-xs font-mono tabular-nums text-sky-600 dark:text-sky-400">
                  Direct process spawn · Timeout guard · Isolated temp workdirs
                </p>
              </div>
              <div className="sm:col-span-6">
                <ShowcaseImage
                  src={COMPILER_IMG}
                  alt="Precision modular compiler architecture"
                  aspectClass="aspect-[4/3]"
                  fallbackTitle="Native Compiler Pipeline"
                />
              </div>
            </article>

            {/* Card 02 */}
            <article className="lg:col-span-5 rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] p-6 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <h3 className="text-base font-semibold text-[var(--cf-text-primary)]">
                  02. Step-by-Step Code Debugger
                </h3>
                <p className="text-sm text-[var(--cf-text-muted)] leading-relaxed">
                  Inspect execution line by line for C++, C, and Python. Step forward or backward,
                  scrub the timeline, adjust auto-play speed from 0.5x to 4x, and observe variable
                  changes alongside incremental console output.
                </p>
              </div>
              <div className="pt-4 border-t border-[var(--cf-border)] flex items-center justify-between text-xs font-mono tabular-nums text-[var(--cf-text-muted)]">
                <span>Live Observer</span>
                <span>0.5x – 4x Playback</span>
              </div>
            </article>

            {/* Card 03 */}
            <article className="lg:col-span-5 rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] p-6 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <h3 className="text-base font-semibold text-[var(--cf-text-primary)]">
                  03. Multi-Slide Tabs, Timer &amp; SQLite Library
                </h3>
                <p className="text-sm text-[var(--cf-text-muted)] leading-relaxed">
                  Open independent language tabs with horizontal scrolling, practice with the
                  built-in countdown timer bar, switch 9 monospace fonts and 4 themes, and back up
                  every snippet folder into local SQLite.
                </p>
              </div>
              <div className="pt-4 border-t border-[var(--cf-border)] flex items-center justify-between text-xs font-mono tabular-nums text-[var(--cf-text-muted)]">
                <span>9 Fonts · 4 Themes</span>
                <span>JSON Import / Export</span>
              </div>
            </article>

            {/* Card 04 */}
            <article className="lg:col-span-7 rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] p-6 grid grid-cols-1 sm:grid-cols-12 gap-6 items-center">
              <div className="sm:col-span-6">
                <ShowcaseImage
                  src={STUDIO_IMG}
                  alt="Minimalist developer laptop running offline compiler studio"
                  aspectClass="aspect-[4/3]"
                  fallbackTitle="Offline Tauri Desktop App"
                />
              </div>
              <div className="sm:col-span-6 space-y-3">
                <h3 className="text-base font-semibold text-[var(--cf-text-primary)]">
                  04. One-Click Runtime Installer &amp; Desktop Shell
                </h3>
                <p className="text-sm text-[var(--cf-text-muted)] leading-relaxed">
                  C++ and Python work out of the box. Install missing languages like Rust, Go,
                  Zig, Java, or C# directly from the Runtimes panel, packaged inside a compact
                  Tauri 2 desktop binary.
                </p>
                <p className="text-xs font-mono tabular-nums text-sky-600 dark:text-sky-400">
                  Windows NSIS/MSI · macOS DMG · Linux AppImage/deb
                </p>
              </div>
            </article>
          </div>
        </section>

        {/* Platform Downloads Section */}
        <section
          id="downloads"
          className="max-w-[1200px] mx-auto px-6 py-12 lg:py-16 border-t border-[var(--cf-border)]"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
            <div className="max-w-xl">
              <h2
                style={{
                  fontFamily: "'Outfit', 'Plus Jakarta Sans', sans-serif",
                  textWrap: 'balance',
                }}
                className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--cf-text-primary)]"
              >
                Download CodeForge Desktop
              </h2>
              <p className="text-sm text-[var(--cf-text-muted)] mt-2">
                Select your operating system to download the native installer script or pull the
                complete portable source archive (
                <code className="font-mono text-xs text-[var(--cf-text-primary)]">
                  CodeForge-1.0.0-source.tar.gz
                </code>
                ).
              </p>
            </div>

            {/* Interactive OS Switcher */}
            <div
              role="tablist"
              aria-label="Target operating system"
              className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shrink-0"
            >
              {(
                [
                  { id: 'win', label: 'Windows' },
                  { id: 'macos', label: 'macOS' },
                  { id: 'linux', label: 'Linux' },
                  { id: 'source', label: 'Source (.tar.gz)' },
                ] as const
              ).map((item) => {
                const isActive = selectedTarget === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setSelectedTarget(item.id);
                      setDownloadError(null);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-blue-600 text-white'
                        : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Primary Active Download Card */}
          <div className="rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] p-6 sm:p-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-7 space-y-5">
                <div>
                  <p className="text-xs font-medium text-sky-600 dark:text-sky-400">
                    {activePackage.id === detectedOs
                      ? `Recommended for this device · Release ${activePackage.version}`
                      : `Release ${activePackage.version}`}
                  </p>
                  <h3 className="text-xl font-bold text-[var(--cf-text-primary)] mt-1">
                    {activePackage.osLabel}
                  </h3>
                  <p className="text-sm text-[var(--cf-text-muted)] mt-1">
                    {activePackage.formats} ·{' '}
                    <span className="font-mono tabular-nums">
                      {formatByteSize(activePackage.sizeBytes)}
                    </span>
                  </p>
                </div>

                <div className="space-y-2 text-xs text-[var(--cf-text-muted)]">
                  <div>
                    <span className="font-semibold text-[var(--cf-text-primary)]">Filename: </span>
                    <span className="font-mono">{activePackage.filename}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-[var(--cf-text-primary)]">
                      Requirements:{' '}
                    </span>
                    <span>{activePackage.requirements}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="font-semibold text-[var(--cf-text-primary)] flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>SHA-256:</span>
                    </span>
                    <code className="font-mono text-[11px] break-all text-[var(--cf-text-muted)]">
                      {manifestReady ? activePackage.sha256 : 'Loading checksum...'}
                    </code>
                    {manifestReady && (
                      <button
                        type="button"
                        onClick={() => void handleCopySha()}
                        aria-label="Copy SHA-256 checksum"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[11px] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] transition-colors whitespace-nowrap shrink-0"
                      >
                        {copiedHash ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void triggerDownload(activePackage.id)}
                    disabled={downloadingId === activePackage.id}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {downloadingId === activePackage.id
                        ? 'Downloading...'
                        : `Download ${activePackage.filename}`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void triggerChecksumsDownload()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] text-xs font-medium text-[var(--cf-text-primary)] transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>SHA256SUMS.txt</span>
                  </button>
                </div>

                {downloadedId === activePackage.id && (
                  <p
                    role="status"
                    className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5"
                  >
                    <Check className="w-4 h-4 shrink-0" />
                    <span>
                      Started download of {activePackage.filename}. Follow the two setup steps on
                      the right to launch on your machine.
                    </span>
                  </p>
                )}

                {downloadError && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {downloadError}
                  </p>
                )}
              </div>

              {/* Setup Instructions Panel */}
              <div className="lg:col-span-5 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] p-5 space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--cf-text-primary)]">
                  <Terminal className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Quick Setup Steps</span>
                </div>

                <ol className="space-y-3 text-xs text-[var(--cf-text-muted)] leading-relaxed">
                  {activePackage.launchSteps.map((step, idx) => (
                    <li key={step} className="flex gap-2.5">
                      <span className="font-mono tabular-nums text-sky-600 dark:text-sky-400 shrink-0">
                        0{idx + 1}.
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>

                <div className="pt-3 border-t border-[var(--cf-border)] flex items-center justify-between text-xs">
                  <span className="text-[var(--cf-text-muted)]">Prefer testing in browser?</span>
                  <button
                    type="button"
                    onClick={onLaunchIde}
                    className="inline-flex items-center gap-1 font-semibold text-sky-600 dark:text-sky-400 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
                  >
                    <span>Open Web IDE</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Direct Quick-Links Row for All 4 Artifacts */}
            <div className="mt-6 pt-5 border-t border-[var(--cf-border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {packages.map((pkg) => (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => void triggerDownload(pkg.id)}
                  className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-md border text-left transition-colors ${
                    selectedTarget === pkg.id
                      ? 'border-sky-500/60 bg-[var(--cf-bg-elevated)]'
                      : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--cf-text-primary)] truncate">
                      {pkg.osLabel.split('(')[0].trim()}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[var(--cf-text-muted)] truncate">
                      {formatByteSize(pkg.sizeBytes)}
                    </div>
                  </div>
                  {pkg.id === 'source' ? (
                    <FileArchive className="w-4 h-4 text-sky-400 shrink-0" />
                  ) : (
                    <Download className="w-4 h-4 text-[var(--cf-text-muted)] shrink-0" />
                  )}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Verified Speed Benchmarks & 13 Supported Languages */}
        <section
          id="benchmarks"
          className="max-w-[1200px] mx-auto px-6 py-12 lg:py-16 border-t border-[var(--cf-border)]"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-6 space-y-4">
              <h2
                style={{ fontFamily: "'Outfit', 'Plus Jakarta Sans', sans-serif" }}
                className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--cf-text-primary)]"
              >
                Measured Engine Latency
              </h2>
              <p className="text-sm text-[var(--cf-text-muted)] leading-relaxed">
                Timed end-to-end against local g++ 12.2 and Python 3 subprocesses on container
                hardware using precompiled headers and binary caching.
              </p>

              <div className="overflow-x-auto rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--cf-border)] text-[var(--cf-text-muted)]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Workload</th>
                      <th className="py-3 px-4 font-semibold text-right">Compile</th>
                      <th className="py-3 px-4 font-semibold text-right">Total Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--cf-border)] font-mono tabular-nums">
                    <tr>
                      <td className="py-3 px-4 font-sans text-[var(--cf-text-primary)]">
                        C++20 Fresh Run (with PCH)
                      </td>
                      <td className="py-3 px-4 text-right text-[var(--cf-text-muted)]">601 ms</td>
                      <td className="py-3 px-4 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                        609 ms
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-sans text-[var(--cf-text-primary)]">
                        C++20 Repeat Run (Cached Binary)
                      </td>
                      <td className="py-3 px-4 text-right text-[var(--cf-text-muted)]">0 ms</td>
                      <td className="py-3 px-4 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                        10 ms
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-sans text-[var(--cf-text-primary)]">
                        C++ Step-by-Step Debug (1-Pass)
                      </td>
                      <td className="py-3 px-4 text-right text-[var(--cf-text-muted)]">645 ms</td>
                      <td className="py-3 px-4 text-right font-semibold text-sky-600 dark:text-sky-400">
                        657 ms
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-sans text-[var(--cf-text-primary)]">
                        Python 3 Script Run
                      </td>
                      <td className="py-3 px-4 text-right text-[var(--cf-text-muted)]">0 ms</td>
                      <td className="py-3 px-4 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                        21 ms
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-6 space-y-4">
              <h2
                style={{ fontFamily: "'Outfit', 'Plus Jakarta Sans', sans-serif" }}
                className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--cf-text-primary)]"
              >
                Supported Languages
              </h2>
              <p className="text-sm text-[var(--cf-text-muted)] leading-relaxed">
                C++ and Python are pre-enabled as built-in runtimes. Install any remaining systems
                or general language compiler directly inside Settings.
              </p>

              <div className="rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] p-5 grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div>
                  <h3 className="text-xs font-semibold text-[var(--cf-text-primary)] pb-2 border-b border-[var(--cf-border)]">
                    Systems Languages ({systemsLanguages.length})
                  </h3>
                  <ul className="mt-3 space-y-2 text-xs">
                    {systemsLanguages.map((lang) => (
                      <li
                        key={lang.id}
                        className="flex items-center justify-between text-[var(--cf-text-primary)]"
                      >
                        <span>
                          {lang.name}{' '}
                          <span className="font-mono text-[var(--cf-text-muted)]">
                            {lang.extension}
                          </span>
                        </span>
                        <span className="text-[11px] text-[var(--cf-text-muted)]">
                          {lang.builtin ? 'Built-in' : 'One-click install'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-[var(--cf-text-primary)] pb-2 border-b border-[var(--cf-border)]">
                    General Languages ({generalLanguages.length})
                  </h3>
                  <ul className="mt-3 space-y-2 text-xs">
                    {generalLanguages.map((lang) => (
                      <li
                        key={lang.id}
                        className="flex items-center justify-between text-[var(--cf-text-primary)]"
                      >
                        <span>
                          {lang.name}{' '}
                          <span className="font-mono text-[var(--cf-text-muted)]">
                            {lang.extension}
                          </span>
                        </span>
                        <span className="text-[11px] text-[var(--cf-text-muted)]">
                          {lang.builtin ? 'Built-in' : 'One-click install'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[var(--cf-border)] bg-[var(--cf-bg-panel)]">
        <div className="max-w-[1200px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div
              style={{ fontFamily: "'Outfit', 'Plus Jakarta Sans', sans-serif" }}
              className="text-sm font-bold text-[var(--cf-text-primary)]"
            >
              CodeForge
            </div>
            <p className="text-xs text-[var(--cf-text-muted)]">
              Offline multi-language IDE · Release 1.0.0 · Tauri 2 &amp; Local SQLite
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-[var(--cf-text-muted)]">
            <a href="#features" className="hover:text-[var(--cf-text-primary)] transition-colors">
              Capabilities
            </a>
            <a href="#downloads" className="hover:text-[var(--cf-text-primary)] transition-colors">
              Downloads
            </a>
            <button
              type="button"
              onClick={() => void triggerChecksumsDownload()}
              className="hover:text-[var(--cf-text-primary)] transition-colors"
            >
              SHA-256 Checksums
            </button>
            <button
              type="button"
              onClick={onLaunchIde}
              className="font-medium text-sky-600 dark:text-sky-400 hover:underline underline-offset-4"
            >
              Open Web IDE
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
