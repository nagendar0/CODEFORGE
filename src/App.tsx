import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Code2,
  Command,
  Download,
  FolderCode,
  Settings,
  Swords,
  Terminal,
  X,
} from 'lucide-react';
import { CodeEditorPane } from './components/Editor/CodeEditorPane';
import { CommandPalette, type CommandPaletteAction } from './components/CommandPalette/CommandPalette';
import { FontSelector } from './components/FontSelector/FontSelector';
import { InputPanel } from './components/InputPanel/InputPanel';
import { LandingPage } from './components/Landing/LandingPage';
import { LanguageSelector } from './components/LanguageSelector/LanguageSelector';
import { OutputPanel } from './components/OutputPanel/OutputPanel';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SettingsModal } from './components/Settings/SettingsModal';
import { SnippetDrawer } from './components/SnippetManager/SnippetDrawer';
import {
  StressTestModal,
  createInitialStressDraft,
  type StressDraftState,
} from './components/StressTester/StressTestModal';
import { TimerBar } from './components/Timer/TimerBar';
import { BottomToolbar } from './components/Toolbar/BottomToolbar';
import { LANGUAGE_MAP, LANGUAGES } from './data/languages';
import type { SnippetTemplate } from './data/snippetTemplates';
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
import { doesOutputMatchExpected } from './utils/testCases';
import type { QuickFixAction } from './utils/errorQuickFixes';
import {
  type RunHistoryMap,
  appendRunHistoryEntry,
  clearTabRunHistory,
  deriveRunVerdict,
  loadRunHistory,
  removeRunHistoryEntry,
  saveRunHistory,
} from './utils/runHistory';
import type {
  AppSettings,
  AppUpdateCheckResult,
  EditorTab,
  ExecutionResult,
  OutputCheckerMode,
  RunHistoryEntry,
  RuntimeInstallResult,
  RuntimeProgressState,
  RuntimeStatus,
  Snippet,
  SnippetBackupPayload,
  SnippetFolder,
  SystemStorageInfo,
  TestCaseItem,
  TestCaseRunResult,
} from './types/ide';

const FALLBACK_SETTINGS: AppSettings = {
  theme: 'dark',
  fontSize: 14,
  fontFamily: 'default',
  fontLigatures: false,
  tabSize: 4,
  wordWrap: false,
  autosave: false,
  vimMode: false,
  defaultLanguage: 'cpp',
  defaultTimeoutMs: 10000,
  customPaths: {},
  customStarterCode: {},
  snippetStoragePath: '',
};

const DRAFT_STORAGE_KEY = 'codeforge_local_draft_v1';
const TABS_STORAGE_KEY = 'codeforge_workspace_tabs_v2';
const SETTINGS_STORAGE_KEY = 'codeforge_app_settings_v1';
const WATCH_EXPRESSIONS_STORAGE_KEY = 'codeforge_watch_exprs_v1';

function loadWatchExpressions(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(WATCH_EXPRESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(0, 16);
    }
  } catch {
    // ignore invalid storage
  }
  return [];
}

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
      customStarterCode: {
        ...FALLBACK_SETTINGS.customStarterCode,
        ...(parsed.customStarterCode && typeof parsed.customStarterCode === 'object'
          ? parsed.customStarterCode
          : {}),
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

function getStarterCodeForLanguage(
  languageId: string,
  settingsObj?: Pick<AppSettings, 'customStarterCode'>,
): string {
  const custom = settingsObj?.customStarterCode?.[languageId];
  if (typeof custom === 'string' && custom.length > 0) {
    return custom;
  }
  return (LANGUAGE_MAP[languageId] ?? LANGUAGE_MAP.cpp).starterCode;
}

function buildDefaultTestCases(languageId: string): TestCaseItem[] {
  const lang = LANGUAGE_MAP[languageId] ?? LANGUAGE_MAP.cpp;
  return [
    {
      id: 'case-1',
      name: 'Case 1',
      stdin: lang.sampleInput,
      expectedOutput: '',
    },
  ];
}

function createTab(
  index: number,
  languageId: string,
  overrides?: Partial<EditorTab>,
  customStarterCode?: Record<string, string>,
): EditorTab {
  const lang = LANGUAGE_MAP[languageId] ?? LANGUAGE_MAP.cpp;
  const starter = getStarterCodeForLanguage(lang.id, { customStarterCode });
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    index,
    languageId: lang.id,
    code: starter,
    stdin: lang.sampleInput,
    savedCodeSnapshot: starter,
    activeSnippetId: null,
    result: null,
    breakpoints: [],
    inputMode: 'stdin',
    testCases: buildDefaultTestCases(lang.id),
    testCaseResults: [],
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
  const [tabs, setTabs] = useState<EditorTab[]>(() => {
    const cached = loadCachedSettings();
    return [createTab(1, 'cpp', { id: 'tab-initial-1' }, cached.customStarterCode)];
  });
  const [activeTabId, setActiveTabId] = useState<string>('tab-initial-1');
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  const [runtimes, setRuntimes] = useState<Record<string, RuntimeStatus>>({});
  const [backendStatus, setBackendStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [backendMode, setBackendMode] = useState<'checking' | 'native' | 'browser-builtin'>('checking');
  const [backendError, setBackendError] = useState<string | null>(null);
  const [recentLanguageIds, setRecentLanguageIds] = useState<string[]>([]);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [folders, setFolders] = useState<SnippetFolder[]>([]);
  const [systemInfo, setSystemInfo] = useState<SystemStorageInfo | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [isRunningCases, setIsRunningCases] = useState(false);
  const [isDebugging, setIsDebugging] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [debugStepByTab, setDebugStepByTab] = useState<Record<string, number>>({});
  const [watchExpressions, setWatchExpressions] = useState<string[]>(() => loadWatchExpressions());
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

  useEffect(() => {
    try {
      localStorage.setItem(WATCH_EXPRESSIONS_STORAGE_KEY, JSON.stringify(watchExpressions));
    } catch {
      // ignore storage quota errors
    }
  }, [watchExpressions]);

  // Layout & Panels
  const [isFullscreenEditor, setIsFullscreenEditor] = useState(false);
  const [mobilePane, setMobilePane] = useState<'editor' | 'io'>('editor');
  const [leftWidthPct, setLeftWidthPct] = useState(60);
  const [inputHeightPct, setInputHeightPct] = useState(44);
  const [inputCollapsed, setInputCollapsed] = useState(false);
  const [outputCollapsed, setOutputCollapsed] = useState(false);

  // Drawers / Modals
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [stressModalOpen, setStressModalOpen] = useState(false);
  const [stressDraft, setStressDraft] = useState<StressDraftState>(() =>
    createInitialStressDraft('cpp'),
  );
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
                title: typeof t.title === 'string' && t.title.trim() ? t.title.trim() : undefined,
                isScratchpad: Boolean(t.isScratchpad || !t.activeSnippetId),
                breakpoints: Array.isArray(t.breakpoints)
                  ? t.breakpoints.filter((b): b is number => typeof b === 'number' && b > 0)
                  : [],
                inputMode: t.inputMode === 'testcases' ? 'testcases' : 'stdin',
                checkerMode:
                  t.checkerMode === 'token' ||
                  t.checkerMode === 'float_1e6' ||
                  t.checkerMode === 'float_1e9'
                    ? t.checkerMode
                    : 'exact',
                caseTimeoutMs:
                  typeof t.caseTimeoutMs === 'number' && t.caseTimeoutMs >= 1000
                    ? t.caseTimeoutMs
                    : undefined,
                testCases:
                  Array.isArray(t.testCases) && t.testCases.length > 0
                    ? t.testCases.map((tc, idx) => ({
                        id: tc.id || `case-${idx + 1}`,
                        name: tc.name || `Case ${idx + 1}`,
                        stdin: typeof tc.stdin === 'string' ? tc.stdin : '',
                        expectedOutput:
                          typeof tc.expectedOutput === 'string' ? tc.expectedOutput : '',
                      }))
                    : buildDefaultTestCases(t.languageId),
                testCaseResults: [],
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
        const fresh = createTab(
          1,
          defLang.id,
          { id: 'tab-initial-1' },
          loadedSettings.customStarterCode,
        );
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
        ({
          result: _ignoredResult,
          debugTrace: _ignoredDebug,
          testCaseResults: _ignoredCaseResults,
          ...rest
        }) => rest,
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
    setIsDebugPlaying(false);
    const nextIndex = tabs.reduce((max, t) => Math.max(max, t.index), 0) + 1;
    const defaultLangId = LANGUAGE_MAP[settings.defaultLanguage] ? settings.defaultLanguage : 'cpp';
    const nextTab = createTab(
      nextIndex,
      defaultLangId,
      { isScratchpad: true },
      settings.customStarterCode,
    );
    setTabs((prev) => [...prev, nextTab]);
    setActiveTabId(nextTab.id);
  }, [tabs, settings.defaultLanguage, settings.customStarterCode]);

  const handleRenameTab = useCallback(
    (tabId: string, nextTitle: string) => {
      const cleaned = nextTitle.trim();
      updateTabById(tabId, (t) => ({
        ...t,
        title: cleaned.length > 0 ? cleaned.slice(0, 48) : undefined,
      }));
    },
    [updateTabById],
  );

  const handleDuplicateTab = useCallback(
    (tabId: string) => {
      setIsDebugPlaying(false);
      setTabs((prev) => {
        const src = prev.find((t) => t.id === tabId);
        if (!src) return prev;
        const nextIndex = prev.reduce((max, t) => Math.max(max, t.index), 0) + 1;
        const baseTitle = src.title?.trim() || (src.isScratchpad ? `Scratch ${src.index}` : undefined);
        const dup = createTab(nextIndex, src.languageId, {
          title: baseTitle ? `${baseTitle} copy` : undefined,
          isScratchpad: true,
          code: src.code,
          stdin: src.stdin,
          savedCodeSnapshot: src.code,
          activeSnippetId: null,
          breakpoints: [...(src.breakpoints ?? [])],
          inputMode: src.inputMode ?? 'stdin',
          testCases: (src.testCases ?? []).map((tc) => ({ ...tc })),
        });
        setActiveTabId(dup.id);
        return [...prev, dup];
      });
    },
    [],
  );

  const handleCloseOtherTabs = useCallback((keepTabId: string) => {
    setTabs((prev) => {
      const keep = prev.find((t) => t.id === keepTabId);
      if (!keep || prev.length <= 1) return prev;
      setActiveTabId(keep.id);
      return [keep];
    });
  }, []);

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
      const starter = getStarterCodeForLanguage(lang.id, settings);
      const targetTabId = activeTab.id;
      updateTabById(targetTabId, (t) => ({
        ...t,
        languageId: lang.id,
        activeSnippetId: null,
        code: starter,
        stdin: lang.sampleInput,
        savedCodeSnapshot: starter,
        result: null,
        debugTrace: null,
        breakpoints: [],
        testCases: buildDefaultTestCases(lang.id),
        testCaseResults: [],
      }));
      try {
        const recents = await ideBridge.recordRecentLanguage(lang.id);
        setRecentLanguageIds(recents);
      } catch {
        // non-fatal
      }
    },
    [activeTab.id, settings, updateTabById],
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
    setActiveJobId(jobId);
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
  ]);

  const handleExitDebug = useCallback(() => {
    setIsDebugPlaying(false);
    updateTabById(activeTabIdRef.current, (t) => ({ ...t, debugTrace: null }));
  }, [updateTabById]);

  const handleToggleBreakpoint = useCallback(
    (line: number) => {
      updateTabById(activeTabIdRef.current, (t) => {
        const existing = t.breakpoints ?? [];
        const next = existing.includes(line)
          ? existing.filter((b) => b !== line)
          : [...existing, line].sort((a, b) => a - b);
        return { ...t, breakpoints: next };
      });
    },
    [updateTabById],
  );

  const handleClearBreakpoints = useCallback(() => {
    updateTabById(activeTabIdRef.current, (t) => ({ ...t, breakpoints: [] }));
  }, [updateTabById]);

  const handleJumpNextBreakpoint = useCallback(() => {
    if (!activeDebugTrace || activeDebugTrace.steps.length === 0) return;
    const bps = new Set(activeTab.breakpoints ?? []);
    if (bps.size === 0) return;
    const steps = activeDebugTrace.steps;
    let foundIdx = -1;
    for (let i = activeDebugStepIndex + 1; i < steps.length; i++) {
      if (bps.has(steps[i].line)) {
        foundIdx = i;
        break;
      }
    }
    if (foundIdx === -1) {
      for (let i = 0; i <= activeDebugStepIndex; i++) {
        if (bps.has(steps[i].line)) {
          foundIdx = i;
          break;
        }
      }
    }
    if (foundIdx !== -1) {
      setIsDebugPlaying(false);
      setDebugStepByTab((prev) => ({ ...prev, [activeTab.id]: foundIdx }));
    }
  }, [activeDebugTrace, activeTab.breakpoints, activeTab.id, activeDebugStepIndex]);

  const [jumpTarget, setJumpTarget] = useState<{
    line: number;
    column?: number;
    nonce: number;
  } | null>(null);

  const [runHistoryByTab, setRunHistoryByTab] = useState<RunHistoryMap>(() => loadRunHistory());
  const [undoEdit, setUndoEdit] = useState<{
    tabId: string;
    previousCode: string;
    summary: string;
  } | null>(null);

  const recordRunHistory = useCallback((entry: RunHistoryEntry) => {
    setRunHistoryByTab((prev) => {
      const next = appendRunHistoryEntry(prev, entry);
      saveRunHistory(next);
      return next;
    });
  }, []);

  const handleDeleteHistoryEntry = useCallback((entryId: string) => {
    const tabId = activeTabIdRef.current;
    setRunHistoryByTab((prev) => {
      const next = removeRunHistoryEntry(prev, tabId, entryId);
      saveRunHistory(next);
      return next;
    });
  }, []);

  const handleClearHistory = useCallback(() => {
    const tabId = activeTabIdRef.current;
    setRunHistoryByTab((prev) => {
      const next = clearTabRunHistory(prev, tabId);
      saveRunHistory(next);
      return next;
    });
  }, []);

  const handleJumpToLine = useCallback((line: number, column = 1) => {
    setJumpTarget((prev) => ({
      line,
      column,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    setMobilePane('editor');
  }, []);

  const handleApplyQuickFix = useCallback(
    (fix: QuickFixAction) => {
      const tab = tabs.find((t) => t.id === activeTabIdRef.current);
      if (!tab) return;
      const applied = fix.apply(tab.code);
      if (!applied || applied.code === tab.code) return;
      setUndoEdit({
        tabId: tab.id,
        previousCode: tab.code,
        summary: `Applied fix: ${applied.summary}`,
      });
      updateTabById(tab.id, (t) => ({ ...t, code: applied.code }));
      handleJumpToLine(applied.targetLine, 1);
    },
    [tabs, updateTabById, handleJumpToLine],
  );

  const handleRestoreHistoryCode = useCallback(
    (entry: RunHistoryEntry) => {
      const tab = tabs.find((t) => t.id === activeTabIdRef.current);
      if (!tab || entry.code === tab.code) return;
      setUndoEdit({
        tabId: tab.id,
        previousCode: tab.code,
        summary: 'Restored code from run history',
      });
      updateTabById(tab.id, (t) => ({ ...t, code: entry.code }));
    },
    [tabs, updateTabById],
  );

  const activeUndoBanner = useMemo(() => {
    if (!undoEdit || undoEdit.tabId !== activeTab.id) return null;
    return {
      summary: undoEdit.summary,
      onUndo: () => {
        updateTabById(undoEdit.tabId, (t) => ({ ...t, code: undoEdit.previousCode }));
        setUndoEdit(null);
      },
      onDismiss: () => setUndoEdit(null),
    };
  }, [undoEdit, activeTab.id, updateTabById]);

  const handleAddWatch = useCallback((expr: string) => {
    const clean = expr.trim();
    if (!clean) return;
    setWatchExpressions((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
  }, []);

  const handleRemoveWatch = useCallback((expr: string) => {
    setWatchExpressions((prev) => prev.filter((item) => item !== expr));
  }, []);

  const handleChangeInputMode = useCallback(
    (mode: 'stdin' | 'testcases') => {
      updateTabById(activeTabIdRef.current, (t) => ({
        ...t,
        inputMode: mode,
        testCases:
          t.testCases && t.testCases.length > 0
            ? t.testCases
            : buildDefaultTestCases(t.languageId),
      }));
    },
    [updateTabById],
  );

  const handleAddTestCase = useCallback(() => {
    updateTabById(activeTabIdRef.current, (t) => {
      const existing = t.testCases ?? [];
      const nextNum = existing.length + 1;
      const newCase: TestCaseItem = {
        id: `case-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: `Case ${nextNum}`,
        stdin: '',
        expectedOutput: '',
      };
      return {
        ...t,
        inputMode: 'testcases',
        testCases: [...existing, newCase],
      };
    });
  }, [updateTabById]);

  const handleDuplicateTestCase = useCallback(
    (caseId: string) => {
      updateTabById(activeTabIdRef.current, (t) => {
        const existing = t.testCases ?? [];
        const target = existing.find((c) => c.id === caseId);
        if (!target) return t;
        const copy: TestCaseItem = {
          ...target,
          id: `case-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: `${target.name} (Copy)`,
        };
        return { ...t, testCases: [...existing, copy] };
      });
    },
    [updateTabById],
  );

  const handleUpdateTestCase = useCallback(
    (caseId: string, patch: Partial<TestCaseItem>) => {
      updateTabById(activeTabIdRef.current, (t) => ({
        ...t,
        testCases: (t.testCases ?? []).map((c) => (c.id === caseId ? { ...c, ...patch } : c)),
      }));
    },
    [updateTabById],
  );

  const handleDeleteTestCase = useCallback(
    (caseId: string) => {
      updateTabById(activeTabIdRef.current, (t) => {
        const existing = t.testCases ?? [];
        if (existing.length <= 1) return t;
        return {
          ...t,
          testCases: existing.filter((c) => c.id !== caseId),
          testCaseResults: (t.testCaseResults ?? []).filter((r) => r.caseId !== caseId),
        };
      });
    },
    [updateTabById],
  );

  const handleChangeCheckerMode = useCallback(
    (mode: OutputCheckerMode) => {
      updateTabById(activeTabIdRef.current, (t) => ({ ...t, checkerMode: mode }));
    },
    [updateTabById],
  );

  const handleChangeCaseTimeout = useCallback(
    (timeoutMs: number) => {
      updateTabById(activeTabIdRef.current, (t) => ({ ...t, caseTimeoutMs: timeoutMs }));
    },
    [updateTabById],
  );

  const handleImportTestCases = useCallback(
    (imported: TestCaseItem[], replace: boolean) => {
      updateTabById(activeTabIdRef.current, (t) => ({
        ...t,
        testCases: replace ? imported : [...(t.testCases ?? []), ...imported],
        testCaseResults: replace ? [] : t.testCaseResults,
      }));
    },
    [updateTabById],
  );

  const handleReorderTabs = useCallback((fromTabId: string, toTabId: string) => {
    setTabs((prev) => {
      const fromIdx = prev.findIndex((t) => t.id === fromTabId);
      const toIdx = prev.findIndex((t) => t.id === toTabId);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev;
      const next = prev.slice();
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  }, []);

  const handleRunTestCases = useCallback(async () => {
    if (isRunning || isRunningCases || isDebugging) return;
    const cases = activeTab.testCases ?? [];
    if (cases.length === 0) return;

    const targetTabId = activeTab.id;
    const checkerMode: OutputCheckerMode = activeTab.checkerMode ?? 'exact';
    const effectiveTimeoutMs = activeTab.caseTimeoutMs ?? settings.defaultTimeoutMs;
    setIsRunning(true);
    setIsRunningCases(true);
    setIsDebugPlaying(false);
    setOutputCollapsed(false);
    updateTabById(targetTabId, (t) => ({ ...t, debugTrace: null, testCaseResults: [] }));

    const collected: TestCaseRunResult[] = [];
    let lastExecResult: ExecutionResult | null = null;

    try {
      for (const tc of cases) {
        const jobId = `tc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        setActiveJobId(jobId);
        const execResult = await ideBridge.executeProgram({
          jobId,
          languageId: activeLanguage.id,
          code,
          stdin: tc.stdin,
          timeoutMs: effectiveTimeoutMs,
          customCompilerPath: settings.customPaths[activeLanguage.id],
        });
        lastExecResult = execResult;
        const passed =
          execResult.status === 'succeeded' &&
          doesOutputMatchExpected(execResult.stdout, tc.expectedOutput, checkerMode);
        collected.push({
          caseId: tc.id,
          status: execResult.status,
          passed,
          stdout: execResult.stdout,
          stderr: execResult.stderr,
          compileOutput: execResult.compileOutput,
          durationMs: execResult.durationMs,
          errorMessage: execResult.errorMessage,
        });
        updateTabById(targetTabId, (t) => ({
          ...t,
          testCaseResults: [...collected],
          result: execResult,
        }));
        if (execResult.status === 'compile_error' || execResult.status === 'terminated') {
          break;
        }
      }
      if (lastExecResult) {
        const passedCount = collected.filter((r) => r.passed).length;
        const totalDurationMs = collected.reduce((sum, r) => sum + r.durationMs, 0);
        const worstStatus =
          collected.find((r) => r.status === 'compile_error')?.status ??
          collected.find((r) => r.status === 'timed_out')?.status ??
          collected.find((r) => r.status === 'runtime_error')?.status ??
          collected.find((r) => r.status === 'terminated')?.status ??
          lastExecResult.status;
        recordRunHistory({
          id: `hist-tc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          tabId: targetTabId,
          timestamp: new Date().toISOString(),
          languageId: activeLanguage.id,
          status: worstStatus,
          verdict: deriveRunVerdict(worstStatus, { passed: passedCount, total: cases.length }),
          durationMs: totalDurationMs,
          compileDurationMs: lastExecResult.compileDurationMs,
          exitCode: lastExecResult.exitCode,
          code,
          stdin: cases[0]?.stdin ?? '',
          stdout: collected.map((r, i) => `Case ${i + 1}: ${r.passed ? 'PASS' : 'FAIL'}\n${r.stdout}`).join('\n'),
          stderr: lastExecResult.stderr,
          compileOutput: lastExecResult.compileOutput,
          errorMessage: lastExecResult.errorMessage,
          runtimeUsed: lastExecResult.runtimeUsed,
          caseSummary: { passed: passedCount, total: cases.length },
        });
      }
      setBackendMode(ideBridge.getBackendMode());
      setBackendStatus('online');
      setBackendError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test case execution failed.';
      const backendDown = isBackendUnavailableError(err);
      if (backendDown) {
        setBackendMode(ideBridge.getBackendMode());
        setBackendStatus('offline');
        setBackendError(msg);
      }
      if (!lastExecResult) {
        updateTabById(targetTabId, (t) => ({
          ...t,
          result: {
            jobId: `tc-err-${Date.now()}`,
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
      }
    } finally {
      setIsRunning(false);
      setIsRunningCases(false);
      setActiveJobId(null);
    }
  }, [
    isRunning,
    isRunningCases,
    isDebugging,
    activeTab.id,
    activeTab.testCases,
    activeTab.checkerMode,
    activeTab.caseTimeoutMs,
    activeLanguage.id,
    code,
    settings.defaultTimeoutMs,
    settings.customPaths,
    updateTabById,
    recordRunHistory,
  ]);

  const handleRun = useCallback(async () => {
    if (isRunning || isDebugging) return;
    if (activeTab.inputMode === 'testcases' && (activeTab.testCases?.length ?? 0) > 0) {
      await handleRunTestCases();
      return;
    }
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
      recordRunHistory({
        id: `hist-${jobId}`,
        tabId: targetTabId,
        timestamp: new Date().toISOString(),
        languageId: activeLanguage.id,
        status: execResult.status,
        verdict: deriveRunVerdict(execResult.status, null),
        durationMs: execResult.durationMs,
        compileDurationMs: execResult.compileDurationMs,
        exitCode: execResult.exitCode,
        code,
        stdin,
        stdout: execResult.stdout,
        stderr: execResult.stderr,
        compileOutput: execResult.compileOutput,
        errorMessage: execResult.errorMessage,
        runtimeUsed: execResult.runtimeUsed,
        caseSummary: null,
      });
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
    activeTab.inputMode,
    activeTab.testCases,
    handleRunTestCases,
    activeLanguage.id,
    code,
    stdin,
    settings.defaultTimeoutMs,
    settings.customPaths,
    updateTabById,
    recordRunHistory,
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
    const starter = getStarterCodeForLanguage(activeLanguage.id, settings);
    updateTabById(activeTab.id, (t) => ({
      ...t,
      code: starter,
      stdin: activeLanguage.sampleInput,
      activeSnippetId: null,
      savedCodeSnapshot: starter,
      result: null,
      debugTrace: null,
      testCaseResults: [],
    }));
  }, [activeTab.id, activeLanguage, settings, updateTabById]);

  const handleSetCustomStarter = useCallback(
    async (targetLangId: string, starterCode: string) => {
      const nextSettings: AppSettings = {
        ...settings,
        customStarterCode: {
          ...(settings.customStarterCode ?? {}),
          [targetLangId]: starterCode,
        },
      };
      setSettings(nextSettings);
      persistCachedSettings(nextSettings);
      try {
        const saved = await ideBridge.saveSettings(nextSettings);
        setSettings(saved);
        persistCachedSettings(saved);
      } catch {
        // local cache already updated
      }
    },
    [settings],
  );

  const handleResetCustomStarter = useCallback(
    async (targetLangId: string) => {
      const nextStarters = { ...(settings.customStarterCode ?? {}) };
      delete nextStarters[targetLangId];
      const nextSettings: AppSettings = {
        ...settings,
        customStarterCode: nextStarters,
      };
      setSettings(nextSettings);
      persistCachedSettings(nextSettings);
      try {
        const saved = await ideBridge.saveSettings(nextSettings);
        setSettings(saved);
        persistCachedSettings(saved);
      } catch {
        // local cache already updated
      }
    },
    [settings],
  );

  const handleOpenTemplate = useCallback(
    (tpl: SnippetTemplate) => {
      const nextIndex = tabs.reduce((max, t) => Math.max(max, t.index), 0) + 1;
      const tplTab = createTab(
        nextIndex,
        tpl.languageId,
        {
          code: tpl.code,
          stdin: tpl.stdin,
          savedCodeSnapshot: tpl.code,
          activeSnippetId: null,
          inputMode: tpl.expectedOutput ? 'testcases' : 'stdin',
          testCases: [
            {
              id: 'case-1',
              name: 'Sample Case',
              stdin: tpl.stdin,
              expectedOutput: tpl.expectedOutput,
            },
          ],
          testCaseResults: [],
          result: null,
        },
        settings.customStarterCode,
      );
      setTabs((prev) => [...prev, tplTab]);
      setActiveTabId(tplTab.id);
      setSnippetsOpen(false);
    },
    [tabs, settings.customStarterCode],
  );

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

  const handleOpenSnippets = useCallback(() => setSnippetsOpen(true), []);
  const handleSelectTab = useCallback((id: string) => {
    setIsDebugPlaying(false);
    setActiveTabId(id);
  }, []);
  const handleAddTabAction = useCallback(() => {
    handleAddTab();
  }, [handleAddTab]);
  const handleCodeChange = useCallback(
    (val: string) => {
      setIsDebugPlaying(false);
      updateTabById(activeTabIdRef.current, (t) => ({ ...t, code: val, debugTrace: null }));
    },
    [updateTabById],
  );
  const handleStdinChange = useCallback(
    (val: string) => {
      updateTabById(activeTabIdRef.current, (t) => ({ ...t, stdin: val }));
    },
    [updateTabById],
  );
  const handleStdinClear = useCallback(() => {
    updateTabById(activeTabIdRef.current, (t) => ({ ...t, stdin: '' }));
  }, [updateTabById]);
  const handleOutputClear = useCallback(() => {
    updateTabById(activeTabIdRef.current, (t) => ({
      ...t,
      result: null,
      testCaseResults: [],
    }));
  }, [updateTabById]);
  const handleToggleFullscreen = useCallback(() => setIsFullscreenEditor((v) => !v), []);
  const handleToggleInputCollapse = useCallback(() => setInputCollapsed((c) => !c), []);
  const handleToggleOutputCollapse = useCallback(() => setOutputCollapsed((c) => !c), []);
  const handleCursorChange = useCallback(
    (line: number, column: number) => setCursor({ line, column }),
    [],
  );
  const handleStepFirst = useCallback(() => {
    setIsDebugPlaying(false);
    setDebugStepByTab((prev) => ({ ...prev, [activeTabIdRef.current]: 0 }));
  }, []);
  const handleStepBackward = useCallback(() => {
    setIsDebugPlaying(false);
    setDebugStepByTab((prev) => ({
      ...prev,
      [activeTabIdRef.current]: Math.max(0, (prev[activeTabIdRef.current] ?? 0) - 1),
    }));
  }, []);
  const handleStepForward = useCallback(() => {
    setIsDebugPlaying(false);
    const maxIdx = Math.max(0, (activeDebugTrace?.steps.length ?? 1) - 1);
    setDebugStepByTab((prev) => ({
      ...prev,
      [activeTabIdRef.current]: Math.min(maxIdx, (prev[activeTabIdRef.current] ?? 0) + 1),
    }));
  }, [activeDebugTrace]);
  const handleStepLast = useCallback(() => {
    setIsDebugPlaying(false);
    const maxIdx = Math.max(0, (activeDebugTrace?.steps.length ?? 1) - 1);
    setDebugStepByTab((prev) => ({ ...prev, [activeTabIdRef.current]: maxIdx }));
  }, [activeDebugTrace]);
  const handleToggleDebugPlay = useCallback(() => {
    if (!activeDebugTrace || activeDebugTrace.steps.length === 0) return;
    const maxIdx = activeDebugTrace.steps.length - 1;
    if (!isDebugPlaying && activeDebugStepIndex >= maxIdx) {
      setDebugStepByTab((prev) => ({ ...prev, [activeTabIdRef.current]: 0 }));
    }
    setIsDebugPlaying((p) => !p);
  }, [activeDebugTrace, isDebugPlaying, activeDebugStepIndex]);
  const handleChangeDebugSpeed = useCallback((ms: number) => setDebugSpeedMs(ms), []);
  const handleSelectDebugStep = useCallback((stepIdx: number) => {
    setIsDebugPlaying(false);
    setDebugStepByTab((prev) => ({ ...prev, [activeTabIdRef.current]: stepIdx }));
  }, []);
  const handleRetryBackend = useCallback(() => {
    void loadBackendData(true);
  }, [loadBackendData]);

  const handleToggleVimMode = useCallback(async () => {
    const nextSettings: AppSettings = { ...settings, vimMode: !settings.vimMode };
    setSettings(nextSettings);
    persistCachedSettings(nextSettings);
    try {
      const saved = await ideBridge.saveSettings(nextSettings);
      setSettings(saved);
      persistCachedSettings(saved);
    } catch {
      // local cache already updated
    }
  }, [settings]);

  const handleOpenStressTester = useCallback(() => {
    setStressModalOpen(true);
  }, []);

  const handleLoadCounterexampleInput = useCallback(
    (inputText: string) => {
      updateTabById(activeTabIdRef.current, (t) => ({
        ...t,
        inputMode: 'stdin',
        stdin: inputText,
      }));
    },
    [updateTabById],
  );

  const handleAddCounterexampleTestCase = useCallback(
    (inputText: string, expectedOutput: string, label: string) => {
      updateTabById(activeTabIdRef.current, (t) => {
        const existing = t.testCases ?? [];
        const newCase: TestCaseItem = {
          id: `case-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: label,
          stdin: inputText,
          expectedOutput,
        };
        return {
          ...t,
          inputMode: 'testcases',
          testCases: [...existing, newCase],
        };
      });
    },
    [updateTabById],
  );

  // Global Command Palette shortcut (Ctrl/Cmd + K or Ctrl/Cmd + Shift + P)
  useEffect(() => {
    if (viewMode !== 'ide') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const isCmdOrCtrl = e.ctrlKey || e.metaKey;
      if (!isCmdOrCtrl) return;
      if (e.key.toLowerCase() === 'k' || (e.shiftKey && e.key.toLowerCase() === 'p')) {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [viewMode]);

  const commandPaletteActions = useMemo<CommandPaletteAction[]>(() => {
    const base: CommandPaletteAction[] = [
      {
        id: 'run-code',
        title: 'Run Code',
        subtitle: `Execute active ${activeLanguage.name} buffer`,
        category: 'Execution',
        shortcut: 'Ctrl+Enter',
        keywords: ['execute', 'compile', 'start'],
        run: () => void handleRun(),
      },
      {
        id: 'debug-code',
        title: 'Step-by-Step Debug Trace',
        subtitle: 'Inspect line-by-line execution, variables, and call stack',
        category: 'Execution',
        keywords: ['debugger', 'step', 'breakpoints'],
        run: () => void handleDebug(),
      },
      ...(isRunning || isDebugging
        ? [
            {
              id: 'stop-exec',
              title: 'Stop Active Execution',
              subtitle: 'Terminate running worker or process immediately',
              category: 'Execution',
              keywords: ['cancel', 'abort', 'kill'],
              run: () => void handleStop(),
            },
          ]
        : []),
      {
        id: 'run-test-cases',
        title: 'Run All Test Cases',
        subtitle: `Execute ${activeTab.testCases?.length ?? 0} saved test case(s)`,
        category: 'Execution',
        keywords: ['tests', 'judge', 'verify'],
        run: () => {
          handleChangeInputMode('testcases');
          void handleRunTestCases();
        },
      },
      {
        id: 'open-stress-tester',
        title: 'Open Stress Tester (Counterexample Finder)',
        subtitle: 'Run target vs brute-force reference across randomized inputs',
        category: 'Tools',
        keywords: ['competitive', 'generator', 'random', 'brute', 'hack'],
        run: handleOpenStressTester,
      },
      {
        id: 'toggle-vim',
        title: settings.vimMode ? 'Disable Vim Keybindings' : 'Enable Vim Keybindings',
        subtitle: settings.vimMode
          ? 'Currently ON (Normal / Insert / Visual / :)'
          : 'Switch editor to modal Vim motions & commands',
        category: 'Editor',
        keywords: ['vim', 'modal', 'keybindings', 'hjkl'],
        run: () => void handleToggleVimMode(),
      },
      {
        id: 'toggle-fullscreen',
        title: isFullscreenEditor ? 'Exit Fullscreen Editor' : 'Fullscreen Editor',
        category: 'View',
        keywords: ['zen', 'focus', 'maximize'],
        run: handleToggleFullscreen,
      },
      {
        id: 'new-tab',
        title: 'New Scratchpad Tab',
        category: 'Workspace',
        keywords: ['tab', 'scratchpad', 'file', 'create'],
        run: handleAddTabAction,
      },
      {
        id: 'duplicate-tab',
        title: 'Duplicate Active Tab',
        category: 'Workspace',
        keywords: ['tab', 'clone', 'copy', 'scratchpad'],
        run: () => handleDuplicateTab(activeTab.id),
      },
      ...(tabs.length > 1
        ? [
            {
              id: 'close-tab',
              title: 'Close Active Tab',
              category: 'Workspace',
              run: () => handleCloseTab(activeTab.id),
            },
            {
              id: 'close-other-tabs',
              title: 'Close Other Tabs',
              category: 'Workspace',
              keywords: ['tab', 'cleanup'],
              run: () => handleCloseOtherTabs(activeTab.id),
            },
          ]
        : []),
      {
        id: 'save-snippet',
        title: 'Save Snippet',
        shortcut: 'Ctrl+S',
        category: 'Workspace',
        keywords: ['bookmark', 'library'],
        run: () => void handleSaveShortcut(),
      },
      {
        id: 'open-snippets',
        title: 'Open Code Snippets & Templates',
        category: 'Workspace',
        keywords: ['drawer', 'templates', 'saved'],
        run: handleOpenSnippets,
      },
      {
        id: 'reset-code',
        title: 'Reset Active Tab to Starter Template',
        category: 'Editor',
        run: handleReset,
      },
      ...(activeTab.breakpoints && activeTab.breakpoints.length > 0
        ? [
            {
              id: 'clear-breakpoints',
              title: `Clear All Breakpoints (${activeTab.breakpoints.length})`,
              category: 'Execution',
              run: handleClearBreakpoints,
            },
          ]
        : []),
      {
        id: 'open-settings',
        title: 'Open Editor & Storage Settings',
        category: 'Settings',
        keywords: ['font', 'theme', 'preferences'],
        run: () => setSettingsModal({ open: true, tab: 'settings' }),
      },
      {
        id: 'open-runtimes',
        title: 'Inspect & Install Language Runtimes',
        category: 'Settings',
        keywords: ['compiler', 'gcc', 'python', 'offline'],
        run: openRuntimesModal,
      },
      {
        id: 'check-updates',
        title: 'Check for App Updates',
        category: 'Settings',
        run: () => {
          setSettingsModal({ open: true, tab: 'updates' });
          void handleCheckForUpdates();
        },
      },
      ...(['dark', 'midnight', 'high-contrast', 'light'] as const).map((themeOpt) => ({
        id: `theme-${themeOpt}`,
        title: `Switch Theme: ${themeOpt.replace('-', ' ')}`,
        category: 'Theme',
        keywords: ['color', 'appearance'],
        run: async () => {
          const nextSettings = { ...settings, theme: themeOpt };
          setSettings(nextSettings);
          persistCachedSettings(nextSettings);
          try {
            const saved = await ideBridge.saveSettings(nextSettings);
            setSettings(saved);
            persistCachedSettings(saved);
          } catch {
            // local cache updated
          }
        },
      })),
      ...LANGUAGES.map((lang) => ({
        id: `lang-${lang.id}`,
        title: `Switch Language: ${lang.name}`,
        subtitle: lang.runtimeLabel,
        category: 'Language',
        keywords: [lang.id, lang.shortName, ...lang.aliases],
        run: () => void handleSelectLanguage(lang.id),
      })),
    ];
    return base;
  }, [
    activeLanguage.name,
    activeTab.id,
    activeTab.breakpoints,
    activeTab.testCases?.length,
    tabs.length,
    isRunning,
    isDebugging,
    isFullscreenEditor,
    settings,
    handleRun,
    handleDebug,
    handleStop,
    handleChangeInputMode,
    handleRunTestCases,
    handleOpenStressTester,
    handleToggleVimMode,
    handleToggleFullscreen,
    handleAddTabAction,
    handleDuplicateTab,
    handleCloseTab,
    handleCloseOtherTabs,
    handleSaveShortcut,
    handleOpenSnippets,
    handleReset,
    handleClearBreakpoints,
    openRuntimesModal,
    handleCheckForUpdates,
    handleSelectLanguage,
  ]);

  const languageSelectorElement = useMemo(
    () => (
      <LanguageSelector
        selectedLanguageId={languageId}
        runtimes={runtimes}
        backendStatus={backendStatus}
        recentLanguageIds={recentLanguageIds}
        onSelect={handleSelectLanguage}
      />
    ),
    [languageId, runtimes, backendStatus, recentLanguageIds, handleSelectLanguage],
  );

  const bottomToolbarElement = useMemo(
    () => (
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
        onSaveSnippet={handleOpenSnippets}
        onOpenRuntimes={openRuntimesModal}
      />
    ),
    [
      activeLanguage,
      runtimes,
      backendStatus,
      isRunning,
      isDebugging,
      activeDebugTrace,
      result,
      cursor,
      handleRun,
      handleDebug,
      handleStop,
      handleOpenSnippets,
      openRuntimesModal,
    ],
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
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            title="Command Palette (Ctrl/Cmd + K)"
            className="flex items-center gap-1.5 px-2 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)]/70 text-xs font-medium text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors whitespace-nowrap shrink-0"
          >
            <Command className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden md:inline">Commands</span>
            <kbd className="hidden lg:inline px-1 py-0.2 text-[10px] font-mono rounded bg-[var(--cf-bg-panel)] border border-[var(--cf-border)]">
              Ctrl+K
            </kbd>
          </button>

          <button
            type="button"
            onClick={handleOpenStressTester}
            title="Competitive Programming Stress Tester"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-amber-300 hover:text-amber-200 hover:bg-amber-500/10 border border-amber-500/30 transition-colors whitespace-nowrap shrink-0"
          >
            <Swords className="w-3.5 h-3.5" />
            <span>Stress Test</span>
          </button>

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
            breakpoints={activeTab.breakpoints ?? []}
            onToggleBreakpoint={handleToggleBreakpoint}
            onJumpNextBreakpoint={handleJumpNextBreakpoint}
            onClearBreakpoints={handleClearBreakpoints}
            onSelectTab={handleSelectTab}
            onAddTab={handleAddTabAction}
            onCloseTab={handleCloseTab}
            onRenameTab={handleRenameTab}
            onDuplicateTab={handleDuplicateTab}
            onReorderTabs={handleReorderTabs}
            onChange={handleCodeChange}
            onSave={handleSaveShortcut}
            onReset={handleReset}
            onToggleFullscreen={handleToggleFullscreen}
            onCursorChange={handleCursorChange}
            onRunShortcut={handleRun}
            onStepFirst={handleStepFirst}
            onStepBackward={handleStepBackward}
            onStepForward={handleStepForward}
            onStepLast={handleStepLast}
            onToggleDebugPlay={handleToggleDebugPlay}
            onChangeDebugSpeed={handleChangeDebugSpeed}
            onSelectDebugStep={handleSelectDebugStep}
            onExitDebug={handleExitDebug}
            onToggleVimMode={() => void handleToggleVimMode()}
            jumpTarget={jumpTarget}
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
                inputMode={activeTab.inputMode ?? 'stdin'}
                checkerMode={activeTab.checkerMode ?? 'exact'}
                caseTimeoutMs={activeTab.caseTimeoutMs ?? settings.defaultTimeoutMs}
                testCases={activeTab.testCases ?? []}
                testCaseResults={activeTab.testCaseResults ?? []}
                isRunningCases={isRunningCases}
                onToggleCollapse={handleToggleInputCollapse}
                onChange={handleStdinChange}
                onClear={handleStdinClear}
                onChangeInputMode={handleChangeInputMode}
                onChangeCheckerMode={handleChangeCheckerMode}
                onChangeCaseTimeout={handleChangeCaseTimeout}
                onAddTestCase={handleAddTestCase}
                onDuplicateTestCase={handleDuplicateTestCase}
                onUpdateTestCase={handleUpdateTestCase}
                onDeleteTestCase={handleDeleteTestCase}
                onImportTestCases={handleImportTestCases}
                onRunTestCases={handleRunTestCases}
                onOpenStressTester={handleOpenStressTester}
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
                isInstallingRuntime={installingLanguageId === activeLanguage.id}
                installResult={installResults[activeLanguage.id]}
                runtimeProgress={
                  runtimeProgress?.languageId === activeLanguage.id ? runtimeProgress : null
                }
                collapsed={outputCollapsed}
                watchExpressions={watchExpressions}
                onAddWatch={handleAddWatch}
                onRemoveWatch={handleRemoveWatch}
                inputMode={activeTab.inputMode ?? 'stdin'}
                checkerMode={activeTab.checkerMode ?? 'exact'}
                testCases={activeTab.testCases ?? []}
                testCaseResults={activeTab.testCaseResults ?? []}
                isRunningCases={isRunningCases}
                onToggleCollapse={handleToggleOutputCollapse}
                onClear={handleOutputClear}
                onExitDebug={handleExitDebug}
                onInstallRuntime={handleInstallRuntime}
                onOpenRuntimes={openRuntimesModal}
                onRetryBackend={handleRetryBackend}
                onJumpToLine={handleJumpToLine}
                code={code}
                onApplyQuickFix={handleApplyQuickFix}
                runHistory={runHistoryByTab[activeTab.id] ?? []}
                onRestoreHistoryCode={handleRestoreHistoryCode}
                onDeleteHistoryEntry={handleDeleteHistoryEntry}
                onClearHistory={handleClearHistory}
                undoBanner={activeUndoBanner}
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
        customStarterCode={settings.customStarterCode}
        onClose={() => setSnippetsOpen(false)}
        onOpenTemplate={handleOpenTemplate}
        onSetCustomStarter={handleSetCustomStarter}
        onResetCustomStarter={handleResetCustomStarter}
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

      {/* Competitive Programming Stress Tester */}
      <StressTestModal
        open={stressModalOpen}
        tabs={tabs}
        activeTabId={activeTab.id}
        draft={stressDraft}
        onChangeDraft={setStressDraft}
        onClose={() => setStressModalOpen(false)}
        onLoadCounterexampleInput={handleLoadCounterexampleInput}
        onAddCounterexampleTestCase={handleAddCounterexampleTestCase}
      />

      {/* Keyboard-First Command Palette (Ctrl/Cmd+K) */}
      <CommandPalette
        open={commandPaletteOpen}
        actions={commandPaletteActions}
        onClose={() => setCommandPaletteOpen(false)}
      />
    </div>
  );
}
