import { memo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eraser,
  FileInput,
  FlaskConical,
  Loader2,
  Play,
  Plus,
  Swords,
  Timer,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type { OutputCheckerMode, TestCaseItem, TestCaseRunResult } from '../../types/ide';
import {
  OUTPUT_CHECKER_LABELS,
  parseImportedTestCases,
  serializeTestCasesJson,
} from '../../utils/testCases';

const CASE_TIMEOUT_OPTIONS = [1000, 2000, 3000, 5000, 10000] as const;

interface InputPanelProps {
  stdin: string;
  sampleInput: string;
  collapsed: boolean;
  inputMode?: 'stdin' | 'testcases';
  checkerMode?: OutputCheckerMode;
  caseTimeoutMs?: number;
  testCases?: TestCaseItem[];
  testCaseResults?: TestCaseRunResult[];
  isRunningCases?: boolean;
  onToggleCollapse: () => void;
  onChange: (value: string) => void;
  onClear: () => void;
  onChangeInputMode?: (mode: 'stdin' | 'testcases') => void;
  onChangeCheckerMode?: (mode: OutputCheckerMode) => void;
  onChangeCaseTimeout?: (timeoutMs: number) => void;
  onAddTestCase?: () => void;
  onDuplicateTestCase?: (caseId: string) => void;
  onUpdateTestCase?: (caseId: string, patch: Partial<TestCaseItem>) => void;
  onDeleteTestCase?: (caseId: string) => void;
  onImportTestCases?: (cases: TestCaseItem[], replace: boolean) => void;
  onRunTestCases?: () => void;
  onOpenStressTester?: () => void;
}

export const InputPanel = memo(function InputPanel({
  stdin,
  sampleInput,
  collapsed,
  inputMode = 'stdin',
  checkerMode = 'exact',
  caseTimeoutMs,
  testCases = [],
  testCaseResults = [],
  isRunningCases = false,
  onToggleCollapse,
  onChange,
  onClear,
  onChangeInputMode,
  onChangeCheckerMode,
  onChangeCaseTimeout,
  onAddTestCase,
  onDuplicateTestCase,
  onUpdateTestCase,
  onDeleteTestCase,
  onImportTestCases,
  onRunTestCases,
  onOpenStressTester,
}: InputPanelProps) {
  const resultMap = new Map(testCaseResults.map((r) => [r.caseId, r]));
  const passedCount = testCaseResults.filter((r) => r.passed).length;

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importReplace, setImportReplace] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleExportCases = () => {
    if (testCases.length === 0) return;
    const blob = new Blob([serializeTestCasesJson(testCases)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'testcases.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const handleApplyImport = (raw: string) => {
    const parsed = parseImportedTestCases(raw);
    if (parsed.length === 0) {
      setImportNotice(
        'No valid test cases found. Paste JSON or Input:/Output: sample blocks.',
      );
      return;
    }
    onImportTestCases?.(parsed, importReplace);
    setImportNotice(null);
    setImportText('');
    setImportOpen(false);
  };

  const handleFileSelected = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setImportText(content);
      handleApplyImport(content);
    };
    reader.readAsText(file);
  };

  const timeoutValue = caseTimeoutMs && caseTimeoutMs > 0 ? caseTimeoutMs : 3000;

  return (
    <div className="flex flex-col h-full rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {onChangeInputMode ? (
            <div className="flex items-center rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeInputMode('stdin')}
                className={`px-2 py-0.5 text-xs font-medium rounded transition-colors ${
                  inputMode === 'stdin'
                    ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                Input
              </button>
              <button
                type="button"
                onClick={() => onChangeInputMode('testcases')}
                className={`flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded transition-colors ${
                  inputMode === 'testcases'
                    ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                <FlaskConical className="w-3 h-3 text-sky-400" />
                <span>Test Cases</span>
                <span className="font-mono text-[11px] text-[var(--cf-text-muted)]">
                  ({testCases.length})
                </span>
              </button>
            </div>
          ) : (
            <h2 className="text-xs font-semibold tracking-wide text-[var(--cf-text-primary)]">
              Input
            </h2>
          )}

          {inputMode === 'stdin' ? (
            <span className="text-xs text-[var(--cf-text-muted)] font-mono tabular-nums truncate">
              · {stdin.length} chars
            </span>
          ) : (
            testCaseResults.length > 0 && (
              <span
                className={`text-xs font-mono tabular-nums font-medium truncate ${
                  passedCount === testCaseResults.length ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                · {passedCount}/{testCaseResults.length} passed
              </span>
            )
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!collapsed && inputMode === 'stdin' && sampleInput && (
            <button
              type="button"
              onClick={() => onChange(sampleInput)}
              className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors whitespace-nowrap shrink-0"
            >
              <FileInput className="w-3 h-3" />
              <span>Sample</span>
            </button>
          )}
          {!collapsed && inputMode === 'stdin' && (
            <button
              type="button"
              onClick={onClear}
              disabled={!stdin}
              className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
            >
              <Eraser className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}
          {!collapsed && inputMode === 'testcases' && onAddTestCase && (
            <button
              type="button"
              onClick={onAddTestCase}
              className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3 h-3" />
              <span>Add Case</span>
            </button>
          )}
          {!collapsed && inputMode === 'testcases' && onOpenStressTester && (
            <button
              type="button"
              onClick={onOpenStressTester}
              title="Open randomized brute-force stress tester"
              className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 transition-colors whitespace-nowrap shrink-0"
            >
              <Swords className="w-3 h-3" />
              <span>Stress</span>
            </button>
          )}
          {!collapsed && inputMode === 'testcases' && onRunTestCases && (
            <button
              type="button"
              disabled={isRunningCases || testCases.length === 0}
              onClick={onRunTestCases}
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {isRunningCases ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3 fill-current" />
              )}
              <span>{isRunningCases ? 'Running...' : 'Run All'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            title={collapsed ? 'Expand Input' : 'Collapse Input'}
            aria-label={collapsed ? 'Expand Input' : 'Collapse Input'}
            className="p-1 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Compact secondary toolbar for Test Cases mode: Checker, TLE Timeout, Import/Export */}
      {!collapsed && inputMode === 'testcases' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 border-b border-[var(--cf-border)] bg-[var(--cf-bg-app)]/70 shrink-0 text-[11px]">
          <div className="flex items-center gap-2 flex-wrap">
            {onChangeCheckerMode && (
              <label className="flex items-center gap-1 text-[var(--cf-text-muted)]">
                <span className="font-medium">Check:</span>
                <select
                  value={checkerMode}
                  aria-label="Output checker mode"
                  title={OUTPUT_CHECKER_LABELS[checkerMode].description}
                  onChange={(e) => onChangeCheckerMode(e.target.value as OutputCheckerMode)}
                  className="px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[11px] font-mono text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                >
                  {(Object.keys(OUTPUT_CHECKER_LABELS) as OutputCheckerMode[]).map((mode) => (
                    <option key={mode} value={mode}>
                      {OUTPUT_CHECKER_LABELS[mode].shortLabel}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {onChangeCaseTimeout && (
              <label className="flex items-center gap-1 text-[var(--cf-text-muted)]">
                <Timer className="w-3 h-3 text-amber-400" />
                <select
                  value={CASE_TIMEOUT_OPTIONS.includes(timeoutValue as (typeof CASE_TIMEOUT_OPTIONS)[number]) ? timeoutValue : 3000}
                  aria-label="Per-case TLE timeout"
                  title="Per-test-case time limit (TLE)"
                  onChange={(e) => onChangeCaseTimeout(Number(e.target.value))}
                  className="px-1.5 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[11px] font-mono text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                >
                  {CASE_TIMEOUT_OPTIONS.map((ms) => (
                    <option key={ms} value={ms}>
                      {ms / 1000}s
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="flex items-center gap-1">
            {onImportTestCases && (
              <button
                type="button"
                onClick={() => {
                  setImportOpen((prev) => !prev);
                  setImportNotice(null);
                }}
                title="Import test cases from JSON or pasted Input:/Output: blocks"
                className={`flex items-center gap-1 px-2 py-0.5 rounded border transition-colors ${
                  importOpen
                    ? 'border-sky-500/50 bg-sky-500/10 text-sky-400'
                    : 'border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
                }`}
              >
                <Upload className="w-3 h-3" />
                <span>Import</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCases}
              disabled={testCases.length === 0}
              title="Export test cases as JSON"
              className="flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 transition-colors"
            >
              <Download className="w-3 h-3" />
              <span>Export</span>
            </button>
          </div>
        </div>
      )}

      {!collapsed &&
        (inputMode === 'stdin' ? (
          <textarea
            value={stdin}
            onChange={(e) => onChange(e.target.value)}
            spellCheck={false}
            placeholder="Enter custom program stdin here (preserved across runs)..."
            aria-label="Standard input"
            className="flex-1 w-full p-3 bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] font-mono text-xs leading-relaxed resize-none focus:outline-none placeholder:text-[var(--cf-text-muted)]/60"
          />
        ) : (
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 bg-[var(--cf-bg-app)]">
            {importOpen && onImportTestCases && (
              <div className="rounded-md border border-sky-500/40 bg-[var(--cf-bg-panel)] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-sky-400">
                    Import Test Cases (JSON or pasted Input:/Output: blocks)
                  </span>
                  <button
                    type="button"
                    onClick={() => setImportOpen(false)}
                    aria-label="Close import panel"
                    className="p-0.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={importText}
                  onChange={(e) => {
                    setImportText(e.target.value);
                    setImportNotice(null);
                  }}
                  spellCheck={false}
                  placeholder={`Paste JSON or sample text:\nInput:\n3\n1 2 3\nOutput:\n6`}
                  className="w-full p-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] font-mono text-[11px] leading-snug resize-y focus:outline-none focus:border-sky-500"
                />
                {importNotice && (
                  <p className="text-[11px] text-rose-400">{importNotice}</p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-[11px] text-[var(--cf-text-muted)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={importReplace}
                      onChange={(e) => setImportReplace(e.target.checked)}
                      className="rounded border-[var(--cf-border)] accent-sky-500"
                    />
                    <span>Replace existing cases</span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,.txt,application/json,text/plain"
                      className="hidden"
                      onChange={(e) => {
                        handleFileSelected(e.target.files?.[0] ?? null);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2 py-1 rounded border border-[var(--cf-border)] text-[11px] text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                    >
                      Choose File
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyImport(importText)}
                      disabled={!importText.trim()}
                      className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold disabled:opacity-40"
                    >
                      Parse &amp; Import
                    </button>
                  </div>
                </div>
              </div>
            )}

            {testCases.map((tc, index) => {
              const res = resultMap.get(tc.id);
              return (
                <div
                  key={tc.id}
                  className={`rounded-md border p-2.5 space-y-2 bg-[var(--cf-bg-panel)] ${
                    res
                      ? res.passed
                        ? 'border-emerald-500/40'
                        : 'border-rose-500/40'
                      : 'border-[var(--cf-border)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="text"
                        value={tc.name}
                        onChange={(e) =>
                          onUpdateTestCase?.(tc.id, { name: e.target.value })
                        }
                        aria-label={`Test case ${index + 1} name`}
                        className="w-28 px-1.5 py-0.5 text-xs font-semibold rounded border border-transparent hover:border-[var(--cf-border)] focus:border-sky-500 bg-transparent text-[var(--cf-text-primary)] focus:outline-none"
                      />
                      {res && (
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-mono font-semibold ${
                            res.passed ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {res.passed ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <XCircle className="w-3 h-3" />
                          )}
                          <span>{res.passed ? 'PASS' : 'FAIL'}</span>
                          <span className="text-[var(--cf-text-muted)] font-normal">
                            · {res.durationMs}ms
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {onDuplicateTestCase && (
                        <button
                          type="button"
                          onClick={() => onDuplicateTestCase(tc.id)}
                          title="Duplicate test case"
                          aria-label={`Duplicate ${tc.name}`}
                          className="p-1 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      )}
                      {testCases.length > 1 && onDeleteTestCase && (
                        <button
                          type="button"
                          onClick={() => onDeleteTestCase(tc.id)}
                          title="Delete test case"
                          aria-label={`Delete ${tc.name}`}
                          className="p-1 rounded text-[var(--cf-text-muted)] hover:text-rose-400 hover:bg-[var(--cf-bg-elevated)]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--cf-text-muted)] mb-1">
                        Input (stdin)
                      </label>
                      <textarea
                        rows={2}
                        value={tc.stdin}
                        onChange={(e) =>
                          onUpdateTestCase?.(tc.id, { stdin: e.target.value })
                        }
                        spellCheck={false}
                        placeholder="Program stdin..."
                        className="w-full p-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] font-mono text-xs leading-snug resize-y focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--cf-text-muted)] mb-1">
                        Expected Output
                      </label>
                      <textarea
                        rows={2}
                        value={tc.expectedOutput}
                        onChange={(e) =>
                          onUpdateTestCase?.(tc.id, { expectedOutput: e.target.value })
                        }
                        spellCheck={false}
                        placeholder="Expected stdout..."
                        className="w-full p-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] font-mono text-xs leading-snug resize-y focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
});
