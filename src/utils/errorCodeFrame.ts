import type { ParsedDiagnostic } from './errorFormatter';

export interface CodeFrameLine {
  lineNumber: number | null;
  text: string;
  isErrorLine: boolean;
  /** Leading spaces aligned identically to `text` before the downside pointer symbol */
  pointerPrefix?: string;
  /** Pointer characters positioned directly under the error location (e.g. "^", "^~~~", "~~^~~") */
  pointerMarker?: string;
  /** Optional concise note shown beside the downside pointer symbol */
  pointerNote?: string;
  /** 0-based inclusive start column in `text` for inline token highlight */
  highlightStart?: number;
  /** 0-based exclusive end column in `text` for inline token highlight */
  highlightEnd?: number;
  /** Exact 1-based column for jump-to-line click */
  jumpColumn?: number;
}

export interface DiagnosticCodeFrame {
  lines: CodeFrameLine[];
  source: 'compiler' | 'source';
}

const TAB_WIDTH = 4;
const MAX_HIGHLIGHT_SPAN = 40;
const NUMBERED_PIPE_RE = /^(?<gutter>\s*(?<num>\d+)?\s*)\|(?<rest>.*)$/;
const PURE_POINTER_RE = /^(?<lead>\s*)(?<marker>[\^~]+)\s*(?<note>.*)?$/;

function expandTabs(text: string): string {
  let out = '';
  let col = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\t') {
      const spaces = TAB_WIDTH - (col % TAB_WIDTH);
      out += ' '.repeat(spaces);
      col += spaces;
    } else {
      out += ch;
      col += 1;
    }
  }
  return out;
}

function visualColumnForRawCol(rawLine: string, oneBasedCol: number): number {
  const targetIdx = Math.max(0, Math.min(rawLine.length, oneBasedCol - 1));
  let col = 0;
  for (let i = 0; i < targetIdx; i++) {
    if (rawLine[i] === '\t') {
      col += TAB_WIDTH - (col % TAB_WIDTH);
    } else {
      col += 1;
    }
  }
  return col;
}

function measureMarkerSpan(text: string, startCol: number): number {
  if (startCol >= text.length) return 1;
  const ch = text[startCol];
  if (/\s/.test(ch)) return 1;

  // Whole word / identifier / number
  if (/[A-Za-z0-9_]/.test(ch)) {
    let end = startCol + 1;
    while (end < text.length && /[A-Za-z0-9_]/.test(text[end])) {
      end += 1;
    }
    return Math.min(MAX_HIGHLIGHT_SPAN, end - startCol);
  }

  // Quoted string literal
  if (ch === '"' || ch === "'") {
    let end = startCol + 1;
    while (end < text.length && text[end] !== ch) {
      if (text[end] === '\\' && end + 1 < text.length) end += 2;
      else end += 1;
    }
    if (end < text.length) end += 1;
    return Math.min(MAX_HIGHLIGHT_SPAN, Math.max(1, end - startCol));
  }

  // Multi-char operator / punctuation token
  const twoChar = text.slice(startCol, startCol + 2);
  if (['==', '!=', '<=', '>=', '&&', '||', '<<', '>>', '->', '::', '++', '--', '//', '**'].includes(twoChar)) {
    return 2;
  }

  return 1;
}

function buildPointerMarker(span: number): string {
  const safe = Math.max(1, Math.min(MAX_HIGHLIGHT_SPAN, span));
  return safe === 1 ? '^' : `^${'~'.repeat(safe - 1)}`;
}

function deriveShortPointerNote(diag: ParsedDiagnostic): string | undefined {
  const lower = `${diag.title} ${diag.message}`.toLowerCase();
  if (/expected\s+['"]?;['"]?|missing\s+semicolon/.test(lower)) return "missing ';'";
  if (/expected\s+['"]?:['"]?/.test(lower)) return "missing ':'";
  if (/expected\s+['"]?\}/.test(lower)) return "expected '}'";
  if (/expected\s+['"]?\)/.test(lower)) return "expected ')'";
  if (/division by zero|modulo by zero|zerodivisionerror/.test(lower)) return 'division by zero';
  if (/was not declared|undeclared|is not defined|nameerror/.test(lower)) return 'not defined';
  if (/out of range|out of bounds|indexerror/.test(lower)) return 'out of bounds';
  if (/keyerror/.test(lower)) return 'missing key';
  if (/indentationerror|taberror/.test(lower)) return 'check indent';
  if (diag.severity === 'warning') return diag.code ?? 'warning';
  return undefined;
}

function parseQuotedIdentifier(message: string): string | null {
  const patterns = [
    /\bname\s+['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/i,
    /['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]\s+(?:was not declared|is not defined|has no member|is undefined)/i,
    /undefined reference to\s+['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/i,
    /['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/,
  ];
  for (const re of patterns) {
    const match = message.match(re);
    if (match?.[1]) return match[1];
  }
  return null;
}

function findWholeWordIndex(line: string, word: string): number {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = line.match(new RegExp(`\\b${escaped}\\b`));
  return match?.index ?? -1;
}

function computePointerFromSource(
  rawLine: string,
  expandedLine: string,
  diag: ParsedDiagnostic,
): { startCol: number; span: number; jumpCol: number } {
  const combinedLower = `${diag.title} ${diag.message}`.toLowerCase();
  const trimmedEndLen = expandedLine.trimEnd().length;
  const firstNonSpace = expandedLine.search(/\S/);
  const safeFirstNonSpace = firstNonSpace >= 0 ? firstNonSpace : 0;

  // Missing semicolon / colon points cleanly right after the statement unless the compiler named a `before` token column
  const hasBeforeColumn = /\bbefore\b/.test(combinedLower) && diag.column !== null && diag.column >= 1;
  if (!hasBeforeColumn && /expected\s+['"]?;['"]?|missing\s+semicolon/.test(combinedLower)) {
    const col = trimmedEndLen > 0 ? trimmedEndLen : safeFirstNonSpace;
    return { startCol: col, span: 1, jumpCol: Math.max(1, rawLine.trimEnd().length + 1) };
  }

  // Missing Python colon points right after the header line
  if (!hasBeforeColumn && /expected\s+['"]?:['"]?/.test(combinedLower)) {
    const col = trimmedEndLen > 0 ? trimmedEndLen : safeFirstNonSpace;
    return { startCol: col, span: 1, jumpCol: Math.max(1, rawLine.trimEnd().length + 1) };
  }

  // Prefer explicit column reported by compiler/runtime
  if (diag.column !== null && diag.column >= 1) {
    const visCol = Math.min(expandedLine.length, visualColumnForRawCol(rawLine, diag.column));
    // If column lands on whitespace right after text, nudge back onto the token or end-of-line
    const startCol =
      visCol >= trimmedEndLen && trimmedEndLen > 0
        ? trimmedEndLen
        : visCol;
    const span = startCol >= trimmedEndLen ? 1 : measureMarkerSpan(expandedLine, startCol);
    return { startCol, span, jumpCol: diag.column };
  }

  // Try locating a quoted symbol referenced by the error message
  const symbol = parseQuotedIdentifier(`${diag.title} ${diag.message}`);
  if (symbol && symbol.length <= MAX_HIGHLIGHT_SPAN) {
    const idx = findWholeWordIndex(expandedLine, symbol);
    if (idx >= 0) {
      return { startCol: idx, span: symbol.length, jumpCol: idx + 1 };
    }
  }

  // Try locating division/modulo operator for math errors
  if (diag.kind === 'math' || /division by zero|modulo by zero|zerodivisionerror/.test(combinedLower)) {
    const opMatch = expandedLine.match(/\/\/|\/|%/);
    if (opMatch?.index !== undefined) {
      const slice = expandedLine.slice(opMatch.index);
      const exprLen = Math.min(12, Math.max(opMatch[0].length, slice.match(/^(?:\/\/|\/|%)\s*[A-Za-z0-9_]+/)?.[0].length ?? 1));
      return { startCol: opMatch.index, span: exprLen, jumpCol: opMatch.index + 1 };
    }
  }

  // Indentation error points at the leading indentation segment
  if (/indentationerror|taberror/.test(combinedLower)) {
    const span = Math.max(1, safeFirstNonSpace);
    return { startCol: 0, span, jumpCol: 1 };
  }

  // Fallback: highlight the first meaningful token or short trimmed statement
  const trimmedLen = Math.max(0, trimmedEndLen - safeFirstNonSpace);
  const firstTokenLen = measureMarkerSpan(expandedLine, safeFirstNonSpace);
  const span = trimmedLen > 0 && trimmedLen <= 28 ? Math.max(firstTokenLen, Math.min(trimmedLen, 16)) : firstTokenLen;
  return {
    startCol: safeFirstNonSpace,
    span,
    jumpCol: Math.max(1, (rawLine.search(/\S/) >= 0 ? rawLine.search(/\S/) : 0) + 1),
  };
}

function dedentLines(lines: CodeFrameLine[]): CodeFrameLine[] {
  let minIndent = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    if (line.text.trim().length === 0) continue;
    const lead = line.text.match(/^ */)?.[0].length ?? 0;
    if (lead < minIndent) minIndent = lead;
  }
  if (!Number.isFinite(minIndent) || minIndent <= 0) return lines;

  return lines.map((line) => {
    const text = line.text.length >= minIndent ? line.text.slice(minIndent) : line.text.trimStart();
    const shift = line.text.length - text.length;
    const pointerPrefix =
      line.pointerPrefix !== undefined
        ? ' '.repeat(Math.max(0, line.pointerPrefix.length - shift))
        : undefined;
    const highlightStart =
      line.highlightStart !== undefined ? Math.max(0, line.highlightStart - shift) : undefined;
    const highlightEnd =
      line.highlightEnd !== undefined ? Math.max(highlightStart ?? 0, line.highlightEnd - shift) : undefined;

    return {
      ...line,
      text,
      pointerPrefix,
      highlightStart,
      highlightEnd,
    };
  });
}

function parseCompilerSnippet(diag: ParsedDiagnostic): DiagnosticCodeFrame | null {
  if (!diag.snippet) return null;
  const rawLines = diag.snippet.replace(/\r\n/g, '\n').split('\n');
  const parsed: CodeFrameLine[] = [];
  let hasAnyPointer = false;

  for (const rawLine of rawLines) {
    const pipeMatch = rawLine.match(NUMBERED_PIPE_RE);
    if (pipeMatch?.groups) {
      const numRaw = pipeMatch.groups.num;
      const rest = pipeMatch.groups.rest ?? '';
      const expandedRest = expandTabs(rest);

      // Pure pointer line inside GCC/Clang/Rust style: "     |         ^~~~"
      const ptrMatch = expandedRest.match(PURE_POINTER_RE);
      if (!numRaw && ptrMatch?.groups && parsed.length > 0 && /[\^~]/.test(ptrMatch.groups.marker)) {
        const target = parsed[parsed.length - 1];
        const marker = ptrMatch.groups.marker;
        const leadLen = ptrMatch.groups.lead.length;
        target.isErrorLine = true;
        target.pointerPrefix = ' '.repeat(leadLen);
        target.pointerMarker = marker;
        target.pointerNote = ptrMatch.groups.note?.trim() || deriveShortPointerNote(diag);
        target.highlightStart = leadLen;
        target.highlightEnd = Math.min(target.text.length, leadLen + marker.length);
        target.jumpColumn = diag.column ?? (leadLen + 1);
        hasAnyPointer = true;
        continue;
      }

      // Skip blank structural separator lines like "   |"
      if (!numRaw && expandedRest.trim() === '') {
        continue;
      }

      const lineNum = numRaw ? Number.parseInt(numRaw, 10) : null;
      parsed.push({
        lineNumber: lineNum !== null && Number.isFinite(lineNum) ? lineNum : null,
        text: expandedRest,
        isErrorLine: lineNum !== null && diag.line !== null && lineNum === diag.line,
        jumpColumn: diag.column ?? 1,
      });
      continue;
    }

    // Python / non-pipe pointer line: "    ~~^~~" or "      ^"
    const expanded = expandTabs(rawLine);
    const ptrMatch = expanded.match(PURE_POINTER_RE);
    if (ptrMatch?.groups && parsed.length > 0 && /^[\s]*[\^~]+/.test(expanded) && /[\^~]/.test(ptrMatch.groups.marker)) {
      const target = parsed[parsed.length - 1];
      const leadLen = ptrMatch.groups.lead.length;
      const marker = ptrMatch.groups.marker;
      target.isErrorLine = true;
      target.pointerPrefix = ' '.repeat(leadLen);
      target.pointerMarker = marker;
      target.pointerNote = ptrMatch.groups.note?.trim() || deriveShortPointerNote(diag);
      target.highlightStart = leadLen;
      target.highlightEnd = Math.min(target.text.length, leadLen + marker.length);
      target.jumpColumn = diag.column ?? (leadLen + 1);
      hasAnyPointer = true;
      continue;
    }

    if (expanded.trim().length > 0) {
      parsed.push({
        lineNumber: parsed.length === 0 ? diag.line : null,
        text: expanded,
        isErrorLine: parsed.length === 0,
        jumpColumn: diag.column ?? 1,
      });
    }
  }

  if (parsed.length === 0 || !hasAnyPointer) {
    return null;
  }

  // Strip shared single-space separator GCC/Clang/Rust place after `|`
  const hasSharedLeadSpace = parsed.every((l) => l.text.startsWith(' ') || l.text.length === 0);
  const normalized = hasSharedLeadSpace
    ? parsed.map((l) => ({
        ...l,
        text: l.text.startsWith(' ') ? l.text.slice(1) : l.text,
        pointerPrefix:
          l.pointerPrefix && l.pointerPrefix.startsWith(' ')
            ? l.pointerPrefix.slice(1)
            : l.pointerPrefix,
        highlightStart:
          l.highlightStart !== undefined ? Math.max(0, l.highlightStart - 1) : undefined,
        highlightEnd:
          l.highlightEnd !== undefined ? Math.max(0, l.highlightEnd - 1) : undefined,
      }))
    : parsed;

  return {
    lines: dedentLines(normalized),
    source: 'compiler',
  };
}

export function buildDiagnosticCodeFrame(
  diag: ParsedDiagnostic,
  sourceCode: string,
  options?: { compact?: boolean },
): DiagnosticCodeFrame | null {
  // Prefer compiler-provided snippet when it already includes a caret/tilde pointer
  const compilerFrame = parseCompilerSnippet(diag);
  if (compilerFrame) {
    return compilerFrame;
  }

  // Otherwise build a clean line + downside pointer symbol directly from the editor source code
  if (sourceCode && diag.line !== null && diag.line >= 1) {
    const sourceLines = sourceCode.replace(/\r\n/g, '\n').split('\n');
    if (diag.line <= sourceLines.length) {
      const errIdx = diag.line - 1;
      const rawErrLine = sourceLines[errIdx];
      const expandedErrLine = expandTabs(rawErrLine);
      const { startCol, span, jumpCol } = computePointerFromSource(rawErrLine, expandedErrLine, diag);
      const marker = buildPointerMarker(span);
      const frames: CodeFrameLine[] = [];

      // Add one muted context line above in regular mode when available
      if (!options?.compact && errIdx > 0) {
        const prevText = expandTabs(sourceLines[errIdx - 1]);
        if (prevText.trim().length > 0) {
          frames.push({
            lineNumber: diag.line - 1,
            text: prevText,
            isErrorLine: false,
          });
        }
      }

      frames.push({
        lineNumber: diag.line,
        text: expandedErrLine,
        isErrorLine: true,
        pointerPrefix: ' '.repeat(startCol),
        pointerMarker: marker,
        pointerNote: deriveShortPointerNote(diag),
        highlightStart: startCol,
        highlightEnd: Math.min(expandedErrLine.length, startCol + span),
        jumpColumn: jumpCol,
      });

      return {
        lines: dedentLines(frames),
        source: 'source',
      };
    }
  }

  // Last-resort fallback: if we have a plain snippet without caret, render it with a clean pointer
  if (diag.snippet) {
    const firstLine = expandTabs(diag.snippet.replace(/\r\n/g, '\n').split('\n')[0] ?? '');
    if (firstLine.trim().length > 0) {
      const { startCol, span, jumpCol } = computePointerFromSource(firstLine, firstLine, diag);
      return {
        lines: dedentLines([
          {
            lineNumber: diag.line,
            text: firstLine,
            isErrorLine: true,
            pointerPrefix: ' '.repeat(startCol),
            pointerMarker: buildPointerMarker(span),
            pointerNote: deriveShortPointerNote(diag),
            highlightStart: startCol,
            highlightEnd: Math.min(firstLine.length, startCol + span),
            jumpColumn: jumpCol,
          },
        ]),
        source: 'compiler',
      };
    }
  }

  return null;
}
