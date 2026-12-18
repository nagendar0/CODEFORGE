import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Clock, Search, X } from 'lucide-react';
import { LANGUAGE_CATEGORIES, LANGUAGES, searchLanguages } from '../../data/languages';
import type { LanguageCategory, LanguageDefinition, RuntimeStatus } from '../../types/ide';
import { isRuntimeActive } from '../../utils/runtimeStatus';

interface LanguageSelectorProps {
  selectedLanguageId: string;
  runtimes: Record<string, RuntimeStatus>;
  backendStatus?: 'checking' | 'online' | 'offline';
  recentLanguageIds: string[];
  onSelect: (languageId: string) => void;
}

export const LanguageSelector = memo(function LanguageSelector({
  selectedLanguageId,
  runtimes,
  backendStatus = 'online',
  recentLanguageIds,
  onSelect,
}: LanguageSelectorProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<LanguageCategory | 'all' | 'installed'>('all');
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedLang = useMemo(
    () => LANGUAGES.find((l) => l.id === selectedLanguageId) ?? LANGUAGES[0],
    [selectedLanguageId],
  );

  const installedCount = useMemo(
    () => LANGUAGES.filter((l) => isRuntimeActive(runtimes[l.id])).length,
    [runtimes],
  );

  const filteredLanguages = useMemo(() => {
    const base =
      category === 'installed'
        ? searchLanguages(query, 'all').filter((l) => isRuntimeActive(runtimes[l.id]))
        : searchLanguages(query, category);

    if (query.trim()) return base;

    return [...base].sort((a, b) => {
      const aBuiltin = a.builtin ? 1 : 0;
      const bBuiltin = b.builtin ? 1 : 0;
      if (aBuiltin !== bBuiltin) return bBuiltin - aBuiltin;
      const aReady = isRuntimeActive(runtimes[a.id]) ? 1 : 0;
      const bReady = isRuntimeActive(runtimes[b.id]) ? 1 : 0;
      return bReady - aReady;
    });
  }, [query, category, runtimes]);

  const recentLanguages = useMemo(() => {
    if (query.trim() || category !== 'all') return [];
    const ids = recentLanguageIds.length > 0 ? recentLanguageIds : ['cpp', 'python'];
    return ids
      .map((id) => LANGUAGES.find((l) => l.id === id))
      .filter((l): l is LanguageDefinition => Boolean(l));
  }, [recentLanguageIds, query, category]);

  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      setTimeout(() => searchInputRef.current?.focus(), 10);
    } else {
      setQuery('');
    }
  }, [open]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filteredLanguages.length ? (prev + 1) % filteredLanguages.length : 0,
      );
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filteredLanguages.length
          ? (prev - 1 + filteredLanguages.length) % filteredLanguages.length
          : 0,
      );
      return;
    }

    if (e.key === 'Enter' && filteredLanguages[activeIndex]) {
      e.preventDefault();
      onSelect(filteredLanguages[activeIndex].id);
      setOpen(false);
    }
  };

  const renderStatusLabel = (lang: LanguageDefinition) => {
    const rt = runtimes[lang.id];
    const isOfflineEngine = rt?.resolvedPath === 'Built-in Engine';
    if (isRuntimeActive(rt)) {
      return (
        <span className="text-emerald-400">
          {isOfflineEngine ? 'Offline · Ready' : lang.builtin ? 'Built-in · Ready' : 'Ready'}
        </span>
      );
    }
    if (rt?.status === 'detection_failed') {
      return <span className="text-amber-400">Check path</span>;
    }
    if (rt || backendStatus === 'online') {
      return <span className="text-[var(--cf-text-muted)]">Not installed</span>;
    }
    if (backendStatus === 'offline') {
      return <span className="text-[var(--cf-text-muted)]">Local only</span>;
    }
    return <span className="text-[var(--cf-text-muted)]">Checking</span>;
  };

  const activeRuntime = runtimes[selectedLang.id];

  return (
    <div ref={containerRef} className="relative" onKeyDown={handleKeyDown}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex items-center gap-2.5 px-3 py-1.5 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] hover:bg-[var(--cf-bg-elevated)] text-sm font-medium text-[var(--cf-text-primary)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-500"
      >
        <span className="font-mono text-xs font-semibold text-sky-400">{selectedLang.shortName}</span>
        <span>{selectedLang.name}</span>
        <span className="text-xs text-[var(--cf-text-muted)] font-mono">
          {selectedLang.extension}
        </span>
        <span
          className={`text-xs hidden sm:inline ${
            isRuntimeActive(activeRuntime)
              ? 'text-emerald-400'
              : 'text-[var(--cf-text-muted)]'
          }`}
        >
          ·{' '}
          {isRuntimeActive(activeRuntime)
            ? activeRuntime?.resolvedPath === 'Built-in Engine'
              ? 'Offline Ready'
              : 'Ready'
            : activeRuntime?.status === 'detection_failed'
              ? 'Check path'
              : activeRuntime || backendStatus === 'online'
                ? 'Install'
                : backendStatus === 'offline'
                  ? 'Local'
                  : 'Checking'}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-[var(--cf-text-muted)]" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Select programming language"
          className="absolute left-0 top-full mt-1.5 w-[420px] max-w-[92vw] rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shadow-2xl z-50 overflow-hidden"
        >
          <div className="p-2.5 border-b border-[var(--cf-border)] space-y-2">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-[var(--cf-text-muted)] absolute left-2.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Search languages (e.g. cpp, python, rust, go)..."
                className="w-full pl-8 pr-7 py-1.5 text-sm rounded-md bg-[var(--cf-bg-app)] border border-[var(--cf-border)] text-[var(--cf-text-primary)] placeholder:text-[var(--cf-text-muted)] focus:outline-none focus:border-sky-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear language search"
                  className="absolute right-2 text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setCategory('all');
                  setActiveIndex(0);
                }}
                className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  category === 'all'
                    ? 'bg-sky-600 text-white'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
                }`}
              >
                All ({LANGUAGES.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setCategory('installed');
                  setActiveIndex(0);
                }}
                className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  category === 'installed'
                    ? 'bg-sky-600 text-white'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
                }`}
              >
                Installed ({installedCount})
              </button>
              {LANGUAGE_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCategory(cat.id);
                    setActiveIndex(0);
                  }}
                  className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    category === cat.id
                      ? 'bg-sky-600 text-white'
                      : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-[var(--cf-border)]/50">
            {recentLanguages.length > 0 && (
              <div className="p-2 bg-[var(--cf-bg-app)]/50">
                <div className="flex items-center gap-1.5 px-1.5 pb-1.5 text-xs font-medium text-[var(--cf-text-muted)]">
                  <Clock className="w-3 h-3" />
                  <span>Recently Used</span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {recentLanguages.slice(0, 4).map((lang) => (
                    <button
                      key={`recent-${lang.id}`}
                      type="button"
                      onClick={() => {
                        onSelect(lang.id);
                        setOpen(false);
                      }}
                      className="flex items-center justify-between px-2 py-1.5 rounded text-xs hover:bg-[var(--cf-bg-elevated)] text-left transition-colors"
                    >
                      <span className="font-medium text-[var(--cf-text-primary)] truncate">
                        {lang.name}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--cf-text-muted)]">
                        {lang.extension}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div role="listbox" className="p-1.5 space-y-0.5">
              {filteredLanguages.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--cf-text-muted)]">
                  No matching language found for "{query}".
                </div>
              ) : (
                filteredLanguages.map((lang, idx) => {
                  const isSelected = lang.id === selectedLanguageId;
                  const isHighlighted = idx === activeIndex;
                  return (
                    <button
                      key={lang.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onSelect(lang.id);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-left text-sm transition-colors ${
                        isHighlighted
                          ? 'bg-[var(--cf-bg-elevated)]'
                          : 'hover:bg-[var(--cf-bg-elevated)]/60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-9 font-mono text-xs font-semibold text-sky-400 shrink-0">
                          {lang.shortName}
                        </span>
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--cf-text-primary)] truncate">
                            {lang.name}
                          </div>
                          <div className="text-xs text-[var(--cf-text-muted)] truncate">
                            {lang.runtimeLabel} · {lang.extension}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-xs shrink-0">
                        {renderStatusLabel(lang)}
                        {isSelected && <Check className="w-3.5 h-3.5 text-sky-400" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
