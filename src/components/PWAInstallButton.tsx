import { useState } from 'react';
import { Download, ExternalLink, Laptop, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  label?: string;
  variant?: 'primary' | 'header' | 'card';
  className?: string;
}

export function PWAInstallButton({
  label = 'Install App',
  variant = 'primary',
  className = '',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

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
    setGuideOpen(true);
  };

  const buttonClasses =
    variant === 'header'
      ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0'
      : variant === 'card'
        ? 'inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0'
        : 'inline-flex items-center gap-2 px-5 py-3 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0';

  const standaloneUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?install=1` : '/?install=1';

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
                    Creates a desktop &amp; launcher icon — no script required.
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

            {isIOS ? (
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
                  <span>Direct Desktop App Install (Windows, macOS &amp; Linux)</span>
                </div>
                <p>
                  1. Click the Install CodeForge icon on the right side of your browser&apos;s
                  address bar (Chrome / Edge), or open Browser Menu → Apps → Install CodeForge.
                </p>
                <p>
                  2. On macOS Safari, click File → Add to Dock to create the CodeForge app icon.
                </p>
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
