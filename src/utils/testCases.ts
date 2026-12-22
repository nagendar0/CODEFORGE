import type {
  ExecutionStatus,
  OutputCheckerMode,
  TestCaseItem,
  TestCaseRunResult,
} from '../types/ide';

export type TestVerdict = 'AC' | 'WA' | 'TLE' | 'RE' | 'CE';

export const OUTPUT_CHECKER_LABELS: Record<
  OutputCheckerMode,
  { label: string; shortLabel: string; description: string }
> = {
  exact: {
    label: 'Exact Lines',
    shortLabel: 'Exact',
    description: 'Line-by-line match ignoring trailing whitespace.',
  },
  token: {
    label: 'Ignore Whitespace (Tokens)',
    shortLabel: 'Tokens',
    description: 'Compare whitespace-separated tokens ignoring line breaks.',
  },
  float_1e6: {
    label: 'Float Tolerance (1e-6)',
    shortLabel: '1e-6',
    description: 'Token match with relative/absolute epsilon 1e-6 for numbers.',
  },
  float_1e9: {
    label: 'Float Tolerance (1e-9)',
    shortLabel: '1e-9',
    description: 'Token match with relative/absolute epsilon 1e-9 for numbers.',
  },
};

export interface OutputDiffRow {
  lineNumber: number;
  expected: string | null;
  actual: string | null;
  expectedLineNo: number | null;
  actualLineNo: number | null;
  status: 'match' | 'changed' | 'missing' | 'extra' | 'whitespace';
}

export interface OutputDiffResult {
  rows: OutputDiffRow[];
  firstDiffLine: number | null;
  mismatchCount: number;
  hasTrailingWhitespaceOnlyDiff: boolean;
  mode?: OutputCheckerMode;
}

export function normalizeTestOutput(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trimEnd();
}

function tokenizeOutput(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split(/\s+/);
}

function isNumericToken(token: string): boolean {
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(token);
}

function doTokensMatch(
  actual: string,
  expected: string,
  mode: OutputCheckerMode,
): boolean {
  if (actual === expected) return true;
  if (mode === 'float_1e6' || mode === 'float_1e9') {
    if (isNumericToken(actual) && isNumericToken(expected)) {
      const a = Number(actual);
      const b = Number(expected);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const eps = mode === 'float_1e9' ? 1e-9 : 1e-6;
        return Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));
      }
    }
  }
  return false;
}

export function doesOutputMatchExpected(
  actual: string,
  expected: string,
  mode: OutputCheckerMode = 'exact',
): boolean {
  if (mode === 'exact') {
    return normalizeTestOutput(actual) === normalizeTestOutput(expected);
  }
  const actTokens = tokenizeOutput(actual);
  const expTokens = tokenizeOutput(expected);
  if (actTokens.length !== expTokens.length) return false;
  for (let i = 0; i < expTokens.length; i++) {
    if (!doTokensMatch(actTokens[i], expTokens[i], mode)) {
      return false;
    }
  }
  return true;
}

export function getTestCaseVerdict(
  result: Pick<TestCaseRunResult, 'status' | 'passed'>,
): TestVerdict {
  if (result.status === 'timed_out') return 'TLE';
  if (result.status === 'compile_error') return 'CE';
  if (result.status === 'runtime_error') return 'RE';
  return result.passed ? 'AC' : 'WA';
}

export function getExecutionVerdict(status: ExecutionStatus): TestVerdict | null {
  switch (status) {
    case 'succeeded':
      return 'AC';
    case 'compile_error':
      return 'CE';
    case 'runtime_error':
      return 'RE';
    case 'timed_out':
      return 'TLE';
    default:
      return null;
  }
}

function splitOutputLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n');
  const trimmedEnd = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  if (trimmedEnd.length === 0) return [];
  return trimmedEnd.split('\n');
}

function stripTrailingWs(line: string): string {
  return line.replace(/[ \t]+$/g, '');
}

export function buildOutputDiff(
  expected: string,
  actual: string,
  mode: OutputCheckerMode = 'exact',
): OutputDiffResult {
  if (mode !== 'exact') {
    const expTokens = tokenizeOutput(expected);
    const actTokens = tokenizeOutput(actual);
    const maxLen = Math.max(expTokens.length, actTokens.length);
    const rows: OutputDiffRow[] = [];
    let firstDiffLine: number | null = null;
    let mismatchCount = 0;
    for (let k = 0; k < maxLen; k++) {
      const hasE = k < expTokens.length;
      const hasA = k < actTokens.length;
      const eTok = hasE ? expTokens[k] : null;
      const aTok = hasA ? actTokens[k] : null;
      let status: OutputDiffRow['status'] = 'match';
      if (hasE && !hasA) status = 'missing';
      else if (!hasE && hasA) status = 'extra';
      else if (eTok !== null && aTok !== null && !doTokensMatch(aTok, eTok, mode)) {
        status = 'changed';
      }
      if (status !== 'match') {
        mismatchCount++;
        if (firstDiffLine === null) firstDiffLine = k + 1;
      }
      rows.push({
        lineNumber: k + 1,
        expected: eTok,
        actual: aTok,
        expectedLineNo: hasE ? k + 1 : null,
        actualLineNo: hasA ? k + 1 : null,
        status,
      });
    }
    return {
      rows,
      firstDiffLine,
      mismatchCount,
      hasTrailingWhitespaceOnlyDiff: false,
      mode,
    };
  }

  const expLines = splitOutputLines(expected);
  const actLines = splitOutputLines(actual);

  const rows: OutputDiffRow[] = [];

  if (expLines.length <= 200 && actLines.length <= 200 && (expLines.length > 0 || actLines.length > 0)) {
    const m = expLines.length;
    const n = actLines.length;
    // LCS on trailing-whitespace-trimmed lines for clean alignment
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      const ei = stripTrailingWs(expLines[i]);
      for (let j = n - 1; j >= 0; j--) {
        if (ei === stripTrailingWs(actLines[j])) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      const eRaw = expLines[i];
      const aRaw = actLines[j];
      const eNorm = stripTrailingWs(eRaw);
      const aNorm = stripTrailingWs(aRaw);
      if (eNorm === aNorm) {
        rows.push({
          lineNumber: rows.length + 1,
          expected: eRaw,
          actual: aRaw,
          expectedLineNo: i + 1,
          actualLineNo: j + 1,
          status: eRaw === aRaw ? 'match' : 'whitespace',
        });
        i++;
        j++;
      } else if (dp[i + 1][j] === dp[i][j + 1]) {
        rows.push({
          lineNumber: rows.length + 1,
          expected: eRaw,
          actual: aRaw,
          expectedLineNo: i + 1,
          actualLineNo: j + 1,
          status: 'changed',
        });
        i++;
        j++;
      } else if (dp[i + 1][j] > dp[i][j + 1]) {
        rows.push({
          lineNumber: rows.length + 1,
          expected: eRaw,
          actual: null,
          expectedLineNo: i + 1,
          actualLineNo: null,
          status: 'missing',
        });
        i++;
      } else {
        rows.push({
          lineNumber: rows.length + 1,
          expected: null,
          actual: aRaw,
          expectedLineNo: null,
          actualLineNo: j + 1,
          status: 'extra',
        });
        j++;
      }
    }

    while (i < m) {
      rows.push({
        lineNumber: rows.length + 1,
        expected: expLines[i],
        actual: null,
        expectedLineNo: i + 1,
        actualLineNo: null,
        status: 'missing',
      });
      i++;
    }
    while (j < n) {
      rows.push({
        lineNumber: rows.length + 1,
        expected: null,
        actual: actLines[j],
        expectedLineNo: null,
        actualLineNo: j + 1,
        status: 'extra',
      });
      j++;
    }
  } else {
    const maxLen = Math.max(expLines.length, actLines.length);
    for (let k = 0; k < maxLen; k++) {
      const hasE = k < expLines.length;
      const hasA = k < actLines.length;
      const eRaw = hasE ? expLines[k] : null;
      const aRaw = hasA ? actLines[k] : null;
      let status: OutputDiffRow['status'] = 'match';
      if (hasE && !hasA) status = 'missing';
      else if (!hasE && hasA) status = 'extra';
      else if (eRaw !== aRaw) {
        status = stripTrailingWs(eRaw ?? '') === stripTrailingWs(aRaw ?? '') ? 'whitespace' : 'changed';
      }
      rows.push({
        lineNumber: k + 1,
        expected: eRaw,
        actual: aRaw,
        expectedLineNo: hasE ? k + 1 : null,
        actualLineNo: hasA ? k + 1 : null,
        status,
      });
    }
  }

  let firstDiffLine: number | null = null;
  let mismatchCount = 0;
  let whitespaceDiffCount = 0;
  for (const r of rows) {
    if (r.status === 'whitespace') {
      whitespaceDiffCount++;
    } else if (r.status !== 'match') {
      mismatchCount++;
      if (firstDiffLine === null) firstDiffLine = r.lineNumber;
    }
  }

  return {
    rows,
    firstDiffLine,
    mismatchCount,
    hasTrailingWhitespaceOnlyDiff: mismatchCount === 0 && whitespaceDiffCount > 0,
    mode,
  };
}

export function serializeTestCasesJson(cases: TestCaseItem[]): string {
  return JSON.stringify(
    {
      version: 1,
      testCases: cases.map((tc) => ({
        name: tc.name,
        stdin: tc.stdin,
        expectedOutput: tc.expectedOutput,
      })),
    },
    null,
    2,
  );
}

export function parseImportedTestCases(raw: string): TestCaseItem[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const makeId = (idx: number) =>
    `case-imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;

  // 1. Try JSON payload (array or { testCases | cases })
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object'
          ? (parsed as { testCases?: unknown; cases?: unknown }).testCases ??
            (parsed as { cases?: unknown }).cases
          : null;
      if (Array.isArray(arr)) {
        const items: TestCaseItem[] = [];
        for (let i = 0; i < arr.length; i++) {
          const entry = arr[i];
          if (!entry || typeof entry !== 'object') continue;
          const obj = entry as Record<string, unknown>;
          const stdin =
            typeof obj.stdin === 'string'
              ? obj.stdin
              : typeof obj.input === 'string'
                ? obj.input
                : '';
          const expectedOutput =
            typeof obj.expectedOutput === 'string'
              ? obj.expectedOutput
              : typeof obj.expected === 'string'
                ? obj.expected
                : typeof obj.output === 'string'
                  ? obj.output
                  : '';
          const name =
            typeof obj.name === 'string' && obj.name.trim()
              ? obj.name.trim()
              : `Imported ${i + 1}`;
          items.push({ id: makeId(i + 1), name, stdin, expectedOutput });
        }
        if (items.length > 0) return items;
      }
    } catch {
      // fall through to sample-block parsing
    }
  }

  // 2. Parse pasted contest sample blocks (e.g., "Input:\n...\nOutput:\n...")
  const norm = trimmed.replace(/\r\n/g, '\n');
  const sampleRegex =
    /(?:^|\n)\s*(?:sample\s+)?(?:example\s*)?(?:input|stdin)(?:\s*#?\d+)?\s*:?\s*\n([\s\S]*?)\n\s*(?:sample\s+)?(?:example\s*)?(?:expected\s+)?(?:output|stdout|answer)(?:\s*#?\d+)?\s*:?\s*\n([\s\S]*?)(?=(?:\n\s*(?:sample\s+)?(?:example\s*)?(?:input|stdin)(?:\s*#?\d+)?\s*:?\s*\n)|$)/gi;
  const fromHeaders: TestCaseItem[] = [];
  let match: RegExpExecArray | null;
  while ((match = sampleRegex.exec(norm)) !== null) {
    const stdin = match[1].trimEnd();
    const expectedOutput = match[2].trimEnd();
    fromHeaders.push({
      id: makeId(fromHeaders.length + 1),
      name: `Sample ${fromHeaders.length + 1}`,
      stdin: stdin ? `${stdin}\n` : '',
      expectedOutput: expectedOutput ? `${expectedOutput}\n` : '',
    });
  }
  if (fromHeaders.length > 0) return fromHeaders;

  // 3. Parse `---`-separated pairs (block 1 = input, block 2 = output)
  if (/^\s*---+\s*$/m.test(norm)) {
    const blocks = norm
      .split(/^\s*---+\s*$/m)
      .map((b) => b.trim())
      .filter((b) => b.length > 0);
    const fromSep: TestCaseItem[] = [];
    for (let i = 0; i < blocks.length; i += 2) {
      const stdin = blocks[i];
      const expectedOutput = blocks[i + 1] ?? '';
      fromSep.push({
        id: makeId(fromSep.length + 1),
        name: `Sample ${fromSep.length + 1}`,
        stdin: stdin ? `${stdin}\n` : '',
        expectedOutput: expectedOutput ? `${expectedOutput}\n` : '',
      });
    }
    if (fromSep.length > 0) return fromSep;
  }

  return [];
}
