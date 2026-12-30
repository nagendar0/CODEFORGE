import { type ReactNode, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bug,
  Check,
  Clock,
  Code2,
  Copy,
  Divide,
  FileWarning,
  Info,
  Lightbulb,
  Link2,
  LocateFixed,
  MessageSquareWarning,
  ShieldAlert,
  Type,
  Variable,
  Wrench,
} from 'lucide-react';
import type { ExecutionStatus } from '../../types/ide';
import {
  buildDiagnosticCodeFrame,
  type CodeFrameLine,
  type DiagnosticCodeFrame,
} from '../../utils/errorCodeFrame';
import {
  type DiagnosticKind,
  formatDiagnosticsAsText,
  formatDiagnosticsSummary,
  parseExecutionErrors,
} from '../../utils/errorFormatter';
import {
  type QuickFixAction,
  getQuickFixesForDiagnostic,
} from '../../utils/errorQuickFixes';

interface ErrorMessageViewProps {
  languageId: string;
  status?: ExecutionStatus;
  compileOutput?: string | null;
  stderr?: string | null;
  errorMessage?: string | null;
  heading?: string;
  compact?: boolean;
  wrapClass?: string;
  code?: string;
  onJumpToLine?: (line: number, column?: number) => void;
  onApplyQuickFix?: (fix: QuickFixAction) => void;
  children?: ReactNode;
}

type FilterMode = 'all' | 'error' | 'warning' | 'note';

interface KindStyle {
  card: string;
  badge: string;
  iconColor: string;
  jumpRing: string;
  errorRowBg: string;
  errorLineNum: string;
  tokenHighlight: string;
  pointerText: string;
}

const KIND_STYLES: Record<DiagnosticKind, KindStyle> = {
  syntax: {
    card: 'border-orange-500/30 border-l-orange-500 bg-orange-500/[0.07] dark:bg-orange-950/25',
    badge: 'border-orange-500/35 bg-orange-500/15 text-orange-700 dark:text-orange-300',
    iconColor: 'text-orange-500 dark:text-orange-400',
    jumpRing: 'hover:border-orange-500/60',
    errorRowBg: 'bg-orange-500/[0.11] dark:bg-orange-500/[0.14]',
    errorLineNum: 'text-orange-600 dark:text-orange-300 border-r-orange-500/50',
    tokenHighlight: 'bg-orange-500/20 dark:bg-orange-500/25 underline decoration-orange-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-orange-600 dark:text-orange-400',
  },
  type: {
    card: 'border-violet-500/30 border-l-violet-500 bg-violet-500/[0.07] dark:bg-violet-950/25',
    badge: 'border-violet-500/35 bg-violet-500/15 text-violet-700 dark:text-violet-300',
    iconColor: 'text-violet-500 dark:text-violet-400',
    jumpRing: 'hover:border-violet-500/60',
    errorRowBg: 'bg-violet-500/[0.11] dark:bg-violet-500/[0.14]',
    errorLineNum: 'text-violet-600 dark:text-violet-300 border-r-violet-500/50',
    tokenHighlight: 'bg-violet-500/20 dark:bg-violet-500/25 underline decoration-violet-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-violet-600 dark:text-violet-400',
  },
  name: {
    card: 'border-fuchsia-500/30 border-l-fuchsia-500 bg-fuchsia-500/[0.07] dark:bg-fuchsia-950/25',
    badge: 'border-fuchsia-500/35 bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300',
    iconColor: 'text-fuchsia-500 dark:text-fuchsia-400',
    jumpRing: 'hover:border-fuchsia-500/60',
    errorRowBg: 'bg-fuchsia-500/[0.11] dark:bg-fuchsia-500/[0.14]',
    errorLineNum: 'text-fuchsia-600 dark:text-fuchsia-300 border-r-fuchsia-500/50',
    tokenHighlight: 'bg-fuchsia-500/20 dark:bg-fuchsia-500/25 underline decoration-fuchsia-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-fuchsia-600 dark:text-fuchsia-400',
  },
  linker: {
    card: 'border-indigo-500/30 border-l-indigo-500 bg-indigo-500/[0.07] dark:bg-indigo-950/25',
    badge: 'border-indigo-500/35 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
    iconColor: 'text-indigo-500 dark:text-indigo-400',
    jumpRing: 'hover:border-indigo-500/60',
    errorRowBg: 'bg-indigo-500/[0.11] dark:bg-indigo-500/[0.14]',
    errorLineNum: 'text-indigo-600 dark:text-indigo-300 border-r-indigo-500/50',
    tokenHighlight: 'bg-indigo-500/20 dark:bg-indigo-500/25 underline decoration-indigo-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-indigo-600 dark:text-indigo-400',
  },
  memory: {
    card: 'border-red-500/35 border-l-red-500 bg-red-500/[0.08] dark:bg-red-950/30',
    badge: 'border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300',
    iconColor: 'text-red-500 dark:text-red-400',
    jumpRing: 'hover:border-red-500/60',
    errorRowBg: 'bg-red-500/[0.12] dark:bg-red-500/[0.16]',
    errorLineNum: 'text-red-600 dark:text-red-300 border-r-red-500/55',
    tokenHighlight: 'bg-red-500/20 dark:bg-red-500/25 underline decoration-red-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-red-600 dark:text-red-400',
  },
  math: {
    card: 'border-pink-500/35 border-l-pink-500 bg-pink-500/[0.07] dark:bg-pink-950/25',
    badge: 'border-pink-500/40 bg-pink-500/15 text-pink-700 dark:text-pink-300',
    iconColor: 'text-pink-500 dark:text-pink-400',
    jumpRing: 'hover:border-pink-500/60',
    errorRowBg: 'bg-pink-500/[0.12] dark:bg-pink-500/[0.15]',
    errorLineNum: 'text-pink-600 dark:text-pink-300 border-r-pink-500/55',
    tokenHighlight: 'bg-pink-500/20 dark:bg-pink-500/25 underline decoration-pink-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-pink-600 dark:text-pink-400',
  },
  runtime: {
    card: 'border-rose-500/35 border-l-rose-500 bg-rose-500/[0.07] dark:bg-rose-950/25',
    badge: 'border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-300',
    iconColor: 'text-rose-500 dark:text-rose-400',
    jumpRing: 'hover:border-rose-500/60',
    errorRowBg: 'bg-rose-500/[0.12] dark:bg-rose-500/[0.15]',
    errorLineNum: 'text-rose-600 dark:text-rose-300 border-r-rose-500/55',
    tokenHighlight: 'bg-rose-500/20 dark:bg-rose-500/25 underline decoration-rose-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-rose-600 dark:text-rose-400',
  },
  timeout: {
    card: 'border-yellow-500/35 border-l-yellow-500 bg-yellow-500/[0.08] dark:bg-yellow-950/25',
    badge: 'border-yellow-500/40 bg-yellow-500/15 text-yellow-800 dark:text-yellow-300',
    iconColor: 'text-yellow-600 dark:text-yellow-400',
    jumpRing: 'hover:border-yellow-500/60',
    errorRowBg: 'bg-yellow-500/[0.12] dark:bg-yellow-500/[0.14]',
    errorLineNum: 'text-yellow-700 dark:text-yellow-300 border-r-yellow-500/50',
    tokenHighlight: 'bg-yellow-500/25 underline decoration-yellow-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-yellow-700 dark:text-yellow-400',
  },
  warning: {
    card: 'border-amber-500/30 border-l-amber-500 bg-amber-500/[0.07] dark:bg-amber-950/20',
    badge: 'border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300',
    iconColor: 'text-amber-500 dark:text-amber-400',
    jumpRing: 'hover:border-amber-500/60',
    errorRowBg: 'bg-amber-500/[0.11] dark:bg-amber-500/[0.14]',
    errorLineNum: 'text-amber-700 dark:text-amber-300 border-r-amber-500/50',
    tokenHighlight: 'bg-amber-500/20 dark:bg-amber-500/25 underline decoration-amber-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-amber-600 dark:text-amber-400',
  },
  note: {
    card: 'border-sky-500/25 border-l-sky-500 bg-sky-500/[0.06] dark:bg-sky-950/20',
    badge: 'border-sky-500/30 bg-sky-500/15 text-sky-700 dark:text-sky-300',
    iconColor: 'text-sky-500 dark:text-sky-400',
    jumpRing: 'hover:border-sky-500/60',
    errorRowBg: 'bg-sky-500/[0.09] dark:bg-sky-500/[0.12]',
    errorLineNum: 'text-sky-600 dark:text-sky-300 border-r-sky-500/45',
    tokenHighlight: 'bg-sky-500/18 underline decoration-sky-500 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-sky-600 dark:text-sky-400',
  },
  info: {
    card: 'border-[var(--cf-border)] border-l-slate-400 bg-[var(--cf-bg-app)]/70',
    badge: 'border-[var(--cf-border)] bg-[var(--cf-bg-elevated)] text-[var(--cf-text-muted)]',
    iconColor: 'text-slate-400',
    jumpRing: 'hover:border-sky-500/60',
    errorRowBg: 'bg-slate-500/10',
    errorLineNum: 'text-slate-500 border-r-slate-400/50',
    tokenHighlight: 'bg-slate-500/20 underline decoration-slate-400 decoration-wavy underline-offset-[3px] rounded-[2px]',
    pointerText: 'text-slate-500 dark:text-slate-400',
  },
};

function KindIcon({ kind }: { kind: DiagnosticKind }) {
  const cls = `w-3.5 h-3.5 shrink-0 mt-0.5 ${KIND_STYLES[kind].iconColor}`;
  switch (kind) {
    case 'syntax':
      return <FileWarning className={cls} />;
    case 'type':
      return <Type className={cls} />;
    case 'name':
      return <Variable className={cls} />;
    case 'linker':
      return <Link2 className={cls} />;
    case 'memory':
      return <ShieldAlert className={cls} />;
    case 'math':
      return <Divide className={cls} />;
    case 'timeout':
      return <Clock className={cls} />;
    case 'warning':
      return <AlertTriangle className={cls} />;
    case 'note':
    case 'info':
      return <Info className={cls} />;
    case 'runtime':
    default:
      return <Bug className={cls} />;
  }
}

function renderCodeLineWithHighlight(line: CodeFrameLine, highlightClass: string): ReactNode {
  if (
    !line.isErrorLine ||
    line.highlightStart === undefined ||
    line.highlightEnd === undefined ||
    line.highlightEnd <= line.highlightStart
  ) {
    return line.text || ' ';
  }
  const start = Math.max(0, Math.min(line.text.length, line.highlightStart));
  const end = Math.max(start, Math.min(line.text.length, line.highlightEnd));
  if (start === end) {
    return (
      <>
        {line.text}
        <span className={`${highlightClass} inline-block w-[0.55ch] align-middle`}>{' '}</span>
      </>
    );
  }
  return (
    <>
      {line.text.slice(0, start)}
      <span className={highlightClass}>{line.text.slice(start, end)}</span>
      {line.text.slice(end)}
    </>
  );
}

function ErrorCodeFrameBlock({
  frame,
  styles,
  fallbackColumn,
  onJumpToLine,
}: {
  frame: DiagnosticCodeFrame;
  styles: KindStyle;
  fallbackColumn: number | null;
  onJumpToLine?: (line: number, column?: number) => void;
}) {
  const maxLineDigits = frame.lines.reduce((max, l) => {
    if (l.lineNumber === null) return max;
    return Math.max(max, String(l.lineNumber).length);
  }, 1);
  const gutterCh = Math.max(2, maxLineDigits);

  return (
    <div className="ml-5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)]/95 overflow-x-auto">
      <div className="min-w-max py-1 font-mono text-[11px] leading-[1.45]">
        {frame.lines.map((line, idx) => {
          const lineLabel =
            line.lineNumber !== null ? String(line.lineNumber).padStart(gutterCh, ' ') : ' '.repeat(gutterCh);
          const canJump = Boolean(onJumpToLine && line.isErrorLine && line.lineNumber !== null);
          const handleJump = () => {
            if (canJump && onJumpToLine && line.lineNumber !== null) {
              onJumpToLine(line.lineNumber, line.jumpColumn ?? fallbackColumn ?? 1);
            }
          };

          return (
            <div key={`${line.lineNumber ?? 'x'}-${idx}`}>
              <div
                onClick={canJump ? handleJump : undefined}
                role={canJump ? 'button' : undefined}
                tabIndex={canJump ? 0 : undefined}
                onKeyDown={
                  canJump
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleJump();
                        }
                      }
                    : undefined
                }
                title={
                  canJump
                    ? `Click to jump to Line ${line.lineNumber}:${line.jumpColumn ?? fallbackColumn ?? 1}`
                    : undefined
                }
                className={`flex items-stretch whitespace-pre ${
                  line.isErrorLine
                    ? `${styles.errorRowBg} text-[var(--cf-text-primary)] ${canJump ? 'cursor-pointer hover:brightness-105' : ''}`
                    : 'text-[var(--cf-text-muted)]/85'
                }`}
              >
                <span
                  className={`select-none shrink-0 px-2 border-r text-right tabular-nums ${
                    line.isErrorLine
                      ? `font-semibold ${styles.errorLineNum}`
                      : 'text-[var(--cf-text-muted)]/60 border-r-[var(--cf-border)]'
                  }`}
                >
                  {lineLabel}
                </span>
                <span className="px-2.5">
                  {renderCodeLineWithHighlight(line, styles.tokenHighlight)}
                </span>
              </div>

              {line.isErrorLine && line.pointerMarker && (
                <div
                  onClick={canJump ? handleJump : undefined}
                  className={`flex items-stretch whitespace-pre ${styles.errorRowBg} ${canJump ? 'cursor-pointer' : ''}`}
                >
                  <span
                    aria-hidden="true"
                    className={`select-none shrink-0 px-2 border-r text-right font-bold ${styles.errorLineNum}`}
                  >
                    {' '.repeat(gutterCh)}
                  </span>
                  <span className={`px-2.5 pb-0.5 font-bold tracking-normal ${styles.pointerText}`}>
                    <span>{line.pointerPrefix ?? ''}</span>
                    <span aria-label="Error location pointer">{line.pointerMarker}</span>
                    {line.pointerNote && (
                      <span className="ml-2 text-[10px] font-sans font-semibold opacity-90">
                        {line.pointerNote}
                      </span>
                    )}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ErrorMessageView({
  languageId,
  status,
  compileOutput,
  stderr,
  errorMessage,
  heading,
  compact = false,
  wrapClass = 'whitespace-pre-wrap break-words',
  code = '',
  onJumpToLine,
  onApplyQuickFix,
  children,
}: ErrorMessageViewProps) {
  const [viewMode, setViewMode] = useState<'formatted' | 'raw'>('formatted');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [copied, setCopied] = useState(false);

  const diagnostics = useMemo(
    () =>
      parseExecutionErrors({
        languageId,
        status,
        compileOutput,
        stderr,
        errorMessage,
      }),
    [languageId, status, compileOutput, stderr, errorMessage],
  );

  const summary = useMemo(
    () => formatDiagnosticsSummary(diagnostics, status),
    [diagnostics, status],
  );

  const activeFilter: FilterMode = useMemo(() => {
    if (filter === 'error' && summary.errorCount === 0) return 'all';
    if (filter === 'warning' && summary.warningCount === 0) return 'all';
    if (filter === 'note' && summary.noteCount === 0) return 'all';
    return filter;
  }, [filter, summary]);

  const visibleDiagnostics = useMemo(() => {
    if (activeFilter === 'all') return diagnostics;
    return diagnostics.filter((d) => d.severity === activeFilter);
  }, [diagnostics, activeFilter]);

  const bucketCount =
    (summary.errorCount > 0 ? 1 : 0) +
    (summary.warningCount > 0 ? 1 : 0) +
    (summary.noteCount > 0 ? 1 : 0);

  const rawText = useMemo(() => {
    const parts: string[] = [];
    const normCompile = (compileOutput ?? '').trim();
    const normStderr = (stderr ?? '').trim();
    const normErr = (errorMessage ?? '').trim();
    if (normCompile) parts.push(normCompile);
    if (normStderr && normStderr !== normCompile) parts.push(normStderr);
    if (
      normErr &&
      status !== 'succeeded' &&
      normErr !== normCompile &&
      normErr !== normStderr
    ) {
      parts.push(normErr);
    }
    return parts.join('\n\n');
  }, [compileOutput, stderr, errorMessage, status]);

  if (diagnostics.length === 0) return null;

  const hasErrors = summary.errorCount > 0;
  const hasWarnings = summary.warningCount > 0;
  const headerAccent = hasErrors
    ? 'text-rose-600 dark:text-rose-300'
    : hasWarnings
      ? 'text-amber-600 dark:text-amber-300'
      : 'text-sky-600 dark:text-sky-300';

  const handleCopy = async () => {
    const text =
      viewMode === 'raw' ? rawText : formatDiagnosticsAsText(visibleDiagnostics);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard may be blocked in restricted iframe contexts.
    }
  };

  return (
    <div className="space-y-2 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`flex flex-wrap items-center gap-1.5 text-[11px] font-semibold ${headerAccent}`}>
          <MessageSquareWarning className="w-3.5 h-3.5 shrink-0" />
          <span>{heading ?? summary.headline}</span>
          {summary.compileErrorCount > 0 && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border border-orange-500/35 bg-orange-500/15 text-orange-700 dark:text-orange-300 tabular-nums">
              {summary.compileErrorCount} Compile
            </span>
          )}
          {summary.runtimeExceptionCount > 0 && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-300 tabular-nums">
              {summary.runtimeExceptionCount} Runtime
            </span>
          )}
          {summary.warningCount > 0 && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300 tabular-nums">
              {summary.warningCount} {summary.warningCount === 1 ? 'Warning' : 'Warnings'}
            </span>
          )}
          {summary.noteCount > 0 && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border border-sky-500/30 bg-sky-500/15 text-sky-700 dark:text-sky-300 tabular-nums">
              {summary.noteCount} {summary.noteCount === 1 ? 'Note' : 'Notes'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <div className="flex items-center rounded border border-[var(--cf-border)] overflow-hidden text-[10px] font-medium">
            <button
              type="button"
              onClick={() => setViewMode('formatted')}
              className={`px-2 py-0.5 transition-colors ${
                viewMode === 'formatted'
                  ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                  : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
              }`}
              title="Structured message view"
            >
              Messages
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`flex items-center gap-1 px-2 py-0.5 border-l border-[var(--cf-border)] transition-colors ${
                viewMode === 'raw'
                  ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                  : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
              }`}
              title="Raw compiler/runtime text"
            >
              <Code2 className="w-3 h-3" />
              <span>Raw</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors"
            title={viewMode === 'raw' ? 'Copy raw error text' : 'Copy formatted messages'}
          >
            {copied ? (
              <Check className="w-3 h-3 text-emerald-500" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {viewMode === 'formatted' && bucketCount > 1 && (
        <div className="flex flex-wrap items-center gap-1 text-[10px] font-medium">
          {(
            [
              { id: 'all', label: `All (${diagnostics.length})`, show: true },
              { id: 'error', label: `Errors (${summary.errorCount})`, show: summary.errorCount > 0 },
              { id: 'warning', label: `Warnings (${summary.warningCount})`, show: summary.warningCount > 0 },
              { id: 'note', label: `Notes (${summary.noteCount})`, show: summary.noteCount > 0 },
            ] as const
          )
            .filter((item) => item.show)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`px-2 py-0.5 rounded border transition-colors tabular-nums ${
                  activeFilter === item.id
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)]/70 text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                {item.label}
              </button>
            ))}
        </div>
      )}

      {viewMode === 'raw' ? (
        <pre
          className={`${compact ? 'p-2 text-[11px]' : 'p-2.5 text-xs'} rounded border border-rose-500/25 bg-rose-500/[0.07] dark:bg-rose-950/20 text-rose-700 dark:text-rose-200 font-mono leading-relaxed ${wrapClass}`}
        >
          {rawText}
        </pre>
      ) : (
        <div className="space-y-1.5">
          {visibleDiagnostics.map((diag) => {
            const styles = KIND_STYLES[diag.kind];
            const locText =
              diag.line !== null
                ? `Line ${diag.line}${diag.column !== null ? `:${diag.column}` : ''}`
                : null;
            const showBody =
              diag.message.trim() !== '' &&
              diag.message.trim() !== diag.title.trim();

            return (
              <div
                key={diag.id}
                className={`rounded border border-l-[3px] ${styles.card} ${
                  compact ? 'p-2 space-y-1.5' : 'p-2.5 space-y-2'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <KindIcon kind={diag.kind} />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border ${styles.badge}`}
                        >
                          {diag.category}
                        </span>
                        {diag.code && diag.code !== diag.category && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)]/70 text-[var(--cf-text-muted)]">
                            {diag.code}
                          </span>
                        )}
                      </div>
                      <div
                        className={`${compact ? 'text-[11px]' : 'text-xs'} font-semibold text-[var(--cf-text-primary)] leading-snug break-words`}
                      >
                        {diag.title}
                      </div>
                    </div>
                  </div>

                  {locText && (
                    onJumpToLine ? (
                      <button
                        type="button"
                        onClick={() => onJumpToLine(diag.line!, diag.column ?? 1)}
                        className={`shrink-0 flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] ${styles.jumpRing} text-[11px] font-mono font-medium text-[var(--cf-text-primary)] tabular-nums transition-colors`}
                        title={`Jump to ${diag.location ? `${diag.location} ` : ''}${locText}`}
                      >
                        <LocateFixed className={`w-3 h-3 ${styles.iconColor}`} />
                        <span>{locText}</span>
                      </button>
                    ) : (
                      <span className="shrink-0 px-2 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[11px] font-mono text-[var(--cf-text-muted)] tabular-nums">
                        {locText}
                      </span>
                    )
                  )}
                </div>

                {showBody && (
                  <p
                    className={`${compact ? 'text-[11px]' : 'text-xs'} font-mono text-[var(--cf-text-primary)]/90 leading-relaxed pl-5 ${wrapClass}`}
                  >
                    {diag.message}
                  </p>
                )}

                {(() => {
                  const codeFrame = buildDiagnosticCodeFrame(diag, code, { compact });
                  if (!codeFrame) return null;
                  return (
                    <ErrorCodeFrameBlock
                      frame={codeFrame}
                      styles={styles}
                      fallbackColumn={diag.column}
                      onJumpToLine={onJumpToLine}
                    />
                  );
                })()}

                {diag.frames && diag.frames.length > 1 && (
                  <div className="ml-5 flex flex-wrap items-center gap-1 text-[10px]">
                    <span className="text-[var(--cf-text-muted)] font-medium mr-0.5">
                      Call stack:
                    </span>
                    {diag.frames.slice(0, 5).map((frame, idx) =>
                      onJumpToLine ? (
                        <button
                          key={`${frame.location ?? 'f'}-${frame.line}-${idx}`}
                          type="button"
                          onClick={() => onJumpToLine(frame.line, frame.column ?? 1)}
                          className={`px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] ${styles.jumpRing} font-mono text-[var(--cf-text-primary)] tabular-nums transition-colors`}
                          title={`Jump to ${frame.location ?? 'source'} Line ${frame.line}`}
                        >
                          {frame.label}:L{frame.line}
                        </button>
                      ) : (
                        <span
                          key={`${frame.location ?? 'f'}-${frame.line}-${idx}`}
                          className="px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] font-mono text-[var(--cf-text-muted)] tabular-nums"
                        >
                          {frame.label}:L{frame.line}
                        </span>
                      ),
                    )}
                  </div>
                )}

                {diag.hint && (
                  <div className="ml-5 flex items-start gap-1.5 px-2 py-1.5 rounded border border-sky-500/20 bg-sky-500/[0.07] dark:bg-sky-950/20 text-[11px] text-sky-800 dark:text-sky-200 leading-snug">
                    <Lightbulb className="w-3.5 h-3.5 shrink-0 text-sky-500 dark:text-sky-400 mt-0.5" />
                    <span>
                      <strong className="font-semibold">Hint:</strong> {diag.hint}
                    </span>
                  </div>
                )}

                {onApplyQuickFix && code && (() => {
                  const fixes = getQuickFixesForDiagnostic(diag, code, languageId);
                  if (fixes.length === 0) return null;
                  return (
                    <div className="ml-5 flex flex-wrap items-center gap-1.5 pt-0.5">
                      {fixes.map((fix) => (
                        <button
                          key={fix.id}
                          type="button"
                          onClick={() => onApplyQuickFix(fix)}
                          title={fix.description}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 transition-colors"
                        >
                          <Wrench className="w-3 h-3 shrink-0" />
                          <span>Fix: {fix.label}</span>
                        </button>
                      ))}
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}

      {children}
    </div>
  );
}
