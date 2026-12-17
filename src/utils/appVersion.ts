declare const __CODEFORGE_VERSION__: string | undefined;

declare global {
  interface Window {
    __cfSwNeedsRefresh?: boolean;
    __cfApplySwUpdate?: ((reloadPage?: boolean) => Promise<void>) | null;
    __cfSwRegistration?: ServiceWorkerRegistration | null;
  }
}

export function getClientAppVersion(): string {
  try {
    if (typeof __CODEFORGE_VERSION__ === 'string' && __CODEFORGE_VERSION__.trim()) {
      return __CODEFORGE_VERSION__.trim().replace(/^v/i, '');
    }
  } catch {
    // ignore outside Vite bundle
  }
  return '1.0.0';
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

export async function applyAppUpdate(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (window.__cfApplySwUpdate) {
    try {
      await window.__cfApplySwUpdate(true);
      return;
    } catch {
      // fall through to reload
    }
  }
  window.location.reload();
}
