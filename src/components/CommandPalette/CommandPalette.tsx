import { useEffect, useMemo, useRef, useState } from 'react';
import { Command, CornerDownLeft, Search, X } from 'lucide-react';

export interface CommandPaletteAction {
  id: string;
  title: string;
  subtitle?: string;
  category: string;
  shortcut?: string;
  keywords?: string[];
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  actions: CommandPaletteAction[];
  onClose: () => void;
}

export function CommandPalette({ open, actions, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    const tokens = q.split(/\s+/).filter(Boolean);
    return actions.filter((action) => {
      const haystack = [
        action.title,
        action.subtitle ?? '',
        action.category,
        ...(action.keywords ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [actions, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const executeItem = (action: CommandPaletteAction | undefined) => {
    if (!action) return;
    onClose();
    action.run();
  };

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-3 bg-black/60 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-xl border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shadow-2xl overflow-hidden"
      >
            {/* Search input */}
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--cf-border)] bg-[var(--cf-bg-app)]">
              <Search className="w-4 h-4 text-sky-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    onClose();
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSelectedIndex((idx) =>
                      filtered.length === 0 ? 0 : (idx + 1) % filtered.length,
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSelectedIndex((idx) =>
                      filtered.length === 0
                        ? 0
                        : (idx - 1 + filtered.length) % filtered.length,
                    );
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    executeItem(filtered[selectedIndex]);
                  }
                }}
                placeholder="Type a command, language, theme, or tool..."
                aria-label="Search commands"
                className="flex-1 bg-transparent text-sm text-[var(--cf-text-primary)] placeholder:text-[var(--cf-text-muted)] focus:outline-none"
              />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close command palette"
                className="p-1 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Results list */}
            <div className="max-h-[55vh] overflow-y-auto p-1.5 space-y-0.5">
              {filtered.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--cf-text-muted)]">
                  No matching commands for &ldquo;{query}&rdquo;
                </div>
              ) : (
                filtered.map((action, idx) => {
                  const isActive = idx === selectedIndex;
                  return (
                    <button
                      key={action.id}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => executeItem(action)}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                        isActive
                          ? 'bg-sky-600/20 border border-sky-500/40 text-[var(--cf-text-primary)]'
                          : 'border border-transparent text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]/60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[10px] font-mono uppercase tracking-wide text-[var(--cf-text-muted)] shrink-0">
                          {action.category}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{action.title}</div>
                          {action.subtitle && (
                            <div className="text-[11px] text-[var(--cf-text-muted)] truncate">
                              {action.subtitle}
                            </div>
                          )}
                        </div>
                      </div>

                      {action.shortcut ? (
                        <kbd className="px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] font-mono text-[10px] text-[var(--cf-text-muted)] shrink-0">
                          {action.shortcut}
                        </kbd>
                      ) : (
                        isActive && (
                          <CornerDownLeft className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        )
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer hint */}
            <div className="flex items-center justify-between px-3.5 py-2 border-t border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[11px] text-[var(--cf-text-muted)]">
              <div className="flex items-center gap-2">
                <Command className="w-3 h-3 text-sky-400" />
                <span>↑↓ navigate · Enter to run · Esc to close</span>
              </div>
              <span className="font-mono">{filtered.length} commands</span>
            </div>
      </div>
    </div>
  );
}
