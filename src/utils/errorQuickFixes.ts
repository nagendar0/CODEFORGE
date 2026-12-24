import type { ParsedDiagnostic } from './errorFormatter';

export interface QuickFixResult {
  code: string;
  targetLine: number;
  summary: string;
}

export interface QuickFixAction {
  id: string;
  label: string;
  description: string;
  apply: (code: string) => QuickFixResult | null;
}

const CPP_HEADER_BY_SYMBOL: Record<string, string> = {
  cin: 'iostream',
  cout: 'iostream',
  cerr: 'iostream',
  clog: 'iostream',
  endl: 'iostream',
  vector: 'vector',
  string: 'string',
  getline: 'string',
  to_string: 'string',
  stoi: 'string',
  stoll: 'string',
  stod: 'string',
  map: 'map',
  multimap: 'map',
  set: 'set',
  multiset: 'set',
  unordered_map: 'unordered_map',
  unordered_set: 'unordered_set',
  queue: 'queue',
  priority_queue: 'queue',
  deque: 'deque',
  stack: 'stack',
  pair: 'utility',
  make_pair: 'utility',
  swap: 'utility',
  tuple: 'tuple',
  make_tuple: 'tuple',
  array: 'array',
  bitset: 'bitset',
  sort: 'algorithm',
  stable_sort: 'algorithm',
  partial_sort: 'algorithm',
  nth_element: 'algorithm',
  reverse: 'algorithm',
  max: 'algorithm',
  min: 'algorithm',
  max_element: 'algorithm',
  min_element: 'algorithm',
  lower_bound: 'algorithm',
  upper_bound: 'algorithm',
  binary_search: 'algorithm',
  next_permutation: 'algorithm',
  prev_permutation: 'algorithm',
  unique: 'algorithm',
  find: 'algorithm',
  count: 'algorithm',
  accumulate: 'numeric',
  gcd: 'numeric',
  lcm: 'numeric',
  iota: 'numeric',
  sqrt: 'cmath',
  pow: 'cmath',
  abs: 'cmath',
  fabs: 'cmath',
  floor: 'cmath',
  ceil: 'cmath',
  round: 'cmath',
  log: 'cmath',
  log2: 'cmath',
  INT_MAX: 'climits',
  INT_MIN: 'climits',
  LLONG_MAX: 'climits',
  LLONG_MIN: 'climits',
  printf: 'cstdio',
  scanf: 'cstdio',
  sprintf: 'cstdio',
  sscanf: 'cstdio',
  puts: 'cstdio',
  memset: 'cstring',
  memcpy: 'cstring',
  strlen: 'cstring',
  stringstream: 'sstream',
  istringstream: 'sstream',
  ostringstream: 'sstream',
  fixed: 'iomanip',
  setprecision: 'iomanip',
  setw: 'iomanip',
  setfill: 'iomanip',
  hex: 'iomanip',
  oct: 'iomanip',
  dec: 'iomanip',
};

const PYTHON_IMPORT_BY_SYMBOL: Record<string, { statement: string; label: string }> = {
  math: { statement: 'import math', label: 'Add import math' },
  sqrt: { statement: 'from math import sqrt', label: 'Import sqrt' },
  gcd: { statement: 'from math import gcd', label: 'Import gcd' },
  ceil: { statement: 'from math import ceil', label: 'Import ceil' },
  floor: { statement: 'from math import floor', label: 'Import floor' },
  inf: { statement: 'from math import inf', label: 'Import inf' },
  sys: { statement: 'import sys', label: 'Add import sys' },
  stdin: { statement: 'import sys', label: 'Add import sys' },
  collections: { statement: 'import collections', label: 'Add import collections' },
  deque: { statement: 'from collections import deque', label: 'Import deque' },
  Counter: { statement: 'from collections import Counter', label: 'Import Counter' },
  defaultdict: { statement: 'from collections import defaultdict', label: 'Import defaultdict' },
  heapq: { statement: 'import heapq', label: 'Add import heapq' },
  heappush: { statement: 'from heapq import heappush', label: 'Import heappush' },
  heappop: { statement: 'from heapq import heappop', label: 'Import heappop' },
  bisect: { statement: 'import bisect', label: 'Add import bisect' },
  bisect_left: { statement: 'from bisect import bisect_left', label: 'Import bisect_left' },
  bisect_right: { statement: 'from bisect import bisect_right', label: 'Import bisect_right' },
  itertools: { statement: 'import itertools', label: 'Add import itertools' },
  permutations: { statement: 'from itertools import permutations', label: 'Import permutations' },
  combinations: { statement: 'from itertools import combinations', label: 'Import combinations' },
  functools: { statement: 'import functools', label: 'Add import functools' },
  lru_cache: { statement: 'from functools import lru_cache', label: 'Import lru_cache' },
  re: { statement: 'import re', label: 'Add import re' },
  json: { statement: 'import json', label: 'Add import json' },
  random: { statement: 'import random', label: 'Add import random' },
};

function hasCppHeader(code: string, header: string): boolean {
  const re = new RegExp(`^\\s*#\\s*include\\s*[<"]${header.replace('.', '\\.')}[>"]`, 'm');
  const bitsRe = /^\s*#\s*include\s*<bits\/stdc\+\+\.h>/m;
  return re.test(code) || bitsRe.test(code);
}

function insertCppHeader(code: string, header: string): QuickFixResult | null {
  if (hasCppHeader(code, header)) return null;
  const lines = code.split('\n');
  let lastIncludeIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*#\s*include\b/.test(lines[i])) {
      lastIncludeIdx = i;
    }
  }
  const insertLine = `#include <${header}>`;
  if (lastIncludeIdx >= 0) {
    lines.splice(lastIncludeIdx + 1, 0, insertLine);
    return {
      code: lines.join('\n'),
      targetLine: lastIncludeIdx + 2,
      summary: `Added #include <${header}>`,
    };
  }
  lines.unshift(insertLine);
  return {
    code: lines.join('\n'),
    targetLine: 1,
    summary: `Added #include <${header}>`,
  };
}

function insertUsingNamespaceStd(code: string): QuickFixResult | null {
  if (/^\s*using\s+namespace\s+std\s*;/m.test(code)) return null;
  const lines = code.split('\n');
  let lastIncludeIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*#\s*include\b/.test(lines[i])) {
      lastIncludeIdx = i;
    }
  }
  const insertAt = lastIncludeIdx >= 0 ? lastIncludeIdx + 1 : 0;
  lines.splice(insertAt, 0, 'using namespace std;');
  return {
    code: lines.join('\n'),
    targetLine: insertAt + 1,
    summary: 'Added using namespace std;',
  };
}

function insertPythonImport(code: string, statement: string): QuickFixResult | null {
  if (code.split('\n').some((l) => l.trim() === statement)) return null;
  const lines = code.split('\n');
  let insertAt = 0;
  // Keep shebang/encoding comments above added import
  while (insertAt < lines.length && /^\s*#/.test(lines[insertAt])) {
    insertAt += 1;
  }
  lines.splice(insertAt, 0, statement);
  return {
    code: lines.join('\n'),
    targetLine: insertAt + 1,
    summary: `Added ${statement}`,
  };
}

function findSemicolonTargetLine(lines: string[], reportedLine: number | null): number | null {
  if (lines.length === 0) return null;
  const startIdx = reportedLine !== null ? Math.min(Math.max(0, reportedLine - 1), lines.length - 1) : lines.length - 1;

  // If the flagged line itself looks like a complete statement missing `;`, target it.
  // If it's a closing brace or blank, walk backwards to the preceding statement line.
  const isCandidate = (raw: string): boolean => {
    const noComment = raw.replace(/\/\/.*$/, '').trim();
    if (!noComment) return false;
    if (noComment.startsWith('#')) return false;
    if (/[;{}:]$/.test(noComment)) return false;
    if (/^(?:if|for|while|else|switch|case|default|struct|class|namespace|try|catch)\b/.test(noComment)) {
      return false;
    }
    return true;
  };

  if (isCandidate(lines[startIdx])) {
    return startIdx;
  }
  for (let i = startIdx - 1; i >= 0; i--) {
    const noComment = lines[i].replace(/\/\/.*$/, '').trim();
    if (!noComment) continue;
    if (isCandidate(lines[i])) return i;
    break;
  }
  return null;
}

function addSemicolonAtLine(code: string, reportedLine: number | null): QuickFixResult | null {
  const lines = code.split('\n');
  const idx = findSemicolonTargetLine(lines, reportedLine);
  if (idx === null) return null;
  const line = lines[idx];
  const commentIdx = line.indexOf('//');
  if (commentIdx >= 0) {
    const before = line.slice(0, commentIdx).trimEnd();
    const after = line.slice(commentIdx);
    if (before.endsWith(';')) return null;
    lines[idx] = `${before}; ${after}`;
  } else {
    const trimmedEnd = line.trimEnd();
    if (trimmedEnd.endsWith(';')) return null;
    lines[idx] = `${trimmedEnd};`;
  }
  return {
    code: lines.join('\n'),
    targetLine: idx + 1,
    summary: `Added ';' on line ${idx + 1}`,
  };
}

function addClosingBrace(code: string): QuickFixResult | null {
  const opens = (code.match(/\{/g) ?? []).length;
  const closes = (code.match(/\}/g) ?? []).length;
  if (opens <= closes) return null;
  const missing = opens - closes;
  const trimmed = code.endsWith('\n') ? code : `${code}\n`;
  const addition = `${'}\n'.repeat(Math.min(missing, 3))}`;
  const updated = trimmed + addition;
  return {
    code: updated,
    targetLine: updated.trimEnd().split('\n').length,
    summary: missing === 1 ? "Added closing '}'" : `Added ${Math.min(missing, 3)} closing '}'`,
  };
}

function addClosingParenOnLine(code: string, lineNum: number | null): QuickFixResult | null {
  if (lineNum === null) return null;
  const lines = code.split('\n');
  const idx = lineNum - 1;
  if (idx < 0 || idx >= lines.length) return null;
  const line = lines[idx];
  const opens = (line.match(/\(/g) ?? []).length;
  const closes = (line.match(/\)/g) ?? []).length;
  if (opens <= closes) return null;
  const need = ')'.repeat(opens - closes);
  const trimmedEnd = line.trimEnd();
  if (trimmedEnd.endsWith(';')) {
    lines[idx] = `${trimmedEnd.slice(0, -1)}${need};`;
  } else if (trimmedEnd.endsWith(':')) {
    lines[idx] = `${trimmedEnd.slice(0, -1)}${need}:`;
  } else {
    lines[idx] = `${trimmedEnd}${need}`;
  }
  return {
    code: lines.join('\n'),
    targetLine: lineNum,
    summary: `Added '${need}' on line ${lineNum}`,
  };
}

function extractIdentifier(message: string): string | null {
  const patterns = [
    /['"`](?:std::)?([A-Za-z_][A-Za-z0-9_]*)['"`]/,
    /\bname\s+['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/i,
    /\bcannot find\s+['"`]?([A-Za-z_][A-Za-z0-9_]*)/i,
    /\b([A-Za-z_][A-Za-z0-9_]*)\s+is not defined/i,
  ];
  for (const re of patterns) {
    const m = message.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function getQuickFixesForDiagnostic(
  diag: ParsedDiagnostic,
  code: string,
  languageId: string,
): QuickFixAction[] {
  if (!code) return [];
  const actions: QuickFixAction[] = [];
  const lowerMsg = `${diag.title} ${diag.message}`.toLowerCase();
  const isCppLike = languageId === 'cpp' || languageId === 'c';
  const isPython = languageId === 'python';

  const register = (action: QuickFixAction) => {
    // Only surface fixes that actually produce a concrete change.
    const preview = action.apply(code);
    if (preview && preview.code !== code) {
      actions.push(action);
    }
  };

  if (isCppLike) {
    // Missing semicolon
    if (
      /expected\s+['"]?;['"]?|missing\s+semicolon/.test(lowerMsg) ||
      (diag.kind === 'syntax' && /but\s+['"]?\}/.test(lowerMsg))
    ) {
      register({
        id: `${diag.id}-semi`,
        label: "Add ';'",
        description: 'Insert missing semicolon at the end of the statement',
        apply: (src) => addSemicolonAtLine(src, diag.line),
      });
    }

    // Missing closing brace
    if (/expected\s+['"]?\}/.test(lowerMsg) || (diag.kind === 'syntax' && /eof|end of input/.test(lowerMsg))) {
      register({
        id: `${diag.id}-brace`,
        label: "Add '}'",
        description: 'Append missing closing brace to balance blocks',
        apply: (src) => addClosingBrace(src),
      });
    }

    // Missing closing parenthesis
    if (/expected\s+['"]?\)/.test(lowerMsg) || diag.kind === 'syntax') {
      register({
        id: `${diag.id}-paren`,
        label: "Add ')'",
        description: 'Close unbalanced parenthesis on the flagged line',
        apply: (src) => addClosingParenOnLine(src, diag.line),
      });
    }

    // Missing #include or using namespace std;
    if (
      diag.kind === 'name' ||
      /was not declared|undeclared|not defined|cannot find/.test(lowerMsg)
    ) {
      const symbol = extractIdentifier(`${diag.title} ${diag.message}`);
      if (symbol && symbol in CPP_HEADER_BY_SYMBOL && languageId === 'cpp') {
        const header = CPP_HEADER_BY_SYMBOL[symbol];
        register({
          id: `${diag.id}-inc-${header}`,
          label: `Add #include <${header}>`,
          description: `Include standard header <${header}> for '${symbol}'`,
          apply: (src) => insertCppHeader(src, header),
        });
        register({
          id: `${diag.id}-std`,
          label: 'Add using namespace std;',
          description: `Bring std::${symbol} into scope`,
          apply: (src) => insertUsingNamespaceStd(src),
        });
      }
      if (symbol && symbol in CPP_HEADER_BY_SYMBOL && languageId === 'c') {
        const cHeader =
          symbol === 'printf' || symbol === 'scanf' || symbol === 'puts' || symbol === 'sprintf' || symbol === 'sscanf'
            ? 'stdio.h'
            : symbol === 'memset' || symbol === 'memcpy' || symbol === 'strlen'
              ? 'string.h'
              : symbol === 'INT_MAX' || symbol === 'INT_MIN' || symbol === 'LLONG_MAX' || symbol === 'LLONG_MIN'
                ? 'limits.h'
                : symbol === 'sqrt' || symbol === 'pow' || symbol === 'floor' || symbol === 'ceil'
                  ? 'math.h'
                  : null;
        if (cHeader) {
          register({
            id: `${diag.id}-inc-${cHeader}`,
            label: `Add #include <${cHeader}>`,
            description: `Include <${cHeader}> for '${symbol}'`,
            apply: (src) => insertCppHeader(src, cHeader),
          });
        }
      }
    }

    // -Wsign-compare: cast .size() to (int)
    if ((diag.code === '-Wsign-compare' || /different signedness|sign-compare/.test(lowerMsg)) && diag.line !== null) {
      register({
        id: `${diag.id}-cast-size`,
        label: 'Cast .size() to (int)',
        description: 'Avoid signed/unsigned comparison warning on this line',
        apply: (src) => {
          const lines = src.split('\n');
          const idx = diag.line! - 1;
          if (idx < 0 || idx >= lines.length) return null;
          if (!/\.size\(\)/.test(lines[idx]) || /\(int\)\s*[A-Za-z_][A-Za-z0-9_.\[\]]*\.size\(\)/.test(lines[idx])) {
            return null;
          }
          lines[idx] = lines[idx].replace(/([A-Za-z_][A-Za-z0-9_.\[\]]*\.size\(\))/, '(int)$1');
          return {
            code: lines.join('\n'),
            targetLine: diag.line!,
            summary: `Cast .size() to (int) on line ${diag.line}`,
          };
        },
      });
    }

    // -Wreturn-type: add return 0;
    if ((diag.code === '-Wreturn-type' || /control reaches end of non-void/.test(lowerMsg)) && diag.line !== null) {
      register({
        id: `${diag.id}-ret0`,
        label: 'Add return 0;',
        description: 'Insert a return statement before the closing brace',
        apply: (src) => {
          const lines = src.split('\n');
          const idx = Math.min(Math.max(0, diag.line! - 1), lines.length - 1);
          const indent = lines[idx].match(/^\s*/)?.[0] ?? '';
          if (lines[idx].trim() === '}') {
            lines.splice(idx, 0, `${indent}    return 0;`);
            return {
              code: lines.join('\n'),
              targetLine: idx + 1,
              summary: `Added return 0; on line ${idx + 1}`,
            };
          }
          return null;
        },
      });
    }

    // Overflow warning / JSCPP overflow: upgrade int -> long long
    if (
      (diag.code === '-Woverflow' || /overflow of|integer overflow|signed overflow/.test(lowerMsg)) &&
      diag.line !== null
    ) {
      register({
        id: `${diag.id}-ll`,
        label: 'Use long long',
        description: 'Upgrade int declaration on this line to 64-bit long long',
        apply: (src) => {
          const lines = src.split('\n');
          const idx = diag.line! - 1;
          if (idx < 0 || idx >= lines.length) return null;
          if (!/\bint\s+[A-Za-z_]/.test(lines[idx]) || /\blong\s+long\b/.test(lines[idx])) return null;
          lines[idx] = lines[idx].replace(/\bint(\s+[A-Za-z_])/, 'long long$1');
          return {
            code: lines.join('\n'),
            targetLine: diag.line!,
            summary: `Changed int to long long on line ${diag.line}`,
          };
        },
      });
    }

    // Unused variable: silence with (void)name;
    if (diag.code === '-Wunused-variable' && diag.line !== null) {
      const symbol = extractIdentifier(diag.message);
      if (symbol) {
        register({
          id: `${diag.id}-void-${symbol}`,
          label: `Silence '${symbol}'`,
          description: `Insert (void)${symbol}; to silence unused variable warning`,
          apply: (src) => {
            const lines = src.split('\n');
            const idx = diag.line! - 1;
            if (idx < 0 || idx >= lines.length) return null;
            const indent = lines[idx].match(/^\s*/)?.[0] ?? '';
            lines.splice(idx + 1, 0, `${indent}(void)${symbol};`);
            return {
              code: lines.join('\n'),
              targetLine: idx + 2,
              summary: `Silenced unused variable '${symbol}'`,
            };
          },
        });
      }
    }
  }

  if (isPython) {
    // Missing colon on compound statement header
    if (diag.kind === 'syntax' && diag.line !== null) {
      register({
        id: `${diag.id}-colon`,
        label: "Add ':'",
        description: 'Add missing colon at end of compound statement header',
        apply: (src) => {
          const lines = src.split('\n');
          const idx = diag.line! - 1;
          if (idx < 0 || idx >= lines.length) return null;
          const line = lines[idx];
          const noComment = line.replace(/#.*$/, '').trimEnd();
          if (!/^\s*(?:if|elif|else|for|while|def|class|try|except|finally|with)\b/.test(noComment)) {
            return null;
          }
          if (noComment.endsWith(':')) return null;
          const commentIdx = line.indexOf('#');
          if (commentIdx >= 0) {
            lines[idx] = `${noComment}: ${line.slice(commentIdx)}`;
          } else {
            lines[idx] = `${noComment}:`;
          }
          return {
            code: lines.join('\n'),
            targetLine: diag.line!,
            summary: `Added ':' on line ${diag.line}`,
          };
        },
      });

      // Python 2-style print statement
      register({
        id: `${diag.id}-print-fn`,
        label: 'Wrap print(...)',
        description: 'Convert Python 2 print statement into print() call',
        apply: (src) => {
          const lines = src.split('\n');
          const idx = diag.line! - 1;
          if (idx < 0 || idx >= lines.length) return null;
          const m = lines[idx].match(/^(\s*)print\s+(?!\()(.+?)\s*$/);
          if (!m) return null;
          lines[idx] = `${m[1]}print(${m[2]})`;
          return {
            code: lines.join('\n'),
            targetLine: diag.line!,
            summary: `Converted print() call on line ${diag.line}`,
          };
        },
      });

      // Close unbalanced paren on flagged line
      register({
        id: `${diag.id}-py-paren`,
        label: "Add ')'",
        description: 'Close unbalanced parenthesis on the flagged line',
        apply: (src) => addClosingParenOnLine(src, diag.line),
      });
    }

    // Tabs to 4 spaces / indentation fix
    if (diag.code === 'IndentationError' || diag.code === 'TabError') {
      register({
        id: `${diag.id}-tabs`,
        label: 'Convert tabs to spaces',
        description: 'Replace leading tabs with 4 spaces throughout the file',
        apply: (src) => {
          if (!src.includes('\t')) return null;
          const updated = src.replace(/\t/g, '    ');
          return {
            code: updated,
            targetLine: diag.line ?? 1,
            summary: 'Converted tabs to 4 spaces',
          };
        },
      });

      if (diag.line !== null && diag.line >= 2) {
        register({
          id: `${diag.id}-indent`,
          label: 'Fix line indentation',
          description: 'Align this line with the surrounding block',
          apply: (src) => {
            const lines = src.split('\n');
            const idx = diag.line! - 1;
            if (idx < 1 || idx >= lines.length) return null;
            const prev = lines[idx - 1];
            const prevIndent = prev.match(/^\s*/)?.[0] ?? '';
            const targetIndent = prev.trimEnd().endsWith(':') ? `${prevIndent}    ` : prevIndent;
            const curIndent = lines[idx].match(/^\s*/)?.[0] ?? '';
            if (curIndent === targetIndent) return null;
            lines[idx] = `${targetIndent}${lines[idx].trimStart()}`;
            return {
              code: lines.join('\n'),
              targetLine: diag.line!,
              summary: `Adjusted indentation on line ${diag.line}`,
            };
          },
        });
      }
    }

    // Missing import for common stdlib symbol
    if (diag.code === 'NameError') {
      const symbol = extractIdentifier(`${diag.title} ${diag.message}`);
      const imp = symbol ? PYTHON_IMPORT_BY_SYMBOL[symbol] : null;
      if (imp) {
        register({
          id: `${diag.id}-imp-${symbol}`,
          label: imp.label,
          description: `Insert '${imp.statement}' at the top of the file`,
          apply: (src) => insertPythonImport(src, imp.statement),
        });
      }
    }
  }

  return actions;
}
