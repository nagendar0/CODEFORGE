import { memo, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { LANGUAGES } from '../../data/languages';
import type {
  AppSettings,
  AppUpdateCheckResult,
  RuntimeInstallResult,
  RuntimeProgressState,
  RuntimeStatus,
  SystemStorageInfo,
  ThemeMode,
} from '../../types/ide';
import { ideBridge } from '../../services/bridge';
import {
  getClientAppVersion,
  type UpdateProgressState,
} from '../../utils/appVersion';
import { isBrowserBuiltinLanguage } from '../../utils/browserRuntime';
import { EDITOR_FONT_OPTIONS, findFontOption } from '../../utils/editorFonts';
import { isRuntimeActive } from '../../utils/runtimeStatus';

interface SettingsModalProps {
  open: boolean;
  initialTab: 'settings' | 'runtimes' | 'updates';
  settings: AppSettings;
  runtimes: Record<string, RuntimeStatus>;
  backendStatus?: 'checking' | 'online' | 'offline';
  backendMode?: 'checking' | 'native' | 'browser-builtin';
  backendError?: string | null;
  systemInfo: SystemStorageInfo | null;
  installingLanguageId: string | null;
  uninstallingLanguageId: string | null;
  runtimeProgress?: RuntimeProgressState | null;
  installResults: Record<string, RuntimeInstallResult>;
  updateInfo: AppUpdateCheckResult | null;
  isCheckingUpdates: boolean;
  updateProgress?: UpdateProgressState | null;
  onClose: () => void;
  onChangeTheme: (theme: ThemeMode) => Promise<void>;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onApplyCustomPath: (languageId: string, customPath: string) => Promise<RuntimeStatus | undefined>;
  onResetSettings: () => Promise<AppSettings>;
  onRefreshRuntimes: () => Promise<void>;
  onInstallRuntime: (languageId: string) => Promise<RuntimeInstallResult>;
  onUninstallRuntime: (languageId: string) => Promise<RuntimeInstallResult>;
  onCheckForUpdates: (feedUrl?: string) => Promise<AppUpdateCheckResult>;
  onApplyUpdate: () => Promise<void>;
  onCleanupTempFiles: () => Promise<{ removedEntries: number }>;
}

export const SettingsModal = memo(function SettingsModal({
  open,
  initialTab,
  settings,
  runtimes,
  backendStatus = 'online',
  backendMode = 'native',
  backendError = null,
  systemInfo,
  installingLanguageId,
  uninstallingLanguageId,
  runtimeProgress = null,
  installResults,
  updateInfo,
  isCheckingUpdates,
  updateProgress = null,
  onClose,
  onChangeTheme,
  onSaveSettings,
  onApplyCustomPath,
  onResetSettings,
  onRefreshRuntimes,
  onInstallRuntime,
  onUninstallRuntime,
  onCheckForUpdates,
  onApplyUpdate,
  onCleanupTempFiles,
}: SettingsModalProps) {
  const [tab, setTab] = useState<'settings' | 'runtimes' | 'updates'>(initialTab);
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [runtimeQuery, setRuntimeQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifyingPathId, setVerifyingPathId] = useState<string | null>(null);
  const [localServerUrl, setLocalServerUrl] = useState(() => ideBridge.getLocalServerUrl());
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedPathId, setExpandedPathId] = useState<string | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [fontMenuOpen, setFontMenuOpen] = useState(false);
  const fontMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTab(initialTab);
    setFontMenuOpen(false);
    if (open) {
      setDraft(settings);
      setLocalServerUrl(ideBridge.getLocalServerUrl());
    }
  }, [initialTab, open]);

  useEffect(() => {
    if (!fontMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (fontMenuRef.current && !fontMenuRef.current.contains(e.target as Node)) {
        setFontMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFontMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [fontMenuOpen]);

  if (!open) return null;

  const selectedFont = findFontOption(draft.fontFamily);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveSettings(draft);
      onClose();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshRuntimes();
      setNotice('Runtime detection refreshed.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to reach compiler server.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleCleanTemp = async () => {
    const res = await onCleanupTempFiles();
    setNotice(`Removed ${res.removedEntries} temporary workspace entries.`);
  };

  const filteredLanguages = LANGUAGES.filter((l) => {
    const q = runtimeQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      l.name.toLowerCase().includes(q) ||
      l.id.toLowerCase().includes(q) ||
      l.runtimeLabel.toLowerCase().includes(q)
    );
  }).sort((a, b) => {
    const aBuiltin = a.builtin ? 1 : 0;
    const bBuiltin = b.builtin ? 1 : 0;
    if (aBuiltin !== bBuiltin) return bBuiltin - aBuiltin;
    const aReady = isRuntimeActive(runtimes[a.id]) ? 1 : 0;
    const bReady = isRuntimeActive(runtimes[b.id]) ? 1 : 0;
    return bReady - aReady;
  });

  const installedCount = Object.values(runtimes).filter((r) => isRuntimeActive(r)).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-label="Settings and Runtimes"
        className="w-full max-w-4xl max-h-[88vh] bg-[var(--cf-bg-panel)] border border-[var(--cf-border)] rounded-lg shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-[var(--cf-border)]">
          <div className="flex items-center gap-4">
            <h2 className="text-base font-semibold text-[var(--cf-text-primary)]">
              Workspace Configuration
            </h2>
            <div className="flex items-center rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] p-0.5">
              <button
                type="button"
                onClick={() => setTab('settings')}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  tab === 'settings'
                    ? 'bg-sky-600 text-white'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                Editor & Storage
              </button>
              <button
                type="button"
                onClick={() => setTab('runtimes')}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  tab === 'runtimes'
                    ? 'bg-sky-600 text-white'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                Runtimes ({installedCount}/{LANGUAGES.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('updates')}
                className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors ${
                  tab === 'updates'
                    ? 'bg-sky-600 text-white'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                <span>Updates</span>
                {updateInfo?.status === 'update_available' && (
                  <span
                    aria-label="New version available"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-400"
                  />
                )}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {notice && (
          <div className="flex items-center justify-between px-5 py-2 text-xs bg-sky-500/10 border-b border-sky-500/20 text-sky-300">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'settings' ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--cf-text-muted)] mb-1.5">
                    Theme
                  </label>
                  <select
                    value={draft.theme}
                    onChange={(e) => {
                      const nextTheme = e.target.value as ThemeMode;
                      setDraft({ ...draft, theme: nextTheme });
                      void onChangeTheme(nextTheme);
                    }}
                    className="w-full px-3 py-2 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]"
                  >
                    <option value="dark">Dark Navy (Default)</option>
                    <option value="midnight">Midnight Slate</option>
                    <option value="high-contrast">High Contrast Dark</option>
                    <option value="light">Light Mode</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--cf-text-muted)] mb-1.5">
                    Default Language
                  </label>
                  <select
                    value={draft.defaultLanguage}
                    onChange={(e) => setDraft({ ...draft, defaultLanguage: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2 p-4 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] space-y-4">
                  {/* Font size slider + numeric badge */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="cf-font-size-slider"
                        className="text-xs font-medium text-[var(--cf-text-primary)]"
                      >
                        Font size
                      </label>
                      <span className="px-2.5 py-1 min-w-[2.5rem] text-center text-xs font-mono tabular-nums rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)]">
                        {draft.fontSize}
                      </span>
                    </div>
                    <input
                      id="cf-font-size-slider"
                      type="range"
                      min={11}
                      max={24}
                      step={1}
                      value={draft.fontSize}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          fontSize: Math.min(24, Math.max(11, Number(e.target.value) || 14)),
                        })
                      }
                      className="w-full h-1.5 rounded-full bg-[var(--cf-border)] accent-sky-500 cursor-pointer"
                    />
                  </div>

                  {/* Font family custom dropdown */}
                  <div className="space-y-1.5" ref={fontMenuRef}>
                    <label className="block text-xs font-medium text-[var(--cf-text-primary)]">
                      Font family
                    </label>
                    <div className="relative">
                      <button
                        type="button"
                        aria-haspopup="listbox"
                        aria-expanded={fontMenuOpen}
                        onClick={() => setFontMenuOpen((o) => !o)}
                        className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded border bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] transition-colors ${
                          fontMenuOpen
                            ? 'border-sky-500 ring-1 ring-sky-500/40'
                            : 'border-[var(--cf-border)] hover:border-slate-500'
                        }`}
                      >
                        <span>{selectedFont.label}</span>
                        {fontMenuOpen ? (
                          <ChevronUp className="w-4 h-4 text-[var(--cf-text-muted)]" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-[var(--cf-text-muted)]" />
                        )}
                      </button>

                      {fontMenuOpen && (
                        <div
                          role="listbox"
                          aria-label="Font family options"
                          className="absolute left-0 right-0 top-full mt-1.5 z-30 p-1 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shadow-2xl max-h-64 overflow-y-auto"
                        >
                          {EDITOR_FONT_OPTIONS.map((font) => {
                            const isSelected = font.id === selectedFont.id;
                            return (
                              <button
                                key={font.id}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                onClick={() => {
                                  setDraft({ ...draft, fontFamily: font.id });
                                  setFontMenuOpen(false);
                                }}
                                className={`w-full flex items-center gap-2 px-2.5 py-2 rounded text-left text-xs transition-colors ${
                                  isSelected
                                    ? 'bg-sky-600 text-white font-medium'
                                    : 'text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
                                }`}
                              >
                                <span className="w-4 flex items-center justify-center shrink-0">
                                  {isSelected && <Check className="w-3.5 h-3.5" />}
                                </span>
                                <span>{font.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Font ligatures toggle + operator examples */}
                  <div className="space-y-2 pt-1">
                    <div className="text-xs font-medium text-[var(--cf-text-primary)]">
                      Font ligatures
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs text-[var(--cf-text-primary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.fontLigatures)}
                        onChange={(e) => {
                          const enabled = e.target.checked;
                          const currentFont = findFontOption(draft.fontFamily);
                          setDraft({
                            ...draft,
                            fontLigatures: enabled,
                            fontFamily:
                              enabled && !currentFont.supportsLigatures
                                ? 'fira-code'
                                : draft.fontFamily,
                          });
                        }}
                        className="w-4 h-4 rounded border-[var(--cf-border)] accent-sky-500 cursor-pointer"
                      />
                      <span>Enable font ligatures</span>
                    </label>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--cf-text-muted)] leading-relaxed">
                      <span>Examples:</span>
                      <code className="px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] font-mono">
                        ===
                      </code>
                      <span>→</span>
                      <span
                        title="Triple-equals ligature"
                        className="inline-flex items-center justify-center px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)]"
                      >
                        <svg width="16" height="12" viewBox="0 0 16 12" fill="none" aria-hidden="true">
                          <path d="M1.5 2.5H14.5M1.5 6H14.5M1.5 9.5H14.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                        </svg>
                      </span>
                      <span>,</span>
                      <code className="px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] font-mono">
                        =&gt;
                      </code>
                      <span>→</span>
                      <span
                        title="Arrow ligature"
                        className="inline-flex items-center justify-center px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)]"
                      >
                        <svg width="16" height="12" viewBox="0 0 16 12" fill="none" aria-hidden="true">
                          <path d="M1.5 4.2H10.5M1.5 7.8H10.5M8.5 2L14 6L8.5 10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                      <span>,</span>
                      <code className="px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] font-mono">
                        !==
                      </code>
                      <span>→</span>
                      <span
                        title="Not-strict-equal ligature"
                        className="inline-flex items-center justify-center px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)]"
                      >
                        <svg width="16" height="12" viewBox="0 0 16 12" fill="none" aria-hidden="true">
                          <path d="M1.5 2.5H14.5M1.5 6H14.5M1.5 9.5H14.5M11.5 1L4.5 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                        </svg>
                      </span>
                      <span>. May switch to a ligature-capable font.</span>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--cf-text-muted)] mb-1.5">
                    Tab Size
                  </label>
                  <select
                    value={draft.tabSize}
                    onChange={(e) => setDraft({ ...draft, tabSize: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs font-mono rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]"
                  >
                    <option value={2}>2 spaces</option>
                    <option value={4}>4 spaces</option>
                    <option value={8}>8 spaces</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--cf-text-muted)] mb-1.5">
                    Default Execution Timeout (ms)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    max={60000}
                    step={500}
                    value={draft.defaultTimeoutMs}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        defaultTimeoutMs: Math.min(60000, Math.max(1000, Number(e.target.value) || 10000)),
                      })
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-6 pt-2 border-t border-[var(--cf-border)]">
                <label className="flex items-center gap-2 text-xs text-[var(--cf-text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.wordWrap}
                    onChange={(e) => setDraft({ ...draft, wordWrap: e.target.checked })}
                    className="rounded border-[var(--cf-border)]"
                  />
                  <span>Enable Word Wrap in Editor</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-[var(--cf-text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.autosave}
                    onChange={(e) => setDraft({ ...draft, autosave: e.target.checked })}
                    className="rounded border-[var(--cf-border)]"
                  />
                  <span>Autosave Active Buffer & Open Snippet</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-[var(--cf-text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.vimMode)}
                    onChange={(e) => setDraft({ ...draft, vimMode: e.target.checked })}
                    className="rounded border-[var(--cf-border)]"
                  />
                  <span>Enable Vim Keybindings (Normal / Insert / Visual / :)</span>
                </label>
              </div>

              <div className="p-4 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] space-y-3">
                <h3 className="text-xs font-semibold text-[var(--cf-text-primary)]">
                  Local Storage & Temporary Sandbox Files
                </h3>
                <div className="grid grid-cols-1 gap-2 text-xs">
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                    <span className="text-[var(--cf-text-muted)]">SQLite Database Path</span>
                    <span className="font-mono text-[var(--cf-text-primary)] break-all">
                      {systemInfo?.databasePath ?? settings.snippetStoragePath}
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                    <span className="text-[var(--cf-text-muted)]">Temp Execution Directory</span>
                    <span className="font-mono text-[var(--cf-text-primary)] break-all">
                      {systemInfo?.tempDirectory ?? 'System temp'}
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                    <span className="text-[var(--cf-text-muted)]">Residual Temp Files</span>
                    <span className="font-mono tabular-nums text-[var(--cf-text-primary)]">
                      {systemInfo?.tempEntryCount ?? 0} files ({systemInfo?.tempSizeBytes ?? 0} bytes)
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-[var(--cf-border)]">
                  <button
                    type="button"
                    onClick={handleCleanTemp}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear Temporary Files</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      const reset = await onResetSettings();
                      setDraft(reset);
                      setNotice('Settings restored to defaults.');
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-rose-400 hover:bg-[var(--cf-bg-elevated)]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Settings</span>
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-[var(--cf-text-primary)]">
                      Custom Language Starter Code
                    </h3>
                    <p className="text-[11px] text-[var(--cf-text-muted)] mt-0.5">
                      Save any buffer as your starter template from Code Snippets, or reset overrides here.
                    </p>
                  </div>
                </div>

                {Object.keys(draft.customStarterCode ?? {}).length === 0 ? (
                  <div className="text-xs text-[var(--cf-text-muted)] italic">
                    All languages currently use built-in starter templates.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {Object.entries(draft.customStarterCode ?? {}).map(([langId, starterCode]) => {
                      const langMeta = LANGUAGES.find((l) => l.id === langId);
                      return (
                        <div
                          key={langId}
                          className="p-2.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-[var(--cf-text-primary)]">
                              {langMeta?.name ?? langId}{' '}
                              <span className="font-mono text-[11px] text-sky-400">
                                ({starterCode.split('\n').length} lines)
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const nextStarters = { ...(draft.customStarterCode ?? {}) };
                                delete nextStarters[langId];
                                setDraft({ ...draft, customStarterCode: nextStarters });
                                setNotice(`Removed custom starter override for ${langMeta?.name ?? langId}. Save Settings to apply.`);
                              }}
                              className="px-2 py-0.5 text-[11px] rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-amber-400 hover:bg-[var(--cf-bg-elevated)]"
                            >
                              Reset to Default
                            </button>
                          </div>
                          <textarea
                            value={starterCode}
                            onChange={(e) => {
                              setDraft({
                                ...draft,
                                customStarterCode: {
                                  ...(draft.customStarterCode ?? {}),
                                  [langId]: e.target.value,
                                },
                              });
                            }}
                            rows={3}
                            spellCheck={false}
                            className="w-full px-2 py-1.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] font-mono text-[11px] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : tab === 'runtimes' ? (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[var(--cf-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={runtimeQuery}
                    onChange={(e) => setRuntimeQuery(e.target.value)}
                    placeholder="Filter runtimes..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={refreshing}
                  className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] text-xs font-medium text-[var(--cf-text-primary)] whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>Refresh Detection</span>
                </button>
              </div>

              {backendMode === 'native' && ideBridge.getActiveCompanionUrl() && (
                <div className="p-2.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-xs flex items-center justify-between gap-2">
                  <span className="text-emerald-400 font-medium">
                    Connected to Local CodeForge Server ({ideBridge.getActiveCompanionUrl()})
                  </span>
                  <button
                    type="button"
                    onClick={handleRefresh}
                    disabled={refreshing}
                    className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20 text-[11px] font-medium"
                  >
                    Refresh
                  </button>
                </div>
              )}

              {backendMode === 'browser-builtin' && (
                <div className="p-3 rounded-md border border-sky-500/30 bg-sky-500/10 text-xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-sky-400">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Built-in Browser Engine Active (C, C++, Python Ready)</span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const savedUrl = ideBridge.setLocalServerUrl(localServerUrl);
                          setLocalServerUrl(savedUrl);
                          await handleRefresh();
                          if (ideBridge.getBackendMode() === 'native') {
                            setNotice(`Connected to local CodeForge server (${savedUrl}).`);
                          } else {
                            setNotice(
                              `No local server detected at ${savedUrl}. Built-in offline C, C++, and Python remain active.`,
                            );
                          }
                        } catch (err) {
                          setNotice(err instanceof Error ? err.message : 'Invalid local server URL.');
                        }
                      }}
                      disabled={refreshing}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-sky-500/40 bg-sky-600/80 hover:bg-sky-500 text-white font-medium disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
                      <span>Detect Local Server</span>
                    </button>
                  </div>
                  <p className="text-[var(--cf-text-muted)] leading-relaxed">
                    Built-in C, C++, and Python run directly inside CodeForge offline. Click Install on any additional language below to download its official installer, or connect a local server (<code className="font-mono text-[var(--cf-text-primary)]">npm start</code>) to run external compilers.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="cf-local-companion-url" className="text-[11px] text-[var(--cf-text-muted)] shrink-0">
                      Local Server URL:
                    </label>
                    <input
                      id="cf-local-companion-url"
                      type="text"
                      value={localServerUrl}
                      onChange={(e) => setLocalServerUrl(e.target.value)}
                      placeholder="http://localhost:3000"
                      className="flex-1 min-w-[180px] px-2 py-1 font-mono text-[11px] rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]"
                    />
                  </div>
                </div>
              )}

              {backendStatus === 'offline' && backendMode !== 'browser-builtin' && (
                <div className="p-3 rounded-md border border-amber-500/40 bg-amber-500/10 text-xs space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-amber-400">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Local compiler server unreachable</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleRefresh}
                      disabled={refreshing}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
                      <span>Retry Detection</span>
                    </button>
                  </div>
                  <p className="text-[var(--cf-text-muted)] leading-relaxed">
                    {backendError ??
                      'CodeForge cannot detect or install external compilers without an active local Node/Tauri backend. Run locally via the Portable Bundle (npm start) or use the native desktop app.'}
                  </p>
                </div>
              )}

              <div className="divide-y divide-[var(--cf-border)] border border-[var(--cf-border)] rounded-md overflow-hidden">
                {filteredLanguages.map((lang) => {
                  const rt = runtimes[lang.id];
                  const isReady = isRuntimeActive(rt);
                  const isFailed = rt?.status === 'detection_failed';
                  const isInstalling = installingLanguageId === lang.id;
                  const isUninstalling = uninstallingLanguageId === lang.id;
                  const isBusyAny =
                    installingLanguageId !== null || uninstallingLanguageId !== null;
                  const rowProgress =
                    runtimeProgress?.languageId === lang.id ? runtimeProgress : null;
                  const isBuiltinProtected =
                    Boolean(lang.builtin) ||
                    (backendMode === 'browser-builtin' && isBrowserBuiltinLanguage(lang.id));
                  const installRes = installResults[lang.id];
                  const pathOpen = expandedPathId === lang.id;
                  const logOpen = expandedLogId === lang.id;
                  const canShowInstall =
                    !isReady && !isBuiltinProtected && (Boolean(rt) || backendStatus !== 'checking');
                  const canShowUninstall = isReady && !isBuiltinProtected;
                  return (
                    <div key={lang.id} className="p-3 bg-[var(--cf-bg-app)]/50 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-sky-400">
                              {lang.shortName}
                            </span>
                            <span className="text-sm font-medium text-[var(--cf-text-primary)]">
                              {lang.name}
                            </span>
                            {isBuiltinProtected && (
                              <span className="px-1.5 py-0.5 text-[10px] font-medium rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                                Built-in
                              </span>
                            )}
                            <span className="text-xs text-[var(--cf-text-muted)]">
                              · {lang.runtimeLabel}
                            </span>
                          </div>
                          <div className="text-xs text-[var(--cf-text-muted)] font-mono mt-0.5 truncate">
                            {isInstalling
                              ? rowProgress?.stage ?? `Installing ${lang.name} toolchain...`
                              : isUninstalling
                                ? rowProgress?.stage ?? `Uninstalling ${lang.name} toolchain...`
                                : isReady
                                  ? `${rt?.version ?? 'Detected'} (${rt?.resolvedPath ?? ''})`
                                  : rt?.missingDependency ??
                                    (backendStatus === 'online'
                                      ? `Missing runtime: ${lang.binaries.join(' or ')}`
                                      : 'Checking...')}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isReady ? (
                            <span className="flex items-center gap-1 text-xs font-medium text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Ready</span>
                            </span>
                          ) : isFailed ? (
                            <span className="flex items-center gap-1 text-xs font-medium text-amber-400">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>Path Invalid</span>
                            </span>
                          ) : rt || backendStatus === 'online' ? (
                            <span className="text-xs text-[var(--cf-text-muted)]">Not installed</span>
                          ) : (
                            <span className="text-xs text-[var(--cf-text-muted)]">Checking...</span>
                          )}

                          {canShowInstall && (
                            <button
                              type="button"
                              disabled={isBusyAny}
                              onClick={async () => {
                                const res = await onInstallRuntime(lang.id);
                                if (res.success && res.method === 'direct-download') {
                                  setNotice(
                                    `Downloading ${lang.name} installer (${res.downloadFilename ?? lang.name}) for ${res.osLabel ?? 'your system'}.`,
                                  );
                                } else if (res.success) {
                                  setNotice(`${lang.name} installed and ready (${res.method}).`);
                                } else {
                                  setNotice(res.errorMessage ?? `Failed to install ${lang.name}.`);
                                  if (res.logs) {
                                    setExpandedLogId(lang.id);
                                  }
                                }
                              }}
                              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 disabled:pointer-events-none transition-colors"
                            >
                              {isInstalling ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>{isInstalling ? 'Installing...' : 'Install'}</span>
                            </button>
                          )}

                          {canShowUninstall && (
                            <button
                              type="button"
                              disabled={isBusyAny}
                              onClick={async () => {
                                const res = await onUninstallRuntime(lang.id);
                                if (res.success) {
                                  setNotice(`${lang.name} uninstalled cleanly.`);
                                } else {
                                  setNotice(res.errorMessage ?? `Failed to uninstall ${lang.name}.`);
                                  if (res.logs) {
                                    setExpandedLogId(lang.id);
                                  }
                                }
                              }}
                              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 disabled:opacity-50 disabled:pointer-events-none transition-colors"
                            >
                              {isUninstalling ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                              <span>{isUninstalling ? 'Uninstalling...' : 'Uninstall'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setExpandedPathId(pathOpen ? null : lang.id)}
                            title="Custom executable path"
                            className="flex items-center gap-1 px-2 py-1 text-xs rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                          >
                            <FolderOpen className="w-3 h-3" />
                            <span>{pathOpen ? 'Hide Path' : 'Path'}</span>
                          </button>
                        </div>
                      </div>

                      {rowProgress && (
                        <div className="space-y-1 pt-0.5">
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span
                              className={
                                rowProgress.action === 'uninstall'
                                  ? 'text-rose-400'
                                  : 'text-sky-400'
                              }
                            >
                              {rowProgress.stage}
                            </span>
                            <span className="tabular-nums font-semibold text-[var(--cf-text-primary)]">
                              {rowProgress.percent}%
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-[var(--cf-bg-panel)] overflow-hidden">
                            <div
                              className={`h-full transition-all duration-150 ${
                                rowProgress.action === 'uninstall'
                                  ? 'bg-rose-500'
                                  : 'bg-sky-500'
                              }`}
                              style={{ width: `${rowProgress.percent}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {installRes && (
                        <div
                          className={`px-2.5 py-2 rounded border text-xs space-y-1.5 ${
                            installRes.success
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                              : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate">
                              {installRes.success
                                ? installRes.action === 'uninstall'
                                  ? `Uninstalled ${lang.name} cleanly.`
                                  : installRes.method === 'direct-download'
                                    ? `Downloading ${lang.name} (${installRes.downloadFilename ?? 'installer'}) for ${installRes.osLabel ?? 'your system'}...`
                                    : installRes.alreadyInstalled
                                      ? `${lang.name} is already installed.`
                                      : `Installed ${lang.name} via ${installRes.method}.`
                                : installRes.errorMessage ??
                                  `${installRes.action === 'uninstall' ? 'Uninstall' : 'Installation'} failed (${installRes.method}).`}
                            </span>
                            {installRes.method === 'direct-download' && installRes.downloadUrl ? (
                              <a
                                href={installRes.downloadUrl}
                                download={installRes.downloadFilename ?? undefined}
                                rel="noopener noreferrer"
                                className="text-[11px] font-medium underline shrink-0 text-sky-400"
                              >
                                Download again
                              </a>
                            ) : installRes.logs ? (
                              <button
                                type="button"
                                onClick={() => setExpandedLogId(logOpen ? null : lang.id)}
                                className="text-[11px] font-medium underline shrink-0"
                              >
                                {logOpen ? 'Hide Logs' : 'View Logs'}
                              </button>
                            ) : null}
                          </div>
                          {logOpen && installRes.logs && (
                            <pre className="max-h-40 overflow-auto p-2 rounded bg-[var(--cf-bg-app)] border border-[var(--cf-border)] text-[11px] font-mono text-[var(--cf-text-primary)] whitespace-pre-wrap break-words">
                              {installRes.logs}
                            </pre>
                          )}
                        </div>
                      )}

                      {pathOpen && (
                        <div className="pt-2.5 border-t border-[var(--cf-border)] text-xs space-y-1.5">
                          <label className="block text-[var(--cf-text-muted)]">
                            Custom Executable Path Override (optional)
                          </label>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={draft.customPaths[lang.id] ?? ''}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  customPaths: {
                                    ...draft.customPaths,
                                    [lang.id]: e.target.value,
                                  },
                                })
                              }
                              placeholder={`Leave blank to auto-detect (${lang.binaries.join(', ')})`}
                              className="flex-1 px-2.5 py-1.5 font-mono text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)]"
                            />
                            <button
                              type="button"
                              disabled={verifyingPathId === lang.id}
                              onClick={async () => {
                                setVerifyingPathId(lang.id);
                                try {
                                  const nextPath = (draft.customPaths[lang.id] ?? '').trim();
                                  const detected = await onApplyCustomPath(lang.id, nextPath);
                                  if (detected && isRuntimeActive(detected)) {
                                    setNotice(`${lang.name} path verified (${detected.resolvedPath}).`);
                                  } else if (detected?.status === 'detection_failed') {
                                    setNotice(detected.missingDependency ?? `${lang.name} path could not be verified.`);
                                  } else {
                                    setNotice(`Updated ${lang.name} path configuration.`);
                                  }
                                } finally {
                                  setVerifyingPathId(null);
                                }
                              }}
                              className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              {verifyingPathId === lang.id ? 'Checking...' : 'Verify & Apply'}
                            </button>
                            {(draft.customPaths[lang.id] ?? '').trim() && (
                              <button
                                type="button"
                                disabled={verifyingPathId === lang.id}
                                onClick={async () => {
                                  setVerifyingPathId(lang.id);
                                  try {
                                    const nextCustomPaths = { ...draft.customPaths };
                                    delete nextCustomPaths[lang.id];
                                    setDraft({ ...draft, customPaths: nextCustomPaths });
                                    await onApplyCustomPath(lang.id, '');
                                    setNotice(`Cleared custom path for ${lang.name}.`);
                                  } finally {
                                    setVerifyingPathId(null);
                                  }
                                }}
                                className="px-2.5 py-1.5 rounded border border-[var(--cf-border)] text-xs text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] whitespace-nowrap shrink-0"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="p-4 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs text-[var(--cf-text-muted)]">Current Version</div>
                    <div className="text-lg font-mono font-semibold text-[var(--cf-text-primary)]">
                      v{updateInfo?.currentVersion ?? getClientAppVersion()}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isCheckingUpdates}
                    onClick={async () => {
                      const feed = draft.updateFeedUrl?.trim();
                      const res = await onCheckForUpdates(feed || undefined);
                      setNotice(res.message);
                    }}
                    className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isCheckingUpdates ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>{isCheckingUpdates ? 'Checking...' : 'Check for Updates'}</span>
                  </button>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[var(--cf-border)]">
                  <label
                    htmlFor="cf-update-feed-url"
                    className="block text-xs font-medium text-[var(--cf-text-muted)]"
                  >
                    Release Feed / GitHub Repo (optional)
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="cf-update-feed-url"
                      type="text"
                      value={draft.updateFeedUrl ?? ''}
                      onChange={(e) => setDraft({ ...draft, updateFeedUrl: e.target.value })}
                      placeholder="owner/repo or https://example.com/version.json"
                      className="flex-1 px-2.5 py-1.5 font-mono text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] placeholder:text-[var(--cf-text-muted)] focus:outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      disabled={saving || isCheckingUpdates}
                      onClick={async () => {
                        setSaving(true);
                        try {
                          await onSaveSettings(draft);
                          const res = await onCheckForUpdates(draft.updateFeedUrl?.trim() || undefined);
                          setNotice(res.message);
                        } finally {
                          setSaving(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] hover:bg-[var(--cf-bg-elevated)] text-xs font-medium text-[var(--cf-text-primary)] whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      Save &amp; Check
                    </button>
                  </div>
                </div>

                {updateInfo ? (
                  <div
                    className={`p-3.5 rounded-md border text-xs space-y-2 ${
                      updateInfo.status === 'update_available'
                        ? 'border-sky-500/40 bg-sky-500/10 text-[var(--cf-text-primary)]'
                        : updateInfo.status === 'up_to_date'
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-[var(--cf-text-primary)]'
                          : 'border-amber-500/40 bg-amber-500/10 text-[var(--cf-text-primary)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold">
                        {updateInfo.status === 'update_available' ? (
                          <ArrowUpCircle className="w-4 h-4 text-sky-400 shrink-0" />
                        ) : updateInfo.status === 'up_to_date' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        )}
                        <span>
                          {updateInfo.status === 'update_available'
                            ? `New version available: v${updateInfo.latestVersion}`
                            : updateInfo.status === 'up_to_date'
                              ? `You are using the latest version (v${updateInfo.currentVersion})`
                              : updateInfo.message}
                        </span>
                      </div>

                      {updateInfo.latestVersion && (
                        <span className="font-mono text-[11px] text-[var(--cf-text-muted)] shrink-0">
                          Latest: v{updateInfo.latestVersion}
                        </span>
                      )}
                    </div>

                    {updateInfo.releaseNotes && (
                      <div className="p-2.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[11px] text-[var(--cf-text-muted)] whitespace-pre-wrap">
                        {updateInfo.releaseNotes}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[var(--cf-text-muted)]">
                      <span>
                        Last checked: {new Date(updateInfo.checkedAt).toLocaleTimeString()} · Source:{' '}
                        {updateInfo.source}
                      </span>

                      {updateInfo.status === 'update_available' && !updateProgress?.active && (
                        <div className="flex items-center gap-2">
                          {updateInfo.downloadUrl && updateInfo.downloadUrl.startsWith('https://') ? (
                            <a
                              href={updateInfo.downloadUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                            >
                              <span>Download v{updateInfo.latestVersion}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void onApplyUpdate()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Update &amp; Reload Now</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {updateProgress?.active && (
                      <div className="pt-2 space-y-1.5 border-t border-[var(--cf-border)]">
                        <div className="flex items-center justify-between text-[11px] font-mono">
                          <span className="text-[var(--cf-text-primary)]">{updateProgress.stage}</span>
                          <span className="font-semibold text-emerald-400">
                            {updateProgress.percent}%
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-[var(--cf-bg-panel)] overflow-hidden border border-emerald-500/30">
                          <div
                            className="h-full bg-emerald-500 transition-all duration-150"
                            style={{ width: `${updateProgress.percent}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-[var(--cf-text-muted)]">
                    Click &ldquo;Check for Updates&rdquo; to verify your installed version.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--cf-border)] bg-[var(--cf-bg-app)]">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded border border-[var(--cf-border)] text-xs font-medium text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>
    </div>
  );
});
