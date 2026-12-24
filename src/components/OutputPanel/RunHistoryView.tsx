import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  GitCompare,
  History,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { RunHistoryEntry } from '../../types/ide';
import {
  buildLineComparisonDiff,
  formatDurationDelta,
  formatRelativeTimestamp,
} from '../../utils/runHistory';

const VERDICT_BADGE_STYLES: Record<RunHistoryEntry['verdict'], string> = {
  AC: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  WA: 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
  TLE: 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300',
  RE: 'border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300',
  CE: 'border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300',
};

interface RunHistoryViewProps {
  entries: RunHistoryEntry[];
  onRestoreCode: (entry: RunHistoryEntry) => void;
  onDeleteEntry: (entryId: string) => void;
  onClearHistory: () => void;
}

export function RunHistoryView({
  entries,
  onRestoreCode,
  onDeleteEntry,
  onClearHistory,
}: RunHistoryViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [diffKind, setDiffKind] = useState<'output' | 'code'>('output');

  const selectedEntry = useMemo(() => {
    if (entries.length === 0) return null;
    return entries.find((e) => e.id === selectedId) ?? entries[0];
  }, [entries, selectedId]);

  const compareEntry = useMemo(() => {
    if (entries.length < 2 || !selectedEntry) return null;
    const explicit = entries.find((e) => e.id === compareId && e.id !== selectedEntry.id);
    if (explicit) return explicit;
    const selectedIdx = entries.findIndex((e) => e.id === selectedEntry.id);
    return entries[selectedIdx + 1] ?? entries[0];
  }, [entries, selectedEntry, compareId]);

  const diffData = useMemo(() => {
    if (!selectedEntry || !compareEntry || selectedEntry.id === compareEntry.id) return null;
    const before = diffKind === 'output' ? compareEntry.stdout : compareEntry.code;
    const after = diffKind === 'output' ? selectedEntry.stdout : selectedEntry.code;
    return buildLineComparisonDiff(before, after);
  }, [selectedEntry, compareEntry, diffKind]);

  if (entries.length === 0) {
    return (
      <div className="p-4 text-xs text-[var(--cf-text-muted)] space-y-1.5">
        <div className="flex items-center gap-1.5 font-medium text-[var(--cf-text-primary)]">
          <History className="w-3.5 h-3.5 text-sky-400" />
          <span>No run history yet</span>
        </div>
        <p>
          Every Run or Test Cases execution is saved here for this tab so you can compare timings,
          verdicts, code, and outputs across edits.
        </p>
      </div>
    );
  }

  return (
    <div className="p-3 space-y-3 text-xs font-sans">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--cf-text-primary)]">
          <History className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400" />
          <span>
            {entries.length} {entries.length === 1 ? 'Run' : 'Runs'} recorded
          </span>
        </div>
        <button
          type="button"
          onClick={onClearHistory}
          className="flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--cf-border)] text-[10px] font-medium text-[var(--cf-text-muted)] hover:text-rose-500 hover:border-rose-500/40 transition-colors"
        >
          <Trash2 className="w-3 h-3" />
          <span>Clear History</span>
        </button>
      </div>

      {/* History timeline */}
      <div className="max-h-44 overflow-auto rounded border border-[var(--cf-border)] divide-y divide-[var(--cf-border)]/60 bg-[var(--cf-bg-app)]">
        {entries.map((entry, idx) => {
          const prev = entries[idx + 1];
          const delta = prev ? formatDurationDelta(entry.durationMs, prev.durationMs) : null;
          const isSelected = selectedEntry?.id === entry.id;
          const isBaseline = compareEntry?.id === entry.id && compareEntry.id !== selectedEntry?.id;
          const preview = (entry.stdout || entry.compileOutput || entry.stderr || entry.errorMessage || '')
            .split('\n')[0]
            ?.slice(0, 48);

          return (
            <div
              key={entry.id}
              onClick={() => setSelectedId(entry.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedId(entry.id);
                }
              }}
              className={`px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-sky-500/10'
                  : isBaseline
                    ? 'bg-violet-500/[0.07]'
                    : 'hover:bg-[var(--cf-bg-elevated)]/60'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`shrink-0 px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${VERDICT_BADGE_STYLES[entry.verdict]}`}
                >
                  {entry.verdict}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="font-mono font-semibold text-[var(--cf-text-primary)] tabular-nums">
                      {entry.durationMs} ms
                    </span>
                    {delta && (
                      <span
                        className={`font-mono text-[10px] tabular-nums ${
                          delta.improved
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : delta.regressed
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-[var(--cf-text-muted)]'
                        }`}
                      >
                        ({delta.label})
                      </span>
                    )}
                    {entry.caseSummary && entry.caseSummary.total > 0 && (
                      <span className="text-[10px] font-mono text-[var(--cf-text-muted)] tabular-nums">
                        {entry.caseSummary.passed}/{entry.caseSummary.total} cases
                      </span>
                    )}
                    {isBaseline && (
                      <span className="text-[9px] font-semibold uppercase tracking-wide px-1 rounded border border-violet-500/40 bg-violet-500/15 text-violet-600 dark:text-violet-300">
                        Base
                      </span>
                    )}
                  </div>
                  {preview && (
                    <div className="text-[10px] font-mono text-[var(--cf-text-muted)] truncate">
                      {preview}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                <span className="hidden sm:inline-flex items-center gap-0.5 text-[10px] text-[var(--cf-text-muted)] mr-1 tabular-nums">
                  <Clock className="w-2.5 h-2.5" />
                  {formatRelativeTimestamp(entry.timestamp)}
                </span>
                {selectedEntry && selectedEntry.id !== entry.id && (
                  <button
                    type="button"
                    onClick={() => setCompareId(entry.id)}
                    title="Compare selected run against this baseline"
                    className={`p-1 rounded border transition-colors ${
                      isBaseline
                        ? 'border-violet-500/50 bg-violet-500/15 text-violet-600 dark:text-violet-300'
                        : 'border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                    }`}
                  >
                    <GitCompare className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onRestoreCode(entry)}
                  title="Restore code from this run"
                  className="p-1 rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-sky-500 hover:border-sky-500/40 transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteEntry(entry.id)}
                  title="Remove entry"
                  className="p-1 rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-rose-500 hover:border-rose-500/40 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Comparison diff panel */}
      {selectedEntry && compareEntry && selectedEntry.id !== compareEntry.id && diffData && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <GitCompare className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400" />
              <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${VERDICT_BADGE_STYLES[compareEntry.verdict]}`}>
                {compareEntry.verdict}
              </span>
              <span className="font-mono text-[10px] text-[var(--cf-text-muted)] tabular-nums">
                {compareEntry.durationMs}ms
              </span>
              <ArrowRight className="w-3 h-3 text-[var(--cf-text-muted)]" />
              <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${VERDICT_BADGE_STYLES[selectedEntry.verdict]}`}>
                {selectedEntry.verdict}
              </span>
              <span className="font-mono text-[10px] text-[var(--cf-text-primary)] font-semibold tabular-nums">
                {selectedEntry.durationMs}ms
              </span>
              {(() => {
                const delta = formatDurationDelta(selectedEntry.durationMs, compareEntry.durationMs);
                return (
                  <span
                    className={`font-mono text-[10px] font-semibold tabular-nums ${
                      delta.improved
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : delta.regressed
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-[var(--cf-text-muted)]'
                    }`}
                  >
                    ({delta.label})
                  </span>
                );
              })()}
            </div>

            <div className="flex items-center rounded border border-[var(--cf-border)] overflow-hidden text-[10px] font-medium">
              <button
                type="button"
                onClick={() => setDiffKind('output')}
                className={`px-2 py-0.5 transition-colors ${
                  diffKind === 'output'
                    ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                Output Diff
              </button>
              <button
                type="button"
                onClick={() => setDiffKind('code')}
                className={`px-2 py-0.5 border-l border-[var(--cf-border)] transition-colors ${
                  diffKind === 'code'
                    ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                Code Diff
              </button>
            </div>
          </div>

          {diffData.changedCount === 0 ? (
            <div className="px-3 py-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[11px] text-[var(--cf-text-muted)]">
              No {diffKind} differences between these two runs.
            </div>
          ) : (
            <div className="rounded border border-[var(--cf-border)] overflow-hidden font-mono text-[11px]">
              <div className="grid grid-cols-2 border-b border-[var(--cf-border)] bg-[var(--cf-bg-elevated)]/70 text-[10px] font-sans font-semibold uppercase tracking-wide text-[var(--cf-text-muted)]">
                <div className="px-2.5 py-1 border-r border-[var(--cf-border)]">
                  Baseline ({formatRelativeTimestamp(compareEntry.timestamp)})
                </div>
                <div className="px-2.5 py-1">
                  Selected ({formatRelativeTimestamp(selectedEntry.timestamp)}) · {diffData.changedCount} changed
                </div>
              </div>
              <div className="max-h-56 overflow-auto divide-y divide-[var(--cf-border)]/40 bg-[var(--cf-bg-app)]">
                {diffData.rows.map((row) => {
                  const leftCls =
                    row.status === 'changed' || row.status === 'removed'
                      ? 'bg-rose-500/10 text-rose-700 dark:text-rose-200'
                      : 'text-[var(--cf-text-muted)]';
                  const rightCls =
                    row.status === 'changed' || row.status === 'added'
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
                      : 'text-[var(--cf-text-muted)]';
                  return (
                    <div key={row.lineNum} className="grid grid-cols-2">
                      <div className={`px-2 py-0.5 border-r border-[var(--cf-border)]/60 whitespace-pre-wrap break-all ${leftCls}`}>
                        <span className="inline-block w-6 text-[9px] opacity-60 select-none tabular-nums">
                          {row.left !== null ? row.lineNum : ''}
                        </span>
                        {row.left ?? ''}
                      </div>
                      <div className={`px-2 py-0.5 whitespace-pre-wrap break-all ${rightCls}`}>
                        <span className="inline-block w-6 text-[9px] opacity-60 select-none tabular-nums">
                          {row.right !== null ? row.lineNum : ''}
                        </span>
                        {row.right ?? ''}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
