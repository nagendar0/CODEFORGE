import { describe, expect, it } from 'vitest';
import { buildDiagnosticCodeFrame } from '../src/utils/errorCodeFrame';
import type { ParsedDiagnostic } from '../src/utils/errorFormatter';

function makeDiag(overrides: Partial<ParsedDiagnostic> = {}): ParsedDiagnostic {
  return {
    id: 'test-diag',
    severity: 'error',
    kind: 'syntax',
    category: 'Syntax Error',
    title: 'Syntax error',
    message: 'syntax error',
    location: 'main.cpp',
    line: 2,
    column: null,
    code: null,
    snippet: null,
    hint: null,
    raw: '',
    ...overrides,
  };
}

describe('buildDiagnosticCodeFrame', () => {
  it('parses GCC/Clang snippets with aligned downside caret and tilde pointer', () => {
    const diag = makeDiag({
      line: 4,
      column: 12,
      kind: 'name',
      title: "Undeclared identifier 'totl'",
      message: "'totl' was not declared in this scope",
      snippet: [
        '   4 |     int x = totl + 1;',
        '     |             ^~~~',
      ].join('\n'),
    });

    const frame = buildDiagnosticCodeFrame(diag, '');
    expect(frame).not.toBeNull();
    expect(frame!.source).toBe('compiler');
    expect(frame!.lines).toHaveLength(1);
    const errLine = frame!.lines[0];
    expect(errLine.lineNumber).toBe(4);
    expect(errLine.text).toBe('int x = totl + 1;');
    expect(errLine.pointerPrefix).toBe(' '.repeat(8));
    expect(errLine.pointerMarker).toBe('^~~~');
    expect(errLine.text.slice(errLine.highlightStart!, errLine.highlightEnd!)).toBe('totl');
    expect(errLine.pointerNote).toBe('not defined');
  });

  it('parses Python traceback snippets with ~~^~~ underline pointer', () => {
    const diag = makeDiag({
      line: 3,
      column: 9,
      kind: 'math',
      title: 'ZeroDivisionError: division by zero',
      message: 'division by zero',
      snippet: [
        '    res = 10 / 0',
        '          ~~^~~',
      ].join('\n'),
    });

    const frame = buildDiagnosticCodeFrame(diag, '');
    expect(frame).not.toBeNull();
    expect(frame!.source).toBe('compiler');
    const errLine = frame!.lines[0];
    expect(errLine.text).toBe('res = 10 / 0');
    expect(errLine.pointerPrefix).toBe(' '.repeat(6));
    expect(errLine.pointerMarker).toBe('~~^~~');
    expect(errLine.text.slice(errLine.highlightStart!, errLine.highlightEnd!)).toBe('10 / ');
    expect(errLine.pointerNote).toBe('division by zero');
  });

  it('synthesizes code frame with context line and end-of-line pointer for missing semicolon', () => {
    const code = [
      'int main() {',
      '    int x = 5',
      '    return x;',
      '}',
    ].join('\n');

    const diag = makeDiag({
      line: 2,
      column: null,
      title: "Missing semicolon ';'",
      message: "expected ';' at end of statement",
    });

    const frame = buildDiagnosticCodeFrame(diag, code);
    expect(frame).not.toBeNull();
    expect(frame!.source).toBe('source');
    expect(frame!.lines).toHaveLength(2);
    expect(frame!.lines[0].lineNumber).toBe(1);
    expect(frame!.lines[0].isErrorLine).toBe(false);
    const errLine = frame!.lines[1];
    expect(errLine.lineNumber).toBe(2);
    expect(errLine.isErrorLine).toBe(true);
    expect(errLine.text).toBe('    int x = 5');
    expect(errLine.pointerPrefix).toBe(' '.repeat(errLine.text.length));
    expect(errLine.pointerMarker).toBe('^');
    expect(errLine.pointerNote).toBe("missing ';'");
  });

  it('respects explicit compiler column for expected semicolon before token', () => {
    const code = [
      'int main() {',
      '    int x = 5',
      '    return x;',
      '}',
    ].join('\n');

    const diag = makeDiag({
      line: 3,
      column: 5,
      title: "Missing semicolon ';'",
      message: "expected ';' before 'return'",
    });

    const frame = buildDiagnosticCodeFrame(diag, code, { compact: true });
    expect(frame).not.toBeNull();
    expect(frame!.lines).toHaveLength(1);
    const errLine = frame!.lines[0];
    expect(errLine.text).toBe('return x;');
    expect(errLine.pointerPrefix).toBe('');
    expect(errLine.pointerMarker).toBe('^~~~~~');
    expect(errLine.text.slice(errLine.highlightStart!, errLine.highlightEnd!)).toBe('return');
  });

  it('locates quoted identifier token when column is missing', () => {
    const code = '    print(total_value + 1)';
    const diag = makeDiag({
      line: 1,
      column: null,
      kind: 'name',
      title: "NameError: name 'total_value' is not defined",
      message: "name 'total_value' is not defined",
    });

    const frame = buildDiagnosticCodeFrame(diag, code, { compact: true });
    expect(frame).not.toBeNull();
    const errLine = frame!.lines[0];
    expect(errLine.text).toBe('print(total_value + 1)');
    expect(errLine.pointerPrefix).toBe(' '.repeat(6));
    expect(errLine.pointerMarker).toBe(`^${'~'.repeat('total_value'.length - 1)}`);
    expect(errLine.text.slice(errLine.highlightStart!, errLine.highlightEnd!)).toBe('total_value');
  });

  it('keeps pointer aligned when source line uses tabs and locates division by zero', () => {
    const code = '\tans = a / b';
    const diag = makeDiag({
      line: 1,
      column: null,
      kind: 'math',
      title: 'ZeroDivisionError',
      message: 'division by zero',
    });

    const frame = buildDiagnosticCodeFrame(diag, code, { compact: true });
    expect(frame).not.toBeNull();
    const errLine = frame!.lines[0];
    expect(errLine.text).toBe('ans = a / b');
    expect(errLine.pointerPrefix).toBe(' '.repeat(8));
    expect(errLine.pointerMarker).toBe('^~~');
    expect(errLine.text.slice(errLine.highlightStart!, errLine.highlightEnd!)).toBe('/ b');
  });
});
