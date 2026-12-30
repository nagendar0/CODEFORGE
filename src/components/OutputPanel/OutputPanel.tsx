import { memo, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Eraser,
  Eye,
  FlaskConical,
  History,
  Layers,
  Loader2,
  OctagonX,
  Plus,
  RotateCcw,
  Trash2,
  WrapText,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  DebugTraceResult,
  ExecutionResult,
  LanguageDefinition,
  OutputCheckerMode,
  RunHistoryEntry,
  RuntimeInstallResult,
  RuntimeProgressState,
  RuntimeStatus,
  TestCaseItem,
  TestCaseRunResult,
} from '../../types/ide';
import {
  evaluateWatchExpressions,
  parseVariableMemoryShape,
} from '../../utils/debugWatch';
import { isRuntimeActive } from '../../utils/runtimeStatus';
import {
  OUTPUT_CHECKER_LABELS,
  buildOutputDiff,
  getExecutionVerdict,
  getTestCaseVerdict,
  type TestVerdict,
} from '../../utils/testCases';
import { ErrorMessageView } from './ErrorMessageView';
import { RunHistoryView } from './RunHistoryView';
import type { QuickFixAction } from '../../utils/errorQuickFixes';

const VERDICT_STYLES: Record<TestVerdict, string> = {
  AC: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400',
  WA: 'border-rose-500/40 bg-rose-500/15 text-rose-400',
  TLE: 'border-amber-500/40 bg-amber-500/15 text-amber-400',
  RE: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  CE: 'border-orange-500/40 bg-orange-500/15 text-orange-400',
};

interface OutputPanelProps {
  language: LanguageDefinition;
  isRunning: boolean;
  isDebugging: boolean;
  debugTrace: DebugTraceResult | null;
  debugStepIndex: number;
  result: ExecutionResult | null;
  runtime: RuntimeStatus | undefined;
  backendStatus?: 'checking' | 'online' | 'offline';
  isInstallingRuntime: boolean;
  installResult?: RuntimeInstallResult;
  runtimeProgress?: RuntimeProgressState | null;
  collapsed: boolean;
  watchExpressions?: string[];
  onAddWatch?: (expr: string) => void;
  onRemoveWatch?: (expr: string) => void;
  inputMode?: 'stdin' | 'testcases';
  checkerMode?: OutputCheckerMode;
  testCases?: TestCaseItem[];
  testCaseResults?: TestCaseRunResult[];
  isRunningCases?: boolean;
  onToggleCollapse: () => void;
  onClear: () => void;
  onExitDebug: () => void;
  onInstallRuntime: (languageId: string) => Promise<RuntimeInstallResult>;
  onOpenRuntimes: () => void;
  onRetryBackend?: () => void;
  onJumpToLine?: (line: number, column?: number) => void;
  code?: string;
  onApplyQuickFix?: (fix: QuickFixAction) => void;
  runHistory?: RunHistoryEntry[];
  onRestoreHistoryCode?: (entry: RunHistoryEntry) => void;
  onDeleteHistoryEntry?: (entryId: string) => void;
  onClearHistory?: () => void;
  undoBanner?: { summary: string; onUndo: () => void; onDismiss: () => void } | null;
}

export const OutputPanel = memo(function OutputPanel({
  language,
  isRunning,
  isDebugging,
  debugTrace,
  debugStepIndex,
  result,
  runtime,
  backendStatus = 'online',
  isInstallingRuntime,
  installResult,
  runtimeProgress = null,
  collapsed,
  watchExpressions = [],
  onAddWatch,
  onRemoveWatch,
  inputMode = 'stdin',
  checkerMode = 'exact',
  testCases = [],
  testCaseResults = [],
  isRunningCases = false,
  onToggleCollapse,
  onClear,
  onExitDebug,
  onInstallRuntime,
  onOpenRuntimes,
  onRetryBackend,
  onJumpToLine,
  code = '',
  onApplyQuickFix,
  runHistory = [],
  onRestoreHistoryCode,
  onDeleteHistoryEntry,
  onClearHistory,
  undoBanner = null,
}: OutputPanelProps) {
  const [activeTab, setActiveTab] = useState<'output' | 'compiler' | 'cases' | 'history'>('output');
  const [copied, setCopied] = useState(false);
  const [wrapOutput, setWrapOutput] = useState(true);
  const [watchDraft, setWatchDraft] = useState('');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [caseViewMode, setCaseViewMode] = useState<'diff' | 'raw' | null>(null);

  const hasTestResults = testCaseResults.length > 0;
  useEffect(() => {
    if (isRunningCases || (inputMode === 'testcases' && hasTestResults)) {
      setActiveTab('cases');
    } else if (inputMode === 'stdin' && activeTab === 'cases' && !hasTestResults) {
      setActiveTab('output');
    }
  }, [isRunningCases, inputMode, hasTestResults, activeTab]);

  useEffect(() => {
    if (testCaseResults.length === 0) {
      setSelectedCaseId(null);
      return;
    }
    if (!selectedCaseId || !testCaseResults.some((r) => r.caseId === selectedCaseId)) {
      const firstFailed = testCaseResults.find((r) => !r.passed);
      setSelectedCaseId((firstFailed ?? testCaseResults[0]).caseId);
    }
  }, [testCaseResults, selectedCaseId]);

  const isDebugActive = Boolean(debugTrace);
  const clampedStepIndex =
    debugTrace && debugTrace.steps.length > 0
      ? Math.min(Math.max(debugStepIndex, 0), debugTrace.steps.length - 1)
      : 0;
  const currentDebugStep =
    debugTrace && debugTrace.steps.length > 0 ? debugTrace.steps[clampedStepIndex] : null;
  const prevDebugStep =
    debugTrace && clampedStepIndex > 0 ? debugTrace.steps[clampedStepIndex - 1] ?? null : null;
  const stepParity = clampedStepIndex % 2 === 0 ? 'a' : 'b';

  const effectiveTab =
    activeTab === 'compiler' && language.executionMode !== 'compiled'
      ? 'output'
      : activeTab === 'cases' && !hasTestResults && !isRunningCases
        ? 'output'
        : activeTab;

  const watchEvaluations = useMemo(
    () =>
      isDebugActive
        ? evaluateWatchExpressions(watchExpressions, currentDebugStep)
        : [],
    [isDebugActive, watchExpressions, currentDebugStep],
  );

  const prevWatchValues = useMemo(() => {
    const map = new Map<string, string>();
    if (!isDebugActive || !prevDebugStep) return map;
    for (const item of evaluateWatchExpressions(watchExpressions, prevDebugStep)) {
      if (!item.error) map.set(item.expression, item.value);
    }
    return map;
  }, [isDebugActive, watchExpressions, prevDebugStep]);

  const prevLocalValues = useMemo(() => {
    const map = new Map<string, string>();
    if (!prevDebugStep) return map;
    for (const v of prevDebugStep.locals) {
      map.set(v.name, v.value);
    }
    return map;
  }, [prevDebugStep]);

  const prevMemoryShapes = useMemo(() => {
    const map = new Map<string, ReturnType<typeof parseVariableMemoryShape>>();
    if (!prevDebugStep) return map;
    for (const v of prevDebugStep.locals) {
      const shape = parseVariableMemoryShape(v);
      if (shape.kind !== 'primitive') {
        map.set(v.name, shape);
      }
    }
    return map;
  }, [prevDebugStep]);

  const memoryCards = useMemo(() => {
    if (!currentDebugStep) return [];
    return currentDebugStep.locals
      .map((v) => ({ variable: v, shape: parseVariableMemoryShape(v) }))
      .filter((entry) => entry.shape.kind !== 'primitive');
  }, [currentDebugStep]);

  const activeText = useMemo(() => {
    if (isDebugActive) {
      return [
        currentDebugStep?.stdout ?? debugTrace?.stdout,
        currentDebugStep?.stderr ?? debugTrace?.stderr,
        debugTrace?.errorMessage,
      ]
        .filter(Boolean)
        .join('\n');
    }
    if (effectiveTab === 'cases' && hasTestResults) {
      const selected =
        testCaseResults.find((r) => r.caseId === selectedCaseId) ?? testCaseResults[0];
      return [selected?.stdout, selected?.compileOutput, selected?.stderr, selected?.errorMessage]
        .filter(Boolean)
        .join('\n');
    }
    if (effectiveTab === 'compiler') {
      return result?.compileOutput ?? '';
    }
    return [result?.stdout, result?.compileOutput, result?.stderr, result?.status !== 'succeeded' ? result?.errorMessage : null]
      .filter(Boolean)
      .join('\n');
  }, [
    isDebugActive,
    currentDebugStep,
    debugTrace,
    effectiveTab,
    hasTestResults,
    testCaseResults,
    selectedCaseId,
    result,
  ]);

  const outputMetrics = useMemo(() => {
    if (!activeText) return null;
    const lineCount = activeText.endsWith('\n')
      ? activeText.split('\n').length - 1
      : activeText.split('\n').length;
    const byteCount = new TextEncoder().encode(activeText).length;
    const sizeLabel =
      byteCount < 1024 ? `${byteCount} B` : `${(byteCount / 1024).toFixed(1)} KB`;
    return `${lineCount} ${lineCount === 1 ? 'line' : 'lines'} · ${sizeLabel}`;
  }, [activeText]);

  const wrapClass = wrapOutput ? 'whitespace-pre-wrap break-words' : 'whitespace-pre';

  const handleCopy = async () => {
    if (!activeText) return;
    await navigator.clipboard.writeText(activeText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownloadOutput = () => {
    if (!activeText) return;
    const blob = new Blob([activeText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${language.id}-output.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const renderStatusBadge = () => {
    if (isDebugging) {
      return (
        <span className="flex items-center gap-1.5 text-xs font-medium text-amber-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Tracing</span>
        </span>
      );
    }
    if (isRunning || isRunningCases) {
      return (
        <span className="flex items-center gap-1.5 text-xs font-medium text-sky-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>{isRunningCases ? 'Running Cases' : 'Running'}</span>
        </span>
      );
    }
    if (debugTrace) {
      return (
        <span className="flex items-center gap-1.5 text-xs font-medium text-amber-400">
          <Bug className="w-3.5 h-3.5" />
          <span>
            {currentDebugStep
              ? `Step ${debugStepIndex + 1}/${debugTrace.steps.length} · Line ${currentDebugStep.line}`
              : 'Debug'}
          </span>
        </span>
      );
    }
    if (effectiveTab === 'cases' && hasTestResults) {
      const passed = testCaseResults.filter((r) => r.passed).length;
      const allPassed = passed === testCaseResults.length;
      const worstVerdict: TestVerdict = allPassed
        ? 'AC'
        : testCaseResults.some((r) => getTestCaseVerdict(r) === 'CE')
          ? 'CE'
          : testCaseResults.some((r) => getTestCaseVerdict(r) === 'TLE')
            ? 'TLE'
            : testCaseResults.some((r) => getTestCaseVerdict(r) === 'RE')
              ? 'RE'
              : 'WA';
      return (
        <span className="flex items-center gap-1.5 text-xs font-medium">
          <span
            className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold tracking-wider ${VERDICT_STYLES[worstVerdict]}`}
          >
            {worstVerdict}
          </span>
          <span className={allPassed ? 'text-emerald-400' : 'text-rose-400'}>
            {passed}/{testCaseResults.length} Passed
          </span>
        </span>
      );
    }
    if (!result) return null;
    const singleVerdict = getExecutionVerdict(result.status);
    switch (result.status) {
      case 'succeeded':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Succeeded</span>
          </span>
        );
      case 'compile_error':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-rose-400">
            {singleVerdict && (
              <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${VERDICT_STYLES[singleVerdict]}`}>
                {singleVerdict}
              </span>
            )}
            <span>Compilation Failed</span>
          </span>
        );
      case 'runtime_error':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-rose-400">
            {singleVerdict && (
              <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${VERDICT_STYLES[singleVerdict]}`}>
                {singleVerdict}
              </span>
            )}
            <span>Runtime Error</span>
          </span>
        );
      case 'timed_out':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-amber-400">
            {singleVerdict && (
              <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${VERDICT_STYLES[singleVerdict]}`}>
                {singleVerdict}
              </span>
            )}
            <span>Timed Out</span>
          </span>
        );
      case 'terminated':
        return (
          <span className="flex items-center gap-1.5 text-xs font-medium text-amber-400">
            <OctagonX className="w-3.5 h-3.5" />
            <span>Stopped</span>
          </span>
        );
      default:
        return null;
    }
  };

  const selectedCaseResult =
    hasTestResults
      ? testCaseResults.find((r) => r.caseId === selectedCaseId) ?? testCaseResults[0]
      : null;
  const selectedCaseMeta = selectedCaseResult
    ? testCases.find((tc) => tc.id === selectedCaseResult.caseId)
    : null;
  const selectedCaseVerdict = selectedCaseResult ? getTestCaseVerdict(selectedCaseResult) : null;
  const selectedCaseDiff = useMemo(() => {
    if (!selectedCaseResult) return null;
    return buildOutputDiff(
      selectedCaseMeta?.expectedOutput ?? '',
      selectedCaseResult.stdout ?? '',
      checkerMode,
    );
  }, [selectedCaseMeta?.expectedOutput, selectedCaseResult, checkerMode]);
  const effectiveCaseViewMode: 'diff' | 'raw' =
    caseViewMode ??
    (selectedCaseResult && !selectedCaseResult.passed && (selectedCaseMeta?.expectedOutput ?? '').length > 0
      ? 'diff'
      : 'raw');

  return (
    <div className="flex flex-col h-full rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="text-xs font-semibold tracking-wide text-[var(--cf-text-primary)]">
            {isDebugActive ? 'Output & Observer' : 'Output'}
          </h2>
          {renderStatusBadge()}
          {!isDebugActive && effectiveTab !== 'cases' && result && !isRunning && (
            <div className="flex items-center gap-2 text-xs text-[var(--cf-text-muted)] font-mono tabular-nums truncate">
              {language.executionMode === 'compiled' && result.status !== 'compile_error' ? (
                result.compileDurationMs === 0 ? (
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <Zap className="w-3 h-3 shrink-0" />
                    <span>Cached · {result.durationMs} ms</span>
                  </span>
                ) : (
                  <span>
                    · Compile {result.compileDurationMs} ms · Run{' '}
                    {Math.max(0, result.durationMs - result.compileDurationMs)} ms
                  </span>
                )
              ) : (
                <span>· {result.durationMs} ms</span>
              )}
              {result.exitCode !== null && <span>· exit {result.exitCode}</span>}
              {outputMetrics && <span className="hidden md:inline">· {outputMetrics}</span>}
            </div>
          )}
          {isDebugActive && debugTrace && (
            <div className="hidden sm:flex items-center gap-2 text-xs text-[var(--cf-text-muted)] font-mono tabular-nums truncate">
              <span>· {debugTrace.durationMs} ms</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!collapsed && (
            <>
              {!isDebugActive && (
                <div className="flex items-center rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setActiveTab('output')}
                    className={`px-2 py-0.5 text-xs font-medium rounded transition-colors ${
                      effectiveTab === 'output'
                        ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                        : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                    }`}
                  >
                    Output
                  </button>
                  {(hasTestResults || isRunningCases) && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('cases')}
                      className={`flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded transition-colors ${
                        effectiveTab === 'cases'
                          ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                          : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                      }`}
                    >
                      <FlaskConical className="w-3 h-3 text-sky-400" />
                      <span>Cases</span>
                    </button>
                  )}
                  {language.executionMode === 'compiled' && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('compiler')}
                      className={`px-2 py-0.5 text-xs font-medium rounded transition-colors ${
                        effectiveTab === 'compiler'
                          ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                          : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                      }`}
                    >
                      Compiler
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className={`flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded transition-colors ${
                      effectiveTab === 'history'
                        ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                        : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                    }`}
                  >
                    <History className="w-3 h-3" />
                    <span>History</span>
                    {runHistory.length > 0 && (
                      <span className="text-[10px] font-mono opacity-75 tabular-nums">
                        {runHistory.length}
                      </span>
                    )}
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setWrapOutput((prev) => !prev)}
                title={wrapOutput ? 'Disable line wrapping' : 'Enable line wrapping'}
                aria-pressed={wrapOutput}
                className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                  wrapOutput
                    ? 'border-sky-500/40 bg-sky-500/10 text-sky-400'
                    : 'border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
                }`}
              >
                <WrapText className="w-3 h-3" />
                <span className="hidden sm:inline">Wrap</span>
              </button>

              <button
                type="button"
                onClick={handleCopy}
                disabled={!activeText}
                title="Copy output"
                className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
              >
                <Copy className="w-3 h-3" />
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadOutput}
                disabled={!activeText}
                title="Save output as .txt"
                aria-label="Download output as text file"
                className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3 h-3" />
              </button>

              <button
                type="button"
                onClick={isDebugActive ? onExitDebug : onClear}
                disabled={!result && !debugTrace && !hasTestResults}
                title={isDebugActive ? 'Clear debug view' : 'Clear output'}
                className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
              >
                <Eraser className="w-3 h-3" />
                <span>{isDebugActive ? 'Close Debug' : 'Clear'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleCollapse}
            title={collapsed ? 'Expand Output' : 'Collapse Output'}
            aria-label={collapsed ? 'Expand Output' : 'Collapse Output'}
            className="p-1 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="flex-1 min-h-0 overflow-auto bg-[var(--cf-bg-app)]">
          {isDebugging ? (
            <div className="p-4 text-xs font-mono text-amber-400 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Tracing {language.name} execution step-by-step...</span>
            </div>
          ) : isDebugActive && debugTrace ? (
            <div className="flex flex-col h-full min-h-0 divide-y divide-[var(--cf-border)]">
              {/* Top: Step-by-Step Live Output & Call Stack */}
              <div className="p-3 space-y-2 font-mono text-xs overflow-auto max-h-[42%]">
                <div className="flex items-center justify-between text-[11px] font-sans font-semibold text-[var(--cf-text-muted)]">
                  <span>Step Output</span>
                  {currentDebugStep && (
                    <span className="font-mono text-amber-400">
                      Line {currentDebugStep.line} · {currentDebugStep.functionName}()
                    </span>
                  )}
                </div>

                {currentDebugStep?.callStack && currentDebugStep.callStack.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pb-1 text-[11px] font-mono">
                    <span className="inline-flex items-center gap-1 text-[var(--cf-text-muted)] font-sans font-medium mr-0.5">
                      <Layers className="w-3 h-3 text-amber-400" />
                      <span>Stack:</span>
                    </span>
                    {currentDebugStep.callStack.map((frame, idx) => {
                      const isTop = idx === currentDebugStep.callStack!.length - 1;
                      return (
                        <div key={`${frame.functionName}-${idx}`} className="inline-flex items-center gap-1">
                          {idx > 0 && (
                            <ArrowRight className="w-3 h-3 text-[var(--cf-text-muted)]" />
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded border transition-all duration-200 ${
                              isTop
                                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 font-semibold'
                                : 'border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-muted)]'
                            }`}
                          >
                            {frame.functionName}:L{frame.line}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {(debugTrace.errorMessage && debugTrace.status !== 'succeeded') ||
                (debugTrace.compileOutput && debugTrace.status === 'compile_error') ? (
                  <ErrorMessageView
                    languageId={language.id}
                    status={debugTrace.status}
                    compileOutput={debugTrace.status === 'compile_error' ? debugTrace.compileOutput : null}
                    errorMessage={debugTrace.errorMessage}
                    compact
                    wrapClass={wrapClass}
                    code={code}
                    onJumpToLine={onJumpToLine}
                    onApplyQuickFix={onApplyQuickFix}
                  />
                ) : null}

                {currentDebugStep ? (
                  <>
                    {currentDebugStep.stdout ? (
                      <pre className="whitespace-pre-wrap break-words text-[var(--cf-text-primary)] leading-relaxed">
                        {currentDebugStep.stdout}
                      </pre>
                    ) : (
                      <div className="text-[var(--cf-text-muted)] italic">
                        No output produced up to Step {debugStepIndex + 1} yet.
                      </div>
                    )}
                    {currentDebugStep.stderr && (
                      <ErrorMessageView
                        languageId={language.id}
                        status={debugTrace.status}
                        stderr={currentDebugStep.stderr}
                        heading="Standard Error (stderr)"
                        compact
                        wrapClass={wrapClass}
                        code={code}
                        onJumpToLine={onJumpToLine}
                        onApplyQuickFix={onApplyQuickFix}
                      />
                    )}
                  </>
                ) : (
                  debugTrace.stdout && (
                    <pre className="whitespace-pre-wrap break-words text-[var(--cf-text-primary)] leading-relaxed">
                      {debugTrace.stdout}
                    </pre>
                  )
                )}

                {debugTrace.truncatedTrace && (
                  <div className="text-[11px] text-amber-400">
                    Trace capped at {debugTrace.steps.length} execution steps.
                  </div>
                )}
              </div>

              {/* Bottom: Watch Expressions, Variables & Pointer/Array Memory View */}
              <div className="flex-1 min-h-0 p-3 flex flex-col gap-3 overflow-auto">
                {/* Watch Expressions */}
                {onAddWatch && (
                  <div className="space-y-1.5">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const trimmed = watchDraft.trim();
                        if (!trimmed) return;
                        onAddWatch(trimmed);
                        setWatchDraft('');
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={watchDraft}
                        onChange={(e) => setWatchDraft(e.target.value)}
                        placeholder="Add watch expression (e.g. total, arr[i], *p, a + b)..."
                        aria-label="Watch expression input"
                        className="flex-1 px-2.5 py-1 text-xs font-mono rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                      />
                      <button
                        type="submit"
                        className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] hover:bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)] shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Watch</span>
                      </button>
                    </form>

                    {watchEvaluations.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {watchEvaluations.map((w) => {
                          const prevVal = prevWatchValues.get(w.expression);
                          const watchChanged =
                            !w.error && prevVal !== undefined && prevVal !== w.value;
                          return (
                            <div
                              key={w.expression}
                              className={`cf-var-row flex items-center justify-between gap-2 px-2.5 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] font-mono text-xs ${
                                watchChanged ? `cf-var-changed-${stepParity}` : ''
                              }`}
                            >
                              <span className="text-sky-400 truncate">{w.expression}</span>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`truncate px-1 py-0.5 rounded transition-colors duration-200 ${
                                    w.error
                                      ? 'text-[var(--cf-text-muted)] italic'
                                      : watchChanged
                                        ? `text-sky-300 font-semibold cf-var-val-${stepParity}`
                                        : 'text-emerald-400 font-semibold'
                                  }`}
                                >
                                  {w.value}
                                </span>
                                {onRemoveWatch && (
                                  <button
                                    type="button"
                                    onClick={() => onRemoveWatch(w.expression)}
                                    title={`Remove watch ${w.expression}`}
                                    aria-label={`Remove watch ${w.expression}`}
                                    className="text-[var(--cf-text-muted)] hover:text-rose-400 shrink-0"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--cf-text-muted)]">
                  <span className="flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-sky-400" />
                    <span>Observer (Variables in Scope)</span>
                  </span>
                  {currentDebugStep && (
                    <span className="font-mono text-[var(--cf-text-muted)]">
                      event: {currentDebugStep.event}
                    </span>
                  )}
                </div>

                {!currentDebugStep ? (
                  <div className="text-xs text-[var(--cf-text-muted)]">
                    No execution steps recorded.
                  </div>
                ) : currentDebugStep.locals.length === 0 ? (
                  <div className="text-xs text-[var(--cf-text-muted)] font-mono">
                    No local variables in scope at Line {currentDebugStep.line}.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="border border-[var(--cf-border)] rounded-md overflow-hidden">
                      <table className="w-full text-left border-collapse font-mono text-xs">
                        <thead>
                          <tr className="bg-[var(--cf-bg-panel)] border-b border-[var(--cf-border)] text-[11px] text-[var(--cf-text-muted)]">
                            <th className="px-2.5 py-1.5 font-medium">Variable</th>
                            <th className="px-2.5 py-1.5 font-medium">Value</th>
                            <th className="px-2.5 py-1.5 font-medium">Type</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--cf-border)]/60">
                          {currentDebugStep.locals.map((v) => {
                            const prevVal = prevLocalValues.get(v.name);
                            const hasPrevDiff =
                              Boolean(v.changed) &&
                              prevVal !== undefined &&
                              prevVal !== v.value &&
                              prevVal.length <= 24 &&
                              v.value.length <= 40;
                            return (
                              <tr
                                key={v.name}
                                className={`cf-var-row ${
                                  v.changed ? `cf-var-changed-${stepParity}` : 'bg-transparent'
                                }`}
                              >
                                <td className="px-2.5 py-1.5 font-semibold text-sky-400 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span>{v.name}</span>
                                    {v.changed && (
                                      <span className="px-1 py-0.2 rounded text-[9px] font-sans uppercase tracking-wider bg-sky-500/20 text-sky-300 border border-sky-500/35 transition-opacity duration-200">
                                        updated
                                      </span>
                                    )}
                                  </span>
                                </td>
                                <td className="px-2.5 py-1.5 text-[var(--cf-text-primary)] break-all">
                                  <span className="inline-flex flex-wrap items-center gap-1.5">
                                    {hasPrevDiff && (
                                      <span className="text-[11px] text-[var(--cf-text-muted)] line-through opacity-75">
                                        {prevVal}
                                      </span>
                                    )}
                                    <span
                                      className={`rounded transition-colors duration-200 ${
                                        v.changed
                                          ? `px-1.5 py-0.5 font-semibold text-[var(--cf-text-primary)] cf-var-val-${stepParity}`
                                          : ''
                                      }`}
                                    >
                                      {v.value}
                                    </span>
                                  </span>
                                </td>
                                <td className="px-2.5 py-1.5 text-[var(--cf-text-muted)] whitespace-nowrap">
                                  {v.type}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Visual Pointer & Array Memory View */}
                    {memoryCards.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-[var(--cf-text-muted)]">
                          Memory &amp; Pointers View
                        </div>
                        <div className="space-y-2">
                          {memoryCards.map(({ variable, shape }) => {
                            const prevShape = prevMemoryShapes.get(variable.name);
                            if (shape.kind === 'pointer') {
                              const ptrChanged =
                                Boolean(variable.changed) ||
                                (prevShape?.kind === 'pointer' && prevShape.target !== shape.target);
                              return (
                                <div
                                  key={`mem-${variable.name}`}
                                  className={`cf-var-row flex items-center gap-2 p-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] font-mono text-xs ${
                                    ptrChanged ? `cf-mem-changed-${stepParity}` : ''
                                  }`}
                                >
                                  <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-400 font-semibold">
                                    *{variable.name}
                                  </span>
                                  <ArrowRight className="w-3.5 h-3.5 text-[var(--cf-text-muted)] shrink-0" />
                                  <span
                                    className={`px-2 py-0.5 rounded border transition-colors duration-200 ${
                                      shape.isNull
                                        ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                    }`}
                                  >
                                    {shape.target}
                                  </span>
                                </div>
                              );
                            }
                            if (shape.kind === 'array') {
                              const prevElements =
                                prevShape?.kind === 'array' ? prevShape.elements : null;
                              return (
                                <div
                                  key={`mem-${variable.name}`}
                                  className="p-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] space-y-1.5 font-mono text-xs"
                                >
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="text-sky-400 font-semibold">
                                      {variable.name}
                                    </span>
                                    <span className="text-[var(--cf-text-muted)]">
                                      [{shape.elements.length}
                                      {shape.truncated ? '+' : ''} cells]
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap gap-1">
                                    {shape.elements.map((cell, idx) => {
                                      const cellChanged =
                                        prevElements !== null &&
                                        prevElements[idx] !== undefined &&
                                        prevElements[idx] !== cell;
                                      return (
                                        <div
                                          key={`${variable.name}-${idx}`}
                                          className={`cf-var-row flex flex-col items-center min-w-[2.2rem] px-1.5 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] ${
                                            cellChanged ? `cf-mem-changed-${stepParity}` : ''
                                          }`}
                                        >
                                          <span className="text-[9px] text-[var(--cf-text-muted)]">
                                            [{idx}]
                                          </span>
                                          <span
                                            className={`font-medium ${
                                              cellChanged
                                                ? 'text-sky-300'
                                                : 'text-[var(--cf-text-primary)]'
                                            }`}
                                          >
                                            {cell}
                                          </span>
                                        </div>
                                      );
                                    })}
                                    {shape.truncated && (
                                      <div className="flex items-center px-2 text-[var(--cf-text-muted)]">
                                        ...
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            }
                            return null;
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : effectiveTab === 'history' ? (
            <RunHistoryView
              entries={runHistory}
              onRestoreCode={(entry) => onRestoreHistoryCode?.(entry)}
              onDeleteEntry={(id) => onDeleteHistoryEntry?.(id)}
              onClearHistory={() => onClearHistory?.()}
            />
          ) : effectiveTab === 'cases' ? (
            <div className="p-3 space-y-3 text-xs">
              {isRunningCases ? (
                <div className="p-3 font-mono text-sky-400 flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Running {testCases.length} test case(s)...</span>
                </div>
              ) : !selectedCaseResult ? (
                <div className="text-[var(--cf-text-muted)]">
                  Add expected outputs in the Test Cases panel and click Run All.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {testCaseResults.map((res, idx) => {
                        const meta = testCases.find((tc) => tc.id === res.caseId);
                        const isSel = res.caseId === selectedCaseResult.caseId;
                        const verdict = getTestCaseVerdict(res);
                        return (
                          <button
                            key={res.caseId}
                            type="button"
                            onClick={() => {
                              setSelectedCaseId(res.caseId);
                              setCaseViewMode(null);
                            }}
                            className={`flex items-center gap-1.5 px-2 py-1 rounded border font-mono text-xs transition-colors ${
                              isSel
                                ? 'border-sky-500/70 bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)] font-semibold'
                                : 'border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                            }`}
                          >
                            <span
                              className={`px-1 py-0 rounded border text-[9px] font-bold leading-4 tracking-wide ${VERDICT_STYLES[verdict]}`}
                            >
                              {verdict}
                            </span>
                            <span>{meta?.name ?? `Case ${idx + 1}`}</span>
                            <span className="text-[10px] opacity-75">{res.durationMs}ms</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {checkerMode !== 'exact' && (
                        <span
                          title={OUTPUT_CHECKER_LABELS[checkerMode].description}
                          className="px-1.5 py-0.5 rounded border border-sky-500/35 bg-sky-500/10 text-sky-400 font-mono text-[10px] font-medium"
                        >
                          {OUTPUT_CHECKER_LABELS[checkerMode].shortLabel}
                        </span>
                      )}
                      <div className="flex items-center rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] p-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setCaseViewMode('diff')}
                          className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                            effectiveCaseViewMode === 'diff'
                              ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                              : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                          }`}
                        >
                          Diff
                        </button>
                        <button
                          type="button"
                          onClick={() => setCaseViewMode('raw')}
                          className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors ${
                            effectiveCaseViewMode === 'raw'
                              ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                              : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                          }`}
                        >
                          Raw
                        </button>
                      </div>
                    </div>
                  </div>

                  {selectedCaseDiff && (selectedCaseDiff.mismatchCount > 0 || selectedCaseDiff.hasTrailingWhitespaceOnlyDiff) && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      {selectedCaseVerdict && (
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${VERDICT_STYLES[selectedCaseVerdict]}`}>
                          {selectedCaseVerdict}
                        </span>
                      )}
                      {selectedCaseDiff.mismatchCount > 0 ? (
                        <span className="text-rose-400">
                          First difference at {checkerMode === 'exact' ? 'line' : 'token'} {selectedCaseDiff.firstDiffLine} · {selectedCaseDiff.mismatchCount} mismatching{' '}
                          {checkerMode === 'exact'
                            ? selectedCaseDiff.mismatchCount === 1 ? 'line' : 'lines'
                            : selectedCaseDiff.mismatchCount === 1 ? 'token' : 'tokens'}
                        </span>
                      ) : (
                        <span className="text-amber-400">
                          Trailing whitespace difference only
                        </span>
                      )}
                    </div>
                  )}

                  {(selectedCaseResult.compileOutput ||
                    selectedCaseResult.errorMessage ||
                    selectedCaseResult.stderr) && (
                    <ErrorMessageView
                      languageId={language.id}
                      status={selectedCaseResult.status}
                      compileOutput={selectedCaseResult.compileOutput}
                      stderr={selectedCaseResult.stderr}
                      errorMessage={selectedCaseResult.errorMessage}
                      compact
                      wrapClass={wrapClass}
                      code={code}
                      onJumpToLine={onJumpToLine}
                      onApplyQuickFix={onApplyQuickFix}
                    />
                  )}

                  {effectiveCaseViewMode === 'diff' && selectedCaseDiff ? (
                    <div className="rounded border border-[var(--cf-border)] overflow-hidden font-mono text-[11px]">
                      <div className="grid grid-cols-2 border-b border-[var(--cf-border)] bg-[var(--cf-bg-elevated)]/70 text-[10px] font-sans font-semibold uppercase tracking-wide text-[var(--cf-text-muted)]">
                        <div className="px-2.5 py-1 border-r border-[var(--cf-border)]">
                          {checkerMode === 'exact' ? 'Expected' : 'Expected Token'}
                        </div>
                        <div className="px-2.5 py-1">
                          {checkerMode === 'exact' ? 'Actual' : 'Actual Token'}
                        </div>
                      </div>
                      <div className="max-h-64 overflow-auto divide-y divide-[var(--cf-border)]/40 bg-[var(--cf-bg-app)]">
                        {selectedCaseDiff.rows.length === 0 ? (
                          <div className="px-3 py-2 text-[var(--cf-text-muted)] italic">
                            Both expected and actual output are empty.
                          </div>
                        ) : (
                          selectedCaseDiff.rows.map((row) => {
                            const showWs = row.status === 'whitespace';
                            const fmtCell = (val: string | null) => {
                              if (val === null) return '';
                              return showWs ? val.replace(/[ \t]+$/, (ws) => ws.replace(/ /g, '·').replace(/\t/g, '→')) : val;
                            };
                            const leftBg =
                              row.status === 'changed' || row.status === 'missing'
                                ? 'bg-emerald-500/10 text-emerald-300'
                                : row.status === 'whitespace'
                                  ? 'bg-amber-500/10 text-amber-200'
                                  : row.status === 'extra'
                                    ? 'bg-[var(--cf-bg-panel)]/50 text-[var(--cf-text-muted)]'
                                    : 'text-[var(--cf-text-primary)]';
                            const rightBg =
                              row.status === 'changed' || row.status === 'extra'
                                ? 'bg-rose-500/12 text-rose-300'
                                : row.status === 'whitespace'
                                  ? 'bg-amber-500/10 text-amber-200'
                                  : row.status === 'missing'
                                    ? 'bg-[var(--cf-bg-panel)]/50 text-[var(--cf-text-muted)]'
                                    : 'text-[var(--cf-text-primary)]';
                            return (
                              <div key={row.lineNumber} className="grid grid-cols-2 min-w-0">
                                <div className={`flex min-w-0 border-r border-[var(--cf-border)] ${leftBg}`}>
                                  <span className="w-7 shrink-0 px-1.5 py-0.5 text-right text-[10px] select-none text-[var(--cf-text-muted)]/70 border-r border-[var(--cf-border)]/40 tabular-nums">
                                    {row.expectedLineNo ?? ''}
                                  </span>
                                  <span className={`px-2 py-0.5 min-w-0 flex-1 ${wrapOutput ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}`}>
                                    {row.expected === null ? (
                                      <span className="opacity-40 italic">—</span>
                                    ) : row.expected === '' ? (
                                      <span className="opacity-40 italic">(empty line)</span>
                                    ) : (
                                      fmtCell(row.expected)
                                    )}
                                  </span>
                                </div>
                                <div className={`flex min-w-0 ${rightBg}`}>
                                  <span className="w-7 shrink-0 px-1.5 py-0.5 text-right text-[10px] select-none text-[var(--cf-text-muted)]/70 border-r border-[var(--cf-border)]/40 tabular-nums">
                                    {row.actualLineNo ?? ''}
                                  </span>
                                  <span className={`px-2 py-0.5 min-w-0 flex-1 ${wrapOutput ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}`}>
                                    {row.actual === null ? (
                                      <span className="opacity-40 italic">—</span>
                                    ) : row.actual === '' ? (
                                      <span className="opacity-40 italic">(empty line)</span>
                                    ) : (
                                      fmtCell(row.actual)
                                    )}
                                  </span>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 font-mono">
                      <div className="space-y-1">
                        <div className="text-[10px] font-sans font-semibold uppercase tracking-wide text-[var(--cf-text-muted)]">
                          Expected Output
                        </div>
                        <pre
                          className={`p-2.5 rounded border min-h-[4rem] max-h-56 overflow-auto ${wrapClass} border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)]`}
                        >
                          {selectedCaseMeta?.expectedOutput || '(empty expected output)'}
                        </pre>
                      </div>
                      <div className="space-y-1">
                        <div className="text-[10px] font-sans font-semibold uppercase tracking-wide text-[var(--cf-text-muted)]">
                          Actual Output
                        </div>
                        <pre
                          className={`p-2.5 rounded border min-h-[4rem] max-h-56 overflow-auto ${wrapClass} ${
                            selectedCaseResult.passed
                              ? 'border-emerald-500/40 bg-emerald-500/5 text-[var(--cf-text-primary)]'
                              : 'border-rose-500/40 bg-rose-500/5 text-rose-300'
                          }`}
                        >
                          {selectedCaseResult.stdout || '(no stdout)'}
                        </pre>
                      </div>
                    </div>
                  )}

                  {/* stderr is rendered cleanly inside ErrorMessageView above */}
                </>
              )}
            </div>
          ) : isRunning ? (
            <div className="p-4 text-xs font-mono text-[var(--cf-text-muted)]">
              Executing {language.name} locally...
            </div>
          ) : !result ? (
            <div className="p-4 space-y-3 text-xs text-[var(--cf-text-muted)]">
              <p>
                Click <span className="font-medium text-[var(--cf-text-primary)]">Run Code</span> or
                press <span className="font-mono text-[var(--cf-text-primary)]">Ctrl/Cmd + Enter</span>{' '}
                to compile and execute locally.
              </p>
              {backendStatus === 'offline' && (
                <div className="p-3 rounded-md border border-sky-500/30 bg-sky-500/10 space-y-2.5">
                  <div className="font-medium text-sky-400">
                    {language.name} runtime installer available
                  </div>
                  <p className="text-[var(--cf-text-muted)] leading-relaxed">
                    Download the official {language.name} ({language.runtimeLabel}) installer directly for your system, or use built-in C, C++, and Python immediately offline.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isInstallingRuntime}
                      onClick={() => void onInstallRuntime(language.id)}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 transition-colors"
                    >
                      {isInstallingRuntime ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isInstallingRuntime
                          ? `Preparing ${language.name}...`
                          : `Install ${language.name}`}
                      </span>
                    </button>
                    {onRetryBackend && (
                      <button
                        type="button"
                        onClick={onRetryBackend}
                        className="px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                      >
                        Detect Local Server
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenRuntimes}
                      className="px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                    >
                      Runtimes
                    </button>
                  </div>
                  {runtimeProgress && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-sky-400">{runtimeProgress.stage}</span>
                        <span className="tabular-nums font-semibold text-[var(--cf-text-primary)]">
                          {runtimeProgress.percent}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-[var(--cf-bg-app)] overflow-hidden">
                        <div
                          className="h-full bg-sky-500 transition-all duration-150"
                          style={{ width: `${runtimeProgress.percent}%` }}
                        />
                      </div>
                    </div>
                  )}
                  {installResult?.success && installResult.downloadUrl && (
                    <div className="flex items-center justify-between gap-2 p-2 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-[11px]">
                      <span className="truncate">
                        Downloading {language.name} ({installResult.downloadFilename ?? 'installer'})...
                      </span>
                      <a
                        href={installResult.downloadUrl}
                        download={installResult.downloadFilename ?? undefined}
                        rel="noopener noreferrer"
                        className="underline font-medium text-sky-400 shrink-0"
                      >
                        Download again
                      </a>
                    </div>
                  )}
                </div>
              )}
              {backendStatus !== 'offline' &&
                runtime &&
                !isRuntimeActive(runtime) && (
                  <div className="p-3 rounded-md border border-amber-500/30 bg-amber-500/5 space-y-2.5">
                    <div className="font-medium text-amber-400">
                      {language.name} runtime is not installed on this system
                    </div>
                    <p className="text-[var(--cf-text-muted)]">
                      {runtime.missingDependency}. Install {language.name} directly to run programs
                      locally.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isInstallingRuntime}
                        onClick={() => void onInstallRuntime(language.id)}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 transition-colors"
                      >
                        {isInstallingRuntime ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isInstallingRuntime
                            ? `Installing ${language.name}...`
                            : `Install ${language.name}`}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={onOpenRuntimes}
                        className="px-2.5 py-1.5 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                      >
                        Runtimes
                      </button>
                    </div>
                    {runtimeProgress && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-mono">
                          <span className="text-sky-400">{runtimeProgress.stage}</span>
                          <span className="tabular-nums font-semibold text-[var(--cf-text-primary)]">
                            {runtimeProgress.percent}%
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[var(--cf-bg-app)] overflow-hidden">
                          <div
                            className="h-full bg-sky-500 transition-all duration-150"
                            style={{ width: `${runtimeProgress.percent}%` }}
                          />
                        </div>
                      </div>
                    )}
                    {installResult && !installResult.success && installResult.errorMessage && (
                      <div className="p-2 rounded border border-rose-500/30 bg-rose-500/10 text-rose-400 font-mono text-[11px]">
                        {installResult.errorMessage}
                      </div>
                    )}
                  </div>
                )}
            </div>
          ) : effectiveTab === 'compiler' ? (
            <div className="p-3 font-mono text-xs whitespace-pre-wrap break-words space-y-2.5">
              {undoBanner && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-[11px] font-sans text-emerald-700 dark:text-emerald-300">
                  <span>{undoBanner.summary}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={undoBanner.onUndo}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 font-medium transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Undo</span>
                    </button>
                    <button
                      type="button"
                      onClick={undoBanner.onDismiss}
                      className="px-1.5 py-0.5 rounded hover:bg-emerald-500/20 opacity-75 hover:opacity-100"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
              {result.compileOutput ? (
                <ErrorMessageView
                  languageId={language.id}
                  status={result.status}
                  compileOutput={result.compileOutput}
                  heading="Compiler Diagnostics"
                  wrapClass={wrapClass}
                  code={code}
                  onJumpToLine={onJumpToLine}
                  onApplyQuickFix={onApplyQuickFix}
                />
              ) : (
                <span className="text-[var(--cf-text-muted)]">
                  No compiler warnings or errors ({result.compileDurationMs} ms).
                </span>
              )}
            </div>
          ) : (
            <div className="p-3 space-y-3 font-mono text-xs">
              {undoBanner && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-[11px] font-sans text-emerald-700 dark:text-emerald-300">
                  <span>{undoBanner.summary}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={undoBanner.onUndo}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 font-medium transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Undo</span>
                    </button>
                    <button
                      type="button"
                      onClick={undoBanner.onDismiss}
                      className="px-1.5 py-0.5 rounded hover:bg-emerald-500/20 opacity-75 hover:opacity-100"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
              {((result.errorMessage && result.status !== 'succeeded') ||
                result.compileOutput ||
                result.stderr) && (
                <ErrorMessageView
                  languageId={language.id}
                  status={result.status}
                  compileOutput={result.compileOutput}
                  stderr={result.stderr}
                  errorMessage={result.status !== 'succeeded' ? result.errorMessage : null}
                  wrapClass={wrapClass}
                  code={code}
                  onJumpToLine={onJumpToLine}
                  onApplyQuickFix={onApplyQuickFix}
                >
                  {result.phase === 'validation' &&
                    runtime &&
                    !isRuntimeActive(runtime) && (
                      <div className="flex flex-wrap items-center gap-2 font-sans pt-1">
                        <button
                          type="button"
                          disabled={isInstallingRuntime}
                          onClick={() => void onInstallRuntime(language.id)}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50 transition-colors"
                        >
                          {isInstallingRuntime ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isInstallingRuntime
                              ? `Installing ${language.name}...`
                              : `Install ${language.name}`}
                          </span>
                        </button>
                      </div>
                    )}
                </ErrorMessageView>
              )}

              {result.stdout && (
                <pre className={`${wrapClass} text-[var(--cf-text-primary)] leading-relaxed`}>
                  {result.stdout}
                </pre>
              )}

              {!result.stdout &&
                !result.stderr &&
                !result.compileOutput &&
                result.status === 'succeeded' && (
                  <div className="text-[var(--cf-text-muted)]">
                    Program exited with code 0 and produced no output.
                  </div>
                )}

              {result.truncated && (
                <div className="text-[11px] text-amber-400">
                  Output exceeded 256 KB buffer cap and was truncated.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
