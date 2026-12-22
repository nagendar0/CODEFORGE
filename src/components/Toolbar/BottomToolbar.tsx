import { memo } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Bug,
  CheckCircle2,
  Clock,
  Cpu,
  Loader2,
  OctagonX,
  Play,
  Square,
} from 'lucide-react';
import type { ExecutionResult, LanguageDefinition, RuntimeStatus } from '../../types/ide';
import { isRuntimeActive } from '../../utils/runtimeStatus';

interface BottomToolbarProps {
  language: LanguageDefinition;
  runtime: RuntimeStatus | undefined;
  backendStatus?: 'checking' | 'online' | 'offline';
  isRunning: boolean;
  isDebugging: boolean;
  isDebugActive: boolean;
  result: ExecutionResult | null;
  cursor: { line: number; column: number };
  onRun: () => void;
  onDebug: () => void;
  onStop: () => void;
  onSaveSnippet: () => void;
  onOpenRuntimes: () => void;
}

export const BottomToolbar = memo(function BottomToolbar({
  language,
  runtime,
  backendStatus = 'online',
  isRunning,
  isDebugging,
  isDebugActive,
  result,
  cursor,
  onRun,
  onDebug,
  onStop,
  onSaveSnippet,
  onOpenRuntimes,
}: BottomToolbarProps) {
  const renderExecutionStatus = () => {
    if (isDebugging) {
      return (
        <span className="flex items-center gap-1.5 text-xs font-medium text-amber-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Tracing steps</span>
        </span>
      );
    }
    if (isRunning) {
      return (
        <span className="flex items-center gap-1.5 text-xs font-medium text-sky-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Running</span>
        </span>
      );
    }
    if (!result) {
      return <span className="text-xs text-[var(--cf-text-muted)]">Idle</span>;
    }
    switch (result.status) {
      case 'succeeded':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Succeeded · {result.durationMs} ms</span>
          </span>
        );
      case 'compile_error':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-rose-400">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>Compile error</span>
          </span>
        );
      case 'runtime_error':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-rose-400">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>Runtime error</span>
          </span>
        );
      case 'timed_out':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-amber-400">
            <Clock className="w-3.5 h-3.5" />
            <span>Timed out</span>
          </span>
        );
      case 'terminated':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-amber-400">
            <OctagonX className="w-3.5 h-3.5" />
            <span>Terminated</span>
          </span>
        );
      default:
        return <span className="text-xs text-[var(--cf-text-muted)]">Idle</span>;
    }
  };

  const runtimeReady = isRuntimeActive(runtime);
  const runtimeLabel = runtimeReady
    ? runtime?.detectedBinary ?? 'Ready'
    : !runtime && backendStatus === 'checking'
      ? 'Checking...'
      : backendStatus === 'offline'
        ? 'Server Offline'
        : 'Runtime Missing';

  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2 border-t border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shrink-0">
      <div className="flex items-center gap-3 min-w-0 font-mono tabular-nums">
        <div className="flex items-center">{renderExecutionStatus()}</div>
        <span className="text-xs text-[var(--cf-text-muted)] hidden sm:inline whitespace-nowrap shrink-0">
          Ln {cursor.line}, Col {cursor.column}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenRuntimes}
          title={
            runtime?.version
              ? `${runtime.detectedBinary ?? language.name}: ${runtime.version}`
              : backendStatus === 'offline'
                ? 'Local compiler server is unreachable from this window. Click to inspect runtime status.'
                : runtime?.missingDependency ?? 'Inspect runtimes'
          }
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            runtimeReady
              ? 'text-emerald-400 border-emerald-500/30 hover:border-emerald-500/50'
              : !runtime && backendStatus === 'checking'
                ? 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                : 'text-amber-400 border-amber-500/40'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{runtimeLabel}</span>
        </button>

        <button
          type="button"
          onClick={onSaveSnippet}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)] text-xs font-medium transition-colors whitespace-nowrap shrink-0"
        >
          <BookmarkPlus className="w-3.5 h-3.5" />
          <span>Save Snippet</span>
        </button>

        {(isRunning || isDebugging) && (
          <button
            type="button"
            onClick={onStop}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop</span>
          </button>
        )}

        <button
          type="button"
          onClick={onDebug}
          disabled={isRunning || isDebugging}
          title="Step-by-step debug trace"
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:pointer-events-none ${
            isDebugActive
              ? 'border-amber-500/60 bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'
              : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] text-amber-400 hover:border-amber-500/50'
          }`}
        >
          {isDebugging ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Bug className="w-3.5 h-3.5" />
          )}
          <span>{isDebugging ? 'Tracing...' : 'Debug'}</span>
        </button>

        <button
          type="button"
          onClick={onRun}
          disabled={isRunning || isDebugging}
          className="flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:pointer-events-none text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>{isRunning ? 'Running...' : 'Run Code'}</span>
        </button>
      </div>
    </div>
  );
});
