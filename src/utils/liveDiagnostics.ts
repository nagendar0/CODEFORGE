import JSCPP from 'JSCPP';
import ast from 'JSCPP/lib/ast';
import { parse as preprocessJscpp } from 'JSCPP/lib/preprocessor';
import { CRuntime } from 'JSCPP/lib/rt';
import * as PEGUtil from 'pegjs-util';
import {
  installCppStlIncludes,
  preprocessCppWithStl,
  type StlTypeSpec,
} from './cppStlSupport';

export interface LiveDiagnostic {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
  message: string;
  severity: 'error' | 'warning';
}

interface DelimiterEntry {
  char: '(' | '[' | '{';
  line: number;
  column: number;
}

const MATCHING_CLOSE: Record<'(' | '[' | '{', ')' | ']' | '}'> = {
  '(': ')',
  '[': ']',
  '{': '}',
};

const MATCHING_OPEN: Record<')' | ']' | '}', '(' | '[' | '{'> = {
  ')': '(',
  ']': '[',
  '}': '{',
};

let diagnosticSpecs: Map<string, StlTypeSpec> | null = null;
let includesInstalled = false;

function ensureDiagnosticIncludes(): void {
  if (includesInstalled) return;
  installCppStlIncludes(
    JSCPP as unknown as { includes: Record<string, { load: (rt: unknown) => void }> },
    () => diagnosticSpecs,
  );
  includesInstalled = true;
}

function clampLocation(
  lines: string[],
  lineNum: number,
  colNum: number,
): { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number } {
  const maxLine = Math.max(1, lines.length);
  const safeLine = Math.min(Math.max(1, lineNum || 1), maxLine);
  const lineText = lines[safeLine - 1] ?? '';
  const maxCol = Math.max(1, lineText.length + 1);
  const safeCol = Math.min(Math.max(1, colNum || 1), maxCol);
  return {
    startLineNumber: safeLine,
    startColumn: safeCol,
    endLineNumber: safeLine,
    endColumn: Math.min(maxCol, safeCol + 1),
  };
}

function findDelimiterDiagnostics(code: string, languageId: string): LiveDiagnostic[] {
  const diagnostics: LiveDiagnostic[] = [];
  const stack: DelimiterEntry[] = [];
  const isPython = languageId === 'python';
  const supportsHashComments = isPython || languageId === 'ruby' || languageId === 'bash' || languageId === 'perl' || languageId === 'r';
  const supportsSlashComments = !isPython && languageId !== 'sql' && languageId !== 'lua';
  const lines = code.split(/\r?\n/);

  let inBlockComment = false;
  let blockCommentStartLine = 1;
  let blockCommentStartCol = 1;
  let pythonTripleQuote: '"""' | "'''" | null = null;
  let tripleQuoteLine = 1;
  let tripleQuoteCol = 1;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const lineNum = lineIdx + 1;
    let i = 0;

    let activeQuote: '"' | "'" | '`' | null = null;
    let activeQuoteCol = 1;

    while (i < line.length) {
      const ch = line[i];
      const next = line[i + 1] ?? '';

      if (pythonTripleQuote) {
        if (line.slice(i, i + 3) === pythonTripleQuote) {
          pythonTripleQuote = null;
          i += 3;
          continue;
        }
        i += 1;
        continue;
      }

      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }

      if (activeQuote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === activeQuote) {
          activeQuote = null;
        }
        i += 1;
        continue;
      }

      if (isPython && (line.slice(i, i + 3) === '"""' || line.slice(i, i + 3) === "'''")) {
        pythonTripleQuote = line.slice(i, i + 3) as '"""' | "'''";
        tripleQuoteLine = lineNum;
        tripleQuoteCol = i + 1;
        i += 3;
        continue;
      }

      if (supportsSlashComments && ch === '/' && next === '/') {
        break;
      }
      if (supportsHashComments && ch === '#') {
        break;
      }
      if (supportsSlashComments && ch === '/' && next === '*') {
        inBlockComment = true;
        blockCommentStartLine = lineNum;
        blockCommentStartCol = i + 1;
        i += 2;
        continue;
      }

      if (ch === '"' || ch === "'" || (languageId === 'javascript' || languageId === 'typescript' ? ch === '`' : false)) {
        // In Rust lifetimes like &'a or 'static, skip lone apostrophe checks
        if (languageId === 'rust' && ch === "'") {
          const rest = line.slice(i + 1);
          if (/^[A-Za-z_]\w*/.test(rest) && !/^.\\?'/.test(rest)) {
            i += 1;
            continue;
          }
        }
        activeQuote = ch as '"' | "'" | '`';
        activeQuoteCol = i + 1;
        i += 1;
        continue;
      }

      if (ch === '(' || ch === '[' || ch === '{') {
        stack.push({ char: ch, line: lineNum, column: i + 1 });
      } else if (ch === ')' || ch === ']' || ch === '}') {
        const expectedOpen = MATCHING_OPEN[ch];
        const top = stack[stack.length - 1];
        if (!top) {
          diagnostics.push({
            startLineNumber: lineNum,
            startColumn: i + 1,
            endLineNumber: lineNum,
            endColumn: i + 2,
            message: `Unexpected closing '${ch}' without matching '${expectedOpen}'.`,
            severity: 'error',
          });
        } else if (top.char !== expectedOpen) {
          diagnostics.push({
            startLineNumber: lineNum,
            startColumn: i + 1,
            endLineNumber: lineNum,
            endColumn: i + 2,
            message: `Mismatched '${ch}' — expected '${MATCHING_CLOSE[top.char]}' to close '${top.char}' opened on line ${top.line}.`,
            severity: 'error',
          });
          stack.pop();
        } else {
          stack.pop();
        }
      }

      i += 1;
    }

    if (activeQuote && activeQuote !== '`') {
      // Allow trailing backslash line continuation in C/C++/Python
      const trimmedEnd = line.trimEnd();
      if (!trimmedEnd.endsWith('\\')) {
        diagnostics.push({
          startLineNumber: lineNum,
          startColumn: activeQuoteCol,
          endLineNumber: lineNum,
          endColumn: Math.max(activeQuoteCol + 1, line.length + 1),
          message: `Unterminated ${activeQuote === '"' ? 'string' : 'character/string'} literal.`,
          severity: 'error',
        });
      }
    }
  }

  if (inBlockComment) {
    diagnostics.push({
      startLineNumber: blockCommentStartLine,
      startColumn: blockCommentStartCol,
      endLineNumber: blockCommentStartLine,
      endColumn: blockCommentStartCol + 2,
      message: 'Unterminated block comment (missing */).',
      severity: 'error',
    });
  }

  if (pythonTripleQuote) {
    diagnostics.push({
      startLineNumber: tripleQuoteLine,
      startColumn: tripleQuoteCol,
      endLineNumber: tripleQuoteLine,
      endColumn: tripleQuoteCol + 3,
      message: `Unterminated triple-quoted string (${pythonTripleQuote}).`,
      severity: 'error',
    });
  }

  for (const unclosed of stack) {
    diagnostics.push({
      startLineNumber: unclosed.line,
      startColumn: unclosed.column,
      endLineNumber: unclosed.line,
      endColumn: unclosed.column + 1,
      message: `Unclosed '${unclosed.char}' (missing '${MATCHING_CLOSE[unclosed.char]}').`,
      severity: 'error',
    });
  }

  return diagnostics;
}

function formatCppParseError(message: string, found: string): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  if (found === '' && /end of input/i.test(clean)) {
    return 'Unexpected end of file — check for a missing ";" or "}".';
  }
  if (clean.length > 180) {
    return `${clean.slice(0, 177)}...`;
  }
  return clean;
}

function analyzeCppDiagnostics(code: string): LiveDiagnostic[] {
  const lines = code.split(/\r?\n/);
  const diagnostics: LiveDiagnostic[] = [];

  // Check #if / #ifdef / #ifndef vs #endif balance
  const prepStack: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^#\s*(?:if|ifdef|ifndef)\b/.test(trimmed)) {
      prepStack.push(i + 1);
    } else if (/^#\s*(?:else|elif)\b/.test(trimmed)) {
      if (prepStack.length === 0) {
        diagnostics.push({
          startLineNumber: i + 1,
          startColumn: 1,
          endLineNumber: i + 1,
          endColumn: Math.max(2, lines[i].length + 1),
          message: 'Preprocessor #else/#elif without matching #if or #ifdef.',
          severity: 'error',
        });
      }
    } else if (/^#\s*endif\b/.test(trimmed)) {
      if (prepStack.length === 0) {
        diagnostics.push({
          startLineNumber: i + 1,
          startColumn: 1,
          endLineNumber: i + 1,
          endColumn: Math.max(2, lines[i].length + 1),
          message: 'Unexpected #endif without matching #if or #ifdef.',
          severity: 'error',
        });
      } else {
        prepStack.pop();
      }
    }
  }
  for (const lineNum of prepStack) {
    diagnostics.push({
      startLineNumber: lineNum,
      startColumn: 1,
      endLineNumber: lineNum,
      endColumn: Math.max(2, (lines[lineNum - 1]?.length ?? 1) + 1),
      message: 'Unclosed preprocessor #if/#ifdef directive (missing #endif).',
      severity: 'error',
    });
  }

  ensureDiagnosticIncludes();
  const prepared = preprocessCppWithStl(code);
  diagnosticSpecs = prepared.specs;

  try {
    const rt = new CRuntime({
      includes: JSCPP.includes,
      unsigned_overflow: 'warn',
      stdio: {
        drain: () => null,
        write: () => {},
      },
    });
    const preprocessed = preprocessJscpp(rt, prepared.code);
    const parsed = PEGUtil.parse(ast, preprocessed);
    if (parsed.error) {
      const loc = clampLocation(lines, parsed.error.line, parsed.error.column);
      diagnostics.push({
        ...loc,
        message: formatCppParseError(parsed.error.message, parsed.error.found),
        severity: 'error',
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const lineMatch = msg.match(/line\s+(\d+)/i);
    const lineNum = lineMatch ? Number(lineMatch[1]) : 1;
    const loc = clampLocation(lines, lineNum, 1);
    diagnostics.push({
      ...loc,
      message: msg.replace(/^ERROR:\s*/i, '').slice(0, 180),
      severity: 'error',
    });
  } finally {
    diagnosticSpecs = null;
  }

  return diagnostics;
}

function stripPythonTrailingComment(line: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '#') {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

function countOpenBracketsOutsideStrings(line: string): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
    } else {
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '#') break;
      else if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    }
  }
  return depth;
}

function analyzePythonDiagnostics(code: string): LiveDiagnostic[] {
  const diagnostics: LiveDiagnostic[] = [];
  const lines = code.split(/\r?\n/);

  // Try Skulpt parser if already loaded in browser (parse-only, never executes)
  const g = globalThis as unknown as {
    Sk?: {
      parse?: (filename: string, input: string) => unknown;
    };
  };
  if (typeof g.Sk?.parse === 'function') {
    try {
      g.Sk.parse('<live>', code);
    } catch (err) {
      const skErr = err as {
        message?: string;
        traceback?: Array<{ lineno?: number; colno?: number }>;
        args?: { v?: Array<{ v?: string }> };
      };
      const lineNum = skErr?.traceback?.[0]?.lineno ?? 1;
      const colNum = (skErr?.traceback?.[0]?.colno ?? 0) + 1;
      const rawMsg =
        skErr?.args?.v?.[0]?.v ||
        skErr?.message ||
        'Python syntax error';
      const loc = clampLocation(lines, lineNum, colNum);
      diagnostics.push({
        ...loc,
        message: String(rawMsg).slice(0, 180),
        severity: 'error',
      });
    }
  }

  let runningBracketDepth = 0;
  let seenSpacesIndent = false;
  let seenTabsIndent = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx];
    const lineNum = idx + 1;
    const indentMatch = rawLine.match(/^([ \t]+)/);
    if (indentMatch && rawLine.trim().length > 0 && !rawLine.trimStart().startsWith('#')) {
      const indent = indentMatch[1];
      if (indent.includes(' ') && indent.includes('\t')) {
        diagnostics.push({
          startLineNumber: lineNum,
          startColumn: 1,
          endLineNumber: lineNum,
          endColumn: indent.length + 1,
          message: 'Mixed tabs and spaces in indentation.',
          severity: 'error',
        });
      } else if (runningBracketDepth === 0) {
        if (indent.includes('\t')) seenTabsIndent = true;
        if (indent.includes(' ')) seenSpacesIndent = true;
        if (seenSpacesIndent && seenTabsIndent) {
          diagnostics.push({
            startLineNumber: lineNum,
            startColumn: 1,
            endLineNumber: lineNum,
            endColumn: indent.length + 1,
            message: 'Inconsistent use of tabs and spaces in indentation.',
            severity: 'error',
          });
        }
      }
    }

    const codeOnly = stripPythonTrailingComment(rawLine).trimEnd();
    const trimmed = codeOnly.trim();
    const lineDelta = countOpenBracketsOutsideStrings(rawLine);

    if (
      runningBracketDepth === 0 &&
      runningBracketDepth + lineDelta === 0 &&
      trimmed.length > 0 &&
      !trimmed.endsWith(':') &&
      !trimmed.endsWith('\\') &&
      /^(?:(?:async\s+)?(?:def|for|with)\s+\S|class\s+\S|if\s+\S|elif\s+\S|else\b|while\s+\S|try\b|except\b|finally\b)/.test(
        trimmed,
      )
    ) {
      // Avoid flagging ternary expressions or one-line comprehensions (`x if cond else y`, `for ... in ...` inside assignment)
      const looksLikeInlineControl =
        /\bif\b/.test(trimmed) && !/^if\b/.test(trimmed) && !/^elif\b/.test(trimmed);
      if (!looksLikeInlineControl) {
        diagnostics.push({
          startLineNumber: lineNum,
          startColumn: Math.max(1, codeOnly.length),
          endLineNumber: lineNum,
          endColumn: Math.max(2, codeOnly.length + 1),
          message: 'Expected ":" at end of Python block header.',
          severity: 'error',
        });
      }
    }

    runningBracketDepth = Math.max(0, runningBracketDepth + lineDelta);
  }

  return diagnostics;
}

export function analyzeCodeDiagnostics(languageId: string, code: string): LiveDiagnostic[] {
  if (!code.trim()) return [];

  const delimiterDiags = findDelimiterDiagnostics(code, languageId);
  let langDiags: LiveDiagnostic[] = [];

  if (languageId === 'cpp' || languageId === 'c') {
    langDiags = analyzeCppDiagnostics(code);
  } else if (languageId === 'python') {
    langDiags = analyzePythonDiagnostics(code);
  }

  // If delimiter check found unclosed blocks, suppress noisy EOF parse errors from JSCPP
  const hasUnclosedDelimiter = delimiterDiags.some((d) =>
    d.message.startsWith('Unclosed ') || d.message.startsWith('Mismatched '),
  );
  const filteredLangDiags = hasUnclosedDelimiter
    ? langDiags.filter((d) => !/Unexpected end of file/i.test(d.message))
    : langDiags;

  const combined = [...delimiterDiags, ...filteredLangDiags];
  const seen = new Set<string>();
  const deduped: LiveDiagnostic[] = [];

  for (const item of combined) {
    const key = `${item.startLineNumber}:${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  deduped.sort((a, b) =>
    a.startLineNumber !== b.startLineNumber
      ? a.startLineNumber - b.startLineNumber
      : a.startColumn - b.startColumn,
  );

  return deduped.slice(0, 25);
}
