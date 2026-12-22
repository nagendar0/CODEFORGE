import type { ExecutionRequest, ExecutionResult } from '../types/ide';
import { doesOutputMatchExpected } from './testCases';

export type StressGeneratorPreset =
  | 'array'
  | 'permutation'
  | 'tree'
  | 'graph'
  | 'string'
  | 'two_arrays';

export interface StressPresetOptions {
  maxN: number;
  minVal: number;
  maxVal: number;
}

export interface StressCounterexample {
  iteration: number;
  seed: number;
  verdict: 'WA' | 'RE' | 'TLE' | 'CE' | 'BRUTE_ERR';
  input: string;
  expectedOutput: string;
  actualOutput: string;
  errorDetails?: string;
  targetDurationMs: number;
  bruteDurationMs: number;
}

export interface StressTestProgress {
  completed: number;
  total: number;
  passed: number;
  minMs: number;
  avgMs: number;
  maxMs: number;
  status: 'running' | 'passed' | 'mismatch' | 'error' | 'cancelled';
  counterexample: StressCounterexample | null;
  errorMessage: string | null;
}

export interface RunStressTestParams {
  targetLanguageId: string;
  targetCode: string;
  bruteLanguageId: string;
  bruteCode: string;
  generatorMode: 'preset' | 'custom';
  generatorPreset: StressGeneratorPreset;
  presetOptions: StressPresetOptions;
  generatorLanguageId: string;
  generatorCode: string;
  iterations: number;
  startSeed: number;
  timeoutMs: number;
  ignoreWhitespace: boolean;
  executeProgram: (req: ExecutionRequest) => Promise<ExecutionResult>;
  stopExecution?: (jobId: string) => Promise<boolean>;
  signal?: AbortSignal;
  onJobStarted?: (jobId: string | null) => void;
  onProgress?: (progress: StressTestProgress) => void;
}

export const STRESS_PRESET_LABELS: Record<
  StressGeneratorPreset,
  { label: string; description: string }
> = {
  array: {
    label: 'Random Array',
    description: 'Outputs n on line 1, then n space-separated integers in [min, max].',
  },
  permutation: {
    label: 'Random Permutation',
    description: 'Outputs n on line 1, then a random permutation of 1..n.',
  },
  tree: {
    label: 'Random Tree',
    description: 'Outputs n on line 1, then n - 1 edges (u v) forming a connected tree.',
  },
  graph: {
    label: 'Simple Undirected Graph',
    description: 'Outputs n m on line 1, then m unique undirected edges (u v).',
  },
  string: {
    label: 'Random Lowercase String',
    description: 'Outputs n on line 1, then a random lowercase string of length n.',
  },
  two_arrays: {
    label: 'Two Random Arrays',
    description: 'Outputs n on line 1, array A on line 2, array B on line 3.',
  },
};

export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, lo: number, hi: number): number {
  const min = Math.min(lo, hi);
  const max = Math.max(lo, hi);
  return min + Math.floor(rng() * (max - min + 1));
}

export function generatePresetStressInput(
  preset: StressGeneratorPreset,
  seed: number,
  options: StressPresetOptions,
): string {
  const rng = createSeededRng(seed);
  const maxN = Math.max(1, Math.min(200, Math.floor(options.maxN || 8)));
  const minVal = Math.floor(Number.isFinite(options.minVal) ? options.minVal : 1);
  const maxVal = Math.floor(Number.isFinite(options.maxVal) ? options.maxVal : 20);
  const n = randInt(rng, 1, maxN);

  switch (preset) {
    case 'array': {
      const arr = Array.from({ length: n }, () => randInt(rng, minVal, maxVal));
      return `${n}\n${arr.join(' ')}\n`;
    }
    case 'permutation': {
      const arr = Array.from({ length: n }, (_, i) => i + 1);
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return `${n}\n${arr.join(' ')}\n`;
    }
    case 'tree': {
      const edges: string[] = [];
      const perm = Array.from({ length: n }, (_, i) => i + 1);
      for (let i = perm.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [perm[i], perm[j]] = [perm[j], perm[i]];
      }
      for (let i = 1; i < n; i++) {
        const parentIdx = Math.floor(rng() * i);
        const u = perm[parentIdx];
        const v = perm[i];
        edges.push(rng() < 0.5 ? `${u} ${v}` : `${v} ${u}`);
      }
      return `${n}\n${edges.join('\n')}${edges.length ? '\n' : ''}`;
    }
    case 'graph': {
      const maxEdges = Math.floor((n * (n - 1)) / 2);
      const m = maxEdges === 0 ? 0 : randInt(rng, 0, Math.min(maxEdges, n * 2));
      const seen = new Set<string>();
      const edges: string[] = [];
      let attempts = 0;
      while (edges.length < m && attempts < m * 12 + 30) {
        attempts += 1;
        const u = randInt(rng, 1, n);
        const v = randInt(rng, 1, n);
        if (u === v) continue;
        const a = Math.min(u, v);
        const b = Math.max(u, v);
        const key = `${a}:${b}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push(rng() < 0.5 ? `${u} ${v}` : `${v} ${u}`);
      }
      return `${n} ${edges.length}\n${edges.join('\n')}${edges.length ? '\n' : ''}`;
    }
    case 'string': {
      const alphabetSize = Math.max(2, Math.min(26, Math.abs(maxVal - minVal) + 1 || 26));
      let out = '';
      for (let i = 0; i < n; i++) {
        out += String.fromCharCode(97 + Math.floor(rng() * alphabetSize));
      }
      return `${n}\n${out}\n`;
    }
    case 'two_arrays': {
      const a = Array.from({ length: n }, () => randInt(rng, minVal, maxVal));
      const b = Array.from({ length: n }, () => randInt(rng, minVal, maxVal));
      return `${n}\n${a.join(' ')}\n${b.join(' ')}\n`;
    }
  }
}

export function compareStressOutputs(
  expected: string,
  actual: string,
  ignoreWhitespace: boolean,
): boolean {
  if (ignoreWhitespace) {
    return doesOutputMatchExpected(actual, expected);
  }
  return expected.replace(/\r\n/g, '\n') === actual.replace(/\r\n/g, '\n');
}

function formatResultError(res: ExecutionResult): string {
  return (
    res.compileOutput ||
    res.stderr ||
    res.errorMessage ||
    `Exited with status ${res.status} (code ${res.exitCode ?? 'null'})`
  );
}

export async function runStressTest(params: RunStressTestParams): Promise<StressTestProgress> {
  const total = Math.max(1, Math.min(200, Math.floor(params.iterations)));
  const baseSeed = Math.floor(params.startSeed || 1);
  let passed = 0;
  let totalMs = 0;
  let minMs = Number.POSITIVE_INFINITY;
  let maxMs = 0;

  const buildProgress = (
    status: StressTestProgress['status'],
    completed: number,
    counterexample: StressCounterexample | null = null,
    errorMessage: string | null = null,
  ): StressTestProgress => ({
    completed,
    total,
    passed,
    minMs: passed > 0 ? minMs : 0,
    avgMs: passed > 0 ? Math.round(totalMs / passed) : 0,
    maxMs: passed > 0 ? maxMs : 0,
    status,
    counterexample,
    errorMessage,
  });

  for (let i = 0; i < total; i++) {
    if (params.signal?.aborted) {
      const cancelled = buildProgress('cancelled', i);
      params.onProgress?.(cancelled);
      return cancelled;
    }

    const iteration = i + 1;
    const seed = baseSeed + i;
    let generatedInput = '';

    if (params.generatorMode === 'preset') {
      generatedInput = generatePresetStressInput(
        params.generatorPreset,
        seed,
        params.presetOptions,
      );
    } else {
      const genJobId = `stress-gen-${Date.now()}-${iteration}`;
      params.onJobStarted?.(genJobId);
      const genRes = await params.executeProgram({
        jobId: genJobId,
        languageId: params.generatorLanguageId,
        code: params.generatorCode,
        stdin: `${seed}\n`,
        timeoutMs: params.timeoutMs,
      });
      params.onJobStarted?.(null);

      if (params.signal?.aborted || genRes.status === 'terminated') {
        const cancelled = buildProgress('cancelled', i);
        params.onProgress?.(cancelled);
        return cancelled;
      }
      if (genRes.status !== 'succeeded') {
        const msg = `Generator failed on iteration ${iteration} (seed ${seed}): ${formatResultError(genRes)}`;
        const errState = buildProgress('error', i, null, msg);
        params.onProgress?.(errState);
        return errState;
      }
      generatedInput = genRes.stdout;
    }

    const bruteJobId = `stress-brute-${Date.now()}-${iteration}`;
    params.onJobStarted?.(bruteJobId);
    const bruteRes = await params.executeProgram({
      jobId: bruteJobId,
      languageId: params.bruteLanguageId,
      code: params.bruteCode,
      stdin: generatedInput,
      timeoutMs: params.timeoutMs,
    });
    params.onJobStarted?.(null);

    if (params.signal?.aborted || bruteRes.status === 'terminated') {
      const cancelled = buildProgress('cancelled', i);
      params.onProgress?.(cancelled);
      return cancelled;
    }

    if (bruteRes.status !== 'succeeded') {
      const ce: StressCounterexample = {
        iteration,
        seed,
        verdict: bruteRes.status === 'compile_error' ? 'CE' : 'BRUTE_ERR',
        input: generatedInput,
        expectedOutput: bruteRes.stdout,
        actualOutput: '',
        errorDetails: `Reference / brute-force solution failed: ${formatResultError(bruteRes)}`,
        targetDurationMs: 0,
        bruteDurationMs: bruteRes.durationMs,
      };
      const state = buildProgress('error', iteration, ce, ce.errorDetails ?? null);
      params.onProgress?.(state);
      return state;
    }

    const targetJobId = `stress-tgt-${Date.now()}-${iteration}`;
    params.onJobStarted?.(targetJobId);
    const targetRes = await params.executeProgram({
      jobId: targetJobId,
      languageId: params.targetLanguageId,
      code: params.targetCode,
      stdin: generatedInput,
      timeoutMs: params.timeoutMs,
    });
    params.onJobStarted?.(null);

    if (params.signal?.aborted || targetRes.status === 'terminated') {
      const cancelled = buildProgress('cancelled', i);
      params.onProgress?.(cancelled);
      return cancelled;
    }

    if (targetRes.status === 'compile_error') {
      const ce: StressCounterexample = {
        iteration,
        seed,
        verdict: 'CE',
        input: generatedInput,
        expectedOutput: bruteRes.stdout,
        actualOutput: targetRes.stdout,
        errorDetails: formatResultError(targetRes),
        targetDurationMs: targetRes.durationMs,
        bruteDurationMs: bruteRes.durationMs,
      };
      const state = buildProgress('error', iteration, ce, ce.errorDetails ?? null);
      params.onProgress?.(state);
      return state;
    }

    if (targetRes.status !== 'succeeded') {
      const ce: StressCounterexample = {
        iteration,
        seed,
        verdict: targetRes.status === 'timed_out' ? 'TLE' : 'RE',
        input: generatedInput,
        expectedOutput: bruteRes.stdout,
        actualOutput: targetRes.stdout,
        errorDetails: formatResultError(targetRes),
        targetDurationMs: targetRes.durationMs,
        bruteDurationMs: bruteRes.durationMs,
      };
      const state = buildProgress('mismatch', iteration, ce);
      params.onProgress?.(state);
      return state;
    }

    if (!compareStressOutputs(bruteRes.stdout, targetRes.stdout, params.ignoreWhitespace)) {
      const ce: StressCounterexample = {
        iteration,
        seed,
        verdict: 'WA',
        input: generatedInput,
        expectedOutput: bruteRes.stdout,
        actualOutput: targetRes.stdout,
        targetDurationMs: targetRes.durationMs,
        bruteDurationMs: bruteRes.durationMs,
      };
      const state = buildProgress('mismatch', iteration, ce);
      params.onProgress?.(state);
      return state;
    }

    passed += 1;
    totalMs += targetRes.durationMs;
    minMs = Math.min(minMs, targetRes.durationMs);
    maxMs = Math.max(maxMs, targetRes.durationMs);
    params.onProgress?.(buildProgress(iteration === total ? 'passed' : 'running', iteration));
  }

  return buildProgress('passed', total);
}
