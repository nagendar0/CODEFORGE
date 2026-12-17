import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Code2,
  Download,
  FolderCode,
  Settings,
  Terminal,
  X,
} from 'lucide-react';
import { CodeEditorPane } from './components/Editor/CodeEditorPane';
import { FontSelector } from './components/FontSelector/FontSelector';
import { InputPanel } from './components/InputPanel/InputPanel';
import { LandingPage } from './components/Landing/LandingPage';
import { LanguageSelector } from './components/LanguageSelector/LanguageSelector';
import { OutputPanel } from './components/OutputPanel/OutputPanel';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SettingsModal } from './components/Settings/SettingsModal';
import { SnippetDrawer } from './components/SnippetManager/SnippetDrawer';
import { TimerBar } from './components/Timer/TimerBar';
import { BottomToolbar } from './components/Toolbar/BottomToolbar';
import { LANGUAGE_MAP, LANGUAGES } from './data/languages';
import { isRunningAsInstalledApp, usePWAInstall } from './hooks/usePWAInstall';
import { ideBridge, isBackendUnavailableError } from './services/bridge';
import {
  applyAppUpdateWithProgress,
  getClientAppVersion,
  type UpdateProgressState,
} from './utils/appVersion';
import {
  isBrowserBuiltinLanguage,
  markBrowserRuntimeDownloaded,
  prewarmBrowserRuntimes,
} from './utils/browserRuntime';
import {
  resolveDirectRuntimeDownload,
  triggerBrowserDirectDownload,
} from './utils/runtimeDirectDownloads';
import { isRuntimeActive } from './utils/runtimeStatus';
import type {
  AppSettings,
  AppUpdateCheckResult,
  EditorTab,
  ExecutionResult,
  RuntimeInstallResult,
  RuntimeProgressState,
  RuntimeStatus,
  Snippet,
  SnippetBackupPayload,
  SnippetFolder,
  SystemStorageInfo,
} from './types/ide';

const FALLBACK_SETTINGS: AppSettings = {
  theme: 'dark',
  fontSize: 14,
  fontFamily: 'default',
  fontLigatures: false,
  tabSize: 4,
  wordWrap: false,
  autosave: false,
  defaultLanguage: 'cpp',
  defaultTimeoutMs: 10000,
  customPaths: {},
  snippetStoragePath: '',
};

const DRAFT_STORAGE_KEY = 'codeforge_local_draft_v1';
const TABS_STORAGE_KEY = 'codeforge_workspace_tabs_v2';
const SETTINGS_STORAGE_KEY = 'codeforge_app_settings_v1';

function loadCachedSettings(): AppSettings {
  if (typeof window === 'undefined') return FALLBACK_SETTINGS;
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return FALLBACK_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...FALLBACK_SETTINGS,
      ...parsed,
      customPaths: {
        ...FALLBACK_SETTINGS.customPaths,
        ...(parsed.customPaths && typeof parsed.customPaths === 'object' ? parsed.customPaths : {}),
      },
    };
  } catch {
    return FALLBACK_SETTINGS;
  }
}

function persistCachedSettings(next: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function createTab(index: number, languageId: string, overrides?: Partial<EditorTab>): EditorTab {
  const lang = LANGUAGE_MAP[languageId] ?? LANGUAGE_MAP.cpp;
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    index,
    languageId: lang.id,
    code: lang.starterCode,
    stdin: lang.sampleInput,
    savedCodeSnapshot: lang.starterCode,
    activeSnippetId: null,
    result: null,
    ...overrides,
  };
}

export default function App() {
  const isDesktopApp = ideBridge.isDesktop();
  const { isInstalled: isPwaInstalled } = usePWAInstall();
  const isInstalledApp = isDesktopApp || isPwaInstalled || isRunningAsInstalledApp();
  const [viewMode, setViewMode] = useState<'landing' | 'ide'>(() => {
    if (isDesktopApp || isRunningAsInstalledApp()) return 'ide';
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/ide')) {
      return 'ide';
    }
    return 'landing';
  });
  const [settings, setSettings] = useState<AppSettings>(() => loadCachedSettings());
  const [tabs, setTabs] = useState<EditorTab[]>(() => [
    createTab(1, 'cpp', { id: 'tab-initial-1' }),
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('tab-initial-1');

  const [runtimes, setRuntimes] = useState<Record<string, RuntimeStatus>>({});
  const [backendStatus, setBackendStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [backendMode, setBackendMode] = useState<'checking' | 'native' | 'browser-builtin'>('checking');
  const [backendError, setBackendError] = useState<string | null>(null);
  const [recentLanguageIds, setRecentLanguageIds] = useState<string[]>([]);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [folders, setFolders] = useState<SnippetFolder[]>([]);
  const [systemInfo, setSystemInfo] = useState<SystemStorageInfo | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [isDebugging, setIsDebugging] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [debugStepByTab, setDebugStepByTab] = useState<Record<string, number>>({});
  const [isDebugPlaying, setIsDebugPlaying] = useState(false);
  const [debugSpeedMs, setDebugSpeedMs] = useState(450);
  const [installingLanguageId, setInstallingLanguageId] = useState<string | null>(null);
  const [uninstallingLanguageId, setUninstallingLanguageId] = useState<string | null>(null);
  const [runtimeProgress, setRuntimeProgress] = useState<RuntimeProgressState | null>(null);
  const [installResults, setInstallResults] = useState<Record<string, RuntimeInstallResult>>({});
  const [updateInfo, setUpdateInfo] = useState<AppUpdateCheckResult | null>(null);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressState | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });

  // Layout & Panels
  const [isFullscreenEditor, setIsFullscreenEditor] = useState(false);
  const [mobilePane, setMobilePane] = useState<'editor' | 'io'>('editor');
  const [leftWidthPct, setLeftWidthPct] = useState(60);
  const [inputHeightPct, setInputHeightPct] = useState(44);
  const [inputCollapsed, setInputCollapsed] = useState(false);
  const [outputCollapsed, setOutputCollapsed] = useState(false);

  // Drawers / Modals
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean;
    tab: 'settings' | 'runtimes' | 'updates';
  }>({ open: false, tab: 'settings' });

  const workspaceRef = useRef<HTMLDivElement>(null);
  const rightPaneRef = useRef<HTMLDivElement>(null);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );

  const languageId = activeTab.languageId;
  const code = activeTab.code;
  const stdin = activeTab.stdin;
  const activeSnippetId = activeTab.activeSnippetId;
  const result = activeTab.result;

  const activeLanguage = useMemo(
    () => LANGUAGE_MAP[languageId] ?? LANGUAGES[0],
    [languageId],
  );

  const activeSnippet = useMemo(
    () => snippets.find((s) => s.id === activeSnippetId) ?? null,
    [snippets, activeSnippetId],
  );

  const snippetTitlesById = useMemo(
    () => Object.fromEntries(snippets.map((s) => [s.id, s.title])),
    [snippets],
  );

  const hasUnsavedChanges = code !== activeTab.savedCodeSnapshot;

  // Apply theme classes to root <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'theme-midnight', 'theme-high-contrast');
    if (settings.theme === 'light') {
      return;
    }
    root.classList.add('dark');
    if (settings.theme === 'midnight') {
      root.classList.add('theme-midnight');
    } else if (settings.theme === 'high-contrast') {
      root.classList.add('theme-high-contrast');
    }
  }, [settings.theme]);

  useEffect(() => {
    if (!isInstalledApp) return;
    setViewMode('ide');
    if (
      typeof window !== 'undefined' &&
      (!window.location.pathname.startsWith('/ide') || window.location.search.includes('install=1'))
    ) {
      window.history.replaceState(null, '', '/ide');
    }
  }, [isInstalledApp]);

  useEffect(() => {
    if (isInstalledApp) return;
    const onPopState = () => {
      setViewMode(window.location.pathname.startsWith('/ide') ? 'ide' : 'landing');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isInstalledApp]);

  const loadBackendData = useCallback(async (forceRefreshRuntimes = false) => {
    // Probe backend/runtime mode FIRST so subsequent calls in browser-builtin/offline mode
    // hit localStorage in <1ms without firing doomed /api/* requests.
    try {
      const detectedRuntimes = await ideBridge.detectRuntimes(forceRefreshRuntimes);
      const rtMap: Record<string, RuntimeStatus> = {};
      for (const rt of detectedRuntimes) rtMap[rt.languageId] = rt;
      setRuntimes(rtMap);
      setBackendStatus('online');
      setBackendMode(ideBridge.getBackendMode());
      setBackendError(null);
    } catch (reason) {
      setBackendStatus('offline');
      setBackendMode('browser-builtin');
      setBackendError(
        reason instanceof Error
          ? reason.message
          : 'Unable to reach the local compiler backend.',
      );
    }

    const results = await Promise.allSettled([
      ideBridge.getSettings(),
      ideBridge.listSnippets(),
      ideBridge.listFolders(),
      ideBridge.getRecentLanguages(),
      ideBridge.getSystemInfo(),
    ]);

    const [settingsRes, snippetsRes, foldersRes, recentsRes, sysInfoRes] = results;

    let loadedSettings = loadCachedSettings();
    if (settingsRes.status === 'fulfilled') {
      loadedSettings = settingsRes.value;
      setSettings(loadedSettings);
      persistCachedSettings(loadedSettings);
    }

    if (snippetsRes.status === 'fulfilled') {
      setSnippets(snippetsRes.value);
    }
    if (foldersRes.status === 'fulfilled') {
      setFolders(foldersRes.value);
    }
    if (recentsRes.status === 'fulfilled') {
      setRecentLanguageIds(recentsRes.value.length > 0 ? recentsRes.value : ['cpp', 'python']);
    } else {
      setRecentLanguageIds((prev) => (prev.length > 0 ? prev : ['cpp', 'python']));
    }
    if (sysInfoRes.status === 'fulfilled') {
      setSystemInfo(sysInfoRes.value);
    }

    return loadedSettings;
  }, []);

  const openIdeView = useCallback(() => {
    setViewMode('ide');
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/ide')) {
      window.history.pushState(null, '', '/ide');
    }
    if (Object.keys(runtimes).length === 0 || backendStatus === 'offline') {
      void loadBackendData(backendStatus === 'offline');
    }
  }, [backendStatus, runtimes, loadBackendData]);

  const openLandingView = useCallback(() => {
    if (isInstalledApp) return;
    setViewMode('landing');
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.pushState(null, '', '/');
    }
  }, [isInstalledApp]);

  const openRuntimesModal = useCallback(() => {
    setSettingsModal({ open: true, tab: 'runtimes' });
    if (Object.keys(runtimes).length === 0 || backendStatus === 'offline') {
      void loadBackendData(true);
    }
  }, [runtimes, backendStatus, loadBackendData]);

  // Initial offline bootstrap from local SQLite / runtime detector + saved tabs
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      let restoredFromStorage = false;
      const rawTabs = localStorage.getItem(TABS_STORAGE_KEY);
      if (rawTabs) {
        try {
          const parsed = JSON.parse(rawTabs) as {
            tabs?: Partial<EditorTab>[];
            activeTabId?: string;
          };
          const validTabs = (parsed.tabs ?? [])
            .filter((t): t is Partial<EditorTab> & { id: string; languageId: string } =>
              Boolean(t && t.id && t.languageId && LANGUAGE_MAP[t.languageId]),
            )
            .map((t, i) =>
              createTab(typeof t.index === 'number' ? t.index : i + 1, t.languageId, {
                id: t.id,
                code: typeof t.code === 'string' ? t.code : LANGUAGE_MAP[t.languageId].starterCode,
                stdin: typeof t.stdin === 'string' ? t.stdin : LANGUAGE_MAP[t.languageId].sampleInput,
                savedCodeSnapshot:
                  typeof t.savedCodeSnapshot === 'string'
                    ? t.savedCodeSnapshot
                    : LANGUAGE_MAP[t.languageId].starterCode,
                activeSnippetId: t.activeSnippetId ?? null,
                result: null,
              }),
            );
          if (validTabs.length > 0) {
            setTabs(validTabs);
            setActiveTabId(
              validTabs.some((t) => t.id === parsed.activeTabId)
                ? parsed.activeTabId!
                : validTabs[0].id,
            );
            restoredFromStorage = true;
          }
        } catch {
          // ignore corrupted tab storage
        }
      }

      if (!restoredFromStorage) {
        const rawDraft = localStorage.getItem(DRAFT_STORAGE_KEY);
        if (rawDraft) {
          try {
            const parsed = JSON.parse(rawDraft) as {
              languageId?: string;
              code?: string;
              stdin?: string;
            };
            if (parsed.languageId && LANGUAGE_MAP[parsed.languageId]) {
              const migrated = createTab(1, parsed.languageId, {
                id: 'tab-initial-1',
                code: parsed.code ?? LANGUAGE_MAP[parsed.languageId].starterCode,
                stdin: parsed.stdin ?? LANGUAGE_MAP[parsed.languageId].sampleInput,
                savedCodeSnapshot: LANGUAGE_MAP[parsed.languageId].starterCode,
              });
              setTabs([migrated]);
              setActiveTabId(migrated.id);
              restoredFromStorage = true;
            }
          } catch {
            // ignore corrupted draft
          }
        }
      }

      const loadedSettings = await loadBackendData(false);
      if (cancelled) return;

      lastUpdateCheckAtRef.current = Date.now();
      void ideBridge
        .checkForUpdates(loadedSettings.updateFeedUrl?.trim() || undefined)
        .then((u) => {
          if (!cancelled) setUpdateInfo(u);
        })
        .catch(() => {
          // non-fatal update check
        });

      if (!restoredFromStorage) {
        const defLang = LANGUAGE_MAP[loadedSettings.defaultLanguage] ?? LANGUAGE_MAP.cpp;
        const fresh = createTab(1, defLang.id, { id: 'tab-initial-1' });
        setTabs([fresh]);
        setActiveTabId(fresh.id);
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [loadBackendData]);

  const lastUpdateCheckAtRef = useRef(0);

  const updateFeedUrlRef = useRef(settings.updateFeedUrl);
  useEffect(() => {
    updateFeedUrlRef.current = settings.updateFeedUrl;
  }, [settings.updateFeedUrl]);

  // Listen for background Service Worker updates, periodic checks, and focus/online re-checks
  useEffect(() => {
    const runThrottledCheck = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const now = Date.now();
      if (now - lastUpdateCheckAtRef.current < 60_000) return;
      lastUpdateCheckAtRef.current = now;
      const feed = updateFeedUrlRef.current?.trim() || undefined;
      void ideBridge
        .checkForUpdates(feed)
        .then((info) => {
          setUpdateInfo((prev) => {
            if (
              info.status === 'update_available' &&
              info.latestVersion &&
              prev?.latestVersion !== info.latestVersion
            ) {
              setDismissedUpdateVersion(null);
            }
            return info;
          });
        })
        .catch(() => {
          // non-fatal background check
        });
    };

    const handleSwUpdate = () => {
      lastUpdateCheckAtRef.current = 0;
      const feed = updateFeedUrlRef.current?.trim() || undefined;
      void ideBridge
        .checkForUpdates(feed)
        .then((info) => {
          setUpdateInfo(info);
          setDismissedUpdateVersion(null);
        })
        .catch(() => {
          const v = getClientAppVersion();
          setUpdateInfo({
            status: 'update_available',
            currentVersion: v,
            latestVersion: v,
            message: 'A new build is ready to apply. Reload to update.',
            releaseNotes: 'A newer version of CodeForge has been downloaded.',
            downloadUrl: null,
            publishedAt: new Date().toISOString(),
            source: 'service-worker',
            checkedAt: new Date().toISOString(),
          });
          setDismissedUpdateVersion(null);
        });
    };

    const intervalId = window.setInterval(runThrottledCheck, 5 * 60 * 1000);
    window.addEventListener('cf-sw-update-available', handleSwUpdate);
    window.addEventListener('focus', runThrottledCheck);
    window.addEventListener('online', runThrottledCheck);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('cf-sw-update-available', handleSwUpdate);
      window.removeEventListener('focus', runThrottledCheck);
      window.removeEventListener('online', runThrottledCheck);
    };
  }, []);

  // Prewarm built-in C/C++/Python offline engines during idle time so first run is instant
  useEffect(() => {
    if (viewMode !== 'ide') return;
    let cancelled = false;
    const warm = () => {
      if (!cancelled) {
        prewarmBrowserRuntimes({ includePython: true });
      }
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warm, { timeout: 600 });
      return () => {
        cancelled = true;
        w.cancelIdleCallback?.(id);
      };
    }
    const timer = window.setTimeout(warm, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [viewMode]);

  // Automatically re-check backend on cold-start, return online, or focus when offline
  useEffect(() => {
    if (backendStatus !== 'offline') return;
    const retry = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void loadBackendData(true);
    };
    const coldRetry1 = window.setTimeout(retry, 2500);
    const coldRetry2 = window.setTimeout(retry, 7000);
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
    return () => {
      window.clearTimeout(coldRetry1);
      window.clearTimeout(coldRetry2);
      window.removeEventListener('online', retry);
      window.removeEventListener('focus', retry);
    };
  }, [backendStatus, loadBackendData]);

  // Debounced workspace tab persistence so rapid typing never stalls the UI thread
  const latestTabsPayloadRef = useRef<{ tabs: EditorTab[]; activeTabId: string }>({
    tabs,
    activeTabId,
  });
  latestTabsPayloadRef.current = { tabs, activeTabId };

  const flushTabsToStorage = useCallback(() => {
    try {
      const current = latestTabsPayloadRef.current;
      const serializableTabs = current.tabs.map(
        ({ result: _ignoredResult, debugTrace: _ignoredDebug, ...rest }) => rest,
      );
      localStorage.setItem(
        TABS_STORAGE_KEY,
        JSON.stringify({ tabs: serializableTabs, activeTabId: current.activeTabId }),
      );
    } catch {
      // ignore storage quota
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(flushTabsToStorage, 250);
    return () => window.clearTimeout(timer);
  }, [tabs, activeTabId, flushTabsToStorage]);

  useEffect(() => {
    const onBeforeUnload = () => flushTabsToStorage();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      flushTabsToStorage();
    };
  }, [flushTabsToStorage]);

  const updateTabById = useCallback(
    (tabId: string, updater: (prev: EditorTab) => EditorTab) => {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? updater(t) : t)));
    },
    [],
  );

  useEffect(() => {
    if (!settings.autosave || !activeSnippetId || !hasUnsavedChanges) return;
    const targetTabId = activeTab.id;
    const timer = setTimeout(async () => {
      const target = snippets.find((s) => s.id === activeSnippetId);
      if (!target) return;
      const updated = await ideBridge.updateSnippet(activeSnippetId, {
        title: target.title,
        languageId,
        code,
        stdin,
        description: target.description,
        tags: target.tags,
        folderId: target.folderId,
      });
      setSnippets((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      updateTabById(targetTabId, (t) => ({ ...t, savedCodeSnapshot: code }));
    }, 1200);
    return () => clearTimeout(timer);
  }, [
    settings.autosave,
    activeTab.id,
    activeSnippetId,
    hasUnsavedChanges,
    code,
    stdin,
    languageId,
    snippets,
    updateTabById,
  ]);

  const handleAddTab = useCallback(() => {
    const nextIndex = tabs.reduce((max, t) => Math.max(max, t.index), 0) + 1;
    const defaultLangId = LANGUAGE_MAP[settings.defaultLanguage] ? settings.defaultLanguage : 'cpp';
    const nextTab = createTab(nextIndex, defaultLangId);
    setTabs((prev) => [...prev, nextTab]);
    setActiveTabId(nextTab.id);
  }, [tabs, settings.defaultLanguage]);

  const handleCloseTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.id === tabId);
        const filtered = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId && filtered.length > 0) {
          const fallback = filtered[Math.min(idx, filtered.length - 1)];
          setActiveTabId(fallback.id);
        }
        return filtered;
      });
    },
    [activeTabId],
  );

  const handleSelectLanguage = useCallback(
    async (nextId: string) => {
      const lang = LANGUAGE_MAP[nextId];
      if (!lang) return;
      if (lang.id === 'python') {
        prewarmBrowserRuntimes({ includePython: true });
      }
      const targetTabId = activeTab.id;
      updateTabById(targetTabId, (t) => ({
        ...t,
        languageId: lang.id,
        activeSnippetId: null,
        code: lang.starterCode,
        stdin: lang.sampleInput,
        savedCodeSnapshot: lang.starterCode,
        result: null,
      }));
      try {
        const recents = await ideBridge.recordRecentLanguage(lang.id);
        setRecentLanguageIds(recents);
      } catch {
        // non-fatal
      }
    },
    [activeTab.id, updateTabById],
  );

  const activeDebugTrace = activeTab.debugTrace ?? null;
  const activeDebugStepIndex = debugStepByTab[activeTab.id] ?? 0;

  // Auto-play timer for step-by-step debugger
  useEffect(() => {
    if (!isDebugPlaying || !activeDebugTrace || activeDebugTrace.steps.length === 0) {
      return;
    }
    const maxIdx = activeDebugTrace.steps.length - 1;
    if (activeDebugStepIndex >= maxIdx) {
      setIsDebugPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebugStepByTab((prev) => ({
        ...prev,
        [activeTab.id]: Math.min((prev[activeTab.id] ?? 0) + 1, maxIdx),
      }));
    }, debugSpeedMs);
    return () => window.clearTimeout(timer);
  }, [isDebugPlaying, activeDebugTrace, activeDebugStepIndex, debugSpeedMs, activeTab.id]);

  const handleDebug = useCallback(async () => {
    if (isRunning || isDebugging) return;
    const targetTabId = activeTab.id;
    const jobId = `dbg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setIsDebugging(true);
    setIsDebugPlaying(false);
    setOutputCollapsed(false);

    try {
      const trace = await ideBridge.debugProgram({
        jobId,
        languageId: activeLanguage.id,
        code,
        stdin,
        timeoutMs: settings.defaultTimeoutMs,
        customCompilerPath: settings.customPaths[activeLanguage.id],
      });
      updateTabById(targetTabId, (t) => ({ ...t, debugTrace: trace }));
      setDebugStepByTab((prev) => ({ ...prev, [targetTabId]: 0 }));
      setBackendMode(ideBridge.getBackendMode());
      setBackendStatus('online');
      setBackendError(null);
      void Promise.all([
        ideBridge.getRecentLanguages(),
        ideBridge.getSystemInfo(),
      ])
        .then(([recents, info]) => {
          setRecentLanguageIds(recents.length > 0 ? recents : ['cpp', 'python']);
          setSystemInfo(info);
        })
        .catch(() => {
          // non-fatal background refresh
        });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Debug failed.';
      const backendDown = isBackendUnavailableError(err);
      if (backendDown) {
        setBackendMode(ideBridge.getBackendMode());
        setBackendStatus('offline');
        setBackendError(msg);
      }
      updateTabById(targetTabId, (t) => ({
        ...t,
        debugTrace: {
          jobId,
          languageId: activeLanguage.id,
          status: 'runtime_error',
          steps: [],
          totalSteps: 0,
          truncatedTrace: false,
          stdout: '',
          stderr: backendDown ? '' : msg,
          compileOutput: '',
          exitCode: null,
          durationMs: 0,
          runtimeUsed: null,
          errorMessage: msg,
        },
      }));
      setDebugStepByTab((prev) => ({ ...prev, [targetTabId]: 0 }));
    } finally {
      setIsDebugging(false);
    }
  }, [
    isRunning,
    isDebugging,
    activeTab.id,
    activeLanguage.id,
    code,
    stdin,
    settings.defaultTimeoutMs,
    settings.customPaths,
    updateTabById,
  ]);

  const handleExitDebug = useCallback(() => {
    setIsDebugPlaying(false);
    updateTabById(activeTab.id, (t) => ({ ...t, debugTrace: null }));
  }, [activeTab.id, updateTabById]);

  const handleRun = useCallback(async () => {
    if (isRunning || isDebugging) return;
    const targetTabId = activeTab.id;
    const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setIsRunning(true);
    setIsDebugPlaying(false);
    setActiveJobId(jobId);
    setOutputCollapsed(false);
    updateTabById(targetTabId, (t) => ({ ...t, debugTrace: null }));

    try {
      const execResult = await ideBridge.executeProgram({
        jobId,
        languageId: activeLanguage.id,
        code,
        stdin,
        timeoutMs: settings.defaultTimeoutMs,
        customCompilerPath: settings.customPaths[activeLanguage.id],
      });
      updateTabById(targetTabId, (t) => ({ ...t, result: execResult }));
      const activeMode = ideBridge.getBackendMode();
      setBackendMode(activeMode);
      setBackendStatus('online');
      setBackendError(null);
      void Promise.all([
        ideBridge.getRecentLanguages(),
        ideBridge.getSystemInfo(),
        ...(activeMode === 'native' &&
        (!isRuntimeActive(runtimes[activeLanguage.id]) || execResult.phase === 'validation')
          ? [ideBridge.detectRuntimes(true)]
          : []),
      ])
        .then(([recents, info, refreshedRuntimes]) => {
          setRecentLanguageIds(recents.length > 0 ? recents : ['cpp', 'python']);
          setSystemInfo(info);
          if (Array.isArray(refreshedRuntimes)) {
            const rtMap: Record<string, RuntimeStatus> = {};
            for (const rt of refreshedRuntimes) rtMap[rt.languageId] = rt;
            setRuntimes(rtMap);
          }
        })
        .catch(() => {
          // non-fatal background refresh
        });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Execution failed.';
      const backendDown = isBackendUnavailableError(err);
      if (backendDown) {
        setBackendMode(ideBridge.getBackendMode());
        setBackendStatus('offline');
        setBackendError(msg);
      }
      updateTabById(targetTabId, (t) => ({
        ...t,
        result: {
          jobId,
          languageId: activeLanguage.id,
          status: 'runtime_error',
          phase: backendDown ? 'validation' : 'run',
          stdout: '',
          stderr: backendDown ? '' : msg,
          compileOutput: '',
          exitCode: null,
          durationMs: 0,
          compileDurationMs: 0,
          truncated: false,
          runtimeUsed: null,
          errorMessage: msg,
        },
      }));
    } finally {
      setIsRunning(false);
      setActiveJobId(null);
    }
  }, [
    isRunning,
    isDebugging,
    activeTab.id,
    activeLanguage.id,
    code,
    stdin,
    settings.defaultTimeoutMs,
    settings.customPaths,
    updateTabById,
    runtimes,
  ]);

  const handleStop = useCallback(async () => {
    if (!activeJobId) return;
    await ideBridge.stopExecution(activeJobId);
  }, [activeJobId]);

  const handleSaveShortcut = useCallback(async () => {
    if (activeSnippet) {
      const targetTabId = activeTab.id;
      const updated = await ideBridge.updateSnippet(activeSnippet.id, {
        title: activeSnippet.title,
        languageId,
        code,
        stdin,
        description: activeSnippet.description,
        tags: activeSnippet.tags,
        folderId: activeSnippet.folderId,
      });
      setSnippets((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      updateTabById(targetTabId, (t) => ({ ...t, savedCodeSnapshot: code }));
    } else {
      setSnippetsOpen(true);
    }
  }, [activeTab.id, activeSnippet, languageId, code, stdin, updateTabById]);

  const handleReset = useCallback(() => {
    setIsDebugPlaying(false);
    updateTabById(activeTab.id, (t) => ({
      ...t,
      code: activeLanguage.starterCode,
      stdin: activeLanguage.sampleInput,
      activeSnippetId: null,
      savedCodeSnapshot: activeLanguage.starterCode,
      result: null,
      debugTrace: null,
    }));
  }, [activeTab.id, activeLanguage, updateTabById]);

  const handleSelectFontFamily = useCallback(
    async (fontId: string) => {
      const nextSettings: AppSettings = { ...settings, fontFamily: fontId };
      setSettings(nextSettings);
      try {
        const saved = await ideBridge.saveSettings(nextSettings);
        setSettings(saved);
      } catch {
        // local state already updated
      }
    },
    [settings],
  );

  const runWithRuntimeProgress = useCallback(
    async <T,>(
      targetLangId: string,
      action: 'install' | 'uninstall',
      work: () => Promise<T>,
    ): Promise<T> => {
      const langName = LANGUAGE_MAP[targetLangId]?.name ?? targetLangId;
      const stages =
        action === 'install'
          ? [
              { percent: 15, stage: `Preparing ${langName} installer...` },
              { percent: 38, stage: `Downloading ${langName} package...` },
              { percent: 68, stage: `Installing ${langName} runtime...` },
              { percent: 90, stage: `Verifying ${langName} installation...` },
            ]
          : [
              { percent: 18, stage: `Preparing ${langName} removal...` },
              { percent: 48, stage: `Uninstalling ${langName} runtime...` },
              { percent: 78, stage: `Cleaning ${langName} paths & files...` },
              { percent: 92, stage: `Updating runtime status...` },
            ];

      setRuntimeProgress({
        languageId: targetLangId,
        action,
        percent: 5,
        stage: stages[0].stage,
      });

      let currentPercent = 5;
      let timer: number | null = null;
      const startedAt = Date.now();

      if (typeof window !== 'undefined') {
        timer = window.setInterval(() => {
          currentPercent = Math.min(92, currentPercent + (currentPercent < 60 ? 11 : 4));
          const activeStage =
            stages.find((s) => currentPercent <= s.percent)?.stage ?? stages[stages.length - 1].stage;
          setRuntimeProgress({
            languageId: targetLangId,
            action,
            percent: currentPercent,
            stage: activeStage,
          });
        }, 120);
      }

      try {
        const result = await work();
        const elapsed = Date.now() - startedAt;
        if (elapsed < 320) {
          setRuntimeProgress({
            languageId: targetLangId,
            action,
            percent: 72,
            stage: stages[2].stage,
          });
          await new Promise((r) => setTimeout(r, 180));
        }
        setRuntimeProgress({
          languageId: targetLangId,
          action,
          percent: 100,
          stage: action === 'install' ? `${langName} ready` : `${langName} uninstalled`,
        });
        await new Promise((r) => setTimeout(r, 320));
        return result;
      } finally {
        if (timer !== null && typeof window !== 'undefined') {
          window.clearInterval(timer);
        }
        setRuntimeProgress(null);
      }
    },
    [],
  );

  const handleInstallRuntime = useCallback(
    async (targetLangId: string): Promise<RuntimeInstallResult> => {
      setInstallingLanguageId(targetLangId);
      try {
        return await runWithRuntimeProgress(targetLangId, 'install', async () => {
          try {
            const res = await ideBridge.installRuntime(targetLangId);
            setInstallResults((prev) => ({ ...prev, [targetLangId]: res }));
            if (res.runtime) {
              setRuntimes((prev) => ({ ...prev, [targetLangId]: res.runtime }));
            }
            const detectedMode = ideBridge.getBackendMode();
            setBackendMode(detectedMode);
            setBackendStatus('online');
            setBackendError(null);
            if (res.success && detectedMode === 'native') {
              const updatedRuntimes = await ideBridge.detectRuntimes(true);
              const map: Record<string, RuntimeStatus> = {};
              for (const rt of updatedRuntimes) map[rt.languageId] = rt;
              setRuntimes(map);
            }
            return res;
          } catch (err) {
            const backendDown = isBackendUnavailableError(err);
            if (backendDown) {
              setBackendStatus('offline');
              setBackendMode('browser-builtin');
              const msg =
                err instanceof Error
                  ? err.message
                  : 'Local compiler server is unreachable on this host.';
              setBackendError(msg);
              const download = await resolveDirectRuntimeDownload(targetLangId);
              triggerBrowserDirectDownload(download.url, download.filename);
              const updatedRt = markBrowserRuntimeDownloaded(targetLangId, {
                filename: download.filename,
                osLabel: download.osLabel,
                url: download.url,
              });
              const directResult: RuntimeInstallResult = {
                languageId: targetLangId,
                success: true,
                action: 'install',
                method: 'direct-download',
                logs: '',
                errorMessage: null,
                runtime: updatedRt,
                downloadUrl: download.url,
                downloadFilename: download.filename,
                osLabel: download.osLabel,
              };
              setRuntimes((prev) => ({ ...prev, [targetLangId]: updatedRt }));
              setInstallResults((prev) => ({ ...prev, [targetLangId]: directResult }));
              return directResult;
            }
            const fallbackRuntime: RuntimeStatus = runtimes[targetLangId] ?? {
              languageId: targetLangId,
              status: 'not_installed',
              detectedBinary: null,
              resolvedPath: null,
              version: null,
              customPath: null,
              missingDependency: 'Installation failed.',
              checkedAt: new Date().toISOString(),
            };
            const failedResult: RuntimeInstallResult = {
              languageId: targetLangId,
              success: false,
              action: 'install',
              method: 'error',
              logs: '',
              errorMessage: err instanceof Error ? err.message : 'Runtime installation failed.',
              runtime: fallbackRuntime,
            };
            setInstallResults((prev) => ({ ...prev, [targetLangId]: failedResult }));
            return failedResult;
          }
        });
      } finally {
        setInstallingLanguageId(null);
      }
    },
    [runtimes, runWithRuntimeProgress],
  );

  const handleUninstallRuntime = useCallback(
    async (targetLangId: string): Promise<RuntimeInstallResult> => {
      setUninstallingLanguageId(targetLangId);
      try {
        return await runWithRuntimeProgress(targetLangId, 'uninstall', async () => {
          try {
            const res = await ideBridge.uninstallRuntime(targetLangId);
            setInstallResults((prev) => ({ ...prev, [targetLangId]: res }));
            if (res.runtime) {
              setRuntimes((prev) => ({ ...prev, [targetLangId]: res.runtime }));
            }
            const detectedMode = ideBridge.getBackendMode();
            setBackendMode(detectedMode);
            if (res.success && detectedMode === 'native') {
              const updatedRuntimes = await ideBridge.detectRuntimes(true);
              const map: Record<string, RuntimeStatus> = {};
              for (const rt of updatedRuntimes) map[rt.languageId] = rt;
              setRuntimes(map);
            }
            return res;
          } catch (err) {
            const fallbackRuntime: RuntimeStatus = runtimes[targetLangId] ?? {
              languageId: targetLangId,
              status: 'not_installed',
              detectedBinary: null,
              resolvedPath: null,
              version: null,
              customPath: null,
              missingDependency: null,
              checkedAt: new Date().toISOString(),
            };
            const failedResult: RuntimeInstallResult = {
              languageId: targetLangId,
              success: false,
              action: 'uninstall',
              method: 'error',
              logs: '',
              errorMessage: err instanceof Error ? err.message : 'Runtime uninstall failed.',
              runtime: fallbackRuntime,
            };
            setInstallResults((prev) => ({ ...prev, [targetLangId]: failedResult }));
            return failedResult;
          }
        });
      } finally {
        setUninstallingLanguageId(null);
      }
    },
    [runtimes, runWithRuntimeProgress],
  );

  const handleCheckForUpdates = useCallback(
    async (feedUrl?: string): Promise<AppUpdateCheckResult> => {
      setIsCheckingUpdates(true);
      lastUpdateCheckAtRef.current = Date.now();
      const effectiveFeed =
        typeof feedUrl === 'string'
          ? feedUrl.trim() || undefined
          : settings.updateFeedUrl?.trim() || undefined;
      try {
        const info = await ideBridge.checkForUpdates(effectiveFeed);
        setUpdateInfo(info);
        if (info.status === 'update_available') {
          setDismissedUpdateVersion(null);
        }
        return info;
      } catch (err) {
        const currentVersion = getClientAppVersion();
        const fallbackInfo: AppUpdateCheckResult = {
          status: 'error',
          currentVersion,
          latestVersion: null,
          message:
            err instanceof Error
              ? `Could not check for updates: ${err.message}`
              : 'Could not check for updates.',
          releaseNotes: null,
          downloadUrl: null,
          publishedAt: null,
          source: 'local',
          checkedAt: new Date().toISOString(),
        };
        setUpdateInfo(fallbackInfo);
        return fallbackInfo;
      } finally {
        setIsCheckingUpdates(false);
      }
    },
    [settings.updateFeedUrl],
  );

  const handleApplyUpdate = useCallback(async () => {
    if (updateProgress?.active) return;
    await applyAppUpdateWithProgress(
      (state) => setUpdateProgress(state),
      updateInfo?.latestVersion ?? null,
    );
  }, [updateProgress?.active, updateInfo?.latestVersion]);

  // Horizontal divider drag
  const startHorizontalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const onMove = (ev: MouseEvent) => {
      if (!workspaceRef.current) return;
      const rect = workspaceRef.current.getBoundingClientRect();
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setLeftWidthPct(Math.min(78, Math.max(28, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Vertical divider drag between Input and Output
  const startVerticalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const onMove = (ev: MouseEvent) => {
      if (!rightPaneRef.current) return;
      const rect = rightPaneRef.current.getBoundingClientRect();
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      setInputHeightPct(Math.min(78, Math.max(18, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const languageSelectorElement = (
    <LanguageSelector
      selectedLanguageId={languageId}
      runtimes={runtimes}
      backendStatus={backendStatus}
      recentLanguageIds={recentLanguageIds}
      onSelect={handleSelectLanguage}
    />
  );

  const bottomToolbarElement = (
    <BottomToolbar
      language={activeLanguage}
      runtime={runtimes[activeLanguage.id]}
      backendStatus={backendStatus}
      isRunning={isRunning}
      isDebugging={isDebugging}
      isDebugActive={Boolean(activeDebugTrace)}
      result={result}
      cursor={cursor}
      onRun={handleRun}
      onDebug={handleDebug}
      onStop={handleStop}
      onSaveSnippet={() => setSnippetsOpen(true)}
      onOpenRuntimes={openRuntimesModal}
    />
  );

  if (!isInstalledApp && viewMode === 'landing') {
    return <LandingPage onLaunchIde={openIdeView} />;
  }

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]">
      {/* Slim Top Workspace Header: Brand + Timer Bar + Font + Snippets + Runtimes + Settings */}
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {!isInstalledApp ? (
            <button
              type="button"
              onClick={openLandingView}
              title="Back to CodeForge Download & Overview Page"
              className="flex items-center gap-2 min-w-0 hover:opacity-85 transition-opacity"
            >
              <Code2 className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="text-sm font-bold tracking-tight text-[var(--cf-text-primary)] whitespace-nowrap shrink-0">
                CodeForge
              </span>
            </button>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <Code2 className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="text-sm font-bold tracking-tight text-[var(--cf-text-primary)] whitespace-nowrap shrink-0">
                CodeForge
              </span>
            </div>
          )}
          <TimerBar />
        </div>

        <nav className="flex items-center gap-1.5 shrink-0">
          <FontSelector
            fontFamily={settings.fontFamily}
            onSelectFont={handleSelectFontFamily}
          />

          <button
            type="button"
            onClick={() => setSnippetsOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors whitespace-nowrap shrink-0"
          >
            <FolderCode className="w-3.5 h-3.5" />
            <span>Code Snippets</span>
            <span className="font-mono tabular-nums text-[11px] text-sky-400">
              ({snippets.length})
            </span>
          </button>

          <button
            type="button"
            onClick={openRuntimesModal}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors whitespace-nowrap shrink-0"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Runtimes</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsModal({ open: true, tab: 'settings' })}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors whitespace-nowrap shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Settings</span>
          </button>

          {!isInstalledApp && (
            <PWAInstallButton variant="header" label="Install App" autoOpenOnInstallParam />
          )}

          {!isInstalledApp && (
            <button
              type="button"
              onClick={openLandingView}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-sky-400 hover:text-sky-300 hover:bg-[var(--cf-bg-elevated)] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Overview</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSettingsModal({ open: true, tab: 'updates' });
              void handleCheckForUpdates();
            }}
            title={
              updateInfo?.status === 'update_available'
                ? `New version available: v${updateInfo.latestVersion}`
                : updateInfo?.status === 'up_to_date'
                  ? `You are using the latest version (v${updateInfo.currentVersion})`
                  : 'Check for app updates'
            }
            className={`flex items-center gap-1.5 px-2 py-1 rounded border text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
              updateInfo?.status === 'update_available'
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 font-semibold'
                : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)]/60 text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
            }`}
          >
            {updateInfo?.status === 'update_available' ? (
              <>
                <ArrowUpCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Update v{updateInfo.latestVersion}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>v{updateInfo?.currentVersion ?? getClientAppVersion()}</span>
              </>
            )}
          </button>
        </nav>
      </header>

      {/* Update Notification Banner (shown when a newer release is available or actively updating) */}
      {(updateProgress?.active ||
        (updateInfo?.status === 'update_available' &&
          updateInfo.latestVersion &&
          dismissedUpdateVersion !== updateInfo.latestVersion)) && (
        <div
          role="status"
          aria-live="polite"
          className="px-3 py-2 border-b border-emerald-500/40 bg-emerald-500/10 text-xs shrink-0 space-y-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ArrowUpCircle className="w-4 h-4 text-emerald-400 shrink-0" />
              {updateProgress?.active ? (
                <span className="font-semibold text-[var(--cf-text-primary)]">
                  {updateProgress.stage} ({updateProgress.percent}%)
                </span>
              ) : (
                <>
                  <span className="font-semibold text-[var(--cf-text-primary)]">
                    New version available: v{updateInfo?.latestVersion}
                  </span>
                  <span className="text-[var(--cf-text-muted)] hidden sm:inline truncate">
                    (Current: v{updateInfo?.currentVersion} · Source: {updateInfo?.source})
                  </span>
                </>
              )}
            </div>
            {!updateProgress?.active && updateInfo && (
              <div className="flex items-center gap-2 shrink-0">
                {updateInfo.downloadUrl && updateInfo.downloadUrl.startsWith('https://') ? (
                  <a
                    href={updateInfo.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition-colors"
                  >
                    Get Update
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleApplyUpdate()}
                    className="px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition-colors"
                  >
                    Update &amp; Reload
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSettingsModal({ open: true, tab: 'updates' })}
                  className="px-2 py-0.5 rounded border border-[var(--cf-border)] text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors"
                >
                  Details
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedUpdateVersion(updateInfo.latestVersion)}
                  aria-label="Dismiss update notification"
                  title="Dismiss"
                  className="p-0.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
          {updateProgress?.active && (
            <div className="w-full h-1.5 rounded-full bg-[var(--cf-bg-panel)] overflow-hidden border border-emerald-500/30">
              <div
                className="h-full bg-emerald-500 transition-all duration-150"
                style={{ width: `${updateProgress.percent}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Mobile Tab Switcher */}
      {!isFullscreenEditor && (
        <div className="flex lg:hidden border-b border-[var(--cf-border)] bg-[var(--cf-bg-panel)] px-3 py-1.5 gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobilePane('editor')}
            className={`flex-1 py-1 text-xs font-medium rounded ${
              mobilePane === 'editor'
                ? 'bg-blue-600 text-white'
                : 'text-[var(--cf-text-muted)]'
            }`}
          >
            Code Editor
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('io')}
            className={`flex-1 py-1 text-xs font-medium rounded ${
              mobilePane === 'io'
                ? 'bg-blue-600 text-white'
                : 'text-[var(--cf-text-muted)]'
            }`}
          >
            Input & Output
          </button>
        </div>
      )}

      {/* Main Split Workspace matching reference image */}
      <main
        ref={workspaceRef}
        className="flex-1 min-h-0 p-2.5 flex flex-col lg:flex-row overflow-hidden bg-[var(--cf-bg-app)]"
      >
        {/* Left Card: Monaco Code Editor + Language Header + Run Footer */}
        <section
          style={{
            width: isFullscreenEditor ? '100%' : undefined,
            flexBasis: !isFullscreenEditor ? `${leftWidthPct}%` : undefined,
          }}
          className={`min-h-0 min-w-0 h-full flex-1 lg:flex-none flex-col ${
            !isFullscreenEditor && mobilePane !== 'editor' ? 'hidden lg:flex' : 'flex'
          } ${isFullscreenEditor ? 'w-full h-full' : ''}`}
        >
          <CodeEditorPane
            language={activeLanguage}
            code={code}
            tabs={tabs}
            activeTabId={activeTab.id}
            snippetTitlesById={snippetTitlesById}
            isFullscreen={isFullscreenEditor}
            settings={settings}
            languageSelector={languageSelectorElement}
            bottomToolbar={bottomToolbarElement}
            debugTrace={activeDebugTrace}
            debugStepIndex={activeDebugStepIndex}
            isDebugPlaying={isDebugPlaying}
            debugSpeedMs={debugSpeedMs}
            onSelectTab={(id) => {
              setIsDebugPlaying(false);
              setActiveTabId(id);
            }}
            onAddTab={() => {
              setIsDebugPlaying(false);
              handleAddTab();
            }}
            onCloseTab={handleCloseTab}
            onChange={(val) => {
              setIsDebugPlaying(false);
              updateTabById(activeTab.id, (t) => ({ ...t, code: val, debugTrace: null }));
            }}
            onSave={handleSaveShortcut}
            onReset={handleReset}
            onToggleFullscreen={() => setIsFullscreenEditor((v) => !v)}
            onCursorChange={(line, column) => setCursor({ line, column })}
            onRunShortcut={handleRun}
            onStepFirst={() => {
              setIsDebugPlaying(false);
              setDebugStepByTab((prev) => ({ ...prev, [activeTab.id]: 0 }));
            }}
            onStepBackward={() => {
              setIsDebugPlaying(false);
              setDebugStepByTab((prev) => ({
                ...prev,
                [activeTab.id]: Math.max(0, (prev[activeTab.id] ?? 0) - 1),
              }));
            }}
            onStepForward={() => {
              setIsDebugPlaying(false);
              const maxIdx = Math.max(0, (activeDebugTrace?.steps.length ?? 1) - 1);
              setDebugStepByTab((prev) => ({
                ...prev,
                [activeTab.id]: Math.min(maxIdx, (prev[activeTab.id] ?? 0) + 1),
              }));
            }}
            onStepLast={() => {
              setIsDebugPlaying(false);
              const maxIdx = Math.max(0, (activeDebugTrace?.steps.length ?? 1) - 1);
              setDebugStepByTab((prev) => ({ ...prev, [activeTab.id]: maxIdx }));
            }}
            onToggleDebugPlay={() => {
              if (!activeDebugTrace || activeDebugTrace.steps.length === 0) return;
              const maxIdx = activeDebugTrace.steps.length - 1;
              if (!isDebugPlaying && activeDebugStepIndex >= maxIdx) {
                setDebugStepByTab((prev) => ({ ...prev, [activeTab.id]: 0 }));
              }
              setIsDebugPlaying((p) => !p);
            }}
            onChangeDebugSpeed={(ms) => setDebugSpeedMs(ms)}
            onSelectDebugStep={(stepIdx) => {
              setIsDebugPlaying(false);
              setDebugStepByTab((prev) => ({ ...prev, [activeTab.id]: stepIdx }));
            }}
            onExitDebug={handleExitDebug}
          />
        </section>

        {/* Vertical Grip Divider */}
        {!isFullscreenEditor && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize editor and output panels"
            onMouseDown={startHorizontalResize}
            className="hidden lg:flex w-2.5 items-center justify-center cursor-col-resize group shrink-0"
          >
            <div className="flex flex-col gap-1 opacity-50 group-hover:opacity-100 transition-opacity">
              <span className="w-1 h-1 rounded-full bg-slate-400" />
              <span className="w-1 h-1 rounded-full bg-slate-400" />
              <span className="w-1 h-1 rounded-full bg-slate-400" />
            </div>
          </div>
        )}

        {/* Right Column: Input Card (Top) + Output Card (Bottom) */}
        {!isFullscreenEditor && (
          <section
            ref={rightPaneRef}
            className={`flex-1 min-h-0 min-w-0 h-full flex-col ${
              mobilePane !== 'io' ? 'hidden lg:flex' : 'flex'
            }`}
          >
            <div
              style={{
                height: inputCollapsed
                  ? 'auto'
                  : outputCollapsed
                    ? 'calc(100% - 48px)'
                    : `${inputHeightPct}%`,
              }}
              className="min-h-0 shrink-0"
            >
              <InputPanel
                stdin={stdin}
                sampleInput={activeLanguage.sampleInput}
                collapsed={inputCollapsed}
                onToggleCollapse={() => setInputCollapsed((c) => !c)}
                onChange={(val) => updateTabById(activeTab.id, (t) => ({ ...t, stdin: val }))}
                onClear={() => updateTabById(activeTab.id, (t) => ({ ...t, stdin: '' }))}
              />
            </div>

            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize input and output panels"
              onMouseDown={startVerticalResize}
              className="h-2.5 flex items-center justify-center cursor-row-resize group shrink-0"
            >
              <div className="flex gap-1 opacity-50 group-hover:opacity-100 transition-opacity">
                <span className="w-1 h-1 rounded-full bg-slate-400" />
                <span className="w-1 h-1 rounded-full bg-slate-400" />
                <span className="w-1 h-1 rounded-full bg-slate-400" />
              </div>
            </div>

            <div className={outputCollapsed ? 'shrink-0' : 'flex-1 min-h-0'}>
              <OutputPanel
                language={activeLanguage}
                code={code}
                isRunning={isRunning}
                isDebugging={isDebugging}
                debugTrace={activeDebugTrace}
                debugStepIndex={activeDebugStepIndex}
                result={result}
                runtime={runtimes[activeLanguage.id]}
                backendStatus={
                  backendMode === 'browser-builtin'
                    ? isBrowserBuiltinLanguage(activeLanguage.id)
                      ? 'online'
                      : 'offline'
                    : backendStatus
                }
                backendError={backendError}
                isInstallingRuntime={installingLanguageId === activeLanguage.id}
                installResult={installResults[activeLanguage.id]}
                runtimeProgress={
                  runtimeProgress?.languageId === activeLanguage.id ? runtimeProgress : null
                }
                collapsed={outputCollapsed}
                onToggleCollapse={() => setOutputCollapsed((c) => !c)}
                onClear={() => updateTabById(activeTab.id, (t) => ({ ...t, result: null }))}
                onExitDebug={handleExitDebug}
                onInstallRuntime={handleInstallRuntime}
                onOpenRuntimes={openRuntimesModal}
                onRetryBackend={() => void loadBackendData(true)}
              />
            </div>
          </section>
        )}
      </main>

      {/* Local Snippet Manager Drawer */}
      <SnippetDrawer
        open={snippetsOpen}
        snippets={snippets}
        folders={folders}
        activeSnippetId={activeSnippetId}
        currentCode={code}
        currentStdin={stdin}
        currentLanguageId={languageId}
        onClose={() => setSnippetsOpen(false)}
        onOpenSnippet={async (snippet) => {
          const existingTab = tabs.find((t) => t.activeSnippetId === snippet.id);
          if (existingTab) {
            setActiveTabId(existingTab.id);
          } else {
            const nextIndex = tabs.reduce((max, t) => Math.max(max, t.index), 0) + 1;
            const snippetTab = createTab(nextIndex, snippet.languageId, {
              code: snippet.code,
              stdin: snippet.stdin,
              savedCodeSnapshot: snippet.code,
              activeSnippetId: snippet.id,
              result: null,
            });
            setTabs((prev) => [...prev, snippetTab]);
            setActiveTabId(snippetTab.id);
          }
          setSnippetsOpen(false);
          const opened = await ideBridge.markSnippetOpened(snippet.id);
          if (opened) {
            setSnippets((prev) => prev.map((s) => (s.id === opened.id ? opened : s)));
          }
        }}
        onCreateSnippet={async (input) => {
          const targetTabId = activeTab.id;
          const created = await ideBridge.createSnippet(input);
          setSnippets((prev) => [created, ...prev]);
          updateTabById(targetTabId, (t) => ({
            ...t,
            activeSnippetId: created.id,
            savedCodeSnapshot: created.code,
          }));
        }}
        onUpdateSnippet={async (id, input) => {
          const updated = await ideBridge.updateSnippet(id, input);
          setSnippets((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
          setTabs((prev) =>
            prev.map((t) =>
              t.activeSnippetId === id ? { ...t, savedCodeSnapshot: updated.code } : t,
            ),
          );
        }}
        onDuplicateSnippet={async (id) => {
          const copy = await ideBridge.duplicateSnippet(id);
          setSnippets((prev) => [copy, ...prev]);
        }}
        onDeleteSnippet={async (id) => {
          await ideBridge.deleteSnippet(id);
          setSnippets((prev) => prev.filter((s) => s.id !== id));
          setTabs((prev) =>
            prev.map((t) =>
              t.activeSnippetId === id ? { ...t, activeSnippetId: null } : t,
            ),
          );
        }}
        onCreateFolder={async (name) => {
          const folder = await ideBridge.createFolder(name);
          setFolders((prev) =>
            prev.some((f) => f.id === folder.id) ? prev : [...prev, folder],
          );
        }}
        onDeleteFolder={async (id) => {
          await ideBridge.deleteFolder(id);
          setFolders((prev) => prev.filter((f) => f.id !== id));
          setSnippets((prev) =>
            prev.map((s) => (s.folderId === id ? { ...s, folderId: null } : s)),
          );
        }}
        onExportBackup={async (): Promise<SnippetBackupPayload> => ideBridge.exportBackup()}
        onRestoreBackup={async (payload) => {
          const summary = await ideBridge.restoreBackup(payload);
          const [refreshedSnippets, refreshedFolders, updatedRuntimes] = await Promise.all([
            ideBridge.listSnippets(),
            ideBridge.listFolders(),
            ideBridge.detectRuntimes(true),
          ]);
          setSnippets(refreshedSnippets);
          setFolders(refreshedFolders);
          const rtMap: Record<string, RuntimeStatus> = {};
          for (const rt of updatedRuntimes) rtMap[rt.languageId] = rt;
          setRuntimes(rtMap);
          if (payload.settings && typeof payload.settings === 'object') {
            setSettings(payload.settings);
            persistCachedSettings(payload.settings);
          }
          return summary;
        }}
        onImportSourceFile={(importedLangId, _filename, content) => {
          const nextIndex = tabs.reduce((max, t) => Math.max(max, t.index), 0) + 1;
          const importedTab = createTab(nextIndex, importedLangId, {
            code: content,
            savedCodeSnapshot: '',
            activeSnippetId: null,
            result: null,
          });
          setTabs((prev) => [...prev, importedTab]);
          setActiveTabId(importedTab.id);
          setSnippetsOpen(false);
        }}
      />

      {/* Settings, Runtimes & Updates Modal */}
      <SettingsModal
        open={settingsModal.open}
        initialTab={settingsModal.tab}
        settings={settings}
        runtimes={runtimes}
        backendStatus={backendStatus}
        backendMode={backendMode}
        backendError={backendError}
        systemInfo={systemInfo}
        installingLanguageId={installingLanguageId}
        uninstallingLanguageId={uninstallingLanguageId}
        runtimeProgress={runtimeProgress}
        installResults={installResults}
        updateInfo={updateInfo}
        isCheckingUpdates={isCheckingUpdates}
        updateProgress={updateProgress}
        onClose={() => setSettingsModal((prev) => ({ ...prev, open: false }))}
        onChangeTheme={async (nextTheme) => {
          const nextSettings = { ...settings, theme: nextTheme };
          setSettings(nextSettings);
          persistCachedSettings(nextSettings);
          try {
            const saved = await ideBridge.saveSettings(nextSettings);
            setSettings(saved);
            persistCachedSettings(saved);
          } catch {
            // local state & localStorage already updated
          }
        }}
        onSaveSettings={async (next) => {
          setSettings(next);
          persistCachedSettings(next);
          try {
            const saved = await ideBridge.saveSettings(next);
            setSettings(saved);
            persistCachedSettings(saved);
            const updatedRuntimes = await ideBridge.detectRuntimes(true);
            const map: Record<string, RuntimeStatus> = {};
            for (const rt of updatedRuntimes) map[rt.languageId] = rt;
            setRuntimes(map);
            setBackendStatus('online');
            setBackendMode(ideBridge.getBackendMode());
            setBackendError(null);
          } catch (err) {
            if (isBackendUnavailableError(err)) {
              setBackendStatus('offline');
              setBackendMode('browser-builtin');
              setBackendError(err instanceof Error ? err.message : 'Unable to reach compiler server.');
              return;
            }
            throw err;
          }
        }}
        onApplyCustomPath={async (targetLangId, customPath) => {
          const nextCustomPaths = { ...settings.customPaths };
          if (customPath.trim()) {
            nextCustomPaths[targetLangId] = customPath.trim();
          } else {
            delete nextCustomPaths[targetLangId];
          }
          const nextSettings: AppSettings = {
            ...settings,
            customPaths: nextCustomPaths,
          };
          setSettings(nextSettings);
          persistCachedSettings(nextSettings);
          try {
            const saved = await ideBridge.saveSettings(nextSettings);
            setSettings(saved);
            persistCachedSettings(saved);
          } catch {
            // browser-only fallback already persisted to localStorage
          }
          const updatedRuntimes = await ideBridge.detectRuntimes(true);
          const map: Record<string, RuntimeStatus> = {};
          for (const rt of updatedRuntimes) map[rt.languageId] = rt;
          setRuntimes(map);
          setBackendMode(ideBridge.getBackendMode());
          return map[targetLangId];
        }}
        onResetSettings={async () => {
          try {
            const reset = await ideBridge.resetSettings();
            setSettings(reset);
            persistCachedSettings(reset);
            return reset;
          } catch {
            setSettings(FALLBACK_SETTINGS);
            persistCachedSettings(FALLBACK_SETTINGS);
            return FALLBACK_SETTINGS;
          }
        }}
        onRefreshRuntimes={async () => {
          try {
            const updatedRuntimes = await ideBridge.detectRuntimes(true);
            const map: Record<string, RuntimeStatus> = {};
            for (const rt of updatedRuntimes) map[rt.languageId] = rt;
            setRuntimes(map);
            setBackendStatus('online');
            setBackendMode(ideBridge.getBackendMode());
            setBackendError(null);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Unable to reach compiler server.';
            setBackendStatus('offline');
            setBackendMode('browser-builtin');
            setBackendError(msg);
            throw err;
          }
        }}
        onInstallRuntime={handleInstallRuntime}
        onUninstallRuntime={handleUninstallRuntime}
        onCheckForUpdates={handleCheckForUpdates}
        onApplyUpdate={handleApplyUpdate}
        onCleanupTempFiles={async () => {
          const cleaned = await ideBridge.cleanupTempFiles();
          const info = await ideBridge.getSystemInfo();
          setSystemInfo(info);
          return cleaned;
        }}
      />
    </div>
  );
}
