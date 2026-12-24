import type { ExecutionStatus, RunHistoryEntry } from '../types/ide';
import type { TestVerdict } from './testCases';

const STORAGE_KEY = 'codeforge_run_history_v1';
export const MAX_HISTORY_PER_TAB = 25;

export type RunHistoryMap = Record<string, RunHistoryEntry[]>;

export function loadRunHistory(): RunHistoryMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as RunHistoryMap;
  } catch {
    return {};
  }
}

export function saveRunHistory(map: RunHistoryMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors in constrained browser storage.
  }
}

export function appendRunHistoryEntry(
  map: RunHistoryMap,
  entry: RunHistoryEntry,
  maxPerTab = MAX_HISTORY_PER_TAB,
): RunHistoryMap {
  const existing = map[entry.tabId] ?? [];
  const nextList = [entry, ...existing.filter((item) => item.id !== entry.id)].slice(0, maxPerTab);
  return {
    ...map,
    [entry.tabId]: nextList,
  };
}

export function removeRunHistoryEntry(
  map: RunHistoryMap,
  tabId: string,
  entryId: string,
): RunHistoryMap {
  const existing = map[tabId] ?? [];
  const nextList = existing.filter((item) => item.id !== entryId);
  const next = { ...map };
  if (nextList.length === 0) {
    delete next[tabId];
  } else {
    next[tabId] = nextList;
  }
  return next;
}

export function clearTabRunHistory(map: RunHistoryMap, tabId: string): RunHistoryMap {
  const next = { ...map };
  delete next[tabId];
  return next;
}

export function formatDurationDelta(currentMs: number, previousMs: number): {
  label: string;
  improved: boolean;
  regressed: boolean;
} {
  const delta = Math.round(currentMs - previousMs);
  if (delta === 0) {
    return { label: '±0 ms', improved: false, regressed: false };
  }
  if (delta < 0) {
    return { label: `${delta} ms`, improved: true, regressed: false };
  }
  return { label: `+${delta} ms`, improved: false, regressed: true };
}

export function formatRelativeTimestamp(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.round((nowMs - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function deriveRunVerdict(
  status: ExecutionStatus,
  caseSummary?: { passed: number; total: number } | null,
): TestVerdict {
  if (status === 'compile_error') return 'CE';
  if (status === 'timed_out') return 'TLE';
  if (status === 'runtime_error' || status === 'terminated') return 'RE';
  if (caseSummary && caseSummary.total > 0) {
    return caseSummary.passed === caseSummary.total ? 'AC' : 'WA';
  }
  return 'AC';
}

export interface HistoryDiffRow {
  lineNum: number;
  left: string | null;
  right: string | null;
  status: 'same' | 'changed' | 'added' | 'removed';
}

export function buildLineComparisonDiff(beforeText: string, afterText: string): {
  rows: HistoryDiffRow[];
  changedCount: number;
} {
  const a = (beforeText ?? '').replace(/\r\n/g, '\n').split('\n');
  const b = (afterText ?? '').replace(/\r\n/g, '\n').split('\n');
  if (beforeText === '' && afterText === '') {
    return { rows: [], changedCount: 0 };
  }
  const maxLen = Math.max(a.length, b.length);
  const rows: HistoryDiffRow[] = [];
  let changedCount = 0;

  for (let i = 0; i < maxLen; i++) {
    const left = i < a.length ? a[i] : null;
    const right = i < b.length ? b[i] : null;
    if (left === right) {
      rows.push({ lineNum: i + 1, left, right, status: 'same' });
    } else if (left === null) {
      changedCount += 1;
      rows.push({ lineNum: i + 1, left, right, status: 'added' });
    } else if (right === null) {
      changedCount += 1;
      rows.push({ lineNum: i + 1, left, right, status: 'removed' });
    } else {
      changedCount += 1;
      rows.push({ lineNum: i + 1, left, right, status: 'changed' });
    }
  }

  return { rows, changedCount };
}
