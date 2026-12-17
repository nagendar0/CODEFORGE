import { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, Laptop, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  label?: string;
  variant?: 'primary' | 'header' | 'card';
  className?: string;
  autoOpenOnInstallParam?: boolean;
  targetOs?: 'win' | 'macos' | 'linux' | 'source';
}

function detectHostOs(): 'win' | 'macos' | 'linux' {
  if (typeof navigator === 'undefined') return 'linux';
  const ua = `${navigator.userAgent} ${navigator.platform}`.toLowerCase();
  if (ua.includes('win')) return 'win';
  if (ua.includes('mac') || ua.includes('darwin')) return 'macos';
  return 'linux';
}

export function PWAInstallButton({
  label = 'Install App',
  variant = 'primary',
  className = '',
  autoOpenOnInstallParam = false,
  targetOs,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const resolvedOs = useMemo(
    () => (targetOs && targetOs !== 'source' ? targetOs : detectHostOs()),
    [targetOs],
  );

  useEffect(() => {
    if (!autoOpenOnInstallParam || isInstalled || isInIframe || typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get('install') === '1') {
      setGuideOpen(true);
    }
  }, [autoOpenOnInstallParam, isInstalled, isInIframe]);

  useEffect(() => {
    if (isInstalled && guideOpen) {
      setGuideOpen(false);
    }
  }, [isInstalled, guideOpen]);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome !== 'unavailable') {
        return;
      }
    }

    // Ensure non-iframe manual installs (Safari Add to Dock, Edge/Chrome Apps menu,
    // Linux Create Shortcut) always bookmark /ide instead of the landing page.
    if (
      !isInIframe &&
      typeof window !== 'undefined' &&
      !window.location.pathname.startsWith('/ide')
    ) {
      window.history.pushState(null, '', '/ide?install=1');
      window.dispatchEvent(new PopStateEvent('popstate'));
      return;
    }

    setGuideOpen(true);
  };

  const buttonClasses =
    variant === 'header'
      ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0'
      : variant === 'card'
        ? 'inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0'
        : 'inline-flex items-center gap-2 px-5 py-3 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0';

  const standaloneUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/ide?install=1` : '/ide?install=1';

  const osTitle =
    resolvedOs === 'win'
      ? 'Windows Desktop App Install'
      : resolvedOs === 'macos'
        ? 'macOS Desktop App Install'
        : 'Linux Desktop App Install';

  return (
    <>
      <button type="button" onClick={() => void handleClick()} className={`${buttonClasses} ${className}`}>
        <Download className={variant === 'header' ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        <span>{label}</span>
      </button>

      {guideOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="CodeForge IDE App Icon"
                  className="w-12 h-12 rounded-xl border border-[var(--cf-border)] shrink-0"
                />
                <div>
                  <h3 className="text-base font-bold text-[var(--cf-text-primary)]">
                    Install CodeForge IDE
                  </h3>
                  <p className="text-xs text-[var(--cf-text-muted)]">
                    Opens directly into CodeForge IDE with a desktop &amp; launcher icon.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Close install dialog"
                className="p-1 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInstallable ? (
              <div className="space-y-3 text-xs text-[var(--cf-text-muted)] leading-relaxed">
                <p>
                  Click below to install CodeForge directly onto your{' '}
                  {resolvedOs === 'win' ? 'Windows' : resolvedOs === 'macos' ? 'macOS' : 'Linux'}{' '}
                  device. Once installed, launching the app opens straight into the IDE.
                </p>
                <button
                  type="button"
                  onClick={() => void install()}
                  className="inline-flex w-full items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Install CodeForge App Now</span>
                </button>
              </div>
            ) : isIOS ? (
              <div className="space-y-2 text-xs text-[var(--cf-text-muted)] leading-relaxed">
                <p className="text-[var(--cf-text-primary)] font-medium">
                  Install on iPhone / iPad:
                </p>
                <p>1. Tap the Share button in Safari&apos;s toolbar.</p>
                <p>2. Scroll down and tap Add to Home Screen.</p>
              </div>
            ) : isInIframe ? (
              <div className="space-y-3 text-xs text-[var(--cf-text-muted)] leading-relaxed">
                <p>
                  Browser app installation cannot be triggered inside an embedded preview frame.
                  Open CodeForge in its own browser window to install the desktop app icon directly:
                </p>
                <a
                  href={standaloneUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setGuideOpen(false)}
                  className="inline-flex w-full items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
                >
                  <span>Open App Window to Install</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            ) : (
              <div className="space-y-2.5 text-xs text-[var(--cf-text-muted)] leading-relaxed">
                <div className="flex items-center gap-2 text-[var(--cf-text-primary)] font-medium">
                  <Laptop className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>{osTitle}</span>
                </div>
                {resolvedOs === 'macos' ? (
                  <>
                    <p>
                      1. On macOS Safari: click <strong>File → Add to Dock</strong> in the top menu
                      bar to create the CodeForge app icon.
                    </p>
                    <p>
                      2. On Chrome / Edge: click the Install icon in the address bar (or{' '}
                      <strong>Menu → Save and share → Install CodeForge</strong>).
                    </p>
                  </>
                ) : resolvedOs === 'linux' ? (
                  <>
                    <p>
                      1. On Chrome, Chromium, Brave, or Edge: click the Install icon on the right
                      side of the address bar to add CodeForge to your desktop &amp; app launcher.
                    </p>
                    <p>
                      2. Or open Browser Menu → <strong>Apps / Save and share → Install CodeForge</strong>.
                    </p>
                  </>
                ) : (
                  <>
                    <p>
                      1. Click the Install CodeForge icon on the right side of the Chrome or Edge
                      address bar.
                    </p>
                    <p>
                      2. Or open Browser Menu → <strong>Apps → Install this site as an app</strong>{' '}
                      to add a Start Menu and Desktop icon.
                    </p>
                  </>
                )}
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="px-4 py-2 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] text-xs font-medium text-[var(--cf-text-primary)] transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
