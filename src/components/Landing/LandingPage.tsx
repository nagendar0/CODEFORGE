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
import { PWAInstallButton } from '../PWAInstallButton';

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
    filename: 'CodeForge_1.0.0_x64-setup.exe',
    mimeType: 'application/octet-stream',
    version: '1.0.0',
    formats: 'Standalone Desktop App (Creates Start Menu & Desktop Icon) · No Scripts',
    requirements: 'Windows 10 / 11 · Chrome or Edge (1-click install) · Native .exe via GitHub Release',
    sizeBytes: 2200000,
    sha256: '',
    installMode: 'app',
    launchSteps: [
      'Click "Install CodeForge App" to install the IDE directly onto Windows with a Start Menu and Desktop icon (no script required).',
      'Launch CodeForge anytime from your Desktop icon as a standalone window, or tag a release on GitHub to build the native .exe/.msi installer.',
    ],
  },
  {
    id: 'macos',
    osLabel: 'macOS 10.15+ (Apple Silicon & Intel)',
    filename: 'CodeForge_1.0.0_universal.dmg',
    mimeType: 'application/octet-stream',
    version: '1.0.0',
    formats: 'Standalone Desktop App (Creates Dock & Launchpad Icon) · No Scripts',
    requirements: 'macOS 10.15+ · Chrome, Edge, or Safari (Add to Dock) · Native .dmg via GitHub Release',
    sizeBytes: 2200000,
    sha256: '',
    installMode: 'app',
    launchSteps: [
      'Click "Install CodeForge App" (or Safari File -> Add to Dock) to install the CodeForge IDE with a Dock icon.',
      'Open CodeForge directly from Spotlight or your Dock, or tag a release on GitHub to build the signed .dmg bundle.',
    ],
  },
  {
    id: 'linux',
    osLabel: 'Linux (Ubuntu, Debian, Fedora x64)',
    filename: 'CodeForge_1.0.0_amd64.AppImage',
    mimeType: 'application/octet-stream',
    version: '1.0.0',
    formats: 'Standalone Desktop App (Creates App Launcher Icon) · No Scripts',
    requirements: 'x86_64 Linux · Chromium / Chrome / Edge · Native AppImage/.deb via GitHub Release',
    sizeBytes: 2200000,
    sha256: '',
    installMode: 'app',
    launchSteps: [
      'Click "Install CodeForge App" to add the CodeForge icon directly to your Desktop and Applications menu.',
      'Launch CodeForge as a standalone desktop window with local C++/Python execution, or trigger the GitHub Release workflow for .AppImage and .deb binaries.',
    ],
  },
  {
    id: 'source',
    osLabel: 'Portable Complete Archive',
    filename: 'CodeForge-1.0.0-source.tar.gz',
    mimeType: 'application/gzip',
    version: '1.0.0',
    formats: 'Complete IDE + Tauri 2 Source Bundle (.tar.gz)',
    requirements: 'Any OS · Node 20+ (or Rust + Tauri 2 to compile native .exe/.dmg/.deb)',
    sizeBytes: 2200000,
    sha256: '',
    installMode: 'archive',
    launchSteps: [
      'Extract CodeForge-1.0.0-source.tar.gz into any folder.',
      'Run npm install && npm start to launch locally or npm run tauri:build for native binaries.',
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
  const [downloadingSource, setDownloadingSource] = useState(false);
  const [downloadedSource, setDownloadedSource] = useState(false);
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

  const downloadSourceArchive = async () => {
    setSelectedTarget('source');
    setDownloadingSource(true);
    setDownloadError(null);
    const filename = 'CodeForge-1.0.0-source.tar.gz';

    try {
      for (const endpoint of ['/api/download/package/source', `/downloads/${filename}`]) {
        const res = await fetch(endpoint);
        const type = (res.headers.get('content-type') ?? '').toLowerCase();
        if (res.ok && !type.includes('text/html')) {
          const blob = await res.blob();
          saveBlob(blob, filename);
          setDownloadedSource(true);
          return;
        }
      }
      throw new Error('Portable archive is unavailable right now.');
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Unable to download archive.');
    } finally {
      setDownloadingSource(false);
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
    const sourcePkg = packages.find((p) => p.id === 'source');
    if (sourcePkg?.sha256) {
      saveBlob(
        new Blob([`${sourcePkg.sha256}  ${sourcePkg.filename}\n`], {
          type: 'text/plain; charset=utf-8',
        }),
        filename,
      );
    }
  };

  const handleCopySha = async () => {
    if (!activePackage?.sha256) return;
    try {
      await navigator.clipboard.writeText(activePackage.sha256);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const getOsShortName = (id: DownloadTargetId) =>
    id === 'win' ? 'Windows' : id === 'macos' ? 'macOS' : id === 'linux' ? 'Linux' : 'Desktop';

  const primaryOsShortName = getOsShortName(detectedPackage.id);
  const selectedOsShortName = getOsShortName(activePackage.id);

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
              Install App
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
            <PWAInstallButton variant="header" label="Install App" className="px-4 py-2 text-xs font-semibold rounded-md" />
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
                  Release 1.0.0 · Standalone App Icon · Windows, macOS &amp; Linux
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
                  eight additional compilers. Install directly as a desktop app with its own
                  icon — no setup scripts required.
                </p>
              </div>

              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <PWAInstallButton
                    variant="primary"
                    label={`Install App for ${primaryOsShortName}`}
                    targetOs={detectedPackage.id}
                  />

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
                    Platform details &amp; portable archive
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
                  04. One-Click Runtime Installer &amp; App Icon
                </h3>
                <p className="text-sm text-[var(--cf-text-muted)] leading-relaxed">
                  C++ and Python work out of the box. Install missing languages like Rust, Go,
                  Zig, Java, or C# directly from Settings, and launch CodeForge straight from its
                  standalone desktop icon.
                </p>
                <p className="text-xs font-mono tabular-nums text-sky-600 dark:text-sky-400">
                  Windows Start Menu · macOS Dock · Linux App Launcher
                </p>
              </div>
            </article>
          </div>
        </section>

        {/* Platform Install & Downloads Section */}
        <section
          id="downloads"
          className="max-w-[1200px] mx-auto px-6 py-12 lg:py-16 border-t border-[var(--cf-border)]"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
            <div className="flex items-start gap-4 max-w-xl">
              <img
                src="/pwa-192x192.png"
                alt="CodeForge Desktop Icon"
                className="w-12 h-12 rounded-xl border border-[var(--cf-border)] shrink-0 mt-0.5"
              />
              <div>
                <h2
                  style={{
                    fontFamily: "'Outfit', 'Plus Jakarta Sans', sans-serif",
                    textWrap: 'balance',
                  }}
                  className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--cf-text-primary)]"
                >
                  Install CodeForge Desktop App
                </h2>
                <p className="text-sm text-[var(--cf-text-muted)] mt-1.5">
                  Install the standalone IDE directly with its own desktop icon — zero scripts — or
                  download the portable archive.
                </p>
              </div>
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
                  { id: 'source', label: 'Portable (.tar.gz)' },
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

          {/* Primary Active Install Card */}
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
                    {activePackage.formats}
                  </p>
                </div>

                <div className="space-y-2 text-xs text-[var(--cf-text-muted)]">
                  <div>
                    <span className="font-semibold text-[var(--cf-text-primary)]">
                      Requirements:{' '}
                    </span>
                    <span>{activePackage.requirements}</span>
                  </div>
                  {activePackage.id === 'source' && (
                    <>
                      <div>
                        <span className="font-semibold text-[var(--cf-text-primary)]">
                          Package:{' '}
                        </span>
                        <span className="font-mono">
                          {activePackage.filename} ({formatByteSize(activePackage.sizeBytes)})
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="font-semibold text-[var(--cf-text-primary)] flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>SHA-256:</span>
                        </span>
                        <code className="font-mono text-[11px] break-all text-[var(--cf-text-muted)]">
                          {manifestReady && activePackage.sha256
                            ? activePackage.sha256
                            : 'Verifying checksum...'}
                        </code>
                        {manifestReady && activePackage.sha256 && (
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
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {activePackage.id === 'source' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void downloadSourceArchive()}
                        disabled={downloadingSource}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                      >
                        <Download className="w-4 h-4" />
                        <span>
                          {downloadingSource
                            ? 'Downloading Archive...'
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
                    </>
                  ) : (
                    <>
                      <PWAInstallButton
                        variant="card"
                        label={`Install CodeForge for ${selectedOsShortName}`}
                        targetOs={activePackage.id}
                      />

                      <button
                        type="button"
                        onClick={() => void downloadSourceArchive()}
                        disabled={downloadingSource}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] text-xs font-medium text-[var(--cf-text-primary)] transition-colors whitespace-nowrap shrink-0"
                      >
                        <FileArchive className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                        <span>
                          {downloadingSource ? 'Downloading...' : 'Portable Bundle (.tar.gz)'}
                        </span>
                      </button>
                    </>
                  )}
                </div>

                {downloadedSource && activePackage.id === 'source' && (
                  <p
                    role="status"
                    className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5"
                  >
                    <Check className="w-4 h-4 shrink-0" />
                    <span>Downloaded {activePackage.filename}.</span>
                  </p>
                )}

                {downloadError && (
                  <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {downloadError}
                  </p>
                )}
              </div>

              {/* Setup Steps Panel */}
              <div className="lg:col-span-5 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] p-5 space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--cf-text-primary)]">
                  <Terminal className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Direct App Installation</span>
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
                  <span className="text-[var(--cf-text-muted)]">Prefer opening immediately?</span>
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
              Install App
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
