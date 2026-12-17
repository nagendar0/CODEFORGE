import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

interface EarlyBeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

if (typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)) {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    window.__cfDeferredInstallPrompt = event as EarlyBeforeInstallPromptEvent;
    window.dispatchEvent(new CustomEvent('cf-install-prompt-ready'));
  });

  window.addEventListener('appinstalled', () => {
    window.__cfDeferredInstallPrompt = null;
    window.dispatchEvent(new CustomEvent('cf-app-installed'));
  });

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      window.__cfSwNeedsRefresh = true;
      window.__cfApplySwUpdate = updateSW;
      window.dispatchEvent(new CustomEvent('cf-sw-update-available'));
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      window.__cfSwRegistration = registration;
      window.__cfApplySwUpdate = updateSW;
      if (registration.waiting) {
        window.__cfSwNeedsRefresh = true;
        window.dispatchEvent(new CustomEvent('cf-sw-update-available'));
      }
      if (navigator.onLine) {
        void registration.update().catch(() => {
          // ignore initial offline check failure
        });
      }
      window.setInterval(() => {
        if (!navigator.onLine) return;
        void registration.update().catch(() => {
          // ignore periodic offline check failure
        });
      }, 5 * 60 * 1000);
    },
  });
  window.__cfApplySwUpdate = updateSW;
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
