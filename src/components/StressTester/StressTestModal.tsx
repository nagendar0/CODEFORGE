import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  FlaskConical,
  Loader2,
  Minimize2,
  Play,
  Plus,
  Square,
  Swords,
  X,
} from 'lucide-react';
import { LANGUAGE_MAP, LANGUAGES } from '../../data/languages';
import { ideBridge } from '../../services/bridge';
import type { EditorTab } from '../../types/ide';
import {
  STRESS_PRESET_LABELS,
  runStressTest,
  shrinkCounterexample,
  type StressGeneratorPreset,
  type StressTestProgress,
} from '../../utils/stressTest';

export interface StressDraftState {
  bruteLanguageId: string;
  bruteCode: string;
  generatorMode: 'preset' | 'custom';
  generatorPreset: StressGeneratorPreset;
  maxN: number;
  minVal: number;
  maxVal: number;
  generatorLanguageId: string;
  generatorCode: string;
  iterations: number;
  startSeed: number;
  timeoutMs: number;
  ignoreWhitespace: boolean;
}

export const DEFAULT_STRESS_GENERATOR_PYTHON = `import sys, random

seed = int(sys.stdin.read().strip() or "1")
random.seed(seed)

n = random.randint(1, 10)
arr = [random.randint(1, 20) for _ in range(n)]
print(n)
print(*arr)
`;

export function createInitialStressDraft(languageId: string): StressDraftState {
  const defaultBrute =
    languageId === 'python'
      ? `n = int(input())\narr = list(map(int, input().split()))\nprint(sum(arr))\n`
      : `#include <iostream>\nusing namespace std;\n\nint main() {\n    int n;\n    if (!(cin >> n)) return 0;\n    long long sum = 0;\n    for (int i = 0; i < n; i++) {\n        long long x;\n        cin >> x;\n        sum += x;\n    }\n    cout << sum << "\\n";\n    return 0;\n}\n`;

  return {
    bruteLanguageId: languageId === 'python' ? 'python' : 'cpp',
    bruteCode: defaultBrute,
    generatorMode: 'preset',
    generatorPreset: 'array',
    maxN: 8,
    minVal: 1,
    maxVal: 20,
    generatorLanguageId: 'python',
    generatorCode: DEFAULT_STRESS_GENERATOR_PYTHON,
    iterations: 25,
    startSeed: 1,
    timeoutMs: 3000,
    ignoreWhitespace: true,
  };
}

interface StressTestModalProps {
  open: boolean;
  tabs: EditorTab[];
  activeTabId: string;
  draft: StressDraftState;
  onChangeDraft: (next: StressDraftState) => void;
  onClose: () => void;
  onLoadCounterexampleInput: (input: string) => void;
  onAddCounterexampleTestCase: (input: string, expectedOutput: string, label: string) => void;
}

export function StressTestModal({
  open,
  tabs,
  activeTabId,
  draft,
  onChangeDraft,
  onClose,
  onLoadCounterexampleInput,
  onAddCounterexampleTestCase,
}: StressTestModalProps) {
  const [targetTabId, setTargetTabId] = useState(activeTabId);
  const [isRunning, setIsRunning] = useState(false);
  const [isShrinking, setIsShrinking] = useState(false);
  const [progress, setProgress] = useState<StressTestProgress | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeJobIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      setTargetTabId(activeTabId);
      setFeedbackNotice(null);
    }
  }, [open, activeTabId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRunning) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isRunning, onClose]);

  const targetTab = tabs.find((t) => t.id === targetTabId) ?? tabs[0];
  const targetLang = LANGUAGE_MAP[targetTab.languageId] ?? LANGUAGES[0];

  const handleStart = async () => {
    if (isRunning) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsRunning(true);
    setFeedbackNotice(null);
    setProgress({
      completed: 0,
      total: draft.iterations,
      passed: 0,
      minMs: 0,
      avgMs: 0,
      maxMs: 0,
      status: 'running',
      counterexample: null,
      errorMessage: null,
    });

    try {
      const finalProgress = await runStressTest({
        targetLanguageId: targetTab.languageId,
        targetCode: targetTab.code,
        bruteLanguageId: draft.bruteLanguageId,
        bruteCode: draft.bruteCode,
        generatorMode: draft.generatorMode,
        generatorPreset: draft.generatorPreset,
        presetOptions: {
          maxN: draft.maxN,
          minVal: draft.minVal,
          maxVal: draft.maxVal,
        },
        generatorLanguageId: draft.generatorLanguageId,
        generatorCode: draft.generatorCode,
        iterations: draft.iterations,
        startSeed: draft.startSeed,
        timeoutMs: draft.timeoutMs,
        ignoreWhitespace: draft.ignoreWhitespace,
        executeProgram: (req) => ideBridge.executeProgram(req),
        stopExecution: (jobId) => ideBridge.stopExecution(jobId),
        signal: controller.signal,
        onJobStarted: (jobId) => {
          activeJobIdRef.current = jobId;
        },
        onProgress: (p) => setProgress(p),
      });
      setProgress(finalProgress);
    } catch (err) {
      setProgress((prev) => ({
        completed: prev?.completed ?? 0,
        total: draft.iterations,
        passed: prev?.passed ?? 0,
        minMs: prev?.minMs ?? 0,
        avgMs: prev?.avgMs ?? 0,
        maxMs: prev?.maxMs ?? 0,
        status: 'error',
        counterexample: prev?.counterexample ?? null,
        errorMessage: err instanceof Error ? err.message : 'Stress test failed unexpectedly.',
      }));
    } finally {
      activeJobIdRef.current = null;
      abortControllerRef.current = null;
      setIsRunning(false);
    }
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
    const jobId = activeJobIdRef.current;
    if (jobId) {
      void ideBridge.stopExecution(jobId);
    }
  };

  const handleShrink = async () => {
    if (isRunning || isShrinking || !progress?.counterexample) return;
    const ce = progress.counterexample;
    if (ce.verdict === 'CE' || ce.verdict === 'BRUTE_ERR') return;
    setIsShrinking(true);
    setFeedbackNotice('Shrinking counterexample...');
    try {
      const res = await shrinkCounterexample({
        counterexample: ce,
        preset: draft.generatorMode === 'preset' ? draft.generatorPreset : 'custom',
        targetLanguageId: targetTab.languageId,
        targetCode: targetTab.code,
        bruteLanguageId: draft.bruteLanguageId,
        bruteCode: draft.bruteCode,
        timeoutMs: draft.timeoutMs,
        ignoreWhitespace: draft.ignoreWhitespace,
        executeProgram: (req) => ideBridge.executeProgram(req),
      });
      setProgress((prev) =>
        prev ? { ...prev, counterexample: res.counterexample } : prev,
      );
      setFeedbackNotice(
        res.shrunk
          ? `Shrunk failing input from ${res.originalBytes} to ${res.shrunkBytes} chars (${res.attempts} checks).`
          : `Input is already minimal (${res.attempts} checks tried).`,
      );
    } catch {
      setFeedbackNotice('Could not shrink counterexample further.');
    } finally {
      setIsShrinking(false);
    }
  };

  const updateDraft = (patch: Partial<StressDraftState>) => {
    onChangeDraft({ ...draft, ...patch });
  };

  const pct = progress
    ? Math.min(100, Math.round((progress.completed / Math.max(1, progress.total)) * 100))
    : 0;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[1px] p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Competitive Programming Stress Tester"
    >
      <div className="flex flex-col w-full max-w-5xl max-h-[92vh] rounded-xl border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 shrink-0">
                  <Swords className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-[var(--cf-text-primary)] truncate">
                    Stress Tester &amp; Counterexample Finder
                  </h2>
                  <p className="text-[11px] text-[var(--cf-text-muted)] truncate">
                    Compare your target solution against a brute-force reference across randomized tests
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                disabled={isRunning}
                aria-label="Close stress tester"
                className="p-1.5 rounded-md text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[var(--cf-bg-app)]">
              {/* Top Controls Row */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-3 rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)]">
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--cf-text-muted)] mb-1">
                    Target Solution (Tab)
                  </label>
                  <select
                    value={targetTab.id}
                    disabled={isRunning}
                    onChange={(e) => setTargetTabId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                  >
                    {tabs.map((t) => {
                      const lang = LANGUAGE_MAP[t.languageId];
                      return (
                        <option key={t.id} value={t.id}>
                          Tab {t.index} · {lang?.shortName ?? t.languageId}
                          {t.id === activeTabId ? ' (Current)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[var(--cf-text-muted)] mb-1">
                    Iterations
                  </label>
                  <select
                    value={draft.iterations}
                    disabled={isRunning}
                    onChange={(e) => updateDraft({ iterations: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs font-mono text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                  >
                    <option value={10}>10 tests</option>
                    <option value={25}>25 tests</option>
                    <option value={50}>50 tests</option>
                    <option value={100}>100 tests</option>
                    <option value={200}>200 tests</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[var(--cf-text-muted)] mb-1">
                    Timeout Per Run
                  </label>
                  <select
                    value={draft.timeoutMs}
                    disabled={isRunning}
                    onChange={(e) => updateDraft({ timeoutMs: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs font-mono text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                  >
                    <option value={2000}>2,000 ms</option>
                    <option value={3000}>3,000 ms</option>
                    <option value={5000}>5,000 ms</option>
                    <option value={10000}>10,000 ms</option>
                  </select>
                </div>

                <div className="flex flex-col justify-between">
                  <label className="flex items-center gap-2 text-xs text-[var(--cf-text-primary)] cursor-pointer select-none mt-1">
                    <input
                      type="checkbox"
                      checked={draft.ignoreWhitespace}
                      disabled={isRunning}
                      onChange={(e) => updateDraft({ ignoreWhitespace: e.target.checked })}
                      className="rounded border-[var(--cf-border)] accent-sky-500"
                    />
                    <span>Ignore trailing whitespace</span>
                  </label>
                  <div className="text-[11px] font-mono text-[var(--cf-text-muted)] mt-1">
                    Testing: <span className="text-sky-400">{targetLang.name}</span>
                  </div>
                </div>
              </div>

              {/* Generator + Reference Editors */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Input Generator */}
                <div className="flex flex-col rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] overflow-hidden">
                  <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--cf-border)]">
                    <span className="text-xs font-semibold text-[var(--cf-text-primary)]">
                      1. Test Input Generator
                    </span>
                    <div className="flex items-center rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] p-0.5">
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => updateDraft({ generatorMode: 'preset' })}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded ${
                          draft.generatorMode === 'preset'
                            ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                            : 'text-[var(--cf-text-muted)]'
                        }`}
                      >
                        Built-in Preset
                      </button>
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => updateDraft({ generatorMode: 'custom' })}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded ${
                          draft.generatorMode === 'custom'
                            ? 'bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
                            : 'text-[var(--cf-text-muted)]'
                        }`}
                      >
                        Custom Script
                      </button>
                    </div>
                  </div>

                  {draft.generatorMode === 'preset' ? (
                    <div className="p-3 space-y-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--cf-text-muted)] mb-1">
                          Generator Type
                        </label>
                        <select
                          value={draft.generatorPreset}
                          disabled={isRunning}
                          onChange={(e) =>
                            updateDraft({
                              generatorPreset: e.target.value as StressGeneratorPreset,
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                        >
                          {(
                            Object.keys(STRESS_PRESET_LABELS) as StressGeneratorPreset[]
                          ).map((key) => (
                            <option key={key} value={key}>
                              {STRESS_PRESET_LABELS[key].label}
                            </option>
                          ))}
                        </select>
                        <p className="mt-1 text-[11px] text-[var(--cf-text-muted)]">
                          {STRESS_PRESET_LABELS[draft.generatorPreset].description}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold uppercase text-[var(--cf-text-muted)] mb-1">
                            Max N
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={200}
                            value={draft.maxN}
                            disabled={isRunning}
                            onChange={(e) =>
                              updateDraft({ maxN: Math.max(1, Number(e.target.value) || 1) })
                            }
                            className="w-full px-2 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs font-mono text-[var(--cf-text-primary)]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold uppercase text-[var(--cf-text-muted)] mb-1">
                            Min Val
                          </label>
                          <input
                            type="number"
                            value={draft.minVal}
                            disabled={isRunning}
                            onChange={(e) =>
                              updateDraft({ minVal: Number(e.target.value) || 0 })
                            }
                            className="w-full px-2 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs font-mono text-[var(--cf-text-primary)]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold uppercase text-[var(--cf-text-muted)] mb-1">
                            Max Val
                          </label>
                          <input
                            type="number"
                            value={draft.maxVal}
                            disabled={isRunning}
                            onChange={(e) =>
                              updateDraft({ maxVal: Number(e.target.value) || 0 })
                            }
                            className="w-full px-2 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs font-mono text-[var(--cf-text-primary)]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold uppercase text-[var(--cf-text-muted)] mb-1">
                            Start Seed
                          </label>
                          <input
                            type="number"
                            value={draft.startSeed}
                            disabled={isRunning}
                            onChange={(e) =>
                              updateDraft({ startSeed: Number(e.target.value) || 1 })
                            }
                            className="w-full px-2 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs font-mono text-[var(--cf-text-primary)]"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 space-y-2 flex-1 flex flex-col">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[var(--cf-text-muted)]">
                          Reads integer seed from <code className="text-sky-400">stdin</code>, writes test input to <code className="text-sky-400">stdout</code>
                        </span>
                        <select
                          value={draft.generatorLanguageId}
                          disabled={isRunning}
                          onChange={(e) => updateDraft({ generatorLanguageId: e.target.value })}
                          className="px-2 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs text-[var(--cf-text-primary)]"
                        >
                          {LANGUAGES.filter((l) => l.builtin || l.id === 'python' || l.id === 'cpp' || l.id === 'c').map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <textarea
                        rows={8}
                        value={draft.generatorCode}
                        disabled={isRunning}
                        onChange={(e) => updateDraft({ generatorCode: e.target.value })}
                        spellCheck={false}
                        className="w-full flex-1 p-2.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] font-mono text-xs text-[var(--cf-text-primary)] resize-y focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  )}
                </div>

                {/* Brute Force / Reference */}
                <div className="flex flex-col rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] overflow-hidden">
                  <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--cf-border)]">
                    <span className="text-xs font-semibold text-[var(--cf-text-primary)]">
                      2. Reference / Brute-Force Solution
                    </span>
                    <div className="flex items-center gap-1.5">
                      {tabs.length > 1 && (
                        <select
                          value=""
                          disabled={isRunning}
                          onChange={(e) => {
                            const picked = tabs.find((t) => t.id === e.target.value);
                            if (picked) {
                              updateDraft({
                                bruteLanguageId: picked.languageId,
                                bruteCode: picked.code,
                              });
                            }
                          }}
                          className="px-2 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[11px] text-[var(--cf-text-muted)]"
                        >
                          <option value="" disabled>
                            Copy from tab...
                          </option>
                          {tabs.map((t) => (
                            <option key={t.id} value={t.id}>
                              Tab {t.index} ({LANGUAGE_MAP[t.languageId]?.shortName ?? t.languageId})
                            </option>
                          ))}
                        </select>
                      )}
                      <select
                        value={draft.bruteLanguageId}
                        disabled={isRunning}
                        onChange={(e) => updateDraft({ bruteLanguageId: e.target.value })}
                        className="px-2 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs text-[var(--cf-text-primary)]"
                      >
                        {LANGUAGES.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.shortName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="p-3 flex-1 flex flex-col">
                    <textarea
                      rows={8}
                      value={draft.bruteCode}
                      disabled={isRunning}
                      onChange={(e) => updateDraft({ bruteCode: e.target.value })}
                      spellCheck={false}
                      placeholder="Paste your known-correct brute-force solution here..."
                      className="w-full flex-1 p-2.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] font-mono text-xs text-[var(--cf-text-primary)] resize-y focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
              </div>

              {/* Progress Bar & Stats */}
              {progress && (
                <div className="p-3 rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-semibold">
                      {progress.status === 'running' && (
                        <>
                          <Loader2 className="w-4 h-4 text-sky-400 animate-spin" />
                          <span className="text-sky-400">
                            Running test {progress.completed + 1} / {progress.total}...
                          </span>
                        </>
                      )}
                      {progress.status === 'passed' && (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          <span className="text-emerald-400">
                            All {progress.passed}/{progress.total} randomized tests passed!
                          </span>
                        </>
                      )}
                      {progress.status === 'mismatch' && progress.counterexample && (
                        <>
                          <AlertTriangle className="w-4 h-4 text-rose-400" />
                          <span className="text-rose-400">
                            Counterexample found on test #{progress.counterexample.iteration} (Seed{' '}
                            {progress.counterexample.seed}) · {progress.counterexample.verdict}
                          </span>
                        </>
                      )}
                      {progress.status === 'error' && (
                        <>
                          <AlertTriangle className="w-4 h-4 text-amber-400" />
                          <span className="text-amber-400">
                            Stopped due to error on test #{progress.completed || 1}
                          </span>
                        </>
                      )}
                      {progress.status === 'cancelled' && (
                        <span className="text-amber-400">
                          Stress test cancelled after {progress.passed} passed run(s).
                        </span>
                      )}
                    </div>

                    {progress.passed > 0 && (
                      <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[var(--cf-text-muted)]">
                        <span>Min: {progress.minMs}ms</span>
                        <span>Avg: {progress.avgMs}ms</span>
                        <span>Max: {progress.maxMs}ms</span>
                      </div>
                    )}
                  </div>

                  <div className="w-full h-2 rounded-full bg-[var(--cf-bg-app)] overflow-hidden border border-[var(--cf-border)]">
                    <div
                      className={`h-full transition-all duration-150 ${
                        progress.status === 'passed'
                          ? 'bg-emerald-500'
                          : progress.status === 'mismatch' || progress.status === 'error'
                            ? 'bg-rose-500'
                            : progress.status === 'cancelled'
                              ? 'bg-amber-500'
                              : 'bg-sky-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  {progress.errorMessage && !progress.counterexample && (
                    <pre className="p-2.5 rounded border border-rose-500/30 bg-rose-500/5 text-xs font-mono text-rose-300 whitespace-pre-wrap overflow-x-auto">
                      {progress.errorMessage}
                    </pre>
                  )}
                </div>
              )}

              {/* Counterexample Inspector */}
              {progress?.counterexample && (
                <div className="p-3.5 rounded-lg border border-rose-500/40 bg-rose-500/5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-rose-300">
                      <FlaskConical className="w-4 h-4" />
                      <span>
                        Counterexample Inspector · {progress.counterexample.verdict} (Seed{' '}
                        {progress.counterexample.seed})
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {(progress.counterexample.verdict === 'WA' ||
                        progress.counterexample.verdict === 'RE' ||
                        progress.counterexample.verdict === 'TLE') && (
                        <button
                          type="button"
                          disabled={isRunning || isShrinking}
                          onClick={() => void handleShrink()}
                          className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-medium text-amber-300 disabled:opacity-50"
                        >
                          {isShrinking ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Minimize2 className="w-3.5 h-3.5" />
                          )}
                          <span>{isShrinking ? 'Shrinking...' : 'Shrink'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onLoadCounterexampleInput(progress.counterexample!.input);
                          setFeedbackNotice('Loaded failing input into workspace stdin.');
                        }}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] hover:bg-[var(--cf-bg-elevated)] text-xs font-medium text-[var(--cf-text-primary)]"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5 text-sky-400" />
                        <span>Load into Input</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAddCounterexampleTestCase(
                            progress.counterexample!.input,
                            progress.counterexample!.expectedOutput,
                            `Stress #${progress.counterexample!.seed}`,
                          );
                          setFeedbackNotice('Added failing input & expected output as a Test Case.');
                        }}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add as Test Case</span>
                      </button>
                    </div>
                  </div>

                  {feedbackNotice && (
                    <div className="text-xs font-medium text-emerald-400">{feedbackNotice}</div>
                  )}

                  {progress.counterexample.errorDetails && (
                    <pre className="p-2.5 rounded border border-rose-500/30 bg-[var(--cf-bg-app)] font-mono text-xs text-rose-300 whitespace-pre-wrap overflow-x-auto max-h-36">
                      {progress.counterexample.errorDetails}
                    </pre>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--cf-text-muted)] mb-1">
                        Failing Input
                      </div>
                      <pre className="p-2.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] font-mono text-xs text-[var(--cf-text-primary)] whitespace-pre-wrap overflow-auto max-h-44">
                        {progress.counterexample.input || '(empty)'}
                      </pre>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-400 mb-1">
                        Expected Output ({progress.counterexample.bruteDurationMs}ms)
                      </div>
                      <pre className="p-2.5 rounded border border-emerald-500/30 bg-[var(--cf-bg-app)] font-mono text-xs text-emerald-300 whitespace-pre-wrap overflow-auto max-h-44">
                        {progress.counterexample.expectedOutput || '(empty)'}
                      </pre>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-rose-400 mb-1">
                        Actual Output ({progress.counterexample.targetDurationMs}ms)
                      </div>
                      <pre className="p-2.5 rounded border border-rose-500/30 bg-[var(--cf-bg-app)] font-mono text-xs text-rose-300 whitespace-pre-wrap overflow-auto max-h-44">
                        {progress.counterexample.actualOutput || '(empty)'}
                      </pre>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shrink-0">
              <span className="text-xs text-[var(--cf-text-muted)]">
                Tip: Built-in C/C++/Python run in an offline Web Worker and stop immediately on mismatch.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isRunning}
                  className="px-3 py-1.5 rounded-md border border-[var(--cf-border)] text-xs font-medium text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40"
                >
                  Close
                </button>
                {isRunning ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Stop Stress Test</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleStart()}
                    className="flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Run Stress Test</span>
                  </button>
                )}
              </div>
            </div>
      </div>
    </div>
  );
}
