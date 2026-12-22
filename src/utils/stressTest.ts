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

export interface ShrinkCounterexampleParams {
  counterexample: StressCounterexample;
  preset: StressGeneratorPreset | 'custom';
  targetLanguageId: string;
  targetCode: string;
  bruteLanguageId: string;
  bruteCode: string;
  timeoutMs: number;
  ignoreWhitespace: boolean;
  maxAttempts?: number;
  executeProgram: (req: ExecutionRequest) => Promise<ExecutionResult>;
  signal?: AbortSignal;
  onAttempt?: (attempt: number, maxAttempts: number, bestInput: string) => void;
}

export interface ShrinkCounterexampleResult {
  counterexample: StressCounterexample;
  attempts: number;
  shrunk: boolean;
  originalBytes: number;
  shrunkBytes: number;
}

function parseIntList(line: string): number[] | null {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const nums: number[] = [];
  for (const tok of tokens) {
    if (!/^-?\d+$/.test(tok)) return null;
    nums.push(Number(tok));
  }
  return nums;
}

function normalizePerm(values: number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i);
  const out = new Array<number>(values.length);
  for (let rank = 0; rank < indexed.length; rank++) {
    out[indexed[rank].i] = rank + 1;
  }
  return out;
}

function buildShrinkCandidates(
  input: string,
  preset: StressGeneratorPreset | 'custom',
): string[] {
  const lines = input.replace(/\r\n/g, '\n').trimEnd().split('\n');
  if (lines.length === 0) return [];
  const candidates: string[] = [];
  const seen = new Set<string>([input.trimEnd()]);

  const pushUnique = (next: string) => {
    const clean = next.trimEnd();
    if (!clean || seen.has(clean) || clean.length >= input.trimEnd().length) return;
    seen.add(clean);
    candidates.push(`${clean}\n`);
  };

  if (preset === 'array' && lines.length >= 2) {
    const first = parseIntList(lines[0]);
    const arr = parseIntList(lines[1]);
    if (first && first.length === 1 && arr && arr.length === first[0] && arr.length > 1) {
      const n = arr.length;
      const tryLen = (len: number) => {
        if (len >= 1 && len < n) {
          pushUnique(`${len}\n${arr.slice(0, len).join(' ')}`);
          pushUnique(`${len}\n${arr.slice(n - len).join(' ')}`);
        }
      };
      tryLen(Math.max(1, Math.floor(n / 2)));
      tryLen(n - 1);
      for (let i = 0; i < Math.min(n, 6); i++) {
        const without = arr.slice(0, i).concat(arr.slice(i + 1));
        pushUnique(`${without.length}\n${without.join(' ')}`);
      }
      // Shrink integer magnitudes toward zero
      for (let i = 0; i < n; i++) {
        if (Math.abs(arr[i]) > 1) {
          const reduced = arr.slice();
          reduced[i] = Math.trunc(arr[i] / 2);
          pushUnique(`${n}\n${reduced.join(' ')}`);
        } else if (arr[i] !== 0) {
          const reduced = arr.slice();
          reduced[i] = 0;
          pushUnique(`${n}\n${reduced.join(' ')}`);
        }
      }
    }
  } else if (preset === 'two_arrays' && lines.length >= 3) {
    const first = parseIntList(lines[0]);
    const a = parseIntList(lines[1]);
    const b = parseIntList(lines[2]);
    if (first && first.length === 1 && a && b && a.length === first[0] && b.length === first[0] && a.length > 1) {
      const n = a.length;
      for (const len of [Math.max(1, Math.floor(n / 2)), n - 1]) {
        pushUnique(`${len}\n${a.slice(0, len).join(' ')}\n${b.slice(0, len).join(' ')}`);
        pushUnique(`${len}\n${a.slice(n - len).join(' ')}\n${b.slice(n - len).join(' ')}`);
      }
      for (let i = 0; i < n; i++) {
        if (Math.abs(a[i]) > 0) {
          const ra = a.slice();
          ra[i] = Math.trunc(ra[i] / 2);
          pushUnique(`${n}\n${ra.join(' ')}\n${b.join(' ')}`);
        }
        if (Math.abs(b[i]) > 0) {
          const rb = b.slice();
          rb[i] = Math.trunc(rb[i] / 2);
          pushUnique(`${n}\n${a.join(' ')}\n${rb.join(' ')}`);
        }
      }
    }
  } else if (preset === 'permutation' && lines.length >= 2) {
    const first = parseIntList(lines[0]);
    const perm = parseIntList(lines[1]);
    if (first && first.length === 1 && perm && perm.length === first[0] && perm.length > 1) {
      const n = perm.length;
      for (const len of [Math.max(1, Math.floor(n / 2)), n - 1]) {
        pushUnique(`${len}\n${normalizePerm(perm.slice(0, len)).join(' ')}`);
        pushUnique(`${len}\n${normalizePerm(perm.slice(n - len)).join(' ')}`);
      }
    }
  } else if (preset === 'string' && lines.length >= 2) {
    const first = parseIntList(lines[0]);
    const str = lines[1];
    if (first && first.length === 1 && str.length === first[0] && str.length > 1) {
      const n = str.length;
      for (const len of [Math.max(1, Math.floor(n / 2)), n - 1]) {
        pushUnique(`${len}\n${str.slice(0, len)}`);
        pushUnique(`${len}\n${str.slice(n - len)}`);
      }
      for (let i = 0; i < Math.min(n, 6); i++) {
        const dropped = str.slice(0, i) + str.slice(i + 1);
        pushUnique(`${dropped.length}\n${dropped}`);
      }
    }
  } else if ((preset === 'tree' || preset === 'graph') && lines.length >= 2) {
    const header = parseIntList(lines[0]);
    if (header && header.length >= 1) {
      const edges = lines
        .slice(1)
        .map((l) => parseIntList(l))
        .filter((e): e is number[] => Boolean(e && e.length === 2));
      const n = header[0];
      if (preset === 'graph') {
        if (edges.length > 0) {
          pushUnique(`${n} ${Math.floor(edges.length / 2)}\n${edges.slice(0, Math.floor(edges.length / 2)).map((e) => `${e[0]} ${e[1]}`).join('\n')}`);
          for (let i = 0; i < Math.min(edges.length, 6); i++) {
            const sub = edges.slice(0, i).concat(edges.slice(i + 1));
            pushUnique(`${n} ${sub.length}\n${sub.map((e) => `${e[0]} ${e[1]}`).join('\n')}`);
          }
        }
        if (n > 2) {
          const reducedN = n - 1;
          const kept = edges.filter(([u, v]) => u <= reducedN && v <= reducedN);
          pushUnique(`${reducedN} ${kept.length}\n${kept.map((e) => `${e[0]} ${e[1]}`).join('\n')}`);
        }
      } else if (n > 2) {
        const half = Math.max(2, Math.floor(n / 2));
        for (const nextN of [half, n - 1]) {
          const kept = edges.filter(([u, v]) => u <= nextN && v <= nextN);
          if (kept.length === nextN - 1) {
            pushUnique(`${nextN}\n${kept.map((e) => `${e[0]} ${e[1]}`).join('\n')}`);
          }
        }
      }
    }
  }

  // Generic fallback: drop lines from bottom or split numeric second line
  if (candidates.length === 0 && lines.length > 1) {
    pushUnique(lines.slice(0, lines.length - 1).join('\n'));
  }

  return candidates;
}

export async function shrinkCounterexample(
  params: ShrinkCounterexampleParams,
): Promise<ShrinkCounterexampleResult> {
  const maxAttempts = Math.max(1, Math.min(80, params.maxAttempts ?? 40));
  const originalBytes = params.counterexample.input.length;
  let best = params.counterexample;
  let attempts = 0;

  const evalCandidate = async (
    candidateInput: string,
  ): Promise<StressCounterexample | null> => {
    attempts += 1;
    params.onAttempt?.(attempts, maxAttempts, best.input);

    const bruteRes = await params.executeProgram({
      jobId: `shrink-brute-${Date.now()}-${attempts}`,
      languageId: params.bruteLanguageId,
      code: params.bruteCode,
      stdin: candidateInput,
      timeoutMs: params.timeoutMs,
    });
    if (params.signal?.aborted || bruteRes.status !== 'succeeded') {
      return null;
    }

    const targetRes = await params.executeProgram({
      jobId: `shrink-tgt-${Date.now()}-${attempts}`,
      languageId: params.targetLanguageId,
      code: params.targetCode,
      stdin: candidateInput,
      timeoutMs: params.timeoutMs,
    });
    if (params.signal?.aborted || targetRes.status === 'terminated') {
      return null;
    }

    if (targetRes.status === 'compile_error') return null;

    if (targetRes.status !== 'succeeded') {
      return {
        ...best,
        verdict: targetRes.status === 'timed_out' ? 'TLE' : 'RE',
        input: candidateInput,
        expectedOutput: bruteRes.stdout,
        actualOutput: targetRes.stdout,
        errorDetails: formatResultError(targetRes),
        targetDurationMs: targetRes.durationMs,
        bruteDurationMs: bruteRes.durationMs,
      };
    }

    if (!compareStressOutputs(bruteRes.stdout, targetRes.stdout, params.ignoreWhitespace)) {
      return {
        ...best,
        verdict: 'WA',
        input: candidateInput,
        expectedOutput: bruteRes.stdout,
        actualOutput: targetRes.stdout,
        errorDetails: undefined,
        targetDurationMs: targetRes.durationMs,
        bruteDurationMs: bruteRes.durationMs,
      };
    }
    return null;
  };

  while (attempts < maxAttempts && !params.signal?.aborted) {
    const candidates = buildShrinkCandidates(best.input, params.preset);
    if (candidates.length === 0) break;

    let improved = false;
    for (const cand of candidates) {
      if (attempts >= maxAttempts || params.signal?.aborted) break;
      const hit = await evalCandidate(cand);
      if (hit) {
        best = hit;
        improved = true;
        break;
      }
    }
    if (!improved) break;
  }

  return {
    counterexample: best,
    attempts,
    shrunk: best.input.length < originalBytes,
    originalBytes,
    shrunkBytes: best.input.length,
  };
}
