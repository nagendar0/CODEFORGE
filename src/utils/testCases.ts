import type { ExecutionStatus, TestCaseRunResult } from '../types/ide';

export type TestVerdict = 'AC' | 'WA' | 'TLE' | 'RE' | 'CE';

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
}

export function normalizeTestOutput(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trimEnd();
}

export function doesOutputMatchExpected(actual: string, expected: string): boolean {
  return normalizeTestOutput(actual) === normalizeTestOutput(expected);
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

export function buildOutputDiff(expected: string, actual: string): OutputDiffResult {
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
  };
}
