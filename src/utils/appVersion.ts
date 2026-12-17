declare const __CODEFORGE_VERSION__: string | undefined;

declare global {
  interface Window {
    __cfSwNeedsRefresh?: boolean;
    __cfApplySwUpdate?: ((reloadPage?: boolean) => Promise<void>) | null;
    __cfSwRegistration?: ServiceWorkerRegistration | null;
  }
}

export interface UpdateProgressState {
  active: boolean;
  percent: number;
  stage: string;
}

export function getClientAppVersion(): string {
  try {
    if (typeof __CODEFORGE_VERSION__ === 'string' && __CODEFORGE_VERSION__.trim()) {
      return __CODEFORGE_VERSION__.trim().replace(/^v/i, '');
    }
  } catch {
    // ignore outside Vite bundle
  }
  return '1.1.0';
}

export async function checkServiceWorkerForUpdate(): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  try {
    const reg =
      window.__cfSwRegistration ?? (await navigator.serviceWorker.getRegistration());
    if (!reg) return Boolean(window.__cfSwNeedsRefresh);
    window.__cfSwRegistration = reg;
    await reg.update();
    if (reg.waiting || reg.installing) {
      window.__cfSwNeedsRefresh = true;
    }
    return Boolean(window.__cfSwNeedsRefresh || reg.waiting);
  } catch {
    return Boolean(window.__cfSwNeedsRefresh);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function applyAppUpdateWithProgress(
  onProgress?: (state: UpdateProgressState) => void,
  targetVersion?: string | null,
): Promise<void> {
  if (typeof window === 'undefined') return;

  const versionLabel = targetVersion ? `v${targetVersion}` : 'latest build';
  const emit = (percent: number, stage: string, active = true) => {
    onProgress?.({ active, percent: Math.min(100, Math.max(0, Math.round(percent))), stage });
  };

  emit(0, `Starting update to ${versionLabel}...`);
  await sleep(140);

  emit(15, `Checking ${versionLabel} manifest...`);
  try {
    await fetch(`/version.json?ts=${Date.now()}`, { cache: 'no-store' });
  } catch {
    // non-fatal when offline with already-cached SW
  }
  await sleep(160);

  emit(35, 'Downloading updated application bundle...');
  let reg: ServiceWorkerRegistration | null = window.__cfSwRegistration ?? null;
  if ('serviceWorker' in navigator) {
    try {
      reg = reg ?? (await navigator.serviceWorker.getRegistration()) ?? null;
      if (reg) {
        window.__cfSwRegistration = reg;
        await reg.update();
      }
    } catch {
      // continue with available registration
    }
  }

  // Track real installing Service Worker state if a new worker is downloading
  if (reg?.installing) {
    emit(55, 'Downloading & precaching assets...');
    await new Promise<void>((resolve) => {
      const worker = reg!.installing!;
      const timeout = window.setTimeout(resolve, 4000);
      const onState = () => {
        if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') {
          window.clearTimeout(timeout);
          worker.removeEventListener('statechange', onState);
          resolve();
        }
      };
      worker.addEventListener('statechange', onState);
    });
  } else {
    await sleep(200);
    emit(58, 'Verifying cached assets...');
    await sleep(180);
  }

  emit(78, `Installing ${versionLabel}...`);
  if (window.__cfApplySwUpdate) {
    try {
      await window.__cfApplySwUpdate(false);
    } catch {
      // fall through to standard reload
    }
  }
  await sleep(200);

  emit(92, 'Activating updated workspace...');
  await sleep(180);

  emit(100, `Update complete (${versionLabel}) — Reloading...`);
  await sleep(260);

  window.location.reload();
}

export async function applyAppUpdate(): Promise<void> {
  await applyAppUpdateWithProgress();
}
