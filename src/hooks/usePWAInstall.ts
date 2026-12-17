import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __cfDeferredInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

const INSTALLED_DISPLAY_MODES = [
  'standalone',
  'minimal-ui',
  'window-controls-overlay',
  'fullscreen',
] as const;

export function isRunningAsInstalledApp(): boolean {
  if (typeof window === 'undefined') return false;
  if ('__TAURI_INTERNALS__' in window) return true;
  const nav = window.navigator as unknown as { standalone?: boolean };
  if (nav.standalone === true) return true;

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('source') === 'pwa') return true;
  } catch {
    // ignore malformed search string
  }

  return INSTALLED_DISPLAY_MODES.some(
    (mode) => window.matchMedia?.(`(display-mode: ${mode})`)?.matches,
  );
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    typeof window !== 'undefined' ? (window.__cfDeferredInstallPrompt ?? null) : null,
  );
  const [isInstalled, setIsInstalled] = useState(() => isRunningAsInstalledApp());
  const [isIOS, setIsIOS] = useState(false);
  const [isInIframe, setIsInIframe] = useState(false);

  useEffect(() => {
    setIsInstalled(isRunningAsInstalledApp());
    setDeferredPrompt(window.__cfDeferredInstallPrompt ?? null);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    try {
      setIsInIframe(window.self !== window.top);
    } catch {
      setIsInIframe(true);
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__cfDeferredInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handlePromptReady = () => {
      if (window.__cfDeferredInstallPrompt) {
        setDeferredPrompt(window.__cfDeferredInstallPrompt);
      }
    };

    const handleAppInstalled = () => {
      window.__cfDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
    };

    const handleDisplayModeChange = () => {
      if (isRunningAsInstalledApp()) {
        setIsInstalled(true);
      }
    };

    const mediaQueries = INSTALLED_DISPLAY_MODES.map((mode) =>
      window.matchMedia?.(`(display-mode: ${mode})`),
    ).filter((mq): mq is MediaQueryList => Boolean(mq));

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('cf-install-prompt-ready', handlePromptReady);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('cf-app-installed', handleAppInstalled);
    for (const mq of mediaQueries) {
      mq.addEventListener?.('change', handleDisplayModeChange);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('cf-install-prompt-ready', handlePromptReady);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('cf-app-installed', handleAppInstalled);
      for (const mq of mediaQueries) {
        mq.removeEventListener?.('change', handleDisplayModeChange);
      }
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = deferredPrompt ?? window.__cfDeferredInstallPrompt ?? null;
    if (!promptEvent) return 'unavailable';
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      window.__cfDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
    }
    return outcome;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isInIframe,
    install,
  };
}
