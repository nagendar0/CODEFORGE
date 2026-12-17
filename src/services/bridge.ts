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
import { normalizeRuntimeList, normalizeRuntimeStatus } from '../utils/runtimeStatus';

function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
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
  const controller = new AbortController();
  const timer =
    typeof window !== 'undefined' && timeoutMs > 0
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  let res: Response;
  try {
    res = await fetch(url, {
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      ...options,
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    throw new BackendUnavailableError(
      isTimeout
        ? 'Local compiler server timed out while responding. Ensure CodeForge is running locally or open the desktop app.'
        : 'Unable to reach the local compiler server. Start CodeForge locally (npm start) or open the native desktop app to compile and run code.',
      0,
    );
  } finally {
    if (timer !== null) {
      window.clearTimeout(timer);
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

export const ideBridge = {
  isDesktop(): boolean {
    return isTauriRuntime();
  },

  async detectRuntimes(refresh = false): Promise<RuntimeStatus[]> {
    if (isTauriRuntime()) {
      const raw = await tauriInvoke<unknown>('detect_runtimes', { refresh });
      return normalizeRuntimeList(raw);
    }
    const data = await httpJson<unknown>(
      `/api/runtimes${refresh ? '?refresh=1' : ''}`,
    );
    return normalizeRuntimeList(data);
  },

  async installRuntime(languageId: string): Promise<RuntimeInstallResult> {
    if (isTauriRuntime()) {
      const res = await tauriInvoke<RuntimeInstallResult>('install_runtime', { languageId });
      const normalized = normalizeRuntimeStatus(res.runtime);
      return normalized ? { ...res, runtime: normalized } : res;
    }
    const data = await httpJson<{ installResult: RuntimeInstallResult }>(
      '/api/runtimes/install',
      {
        method: 'POST',
        body: JSON.stringify({ languageId }),
      },
      300_000,
    );
    const normalized = normalizeRuntimeStatus(data.installResult?.runtime);
    return normalized
      ? { ...data.installResult, runtime: normalized }
      : data.installResult;
  },

  async executeProgram(request: ExecutionRequest): Promise<ExecutionResult> {
    if (isTauriRuntime()) {
      return tauriInvoke<ExecutionResult>('execute_program', { request });
    }
    const data = await httpJson<{ result: ExecutionResult }>(
      '/api/execute',
      {
        method: 'POST',
        body: JSON.stringify(request),
      },
      90_000,
    );
    return data.result;
  },

  async debugProgram(request: ExecutionRequest): Promise<DebugTraceResult> {
    const data = await httpJson<{ trace: DebugTraceResult }>(
      '/api/debug',
      {
        method: 'POST',
        body: JSON.stringify(request),
      },
      90_000,
    );
    return data.trace;
  },

  async stopExecution(jobId: string): Promise<boolean> {
    if (isTauriRuntime()) {
      return tauriInvoke<boolean>('stop_execution', { jobId });
    }
    const data = await httpJson<{ stopped: boolean }>(`/api/execute/${encodeURIComponent(jobId)}/stop`, {
      method: 'POST',
    });
    return data.stopped;
  },

  async getRecentLanguages(): Promise<string[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<string[]>('get_recent_languages');
    }
    const data = await httpJson<{ recentLanguages: string[] }>('/api/recent-languages');
    return data.recentLanguages;
  },

  async recordRecentLanguage(languageId: string): Promise<string[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<string[]>('record_recent_language', { languageId });
    }
    const data = await httpJson<{ recentLanguages: string[] }>('/api/recent-languages', {
      method: 'POST',
      body: JSON.stringify({ languageId }),
    });
    return data.recentLanguages;
  },

  async listFolders(): Promise<SnippetFolder[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<SnippetFolder[]>('list_folders');
    }
    const data = await httpJson<{ folders: SnippetFolder[] }>('/api/folders');
    return data.folders;
  },

  async createFolder(name: string): Promise<SnippetFolder> {
    if (isTauriRuntime()) {
      return tauriInvoke<SnippetFolder>('create_folder', { name });
    }
    const data = await httpJson<{ folder: SnippetFolder }>('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    return data.folder;
  },

  async deleteFolder(id: string): Promise<void> {
    if (isTauriRuntime()) {
      await tauriInvoke('delete_folder', { id });
      return;
    }
    await httpJson(`/api/folders/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async listSnippets(): Promise<Snippet[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<Snippet[]>('list_snippets');
    }
    const data = await httpJson<{ snippets: Snippet[] }>('/api/snippets');
    return data.snippets;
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
    const data = await httpJson<{ snippet: Snippet }>('/api/snippets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.snippet;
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
    const data = await httpJson<{ snippet: Snippet }>(`/api/snippets/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
    return data.snippet;
  },

  async markSnippetOpened(id: string): Promise<Snippet | null> {
    if (isTauriRuntime()) {
      return null;
    }
    const data = await httpJson<{ snippet: Snippet }>(`/api/snippets/${encodeURIComponent(id)}/open`, {
      method: 'POST',
    });
    return data.snippet;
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
    const data = await httpJson<{ snippet: Snippet }>(`/api/snippets/${encodeURIComponent(id)}/duplicate`, {
      method: 'POST',
    });
    return data.snippet;
  },

  async deleteSnippet(id: string): Promise<boolean> {
    if (isTauriRuntime()) {
      return tauriInvoke<boolean>('delete_snippet', { id });
    }
    const data = await httpJson<{ deleted: boolean }>(`/api/snippets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return data.deleted;
  },

  async exportBackup(): Promise<SnippetBackupPayload> {
    if (isTauriRuntime()) {
      return tauriInvoke<SnippetBackupPayload>('export_backup');
    }
    const data = await httpJson<{ backup: SnippetBackupPayload }>('/api/backup');
    return data.backup;
  },

  async restoreBackup(backup: SnippetBackupPayload): Promise<{ foldersRestored: number; snippetsRestored: number }> {
    if (isTauriRuntime()) {
      const [foldersRestored, snippetsRestored] = await tauriInvoke<[number, number]>('restore_backup', { backup });
      return { foldersRestored, snippetsRestored };
    }
    return httpJson<{ foldersRestored: number; snippetsRestored: number }>('/api/backup/restore', {
      method: 'POST',
      body: JSON.stringify({ backup }),
    });
  },

  async getSettings(): Promise<AppSettings> {
    if (isTauriRuntime()) {
      return tauriInvoke<AppSettings>('get_settings');
    }
    const data = await httpJson<{ settings: AppSettings }>('/api/settings');
    return data.settings;
  },

  async saveSettings(newSettings: AppSettings): Promise<AppSettings> {
    if (isTauriRuntime()) {
      return tauriInvoke<AppSettings>('save_settings', { newSettings });
    }
    const data = await httpJson<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(newSettings),
    });
    return data.settings;
  },

  async resetSettings(): Promise<AppSettings> {
    if (isTauriRuntime()) {
      return tauriInvoke<AppSettings>('reset_settings');
    }
    const data = await httpJson<{ settings: AppSettings }>('/api/settings/reset', {
      method: 'POST',
    });
    return data.settings;
  },

  async getSystemInfo(): Promise<SystemStorageInfo> {
    if (isTauriRuntime()) {
      return tauriInvoke<SystemStorageInfo>('get_system_info');
    }
    const data = await httpJson<{ info: SystemStorageInfo }>('/api/system/info');
    return data.info;
  },

  async cleanupTempFiles(): Promise<{ removedEntries: number }> {
    if (isTauriRuntime()) {
      const removedEntries = await tauriInvoke<number>('cleanup_temp_files');
      return { removedEntries };
    }
    return httpJson<{ removedEntries: number }>('/api/system/cleanup-temp', {
      method: 'POST',
    });
  },

  async checkForUpdates(feedUrl?: string): Promise<AppUpdateCheckResult> {
    if (typeof feedUrl === 'string') {
      const data = await httpJson<{ updateInfo: AppUpdateCheckResult }>('/api/updates/check', {
        method: 'POST',
        body: JSON.stringify({ feedUrl }),
      });
      return data.updateInfo;
    }
    const data = await httpJson<{ updateInfo: AppUpdateCheckResult }>('/api/updates/check');
    return data.updateInfo;
  },
};
