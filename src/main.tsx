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

  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
