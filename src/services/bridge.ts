import type {
  AppSettings,
  AppUpdateCheckResult,
  DebugTraceResult,
  ExecutionRequest,
  ExecutionResult,
  RuntimeInstallResult,
  RuntimeStatus,
  Snippet,
  SnippetBackupPayload,
  SnippetFolder,
  SystemStorageInfo,
} from '../types/ide';
import { LANGUAGE_MAP } from '../data/languages';
import {
  checkServiceWorkerForUpdate,
  getClientAppVersion,
} from '../utils/appVersion';
import {
  cancelBrowserExecution,
  debugInBrowser,
  executeInBrowser,
  getBrowserBuiltinRuntimes,
  isBrowserBuiltinLanguage,
  markBrowserRuntimeDownloaded,
  unmarkBrowserRuntimeDownloaded,
} from '../utils/browserRuntime';
import {
  resolveDirectRuntimeDownload,
  triggerBrowserDirectDownload,
} from '../utils/runtimeDirectDownloads';
import { normalizeRuntimeList, normalizeRuntimeStatus } from '../utils/runtimeStatus';

const LOCAL_SNIPPETS_KEY = 'codeforge_offline_snippets_v1';
const LOCAL_FOLDERS_KEY = 'codeforge_offline_folders_v1';
const LOCAL_RECENTS_KEY = 'codeforge_offline_recents_v1';
const LOCAL_SETTINGS_KEY = 'codeforge_app_settings_v1';
const LOCAL_COMPANION_URL_KEY = 'codeforge_local_server_url_v1';
const DEFAULT_COMPANION_URL = 'http://localhost:3000';

const DEFAULT_SETTINGS_FALLBACK: AppSettings = {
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

function sanitizeLoopbackCompanionUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isLoopback =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]';
    if (!isLoopback || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
      throw new Error('Local companion server URL must use http://localhost or http://127.0.0.1.');
    }
    return parsed.origin;
  } catch (err) {
    if (err instanceof Error && err.message.includes('Local companion')) throw err;
    throw new Error('Invalid local companion URL (expected e.g. http://localhost:3000).');
  }
}

let activeCompanionBaseUrl = '';

function readJsonStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function readLocalSettings(): AppSettings {
  const parsed = readJsonStorage<Partial<AppSettings>>(LOCAL_SETTINGS_KEY, {});
  return {
    ...DEFAULT_SETTINGS_FALLBACK,
    ...parsed,
    customPaths: {
      ...DEFAULT_SETTINGS_FALLBACK.customPaths,
      ...(parsed.customPaths && typeof parsed.customPaths === 'object' ? parsed.customPaths : {}),
    },
    customStarterCode: {
      ...DEFAULT_SETTINGS_FALLBACK.customStarterCode,
      ...(parsed.customStarterCode && typeof parsed.customStarterCode === 'object'
        ? parsed.customStarterCode
        : {}),
    },
  };
}

function writeLocalSettings(settings: AppSettings): AppSettings {
  const merged: AppSettings = {
    ...DEFAULT_SETTINGS_FALLBACK,
    ...settings,
    customPaths: {
      ...DEFAULT_SETTINGS_FALLBACK.customPaths,
      ...(settings.customPaths && typeof settings.customPaths === 'object' ? settings.customPaths : {}),
    },
    customStarterCode: {
      ...DEFAULT_SETTINGS_FALLBACK.customStarterCode,
      ...(settings.customStarterCode && typeof settings.customStarterCode === 'object'
        ? settings.customStarterCode
        : {}),
    },
  };
  writeJsonStorage(LOCAL_SETTINGS_KEY, merged);
  return merged;
}

function getBrowserSystemInfo(): SystemStorageInfo {
  const platform =
    typeof navigator !== 'undefined' && navigator.platform ? navigator.platform : 'browser';
  return {
    databasePath: 'Browser LocalStorage',
    tempDirectory: 'In-Browser Sandbox',
    tempEntryCount: 0,
    tempSizeBytes: 0,
    platform,
    arch: 'wasm/js',
    backendKind: 'browser-builtin',
  };
}

let cachedBackendMode: 'checking' | 'native' | 'browser-builtin' = 'checking';
let detectInFlightPromise: Promise<RuntimeStatus[]> | null = null;

function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

function isCurrentOriginLoopback(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function isBrowserNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isKnownBrowserOfflineMode(): boolean {
  if (isTauriRuntime()) return false;
  if (cachedBackendMode === 'browser-builtin') return true;
  if (isBrowserNavigatorOffline() && !activeCompanionBaseUrl && !isCurrentOriginLoopback()) {
    return true;
  }
  return false;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export class BackendUnavailableError extends Error {
  public readonly isBackendUnavailable = true;
  public readonly statusCode: number;

  constructor(message: string, statusCode = 0) {
    super(message);
    this.name = 'BackendUnavailableError';
    this.statusCode = statusCode;
  }
}

export function isBackendUnavailableError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'isBackendUnavailable' in err &&
      (err as { isBackendUnavailable?: unknown }).isBackendUnavailable === true,
  );
}

async function httpJson<T>(
  url: string,
  options?: RequestInit,
  timeoutMs = 12_000,
): Promise<T> {
  const targetUrl =
    url.startsWith('/api/') && activeCompanionBaseUrl ? `${activeCompanionBaseUrl}${url}` : url;
  const controller = new AbortController();
  const timer =
    timeoutMs > 0 ? globalThis.setTimeout(() => controller.abort(), timeoutMs) : null;

  let res: Response;
  try {
    res = await fetch(targetUrl, {
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      ...options,
    });
  } catch (err) {
    if (url.startsWith('/api/') && activeCompanionBaseUrl) {
      activeCompanionBaseUrl = '';
    }
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    throw new BackendUnavailableError(
      isTimeout
        ? 'Local compiler server timed out while responding. Ensure CodeForge is running locally or open the desktop app.'
        : 'Unable to reach the local compiler server. Start CodeForge locally (npm start) or open the native desktop app to compile and run code.',
      0,
    );
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
  }

  const rawText = await res.text();
  const trimmed = rawText.trim();
  const looksLikeJson = trimmed.startsWith('{') || trimmed.startsWith('[');

  if (!looksLikeJson) {
    if (
      res.status === 404 ||
      res.status === 502 ||
      res.status === 503 ||
      /the page could not be found|<!doctype html|<html/i.test(trimmed)
    ) {
      throw new BackendUnavailableError(
        'The local compiler backend is unavailable on this host (HTTP ' +
          res.status +
          '). Open CodeForge from your active dev server, run locally via the Portable Bundle (npm start), or use the native desktop app.',
        res.status,
      );
    }
    throw new Error(trimmed.slice(0, 200) || `Server returned non-JSON response (${res.status})`);
  }

  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    throw new Error(`Invalid JSON response from server (${res.status})`);
  }

  if (!res.ok) {
    throw new Error(
      (data as { error?: string })?.error || `Request failed (${res.status})`,
    );
  }
  return data as T;
}

async function installInBrowserMode(languageId: string): Promise<RuntimeInstallResult> {
  cachedBackendMode = 'browser-builtin';
  const builtinRuntimes = getBrowserBuiltinRuntimes();
  const rt = builtinRuntimes.find((r) => r.languageId === languageId)!;
  if (isBrowserBuiltinLanguage(languageId)) {
    return {
      languageId,
      success: true,
      alreadyInstalled: true,
      method: 'built-in',
      logs: `${LANGUAGE_MAP[languageId]?.name ?? languageId} is already built into CodeForge and ready to run.`,
      errorMessage: null,
      runtime: rt,
    };
  }
  const download = await resolveDirectRuntimeDownload(languageId);
  triggerBrowserDirectDownload(download.url, download.filename);
  const updatedRt = markBrowserRuntimeDownloaded(languageId, {
    filename: download.filename,
    osLabel: download.osLabel,
    url: download.url,
  });
  return {
    languageId,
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
}

function uninstallInBrowserMode(languageId: string): RuntimeInstallResult {
  cachedBackendMode = 'browser-builtin';
  if (isBrowserBuiltinLanguage(languageId)) {
    const rt = getBrowserBuiltinRuntimes().find((r) => r.languageId === languageId)!;
    return {
      languageId,
      success: false,
      action: 'uninstall',
      method: 'built-in',
      logs: '',
      errorMessage: `${LANGUAGE_MAP[languageId]?.name ?? languageId} is built into CodeForge and cannot be uninstalled.`,
      runtime: rt,
    };
  }
  const updatedRt = unmarkBrowserRuntimeDownloaded(languageId);
  return {
    languageId,
    success: true,
    action: 'uninstall',
    method: 'browser-remove',
    logs: `Removed ${LANGUAGE_MAP[languageId]?.name ?? languageId} runtime entry.`,
    errorMessage: null,
    runtime: updatedRt,
  };
}

function executeInBrowserOrThrow(request: ExecutionRequest): Promise<ExecutionResult> {
  cachedBackendMode = 'browser-builtin';
  if (isBrowserBuiltinLanguage(request.languageId)) {
    return executeInBrowser(request);
  }
  return Promise.reject(
    new BackendUnavailableError(
      `${LANGUAGE_MAP[request.languageId]?.name ?? request.languageId} requires the local CodeForge server or desktop app to compile and run.`,
      0,
    ),
  );
}

function debugInBrowserOrThrow(request: ExecutionRequest): Promise<DebugTraceResult> {
  cachedBackendMode = 'browser-builtin';
  if (isBrowserBuiltinLanguage(request.languageId)) {
    return debugInBrowser(request);
  }
  return Promise.reject(
    new BackendUnavailableError(
      `${LANGUAGE_MAP[request.languageId]?.name ?? request.languageId} debugging requires the local CodeForge server or desktop app.`,
      0,
    ),
  );
}

function recordLocalRecentLanguage(languageId: string): string[] {
  const current = readJsonStorage<string[]>(LOCAL_RECENTS_KEY, ['cpp', 'python']);
  const next = [languageId, ...current.filter((id) => id !== languageId)].slice(0, 8);
  writeJsonStorage(LOCAL_RECENTS_KEY, next);
  return next;
}

function createLocalSnippet(input: {
  title: string;
  languageId: string;
  code: string;
  stdin: string;
  description: string;
  tags: string[];
  folderId: string | null;
}): Snippet {
  const now = new Date().toISOString();
  const snippet: Snippet = {
    id: `snp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: input.title,
    languageId: input.languageId,
    code: input.code,
    stdin: input.stdin,
    description: input.description,
    tags: input.tags,
    folderId: input.folderId,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
  };
  const snippets = readJsonStorage<Snippet[]>(LOCAL_SNIPPETS_KEY, []);
  writeJsonStorage(LOCAL_SNIPPETS_KEY, [snippet, ...snippets]);
  return snippet;
}

function exportLocalBackup(): SnippetBackupPayload {
  const cachedSettings = readJsonStorage<AppSettings | undefined>(LOCAL_SETTINGS_KEY, undefined);
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    folders: readJsonStorage<SnippetFolder[]>(LOCAL_FOLDERS_KEY, []),
    snippets: readJsonStorage<Snippet[]>(LOCAL_SNIPPETS_KEY, []),
    ...(cachedSettings ? { settings: cachedSettings } : {}),
  };
}

function restoreLocalBackup(backup: SnippetBackupPayload): {
  foldersRestored: number;
  snippetsRestored: number;
  settingsRestored: boolean;
} {
  const folders = Array.isArray(backup.folders) ? backup.folders : [];
  const snippets = Array.isArray(backup.snippets) ? backup.snippets : [];
  writeJsonStorage(LOCAL_FOLDERS_KEY, folders);
  writeJsonStorage(LOCAL_SNIPPETS_KEY, snippets);
  let settingsRestored = false;
  if (backup.settings && typeof backup.settings === 'object') {
    writeLocalSettings(backup.settings);
    settingsRestored = true;
  }
  return {
    foldersRestored: folders.length,
    snippetsRestored: snippets.length,
    settingsRestored,
  };
}

export const ideBridge = {
  isDesktop(): boolean {
    return isTauriRuntime();
  },

  getBackendMode(): 'checking' | 'native' | 'browser-builtin' {
    return cachedBackendMode;
  },

  resetConnectionCache(): void {
    cachedBackendMode = 'checking';
    activeCompanionBaseUrl = '';
    detectInFlightPromise = null;
  },

  getLocalServerUrl(): string {
    if (typeof window === 'undefined') return DEFAULT_COMPANION_URL;
    return window.localStorage.getItem(LOCAL_COMPANION_URL_KEY) || DEFAULT_COMPANION_URL;
  },

  getActiveCompanionUrl(): string {
    return activeCompanionBaseUrl;
  },

  setLocalServerUrl(url: string): string {
    const sanitized = url.trim() ? sanitizeLoopbackCompanionUrl(url) : DEFAULT_COMPANION_URL;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCAL_COMPANION_URL_KEY, sanitized);
    }
    return sanitized;
  },

  async detectRuntimes(refresh = false): Promise<RuntimeStatus[]> {
    if (isTauriRuntime()) {
      cachedBackendMode = 'native';
      const raw = await tauriInvoke<unknown>('detect_runtimes', { refresh });
      return normalizeRuntimeList(raw);
    }

    if (!refresh && isKnownBrowserOfflineMode()) {
      cachedBackendMode = 'browser-builtin';
      return getBrowserBuiltinRuntimes();
    }

    if (!refresh && detectInFlightPromise) {
      return detectInFlightPromise;
    }

    const probePromise = (async () => {
      try {
        const data = await httpJson<unknown>(
          `/api/runtimes${refresh ? '?refresh=1' : ''}`,
          undefined,
          refresh ? 2500 : 1800,
        );
        cachedBackendMode = 'native';
        return normalizeRuntimeList(data);
      } catch (err) {
        if (isBackendUnavailableError(err)) {
          const configuredCompanion = this.getLocalServerUrl();
          const canProbeCompanion =
            typeof window !== 'undefined' &&
            Boolean(configuredCompanion) &&
            configuredCompanion !== window.location.origin &&
            (refresh || !isBrowserNavigatorOffline() || isCurrentOriginLoopback());

          if (canProbeCompanion) {
            try {
              const companionData = await httpJson<unknown>(
                `${configuredCompanion}/api/runtimes${refresh ? '?refresh=1' : ''}`,
                undefined,
                refresh ? 1100 : 700,
              );
              activeCompanionBaseUrl = configuredCompanion;
              cachedBackendMode = 'native';
              return normalizeRuntimeList(companionData);
            } catch {
              activeCompanionBaseUrl = '';
            }
          }
          cachedBackendMode = 'browser-builtin';
          return getBrowserBuiltinRuntimes();
        }
        throw err;
      }
    })();

    if (!refresh) {
      detectInFlightPromise = probePromise.finally(() => {
        if (detectInFlightPromise === probePromise) {
          detectInFlightPromise = null;
        }
      });
      return detectInFlightPromise;
    }

    return probePromise;
  },

  async installRuntime(languageId: string): Promise<RuntimeInstallResult> {
    if (isTauriRuntime()) {
      const res = await tauriInvoke<RuntimeInstallResult>('install_runtime', { languageId });
      const normalized = normalizeRuntimeStatus(res.runtime);
      return normalized ? { ...res, runtime: normalized } : res;
    }
    if (isKnownBrowserOfflineMode()) {
      return installInBrowserMode(languageId);
    }
    try {
      const data = await httpJson<{ installResult: RuntimeInstallResult }>(
        '/api/runtimes/install',
        {
          method: 'POST',
          body: JSON.stringify({ languageId }),
        },
        300_000,
      );
      cachedBackendMode = 'native';
      const normalized = normalizeRuntimeStatus(data.installResult?.runtime);
      return normalized
        ? { ...data.installResult, runtime: normalized }
        : data.installResult;
    } catch (err) {
      if (!isBackendUnavailableError(err)) throw err;
      return installInBrowserMode(languageId);
    }
  },

  async uninstallRuntime(languageId: string): Promise<RuntimeInstallResult> {
    if (isTauriRuntime()) {
      const res = await tauriInvoke<RuntimeInstallResult>('uninstall_runtime', { languageId });
      const normalized = normalizeRuntimeStatus(res.runtime);
      return normalized ? { ...res, action: 'uninstall', runtime: normalized } : { ...res, action: 'uninstall' };
    }
    if (isKnownBrowserOfflineMode()) {
      return uninstallInBrowserMode(languageId);
    }
    try {
      const data = await httpJson<{ installResult: RuntimeInstallResult }>(
        '/api/runtimes/uninstall',
        {
          method: 'POST',
          body: JSON.stringify({ languageId }),
        },
        300_000,
      );
      cachedBackendMode = 'native';
      const normalized = normalizeRuntimeStatus(data.installResult?.runtime);
      return normalized
        ? { ...data.installResult, action: 'uninstall', runtime: normalized }
        : { ...data.installResult, action: 'uninstall' };
    } catch (err) {
      if (!isBackendUnavailableError(err)) throw err;
      return uninstallInBrowserMode(languageId);
    }
  },

  async executeProgram(request: ExecutionRequest): Promise<ExecutionResult> {
    if (isTauriRuntime()) {
      return tauriInvoke<ExecutionResult>('execute_program', { request });
    }
    if (isKnownBrowserOfflineMode()) {
      return executeInBrowserOrThrow(request);
    }
    try {
      const data = await httpJson<{ result: ExecutionResult }>(
        '/api/execute',
        {
          method: 'POST',
          body: JSON.stringify(request),
        },
        90_000,
      );
      cachedBackendMode = 'native';
      return data.result;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        return executeInBrowserOrThrow(request);
      }
      throw err;
    }
  },

  async debugProgram(request: ExecutionRequest): Promise<DebugTraceResult> {
    if (isKnownBrowserOfflineMode()) {
      return debugInBrowserOrThrow(request);
    }
    try {
      const data = await httpJson<{ trace: DebugTraceResult }>(
        '/api/debug',
        {
          method: 'POST',
          body: JSON.stringify(request),
        },
        90_000,
      );
      cachedBackendMode = 'native';
      return data.trace;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        return debugInBrowserOrThrow(request);
      }
      throw err;
    }
  },

  async stopExecution(jobId: string): Promise<boolean> {
    if (cancelBrowserExecution(jobId)) {
      return true;
    }
    if (isTauriRuntime()) {
      return tauriInvoke<boolean>('stop_execution', { jobId });
    }
    if (isKnownBrowserOfflineMode()) {
      return false;
    }
    try {
      const data = await httpJson<{ stopped: boolean }>(
        `/api/execute/${encodeURIComponent(jobId)}/stop`,
        { method: 'POST' },
      );
      return data.stopped;
    } catch (err) {
      if (isBackendUnavailableError(err)) return false;
      throw err;
    }
  },

  async getRecentLanguages(): Promise<string[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<string[]>('get_recent_languages');
    }
    if (isKnownBrowserOfflineMode()) {
      return readJsonStorage<string[]>(LOCAL_RECENTS_KEY, ['cpp', 'python']);
    }
    try {
      const data = await httpJson<{ recentLanguages: string[] }>('/api/recent-languages');
      return data.recentLanguages;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return readJsonStorage<string[]>(LOCAL_RECENTS_KEY, ['cpp', 'python']);
      }
      throw err;
    }
  },

  async recordRecentLanguage(languageId: string): Promise<string[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<string[]>('record_recent_language', { languageId });
    }
    if (isKnownBrowserOfflineMode()) {
      return recordLocalRecentLanguage(languageId);
    }
    try {
      const data = await httpJson<{ recentLanguages: string[] }>('/api/recent-languages', {
        method: 'POST',
        body: JSON.stringify({ languageId }),
      });
      return data.recentLanguages;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return recordLocalRecentLanguage(languageId);
      }
      throw err;
    }
  },

  async listFolders(): Promise<SnippetFolder[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<SnippetFolder[]>('list_folders');
    }
    if (isKnownBrowserOfflineMode()) {
      return readJsonStorage<SnippetFolder[]>(LOCAL_FOLDERS_KEY, []);
    }
    try {
      const data = await httpJson<{ folders: SnippetFolder[] }>('/api/folders');
      return data.folders;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return readJsonStorage<SnippetFolder[]>(LOCAL_FOLDERS_KEY, []);
      }
      throw err;
    }
  },

  async createFolder(name: string): Promise<SnippetFolder> {
    if (isTauriRuntime()) {
      return tauriInvoke<SnippetFolder>('create_folder', { name });
    }
    const createLocal = () => {
      const folder: SnippetFolder = {
        id: `fld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: name.trim(),
        createdAt: new Date().toISOString(),
      };
      const folders = readJsonStorage<SnippetFolder[]>(LOCAL_FOLDERS_KEY, []);
      writeJsonStorage(LOCAL_FOLDERS_KEY, [...folders, folder]);
      return folder;
    };
    if (isKnownBrowserOfflineMode()) {
      return createLocal();
    }
    try {
      const data = await httpJson<{ folder: SnippetFolder }>('/api/folders', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      return data.folder;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return createLocal();
      }
      throw err;
    }
  },

  async deleteFolder(id: string): Promise<void> {
    if (isTauriRuntime()) {
      await tauriInvoke('delete_folder', { id });
      return;
    }
    const deleteLocal = () => {
      const folders = readJsonStorage<SnippetFolder[]>(LOCAL_FOLDERS_KEY, []);
      writeJsonStorage(
        LOCAL_FOLDERS_KEY,
        folders.filter((f) => f.id !== id),
      );
      const snippets = readJsonStorage<Snippet[]>(LOCAL_SNIPPETS_KEY, []);
      writeJsonStorage(
        LOCAL_SNIPPETS_KEY,
        snippets.map((s) => (s.folderId === id ? { ...s, folderId: null } : s)),
      );
    };
    if (isKnownBrowserOfflineMode()) {
      deleteLocal();
      return;
    }
    try {
      await httpJson(`/api/folders/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        deleteLocal();
        return;
      }
      throw err;
    }
  },

  async listSnippets(): Promise<Snippet[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<Snippet[]>('list_snippets');
    }
    if (isKnownBrowserOfflineMode()) {
      return readJsonStorage<Snippet[]>(LOCAL_SNIPPETS_KEY, []);
    }
    try {
      const data = await httpJson<{ snippets: Snippet[] }>('/api/snippets');
      return data.snippets;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return readJsonStorage<Snippet[]>(LOCAL_SNIPPETS_KEY, []);
      }
      throw err;
    }
  },

  async createSnippet(input: {
    title: string;
    languageId: string;
    code: string;
    stdin: string;
    description: string;
    tags: string[];
    folderId: string | null;
  }): Promise<Snippet> {
    if (isTauriRuntime()) {
      return tauriInvoke<Snippet>('create_snippet', { input });
    }
    if (isKnownBrowserOfflineMode()) {
      return createLocalSnippet(input);
    }
    try {
      const data = await httpJson<{ snippet: Snippet }>('/api/snippets', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return data.snippet;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return createLocalSnippet(input);
      }
      throw err;
    }
  },

  async updateSnippet(
    id: string,
    input: {
      title: string;
      languageId: string;
      code: string;
      stdin: string;
      description: string;
      tags: string[];
      folderId: string | null;
    },
  ): Promise<Snippet> {
    if (isTauriRuntime()) {
      return tauriInvoke<Snippet>('update_snippet', { id, input });
    }
    const updateLocal = () => {
      const snippets = readJsonStorage<Snippet[]>(LOCAL_SNIPPETS_KEY, []);
      const idx = snippets.findIndex((s) => s.id === id);
      if (idx < 0) throw new Error('Snippet not found');
      const updated: Snippet = {
        ...snippets[idx],
        ...input,
        updatedAt: new Date().toISOString(),
      };
      snippets[idx] = updated;
      writeJsonStorage(LOCAL_SNIPPETS_KEY, snippets);
      return updated;
    };
    if (isKnownBrowserOfflineMode()) {
      return updateLocal();
    }
    try {
      const data = await httpJson<{ snippet: Snippet }>(`/api/snippets/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
      return data.snippet;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return updateLocal();
      }
      throw err;
    }
  },

  async markSnippetOpened(id: string): Promise<Snippet | null> {
    if (isTauriRuntime() || isKnownBrowserOfflineMode()) {
      return null;
    }
    try {
      const data = await httpJson<{ snippet: Snippet }>(`/api/snippets/${encodeURIComponent(id)}/open`, {
        method: 'POST',
      });
      return data.snippet;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return null;
      }
      throw err;
    }
  },

  async duplicateSnippet(id: string): Promise<Snippet> {
    if (isTauriRuntime()) {
      const list = await this.listSnippets();
      const target = list.find((s) => s.id === id);
      if (!target) throw new Error('Snippet not found');
      return this.createSnippet({
        title: `${target.title} (Copy)`,
        languageId: target.languageId,
        code: target.code,
        stdin: target.stdin,
        description: target.description,
        tags: target.tags,
        folderId: target.folderId,
      });
    }
    const duplicateLocal = () => {
      const list = readJsonStorage<Snippet[]>(LOCAL_SNIPPETS_KEY, []);
      const target = list.find((s) => s.id === id);
      if (!target) throw new Error('Snippet not found');
      return createLocalSnippet({
        title: `${target.title} (Copy)`,
        languageId: target.languageId,
        code: target.code,
        stdin: target.stdin,
        description: target.description,
        tags: target.tags,
        folderId: target.folderId,
      });
    };
    if (isKnownBrowserOfflineMode()) {
      return duplicateLocal();
    }
    try {
      const data = await httpJson<{ snippet: Snippet }>(`/api/snippets/${encodeURIComponent(id)}/duplicate`, {
        method: 'POST',
      });
      return data.snippet;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return duplicateLocal();
      }
      throw err;
    }
  },

  async deleteSnippet(id: string): Promise<boolean> {
    if (isTauriRuntime()) {
      return tauriInvoke<boolean>('delete_snippet', { id });
    }
    const deleteLocal = () => {
      const list = readJsonStorage<Snippet[]>(LOCAL_SNIPPETS_KEY, []);
      writeJsonStorage(
        LOCAL_SNIPPETS_KEY,
        list.filter((s) => s.id !== id),
      );
      return true;
    };
    if (isKnownBrowserOfflineMode()) {
      return deleteLocal();
    }
    try {
      const data = await httpJson<{ deleted: boolean }>(`/api/snippets/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      return data.deleted;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return deleteLocal();
      }
      throw err;
    }
  },

  async exportBackup(): Promise<SnippetBackupPayload> {
    if (isTauriRuntime()) {
      return tauriInvoke<SnippetBackupPayload>('export_backup');
    }
    if (isKnownBrowserOfflineMode()) {
      return exportLocalBackup();
    }
    try {
      const data = await httpJson<{ backup: SnippetBackupPayload }>('/api/backup');
      return data.backup;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return exportLocalBackup();
      }
      throw err;
    }
  },

  async restoreBackup(
    backup: SnippetBackupPayload,
  ): Promise<{ foldersRestored: number; snippetsRestored: number; settingsRestored?: boolean }> {
    if (isTauriRuntime()) {
      const [foldersRestored, snippetsRestored] = await tauriInvoke<[number, number]>('restore_backup', { backup });
      return { foldersRestored, snippetsRestored };
    }
    if (isKnownBrowserOfflineMode()) {
      return restoreLocalBackup(backup);
    }
    try {
      return await httpJson<{
        foldersRestored: number;
        snippetsRestored: number;
        settingsRestored?: boolean;
      }>('/api/backup/restore', {
        method: 'POST',
        body: JSON.stringify({ backup }),
      });
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return restoreLocalBackup(backup);
      }
      throw err;
    }
  },

  async getSettings(): Promise<AppSettings> {
    if (isTauriRuntime()) {
      return tauriInvoke<AppSettings>('get_settings');
    }
    if (isKnownBrowserOfflineMode()) {
      return readLocalSettings();
    }
    try {
      const data = await httpJson<{ settings: AppSettings }>('/api/settings');
      return writeLocalSettings(data.settings);
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return readLocalSettings();
      }
      throw err;
    }
  },

  async saveSettings(newSettings: AppSettings): Promise<AppSettings> {
    if (isTauriRuntime()) {
      return tauriInvoke<AppSettings>('save_settings', { newSettings });
    }
    if (isKnownBrowserOfflineMode()) {
      return writeLocalSettings(newSettings);
    }
    try {
      const data = await httpJson<{ settings: AppSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(newSettings),
      });
      return writeLocalSettings(data.settings);
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return writeLocalSettings(newSettings);
      }
      throw err;
    }
  },

  async resetSettings(): Promise<AppSettings> {
    if (isTauriRuntime()) {
      return tauriInvoke<AppSettings>('reset_settings');
    }
    if (isKnownBrowserOfflineMode()) {
      return writeLocalSettings(DEFAULT_SETTINGS_FALLBACK);
    }
    try {
      const data = await httpJson<{ settings: AppSettings }>('/api/settings/reset', {
        method: 'POST',
      });
      return writeLocalSettings(data.settings);
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return writeLocalSettings(DEFAULT_SETTINGS_FALLBACK);
      }
      throw err;
    }
  },

  async getSystemInfo(): Promise<SystemStorageInfo> {
    if (isTauriRuntime()) {
      return tauriInvoke<SystemStorageInfo>('get_system_info');
    }
    if (isKnownBrowserOfflineMode()) {
      return getBrowserSystemInfo();
    }
    try {
      const data = await httpJson<{ info: SystemStorageInfo }>('/api/system/info');
      return data.info;
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return getBrowserSystemInfo();
      }
      throw err;
    }
  },

  async cleanupTempFiles(): Promise<{ removedEntries: number }> {
    if (isTauriRuntime()) {
      const removedEntries = await tauriInvoke<number>('cleanup_temp_files');
      return { removedEntries };
    }
    if (isKnownBrowserOfflineMode()) {
      return { removedEntries: 0 };
    }
    try {
      return await httpJson<{ removedEntries: number }>('/api/system/cleanup-temp', {
        method: 'POST',
      });
    } catch (err) {
      if (isBackendUnavailableError(err)) {
        cachedBackendMode = 'browser-builtin';
        return { removedEntries: 0 };
      }
      throw err;
    }
  },

  async checkForUpdates(feedUrl?: string): Promise<AppUpdateCheckResult> {
    const clientVersion = getClientAppVersion();
    const swHasUpdate = isTauriRuntime() ? false : await checkServiceWorkerForUpdate();

    if (!isTauriRuntime() && isBrowserNavigatorOffline()) {
      const checkedAt = new Date().toISOString();
      if (swHasUpdate) {
        return {
          status: 'update_available',
          currentVersion: clientVersion,
          latestVersion: clientVersion,
          message: 'A new update is ready to apply. Reload to launch the latest version.',
          releaseNotes: 'A refreshed CodeForge application bundle is cached locally.',
          downloadUrl: null,
          publishedAt: checkedAt,
          source: 'service-worker',
          checkedAt,
        };
      }
      return {
        status: 'error',
        currentVersion: clientVersion,
        latestVersion: null,
        message: `Offline mode — currently using v${clientVersion}.`,
        releaseNotes: null,
        downloadUrl: null,
        publishedAt: null,
        source: 'offline',
        checkedAt,
      };
    }

    if (!isTauriRuntime() && !isKnownBrowserOfflineMode()) {
      try {
        const hasFeedOverride = typeof feedUrl === 'string';
        const endpoint = hasFeedOverride
          ? '/api/updates/check'
          : `/api/updates/check?clientVersion=${encodeURIComponent(clientVersion)}`;
        const data = await httpJson<{ updateInfo: AppUpdateCheckResult }>(
          endpoint,
          hasFeedOverride
            ? {
                method: 'POST',
                body: JSON.stringify({ feedUrl, clientVersion }),
              }
            : undefined,
          3500,
        );
        const serverInfo = data.updateInfo;
        if (serverInfo.status === 'up_to_date' && swHasUpdate) {
          return {
            ...serverInfo,
            status: 'update_available',
            message: 'A new build is downloaded and ready to apply. Reload to update.',
            source: 'service-worker',
          };
        }
        return serverInfo;
      } catch (err) {
        if (!isBackendUnavailableError(err)) {
          return {
            status: 'error',
            currentVersion: clientVersion,
            latestVersion: null,
            message:
              err instanceof Error
                ? `Could not check for updates: ${err.message}`
                : 'Could not check for updates.',
            releaseNotes: null,
            downloadUrl: null,
            publishedAt: null,
            source: 'server',
            checkedAt: new Date().toISOString(),
          };
        }
        // Fall through to direct browser/PWA check when local Node API isn't hosted
      }
    }

    return clientCheckForUpdates(clientVersion, feedUrl, swHasUpdate);
  },
};

function compareSimpleSemver(a: string, b: string): number {
  const parse = (raw: string) => {
    const m = raw.trim().replace(/^v/i, '').split('+')[0].match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
    if (!m) return null;
    return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? '' };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre.localeCompare(pb.pre);
}

async function clientCheckForUpdates(
  clientVersion: string,
  feedUrl?: string,
  swHasUpdate = false,
): Promise<AppUpdateCheckResult> {
  const checkedAt = new Date().toISOString();
  const trimmedFeed = (feedUrl ?? '').trim();

  if (swHasUpdate) {
    return {
      status: 'update_available',
      currentVersion: clientVersion,
      latestVersion: clientVersion,
      message: 'A new update is ready to apply. Reload to launch the latest version.',
      releaseNotes: 'A refreshed CodeForge application bundle has been downloaded in the background.',
      downloadUrl: null,
      publishedAt: checkedAt,
      source: 'service-worker',
      checkedAt,
    };
  }

  const candidateUrls: Array<{ url: string; source: string; fallbackLink: string | null }> = [];
  if (trimmedFeed) {
    const ghMatch =
      trimmedFeed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/) ??
      trimmedFeed.match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git|\/)?$/i);
    if (ghMatch) {
      const owner = ghMatch[1];
      const repo = ghMatch[2].replace(/\.git$/i, '');
      candidateUrls.push(
        {
          url: `https://api.github.com/repos/${owner}/${repo}/releases/latest`,
          source: 'github',
          fallbackLink: `https://github.com/${owner}/${repo}/releases`,
        },
        {
          url: `https://raw.githubusercontent.com/${owner}/${repo}/main/public/version.json`,
          source: 'github',
          fallbackLink: `https://github.com/${owner}/${repo}`,
        },
      );
    } else if (trimmedFeed.startsWith('https://')) {
      candidateUrls.push({ url: trimmedFeed, source: 'remote-feed', fallbackLink: null });
    }
  } else if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
    candidateUrls.push({
      url: `${window.location.origin}/version.json?t=${Date.now()}`,
      source: 'web-manifest',
      fallbackLink: null,
    });
  }

  for (const candidate of candidateUrls) {
    try {
      const res = await fetch(candidate.url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(3500),
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) continue;
      const json = (await res.json()) as Record<string, unknown>;
      const rawVer =
        typeof json.version === 'string'
          ? json.version
          : typeof json.tag_name === 'string'
            ? json.tag_name
            : typeof json.name === 'string'
              ? json.name
              : '';
      const latestVersion = rawVer.trim().replace(/^v/i, '');
      if (!/^\d+\.\d+\.\d+/.test(latestVersion)) continue;

      const releaseNotes =
        typeof json.releaseNotes === 'string'
          ? json.releaseNotes
          : typeof json.notes === 'string'
            ? json.notes
            : typeof json.body === 'string'
              ? json.body
              : null;
      const rawLink =
        typeof json.downloadUrl === 'string'
          ? json.downloadUrl
          : typeof json.html_url === 'string'
            ? json.html_url
            : candidate.fallbackLink;
      const downloadUrl = rawLink && rawLink.startsWith('https://') ? rawLink : null;
      const publishedAt =
        typeof json.publishedAt === 'string'
          ? json.publishedAt
          : typeof json.published_at === 'string'
            ? json.published_at
            : null;

      if (compareSimpleSemver(latestVersion, clientVersion) > 0) {
        return {
          status: 'update_available',
          currentVersion: clientVersion,
          latestVersion,
          message: `New version available: v${latestVersion}`,
          releaseNotes,
          downloadUrl,
          publishedAt,
          source: candidate.source,
          checkedAt,
        };
      }

      return {
        status: 'up_to_date',
        currentVersion: clientVersion,
        latestVersion,
        message: `You are using the latest version (v${clientVersion}).`,
        releaseNotes,
        downloadUrl,
        publishedAt,
        source: candidate.source,
        checkedAt,
      };
    } catch {
      // try next candidate
    }
  }

  return {
    status: 'error',
    currentVersion: clientVersion,
    latestVersion: null,
    message: `Could not reach update server while offline. Currently using v${clientVersion}.`,
    releaseNotes: null,
    downloadUrl: null,
    publishedAt: null,
    source: 'offline',
    checkedAt,
  };
}
