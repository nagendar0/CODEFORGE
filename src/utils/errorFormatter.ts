import type { ExecutionStatus } from '../types/ide';

export type DiagnosticSeverity = 'error' | 'warning' | 'note' | 'info';

export type DiagnosticKind =
  | 'syntax'
  | 'type'
  | 'name'
  | 'linker'
  | 'memory'
  | 'math'
  | 'runtime'
  | 'timeout'
  | 'warning'
  | 'note'
  | 'info';

export interface DiagnosticCallFrame {
  label: string;
  location: string | null;
  line: number;
  column: number | null;
}

export interface ParsedDiagnostic {
  id: string;
  severity: DiagnosticSeverity;
  kind: DiagnosticKind;
  category: string;
  title: string;
  message: string;
  location: string | null;
  line: number | null;
  column: number | null;
  code: string | null;
  snippet: string | null;
  hint: string | null;
  frames?: DiagnosticCallFrame[];
  raw: string;
}

export interface DiagnosticsSummary {
  errorCount: number;
  warningCount: number;
  noteCount: number;
  runtimeExceptionCount: number;
  compileErrorCount: number;
  headline: string;
}

export interface ParseExecutionErrorsInput {
  languageId: string;
  status?: ExecutionStatus;
  compileOutput?: string | null;
  stderr?: string | null;
  errorMessage?: string | null;
}

const GCC_LINE_RE =
  /^(?<file>(?:[A-Za-z]:)?[^:\r\n]+?):(?<line>\d+)(?::(?<col>\d+))?:\s*(?<sev>fatal error|error|warning|note):\s*(?<msg>.+)$/i;
const GCC_WARNING_FLAG_RE = /\[(?<flag>-W[A-Za-z0-9_+=-]+)\]\s*$/;
const GCC_SNIPPET_LINE_RE = /^\s*\d*\s*\|/;
const CARET_LINE_RE = /^[\s|]*\^+[\s~^]*$/;
const LINKER_ERROR_RE =
  /^(?:.*:\s*)?(?:ld|collect2|clang|g\+\+|gcc)(?:[^:\r\n]*):\s*(?<msg>.+)$/i;
const RUST_HEADER_RE =
  /^(?<sev>error|warning|note|help)(?:\[(?<code>[A-Za-z0-9_]+)\])?:\s*(?<msg>.+)$/i;
const RUST_ARROW_RE = /^\s*-->\s*(?<file>[^:\r\n]+?):(?<line>\d+):(?<col>\d+)\s*$/;
const RUST_PANIC_RE =
  /thread\s+'[^']+'\s+panicked\s+at\s+(?:(?:'(?<msg1>[^']*)',\s*)?(?<file>[^:\r\n]+?):(?<line>\d+):(?<col>\d+):?(?:\s*\n(?<msg2>[^\n]+))?)/i;
const CSHARP_LINE_RE =
  /^(?<file>[^(\r\n]+)\((?<line>\d+),(?<col>\d+)\):\s*(?<sev>error|warning)\s*(?<code>CS\d+)?:\s*(?<msg>.+)$/i;
const CSHARP_STACK_RE =
  /\bin\s+(?<file>[^:\r\n]+?):line\s+(?<line>\d+)/i;
const GO_LINE_RE =
  /^(?<file>[^:\r\n]+\.go):(?<line>\d+)(?::(?<col>\d+))?:\s*(?<msg>.+)$/i;
const GO_PANIC_RE = /^panic:\s*(?<msg>.+)$/i;
const GO_STACK_LOC_RE = /^\s*(?<file>[^:\r\n]+\.go):(?<line>\d+)(?:\s|$)/;
const JAVA_LINE_RE =
  /^(?<file>[^:\r\n]+\.java):(?<line>\d+):\s*(?<sev>error|warning):\s*(?<msg>.+)$/i;
const JAVA_EXCEPTION_RE =
  /^Exception in thread\s+"[^"]+"\s+(?<type>[A-Za-z0-9_.$]+)(?::\s*(?<msg>.*))?$/;
const JAVA_STACK_RE =
  /^\s*at\s+(?<fn>[A-Za-z0-9_.$<>]+)\((?<file>[^:)\r\n]+):(?<line>\d+)\)/;
const PYTHON_FILE_RE =
  /^\s*File\s+"(?<file>[^"]+)",\s+line\s+(?<line>\d+)(?:,\s+in\s+(?<fn>.+))?$/;
const PYTHON_EXC_RE =
  /^(?<type>(?:[A-Za-z_][A-Za-z0-9_]*\.)*(?:SyntaxError|IndentationError|TabError|NameError|UnboundLocalError|TypeError|ValueError|IndexError|KeyError|AttributeError|ZeroDivisionError|OverflowError|ArithmeticError|RecursionError|MemoryError|EOFError|FileNotFoundError|ModuleNotFoundError|ImportError|RuntimeError|AssertionError|NotImplementedError|LookupError|UnicodeDecodeError|UnicodeEncodeError|OSError|PermissionError|StopIteration|TimeoutError|Exception)):\s*(?<msg>.*)$/;
const JS_EXC_RE =
  /^(?<type>SyntaxError|ReferenceError|TypeError|RangeError|URIError|EvalError|Error):\s*(?<msg>.+)$/;
const JS_STACK_RE =
  /^\s*at\s+(?:(?<fn>[^\s(]+)\s+\()?(?<file>[^:\r\n()]+):(?<line>\d+):(?<col>\d+)\)?$/;
const GENERIC_LINE_RE =
  /(?:^|[\s(,])(?:on\s+)?line\s+(?<line>\d+)(?:\s*(?:,|:|\s+col(?:umn)?)\s*(?<col>\d+))?/i;

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').replace(/\r\n/g, '\n').trim();
}

function toPositiveInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function simplifyFilePath(file: string | null | undefined): string | null {
  if (!file) return null;
  const trimmed = file.trim();
  if (!trimmed) return null;
  if (trimmed === '<stdin>' || trimmed === '<string>') return trimmed;
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}

function extractGccWarningFlag(message: string): { cleanMsg: string; flag: string | null } {
  const match = message.match(GCC_WARNING_FLAG_RE);
  if (!match?.groups?.flag) {
    return { cleanMsg: message.trim(), flag: null };
  }
  return {
    cleanMsg: message.replace(GCC_WARNING_FLAG_RE, '').trim(),
    flag: match.groups.flag,
  };
}

function buildHint(
  languageId: string,
  message: string,
  code: string | null,
  kind: DiagnosticKind,
): string | null {
  const lower = message.toLowerCase();
  const isCppLike = languageId === 'cpp' || languageId === 'c';
  const isPython = languageId === 'python';

  if (kind === 'timeout' || lower.includes('time limit exceeded') || lower.includes('timed out')) {
    return isCppLike
      ? 'Check for an infinite loop, missing loop exit, or slow O(n^2) logic. Use faster I/O or a tighter algorithm.'
      : 'Check for an infinite loop or reduce time complexity for large inputs.';
  }

  if (isCppLike || kind === 'syntax' || kind === 'warning') {
    if (/expected\s+['"]?;['"]?|missing\s+semicolon/.test(lower)) {
      return "Add a semicolon ';' at the end of this statement or the line just above it.";
    }
    if (/expected\s+['"]?\}/.test(lower)) {
      return "Check for a missing closing brace '}' earlier in the block or function.";
    }
    if (/expected\s+['"]?\)/.test(lower)) {
      return "Check for a missing closing parenthesis ')' or mismatched brackets on this line.";
    }
    if (/was not declared in this scope|undeclared identifier|is not defined|cannot find/.test(lower)) {
      const idMatch = message.match(/['"`]([A-Za-z_][A-Za-z0-9_:]*)['"`]/);
      const name = idMatch?.[1];
      if (
        name &&
        [
          'cout',
          'cin',
          'cerr',
          'endl',
          'string',
          'vector',
          'map',
          'set',
          'pair',
          'sort',
          'max',
          'min',
          'queue',
          'stack',
        ].includes(name)
      ) {
        return 'Include the matching header (e.g. #include <iostream> or <bits/stdc++.h>) and add std:: or using namespace std;.';
      }
      if (name) {
        return `Declare '${name}' before using it, check its spelling, or add the missing #include header.`;
      }
      return 'Check variable/function spelling, declaration order, and required #include headers.';
    }
    if (/undefined reference to/.test(lower)) {
      return 'A function was declared or called without a definition, or a required library is not linked.';
    }
    if (/no matching function for call|too few arguments|too many arguments/.test(lower)) {
      return 'Verify the number and types of arguments passed to this function call.';
    }
    if (/cannot convert|type mismatch|incompatible types|invalid conversion/.test(lower)) {
      return 'Check variable and return types — add an explicit cast or match the expected type.';
    }
    if (/redefinition of|redeclaration of/.test(lower)) {
      return 'Rename or remove the duplicate variable/function declaration in this scope.';
    }
    if (/division by zero|modulo by zero|floating point exception|sigfpe|divide by zero/.test(lower)) {
      return 'Guard against dividing or taking modulo (%) by 0 before computing the result.';
    }
    if (
      /out of range|out of bounds|index out of bounds|segfault|segmentation fault|sigsegv|null pointer|dereferencing null|nullpointerexception/.test(
        lower,
      )
    ) {
      return 'Verify array/vector indices stay within [0, size - 1] and pointers/references are non-null before use.';
    }
    if (/stack overflow|maximum call stack|stackoverflowerror/.test(lower)) {
      return 'Check recursion base cases or move very large arrays to heap (std::vector) / global scope.';
    }
    if (/expected primary-expression|unexpected token|parsing failure/.test(lower)) {
      return 'Check nearby punctuation, operators, brackets, and make sure the statement is complete.';
    }
    if (/overflow of|integer overflow|signed overflow|-woverflow/.test(lower) || code === '-Woverflow') {
      return 'Use long long (64-bit integer) if intermediate values can exceed 2.1e9.';
    }
    if (/unused variable|unused parameter|unused value/.test(lower) || code?.startsWith('-Wunused')) {
      return 'Remove the unused symbol or verify you did not intend to reference it below.';
    }
    if (/sign-compare|signedness/.test(lower) || code === '-Wsign-compare') {
      return 'Cast container .size() to int or use size_t for the loop index to avoid signed/unsigned mismatch.';
    }
    if (/uninitialized/.test(lower) || code?.includes('uninitialized')) {
      return 'Initialize the variable when declaring it (e.g. int sum = 0;) before reading it.';
    }
    if (/control reaches end of non-void function|return-type/.test(lower) || code === '-Wreturn-type') {
      return 'Add a return statement covering every branch of this non-void function.';
    }
    if (/deprecated/.test(lower) || code?.includes('deprecated')) {
      return 'Replace the deprecated API or compiler flag with its modern equivalent.';
    }
    if (/shadow/.test(lower) || code === '-Wshadow') {
      return 'Rename the inner variable so it does not hide an outer variable with the same name.';
    }
    if (/narrowing|conversion/.test(lower) || code === '-Wconversion') {
      return 'Use a wider numeric type or an explicit cast if precision loss is intentional.';
    }
    if (/format/.test(lower) || code?.startsWith('-Wformat')) {
      return 'Match each printf/scanf format specifier (e.g. %lld for long long) with its argument type.';
    }
  }

  if (isPython || code === 'IndentationError' || code === 'TabError') {
    if (code === 'IndentationError' || code === 'TabError') {
      return 'Use consistent indentation (4 spaces per block) and avoid mixing tabs and spaces.';
    }
    if (code === 'SyntaxError' || /invalid syntax|bad input/.test(lower)) {
      if (/was never closed|unterminated/.test(lower)) {
        return 'Close the matching parenthesis, bracket, brace, or quote on this line or above.';
      }
      if (/expected ['"]?:['"]?/.test(lower)) {
        return "Add a colon ':' at the end of if/elif/else/for/while/def/class headers.";
      }
      return 'Check for missing colons, unmatched brackets/quotes, or invalid operators near this line.';
    }
    if (code === 'NameError' || code === 'UnboundLocalError') {
      const m = message.match(/name ['"]([^'"]+)['"]/i);
      if (m?.[1]) {
        return `Check the spelling of '${m[1]}', define it before use, or import it first.`;
      }
      return 'Define the variable or import the name before referencing it.';
    }
    if (code === 'ZeroDivisionError') {
      return 'Check that the divisor is not 0 before using /, //, or %.';
    }
    if (code === 'IndexError') {
      return 'Ensure list/string indices stay between 0 and len(seq) - 1 (or check if the sequence is empty).';
    }
    if (code === 'KeyError') {
      return 'Verify the key exists first using `key in dict` or use `dict.get(key, default)`.';
    }
    if (code === 'TypeError') {
      return 'Check operand/argument types (for example, convert numbers with str() or int() before combining).';
    }
    if (code === 'ValueError') {
      return 'Make sure the input string/value matches the expected format (e.g. int() needs digits only).';
    }
    if (code === 'EOFError') {
      return 'The program called input() after stdin ended — provide enough input lines or check with try/except EOFError.';
    }
    if (code === 'RecursionError') {
      return 'Verify your recursion base case is reachable, or convert the logic to an iterative loop.';
    }
    if (code === 'AttributeError') {
      return 'Double-check the object type (it might be None) and the method/attribute name.';
    }
    if (code === 'ModuleNotFoundError' || code === 'ImportError') {
      return 'Check the module name spelling; in the built-in browser runtime only core Python stdlib modules are available.';
    }
  }

  if (lower.includes('nullpointerexception')) {
    return 'Check that the object reference is initialized and non-null before calling methods on it.';
  }
  if (lower.includes('arrayindexoutofboundsexception') || lower.includes('index out of range')) {
    return 'Keep array/slice indices within [0, length - 1] before indexing.';
  }
  if (lower.includes('arithmeticexception') && lower.includes('/ by zero')) {
    return 'Guard against dividing by zero before computing the quotient.';
  }
  if (lower.includes('no such file or directory') && lower.includes('include')) {
    return 'Check the header name spelling or switch to a supported standard header.';
  }
  if (lower.includes('requires the local codeforge server')) {
    return 'Switch to C, C++, or Python for instant offline execution, or connect the local CodeForge server.';
  }

  return null;
}

function classifyWarning(
  message: string,
  flag: string | null,
): { category: string; title: string } {
  const lower = message.toLowerCase();
  const f = (flag ?? '').toLowerCase();

  if (f.startsWith('-wunused') || /unused variable|unused parameter|unused value|unused function/.test(lower)) {
    return { category: 'Unused Warning', title: 'Unused symbol' };
  }
  if (f === '-wsign-compare' || /sign-compare|comparison of integer expressions of different signedness/.test(lower)) {
    return { category: 'Sign Warning', title: 'Signed/unsigned comparison' };
  }
  if (f.includes('uninitialized') || /may be used uninitialized|is used uninitialized/.test(lower)) {
    return { category: 'Safety Warning', title: 'Possibly uninitialized variable' };
  }
  if (f === '-woverflow' || /overflow in conversion|integer overflow/.test(lower)) {
    return { category: 'Overflow Warning', title: 'Possible numeric overflow' };
  }
  if (f === '-wreturn-type' || /control reaches end of non-void|no return statement/.test(lower)) {
    return { category: 'Return Warning', title: 'Missing return value' };
  }
  if (f.includes('deprecated') || /is deprecated/.test(lower)) {
    return { category: 'Deprecation Warning', title: 'Deprecated usage' };
  }
  if (f === '-wshadow' || /shadows a/.test(lower)) {
    return { category: 'Shadow Warning', title: 'Variable shadowing' };
  }
  if (f.startsWith('-wformat') || /format ‘|format '|expects argument of type/.test(lower)) {
    return { category: 'Format Warning', title: 'Format specifier mismatch' };
  }
  if (f === '-wconversion' || /conversion from|narrowing/.test(lower)) {
    return { category: 'Type Warning', title: 'Implicit narrowing conversion' };
  }
  return { category: 'Compiler Warning', title: 'Compiler warning' };
}

function classifyCppError(
  message: string,
): { kind: DiagnosticKind; category: string; title: string } {
  const lower = message.toLowerCase();

  if (/time limit exceeded|timed out/.test(lower)) {
    return { kind: 'timeout', category: 'Timeout', title: 'Time limit exceeded' };
  }
  if (/expected\s+['"]?;['"]?|missing\s+semicolon/.test(lower)) {
    return { kind: 'syntax', category: 'Syntax Error', title: "Missing semicolon ';'" };
  }
  if (/expected\s+['"]?\}/.test(lower)) {
    return { kind: 'syntax', category: 'Syntax Error', title: "Missing closing brace '}'" };
  }
  if (/expected\s+['"]?\)/.test(lower)) {
    return { kind: 'syntax', category: 'Syntax Error', title: "Missing closing parenthesis ')'" };
  }
  if (/was not declared in this scope|undeclared identifier|is not defined|cannot find/.test(lower)) {
    const idMatch = message.match(/['"`]([A-Za-z_][A-Za-z0-9_:]*)['"`]/);
    return {
      kind: 'name',
      category: 'Name Error',
      title: idMatch ? `Undeclared identifier '${idMatch[1]}'` : 'Undeclared identifier',
    };
  }
  if (/undefined reference to|multiple definition/.test(lower)) {
    return { kind: 'linker', category: 'Linker Error', title: 'Undefined symbol reference' };
  }
  if (/no matching function|too few arguments|too many arguments/.test(lower)) {
    return { kind: 'type', category: 'Type Error', title: 'Invalid function call' };
  }
  if (/cannot convert|type mismatch|incompatible types|invalid conversion/.test(lower)) {
    return { kind: 'type', category: 'Type Error', title: 'Type mismatch' };
  }
  if (/redefinition of|redeclaration of/.test(lower)) {
    return { kind: 'name', category: 'Declaration Error', title: 'Duplicate definition' };
  }
  if (/division by zero|modulo by zero|floating point exception|sigfpe|divide by zero/.test(lower)) {
    return { kind: 'math', category: 'Math Exception', title: 'Division or modulo by zero' };
  }
  if (/out of range|out of bounds|index out/.test(lower)) {
    return { kind: 'memory', category: 'Bounds Exception', title: 'Index out of range' };
  }
  if (/segfault|segmentation fault|sigsegv|null pointer|invalid memory/.test(lower)) {
    return { kind: 'memory', category: 'Memory Exception', title: 'Invalid memory access' };
  }
  if (/stack overflow|maximum call stack/.test(lower)) {
    return { kind: 'memory', category: 'Stack Overflow', title: 'Stack overflow' };
  }
  if (/parsing failure|syntax|expected/.test(lower)) {
    return { kind: 'syntax', category: 'Syntax Error', title: 'Syntax error' };
  }
  return {
    kind: 'runtime',
    category: 'Runtime Exception',
    title: message.length <= 72 ? message : 'Execution error',
  };
}

function classifyPythonException(excType: string): {
  kind: DiagnosticKind;
  category: string;
  severity: DiagnosticSeverity;
} {
  switch (excType) {
    case 'SyntaxError':
      return { kind: 'syntax', category: 'Syntax Error', severity: 'error' };
    case 'IndentationError':
    case 'TabError':
      return { kind: 'syntax', category: 'Indentation Error', severity: 'error' };
    case 'NameError':
    case 'UnboundLocalError':
      return { kind: 'name', category: 'Name Error', severity: 'error' };
    case 'AttributeError':
      return { kind: 'name', category: 'Attribute Error', severity: 'error' };
    case 'ModuleNotFoundError':
    case 'ImportError':
      return { kind: 'name', category: 'Import Error', severity: 'error' };
    case 'TypeError':
      return { kind: 'type', category: 'Type Error', severity: 'error' };
    case 'ValueError':
      return { kind: 'type', category: 'Value Error', severity: 'error' };
    case 'IndexError':
    case 'KeyError':
    case 'LookupError':
      return { kind: 'memory', category: 'Bounds Exception', severity: 'error' };
    case 'RecursionError':
    case 'MemoryError':
      return { kind: 'memory', category: 'Memory Exception', severity: 'error' };
    case 'ZeroDivisionError':
    case 'OverflowError':
    case 'ArithmeticError':
      return { kind: 'math', category: 'Math Exception', severity: 'error' };
    case 'EOFError':
      return { kind: 'runtime', category: 'Input Exception', severity: 'error' };
    case 'AssertionError':
      return { kind: 'runtime', category: 'Assertion Failed', severity: 'error' };
    case 'TimeoutError':
      return { kind: 'timeout', category: 'Timeout', severity: 'error' };
    default:
      return { kind: 'runtime', category: 'Runtime Exception', severity: 'error' };
  }
}

function classifyGenericExceptionKind(typeOrMsg: string): DiagnosticKind {
  const lower = typeOrMsg.toLowerCase();
  if (/timeout|time limit|deadline/.test(lower)) return 'timeout';
  if (/syntax|parse|indentation|taberror|unexpected token/.test(lower)) return 'syntax';
  if (/nullpointer|segfault|outofbounds|out of range|index out|rangeerror|stackoverflow|memory/.test(lower)) {
    return 'memory';
  }
  if (/arithmetic|zerodivision|divide by zero|division by zero|overflow|nan/.test(lower)) {
    return 'math';
  }
  if (/typeerror|valueerror|classcast|numberformat|mismatched types|cannot convert/.test(lower)) {
    return 'type';
  }
  if (/nameerror|referenceerror|nosuchmethod|attributeerror|import|module|undefined:/.test(lower)) {
    return 'name';
  }
  if (/linker|undefined reference|multiple definition/.test(lower)) return 'linker';
  return 'runtime';
}

function makeDiagnostic(
  index: number,
  fields: Omit<ParsedDiagnostic, 'id'>,
): ParsedDiagnostic {
  return {
    id: `diag-${index}-${fields.severity}-${fields.kind}-${fields.line ?? 'x'}-${fields.column ?? 'x'}`,
    ...fields,
  };
}

function parseGccOutput(
  text: string,
  languageId: string,
  startIndex: number,
): ParsedDiagnostic[] | null {
  const lines = text.split('\n');
  const results: ParsedDiagnostic[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const match = line.match(GCC_LINE_RE);
    if (match?.groups) {
      const rawSev = match.groups.sev.toLowerCase();
      const severity: DiagnosticSeverity =
        rawSev === 'warning' ? 'warning' : rawSev === 'note' ? 'note' : 'error';
      const rawMsg = match.groups.msg.trim();
      const { cleanMsg, flag } =
        severity === 'warning' ? extractGccWarningFlag(rawMsg) : { cleanMsg: rawMsg, flag: null };
      const lineNum = toPositiveInt(match.groups.line);
      const colNum = toPositiveInt(match.groups.col);
      const location = simplifyFilePath(match.groups.file);
      const rawParts = [line];
      const snippetParts: string[] = [];

      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j];
        if (GCC_LINE_RE.test(next)) break;
        if (
          GCC_SNIPPET_LINE_RE.test(next) ||
          CARET_LINE_RE.test(next) ||
          (snippetParts.length > 0 && /^\s*\|/.test(next))
        ) {
          snippetParts.push(next);
          rawParts.push(next);
          j += 1;
          continue;
        }
        if (next.trim() === '') {
          j += 1;
          break;
        }
        break;
      }

      let kind: DiagnosticKind;
      let category: string;
      let title: string;

      if (severity === 'note') {
        kind = 'note';
        category = 'Note';
        title = 'Compiler note';
      } else if (severity === 'warning') {
        kind = 'warning';
        const classified = classifyWarning(cleanMsg, flag);
        category = classified.category;
        title = classified.title;
      } else {
        const classified = classifyCppError(cleanMsg);
        kind = classified.kind;
        category = classified.category;
        title = classified.title;
      }

      const hint = severity === 'note' ? null : buildHint(languageId, cleanMsg, flag, kind);

      results.push(
        makeDiagnostic(startIndex + results.length, {
          severity,
          kind,
          category,
          title,
          message: cleanMsg,
          location,
          line: lineNum,
          column: colNum,
          code: flag,
          snippet: snippetParts.length > 0 ? snippetParts.join('\n') : null,
          hint,
          raw: rawParts.join('\n'),
        }),
      );
      i = j;
      continue;
    }

    const linker = line.match(LINKER_ERROR_RE);
    if (
      linker?.groups &&
      /undefined reference|multiple definition|cannot find -l|returned \d+ exit/i.test(line)
    ) {
      const msg = linker.groups.msg.trim();
      if (!/returned \d+ exit status/i.test(msg)) {
        results.push(
          makeDiagnostic(startIndex + results.length, {
            severity: 'error',
            kind: 'linker',
            category: 'Linker Error',
            title: /undefined reference/i.test(msg)
              ? 'Undefined symbol reference'
              : /multiple definition/i.test(msg)
                ? 'Multiple definitions found'
                : 'Linker error',
            message: msg,
            location: null,
            line: null,
            column: null,
            code: null,
            snippet: null,
            hint: buildHint(languageId, msg, null, 'linker'),
            raw: line,
          }),
        );
      }
      i += 1;
      continue;
    }

    i += 1;
  }

  return results.length > 0 ? results : null;
}

function parsePythonOutput(
  text: string,
  languageId: string,
  startIndex: number,
): ParsedDiagnostic[] | null {
  const lines = text.split('\n').map((l) => l.trimEnd());
  const hasTraceback = /Traceback \(most recent call last\):/i.test(text);
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return null;

  const frames: DiagnosticCallFrame[] = [];
  let chosenFile: string | null = null;
  let chosenLine: number | null = null;
  let chosenCol: number | null = null;
  let chosenSnippet: string | null = null;
  let fallbackFile: string | null = null;
  let fallbackLine: number | null = null;
  let fallbackSnippet: string | null = null;
  let excLine: string | null = null;
  let excType: string | null = null;
  let excMsg = '';

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const fileMatch = lines[i].match(PYTHON_FILE_RE);
    if (fileMatch?.groups) {
      const file = simplifyFilePath(fileMatch.groups.file);
      const lineNum = toPositiveInt(fileMatch.groups.line);
      const fnName = fileMatch.groups.fn?.trim() || '<module>';
      let snippet: string | null = null;
      let colFromCaret: number | null = null;

      const next = lines[i + 1];
      if (
        next &&
        /^\s{2,}\S/.test(next) &&
        !PYTHON_FILE_RE.test(next) &&
        !PYTHON_EXC_RE.test(next.trim())
      ) {
        const maybeCaret = lines[i + 2];
        if (maybeCaret && CARET_LINE_RE.test(maybeCaret)) {
          snippet = `${next}\n${maybeCaret}`;
          const codeLead = next.match(/^\s*/)?.[0].length ?? 0;
          const caretIdx = maybeCaret.indexOf('^');
          if (caretIdx >= codeLead) {
            colFromCaret = caretIdx - codeLead + 1;
          }
        } else {
          snippet = next.trim();
        }
      }

      if (lineNum !== null) {
        frames.push({ label: fnName, location: file, line: lineNum, column: colFromCaret });
        fallbackFile = file;
        fallbackLine = lineNum;
        fallbackSnippet = snippet;
        // Prefer user code frames (<stdin> or local .py outside lib/site-packages)
        const rawPath = fileMatch.groups.file.toLowerCase();
        if (
          rawPath === '<stdin>' ||
          (!rawPath.includes('site-packages') && !rawPath.includes('/lib/python'))
        ) {
          chosenFile = file;
          chosenLine = lineNum;
          chosenCol = colFromCaret;
          chosenSnippet = snippet;
        }
      }
      continue;
    }

    const excMatch = trimmed.match(PYTHON_EXC_RE);
    if (excMatch?.groups) {
      excLine = trimmed;
      excType = excMatch.groups.type.split('.').pop() ?? excMatch.groups.type;
      excMsg = excMatch.groups.msg.trim();
    }
  }

  if (!hasTraceback && !excType) return null;

  let finalFile = chosenFile ?? fallbackFile;
  let finalLine = chosenLine ?? fallbackLine;
  let finalCol = chosenCol;
  const finalSnippet = chosenSnippet ?? fallbackSnippet;

  if (finalLine === null) {
    const inlineLine = (excMsg || text).match(GENERIC_LINE_RE);
    if (inlineLine?.groups) {
      finalLine = toPositiveInt(inlineLine.groups.line);
      finalCol = toPositiveInt(inlineLine.groups.col);
    }
  }

  const finalType = excType ?? 'RuntimeError';
  const { kind, category, severity } = classifyPythonException(finalType);
  const cleanedMsg = excMsg || excLine || nonEmpty[nonEmpty.length - 1];
  const title = `${finalType}${cleanedMsg && cleanedMsg.length <= 60 ? `: ${cleanedMsg}` : ''}`;

  return [
    makeDiagnostic(startIndex, {
      severity,
      kind,
      category,
      title,
      message: cleanedMsg,
      location: finalFile ?? '<stdin>',
      line: finalLine,
      column: finalCol,
      code: finalType,
      snippet: finalSnippet,
      hint: buildHint(languageId, cleanedMsg, finalType, kind),
      frames: frames.length > 1 ? frames.slice().reverse() : undefined,
      raw: text,
    }),
  ];
}

function parseRustOutput(
  text: string,
  languageId: string,
  startIndex: number,
): ParsedDiagnostic[] | null {
  const panicMatch = text.match(RUST_PANIC_RE);
  if (panicMatch?.groups) {
    const msg = (panicMatch.groups.msg1 || panicMatch.groups.msg2 || 'Rust thread panicked').trim();
    const kind = classifyGenericExceptionKind(msg);
    return [
      makeDiagnostic(startIndex, {
        severity: 'error',
        kind,
        category: kind === 'memory' ? 'Bounds Exception' : 'Runtime Panic',
        title: msg.length <= 68 ? msg : 'Rust runtime panic',
        message: msg,
        location: simplifyFilePath(panicMatch.groups.file),
        line: toPositiveInt(panicMatch.groups.line),
        column: toPositiveInt(panicMatch.groups.col),
        code: 'panic',
        snippet: null,
        hint: buildHint(languageId, msg, 'panic', kind),
        raw: text,
      }),
    ];
  }

  const lines = text.split('\n');
  const results: ParsedDiagnostic[] = [];
  let i = 0;

  while (i < lines.length) {
    const header = lines[i].match(RUST_HEADER_RE);
    if (header?.groups) {
      const sevRaw = header.groups.sev.toLowerCase();
      const severity: DiagnosticSeverity =
        sevRaw === 'warning'
          ? 'warning'
          : sevRaw === 'note' || sevRaw === 'help'
            ? 'note'
            : 'error';
      const code = header.groups.code ?? null;
      const msg = header.groups.msg.trim();

      if (/^aborting due to/i.test(msg)) {
        i += 1;
        continue;
      }

      let location: string | null = null;
      let lineNum: number | null = null;
      let colNum: number | null = null;
      const rawParts = [lines[i]];
      const snippetParts: string[] = [];

      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j];
        if (RUST_HEADER_RE.test(next) && !/^\s/.test(next)) break;
        const arrow = next.match(RUST_ARROW_RE);
        if (arrow?.groups && lineNum === null) {
          location = simplifyFilePath(arrow.groups.file);
          lineNum = toPositiveInt(arrow.groups.line);
          colNum = toPositiveInt(arrow.groups.col);
        } else if (GCC_SNIPPET_LINE_RE.test(next) || CARET_LINE_RE.test(next)) {
          snippetParts.push(next);
        }
        rawParts.push(next);
        j += 1;
        if (next.trim() === '') break;
      }

      const kind: DiagnosticKind =
        severity === 'warning'
          ? 'warning'
          : severity === 'note'
            ? 'note'
            : classifyGenericExceptionKind(msg);
      const warnInfo = severity === 'warning' ? classifyWarning(msg, code) : null;

      results.push(
        makeDiagnostic(startIndex + results.length, {
          severity,
          kind,
          category: warnInfo
            ? warnInfo.category
            : severity === 'note'
              ? 'Note'
              : kind === 'type'
                ? 'Type Error'
                : kind === 'name'
                  ? 'Name Error'
                  : 'Compile Error',
          title: code
            ? `${code}: ${msg.length <= 54 ? msg : msg.slice(0, 51) + '...'}`
            : msg.length <= 68
              ? msg
              : 'Rust compiler message',
          message: msg,
          location,
          line: lineNum,
          column: colNum,
          code,
          snippet: snippetParts.length > 0 ? snippetParts.join('\n') : null,
          hint: severity === 'note' ? null : buildHint(languageId, msg, code, kind),
          raw: rawParts.join('\n'),
        }),
      );
      i = j;
      continue;
    }
    i += 1;
  }

  return results.length > 0 ? results : null;
}

function parseRuntimeStackTraces(
  text: string,
  languageId: string,
  startIndex: number,
): ParsedDiagnostic[] | null {
  const lines = text.split('\n');

  // Java runtime exception stack trace
  const javaHeader = lines[0]?.trim().match(JAVA_EXCEPTION_RE);
  if (javaHeader?.groups) {
    const fullType = javaHeader.groups.type;
    const shortType = fullType.split('.').pop() ?? fullType;
    const msg = (javaHeader.groups.msg ?? '').trim() || shortType;
    const frames: DiagnosticCallFrame[] = [];
    for (let i = 1; i < lines.length; i++) {
      const st = lines[i].match(JAVA_STACK_RE);
      if (st?.groups) {
        const lineNum = toPositiveInt(st.groups.line);
        if (lineNum !== null) {
          frames.push({
            label: st.groups.fn,
            location: simplifyFilePath(st.groups.file),
            line: lineNum,
            column: null,
          });
        }
      }
    }
    const kind = classifyGenericExceptionKind(`${shortType} ${msg}`);
    const top = frames[0];
    return [
      makeDiagnostic(startIndex, {
        severity: 'error',
        kind,
        category: kind === 'memory' ? 'Memory Exception' : kind === 'math' ? 'Math Exception' : 'Runtime Exception',
        title: `${shortType}${msg !== shortType && msg.length <= 50 ? `: ${msg}` : ''}`,
        message: msg,
        location: top?.location ?? null,
        line: top?.line ?? null,
        column: null,
        code: shortType,
        snippet: null,
        hint: buildHint(languageId, `${shortType} ${msg}`, shortType, kind),
        frames: frames.length > 1 ? frames : undefined,
        raw: text,
      }),
    ];
  }

  // Go panic stack trace
  const goPanic = lines[0]?.trim().match(GO_PANIC_RE);
  if (goPanic?.groups) {
    const msg = goPanic.groups.msg.trim();
    const frames: DiagnosticCallFrame[] = [];
    for (let i = 1; i < lines.length; i++) {
      const loc = lines[i].match(GO_STACK_LOC_RE);
      if (loc?.groups) {
        const lineNum = toPositiveInt(loc.groups.line);
        if (lineNum !== null) {
          frames.push({
            label: simplifyFilePath(loc.groups.file) ?? 'frame',
            location: simplifyFilePath(loc.groups.file),
            line: lineNum,
            column: null,
          });
        }
      }
    }
    const kind = classifyGenericExceptionKind(msg);
    const top = frames[0];
    return [
      makeDiagnostic(startIndex, {
        severity: 'error',
        kind,
        category: kind === 'memory' ? 'Bounds Exception' : kind === 'math' ? 'Math Exception' : 'Runtime Panic',
        title: msg.length <= 68 ? msg : 'Go runtime panic',
        message: msg,
        location: top?.location ?? null,
        line: top?.line ?? null,
        column: null,
        code: 'panic',
        snippet: null,
        hint: buildHint(languageId, msg, 'panic', kind),
        frames: frames.length > 1 ? frames : undefined,
        raw: text,
      }),
    ];
  }

  // JS / Node / TS runtime exception with stack trace
  const jsHeader = lines[0]?.trim().match(JS_EXC_RE);
  if (jsHeader?.groups && lines.some((l) => JS_STACK_RE.test(l))) {
    const type = jsHeader.groups.type;
    const msg = jsHeader.groups.msg.trim();
    const frames: DiagnosticCallFrame[] = [];
    for (let i = 1; i < lines.length; i++) {
      const st = lines[i].match(JS_STACK_RE);
      if (st?.groups) {
        const lineNum = toPositiveInt(st.groups.line);
        if (lineNum !== null) {
          frames.push({
            label: st.groups.fn ?? '<anonymous>',
            location: simplifyFilePath(st.groups.file),
            line: lineNum,
            column: toPositiveInt(st.groups.col),
          });
        }
      }
    }
    const kind = classifyGenericExceptionKind(`${type} ${msg}`);
    const top = frames[0];
    return [
      makeDiagnostic(startIndex, {
        severity: 'error',
        kind,
        category: type,
        title: `${type}: ${msg.length <= 52 ? msg : msg.slice(0, 49) + '...'}`,
        message: msg,
        location: top?.location ?? null,
        line: top?.line ?? null,
        column: top?.column ?? null,
        code: type,
        snippet: null,
        hint: buildHint(languageId, msg, type, kind),
        frames: frames.length > 1 ? frames : undefined,
        raw: text,
      }),
    ];
  }

  return null;
}

function parseLineBasedCompilerOutput(
  text: string,
  languageId: string,
  startIndex: number,
): ParsedDiagnostic[] | null {
  const lines = text.split('\n');
  const results: ParsedDiagnostic[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const cs = trimmed.match(CSHARP_LINE_RE);
    if (cs?.groups) {
      const severity: DiagnosticSeverity = cs.groups.sev.toLowerCase() === 'warning' ? 'warning' : 'error';
      const msg = cs.groups.msg.trim();
      const code = cs.groups.code ?? null;
      const kind: DiagnosticKind =
        severity === 'warning' ? 'warning' : classifyGenericExceptionKind(msg);
      const warnInfo = severity === 'warning' ? classifyWarning(msg, code) : null;
      results.push(
        makeDiagnostic(startIndex + results.length, {
          severity,
          kind,
          category: warnInfo ? warnInfo.category : kind === 'type' ? 'Type Error' : 'Compile Error',
          title: code ? `${code}: ${msg.length <= 54 ? msg : 'C# compiler message'}` : 'C# compiler message',
          message: msg,
          location: simplifyFilePath(cs.groups.file),
          line: toPositiveInt(cs.groups.line),
          column: toPositiveInt(cs.groups.col),
          code,
          snippet: null,
          hint: buildHint(languageId, msg, code, kind),
          raw: line,
        }),
      );
      continue;
    }

    const go = trimmed.match(GO_LINE_RE);
    if (go?.groups) {
      const msg = go.groups.msg.trim();
      const isWarn = /\bwarning\b/i.test(msg);
      const severity: DiagnosticSeverity = isWarn ? 'warning' : 'error';
      const kind: DiagnosticKind = isWarn ? 'warning' : classifyGenericExceptionKind(msg);
      results.push(
        makeDiagnostic(startIndex + results.length, {
          severity,
          kind,
          category: isWarn ? 'Compiler Warning' : kind === 'name' ? 'Name Error' : kind === 'type' ? 'Type Error' : 'Compile Error',
          title: msg.length <= 68 ? msg : 'Go compiler error',
          message: msg,
          location: simplifyFilePath(go.groups.file),
          line: toPositiveInt(go.groups.line),
          column: toPositiveInt(go.groups.col),
          code: null,
          snippet: null,
          hint: buildHint(languageId, msg, null, kind),
          raw: line,
        }),
      );
      continue;
    }

    const java = trimmed.match(JAVA_LINE_RE);
    if (java?.groups) {
      const severity: DiagnosticSeverity = java.groups.sev.toLowerCase() === 'warning' ? 'warning' : 'error';
      const msg = java.groups.msg.trim();
      const kind: DiagnosticKind =
        severity === 'warning' ? 'warning' : classifyGenericExceptionKind(msg);
      const warnInfo = severity === 'warning' ? classifyWarning(msg, null) : null;
      results.push(
        makeDiagnostic(startIndex + results.length, {
          severity,
          kind,
          category: warnInfo ? warnInfo.category : kind === 'name' ? 'Name Error' : kind === 'type' ? 'Type Error' : 'Compile Error',
          title: msg.length <= 68 ? msg : 'Java compiler message',
          message: msg,
          location: simplifyFilePath(java.groups.file),
          line: toPositiveInt(java.groups.line),
          column: null,
          code: null,
          snippet: null,
          hint: buildHint(languageId, msg, null, kind),
          raw: line,
        }),
      );
      continue;
    }
  }

  return results.length > 0 ? results : null;
}

function parseJscppOrFallbackMessage(
  text: string,
  languageId: string,
  status: ExecutionStatus | undefined,
  startIndex: number,
  defaultSeverity: DiagnosticSeverity,
): ParsedDiagnostic {
  const cleanText = text.trim();
  const isCppLike = languageId === 'cpp' || languageId === 'c';

  let lineNum: number | null = null;
  let colNum: number | null = null;
  let location: string | null = null;
  let cleanedMessage = cleanText;

  const linePrefixMatch = cleanText.match(
    /^Line\s+(?<line>\d+)(?:,\s*col(?:umn)?\s+(?<col>\d+))?:\s*(?<rest>[\s\S]+)$/i,
  );
  if (linePrefixMatch?.groups) {
    lineNum = toPositiveInt(linePrefixMatch.groups.line);
    colNum = toPositiveInt(linePrefixMatch.groups.col);
    cleanedMessage = linePrefixMatch.groups.rest.trim();
  } else {
    const csStack = cleanText.match(CSHARP_STACK_RE);
    if (csStack?.groups) {
      location = simplifyFilePath(csStack.groups.file);
      lineNum = toPositiveInt(csStack.groups.line);
    } else {
      const generic = cleanText.match(GENERIC_LINE_RE);
      if (generic?.groups) {
        lineNum = toPositiveInt(generic.groups.line);
        colNum = toPositiveInt(generic.groups.col);
      }
    }
  }

  const isParsingFailure = /^parsing failure/i.test(cleanedMessage);
  if (isParsingFailure) {
    const withoutPrefix = cleanedMessage.replace(/^parsing failure:\s*/i, '').trim();
    const expectedMatch = withoutPrefix.match(/expected\s+(.+?)\s+but\s+(.+?)\s+found/i);
    if (expectedMatch) {
      const expectedPart =
        expectedMatch[1].length > 90
          ? expectedMatch[1].slice(0, 87) + '...'
          : expectedMatch[1];
      const foundPart = expectedMatch[2];
      cleanedMessage = `Expected ${expectedPart} but found ${foundPart}.`;
    } else {
      cleanedMessage = withoutPrefix;
    }
  }

  const jsExc = cleanedMessage.match(JS_EXC_RE);
  if (jsExc?.groups && !isCppLike) {
    const kind = classifyGenericExceptionKind(`${jsExc.groups.type} ${jsExc.groups.msg}`);
    return makeDiagnostic(startIndex, {
      severity: defaultSeverity,
      kind,
      category: jsExc.groups.type,
      title: `${jsExc.groups.type}: ${jsExc.groups.msg.length <= 52 ? jsExc.groups.msg : jsExc.groups.msg.slice(0, 49) + '...'}`,
      message: jsExc.groups.msg.trim(),
      location,
      line: lineNum,
      column: colNum,
      code: jsExc.groups.type,
      snippet: null,
      hint: buildHint(languageId, jsExc.groups.msg, jsExc.groups.type, kind),
      raw: cleanText,
    });
  }

  let severity = defaultSeverity;
  if (status === 'succeeded' && /warning/i.test(cleanText) && !/error/i.test(cleanText)) {
    severity = 'warning';
  }

  if (status === 'timed_out' || /time limit exceeded|timed out/i.test(cleanText)) {
    return makeDiagnostic(startIndex, {
      severity: 'error',
      kind: 'timeout',
      category: 'Timeout',
      title: 'Time limit exceeded',
      message: cleanedMessage,
      location,
      line: lineNum,
      column: colNum,
      code: 'TLE',
      snippet: null,
      hint: buildHint(languageId, cleanedMessage, 'TLE', 'timeout'),
      raw: cleanText,
    });
  }

  if (severity === 'warning') {
    const { cleanMsg, flag } = extractGccWarningFlag(cleanedMessage);
    const { category, title } = classifyWarning(cleanMsg, flag);
    return makeDiagnostic(startIndex, {
      severity: 'warning',
      kind: 'warning',
      category,
      title,
      message: cleanMsg,
      location,
      line: lineNum,
      column: colNum,
      code: flag,
      snippet: null,
      hint: buildHint(languageId, cleanMsg, flag, 'warning'),
      raw: cleanText,
    });
  }

  if (isCppLike) {
    const { kind, category, title } = classifyCppError(cleanedMessage);
    return makeDiagnostic(startIndex, {
      severity,
      kind,
      category,
      title,
      message: cleanedMessage,
      location,
      line: lineNum,
      column: colNum,
      code: null,
      snippet: null,
      hint: buildHint(languageId, cleanedMessage, null, kind),
      raw: cleanText,
    });
  }

  const fallbackKind: DiagnosticKind =
    severity === 'info' ? 'info' : severity === 'note' ? 'note' : classifyGenericExceptionKind(cleanedMessage);

  return makeDiagnostic(startIndex, {
    severity,
    kind: fallbackKind,
    category:
      severity === 'info'
        ? 'Info'
        : fallbackKind === 'memory'
          ? 'Memory Exception'
          : fallbackKind === 'math'
            ? 'Math Exception'
            : fallbackKind === 'type'
              ? 'Type Error'
              : fallbackKind === 'name'
                ? 'Name Error'
                : fallbackKind === 'syntax'
                  ? 'Syntax Error'
                  : 'Runtime Exception',
    title:
      cleanedMessage.length <= 72
        ? cleanedMessage
        : 'Execution error',
    message: cleanedMessage,
    location,
    line: lineNum,
    column: colNum,
    code: null,
    snippet: null,
    hint: buildHint(languageId, cleanedMessage, null, fallbackKind),
    raw: cleanText,
  });
}

function parseBlock(
  rawText: string,
  languageId: string,
  status: ExecutionStatus | undefined,
  startIndex: number,
  defaultSeverity: DiagnosticSeverity,
): ParsedDiagnostic[] {
  const clean = stripAnsi(rawText).trim();
  if (!clean) return [];

  if (languageId === 'cpp' || languageId === 'c' || GCC_LINE_RE.test(clean.split('\n')[0] ?? '')) {
    const gcc = parseGccOutput(clean, languageId, startIndex);
    if (gcc) return gcc;
  }

  if (
    languageId === 'python' ||
    /Traceback \(most recent call last\):/i.test(clean) ||
    PYTHON_EXC_RE.test(clean.trim())
  ) {
    const py = parsePythonOutput(clean, languageId, startIndex);
    if (py) return py;
  }

  if (languageId === 'rust' || /^error\[E\d+\]:/im.test(clean) || RUST_PANIC_RE.test(clean)) {
    const rust = parseRustOutput(clean, languageId, startIndex);
    if (rust) return rust;
  }

  const stackTrace = parseRuntimeStackTraces(clean, languageId, startIndex);
  if (stackTrace) return stackTrace;

  const lineBased = parseLineBasedCompilerOutput(clean, languageId, startIndex);
  if (lineBased) return lineBased;

  return [parseJscppOrFallbackMessage(clean, languageId, status, startIndex, defaultSeverity)];
}

export function parseExecutionErrors({
  languageId,
  status,
  compileOutput,
  stderr,
  errorMessage,
}: ParseExecutionErrorsInput): ParsedDiagnostic[] {
  const normCompile = normalizeText(compileOutput);
  const normStderr = normalizeText(stderr);
  const normErrMsg = normalizeText(errorMessage);

  const diagnostics: ParsedDiagnostic[] = [];

  if (normCompile) {
    const defaultSev: DiagnosticSeverity =
      status === 'compile_error' ? 'error' : status === 'succeeded' ? 'warning' : 'error';
    diagnostics.push(...parseBlock(normCompile, languageId, status, diagnostics.length, defaultSev));
  }

  if (normStderr && normStderr !== normCompile) {
    const defaultSev: DiagnosticSeverity = status === 'succeeded' ? 'info' : 'error';
    diagnostics.push(...parseBlock(normStderr, languageId, status, diagnostics.length, defaultSev));
  }

  if (normErrMsg && status !== 'succeeded') {
    const alreadyCovered =
      normErrMsg === normCompile ||
      normErrMsg === normStderr ||
      (normCompile.length > 0 && normCompile.includes(normErrMsg)) ||
      (normStderr.length > 0 && normStderr.includes(normErrMsg)) ||
      (status === 'timed_out' && diagnostics.some((d) => d.kind === 'timeout'));

    if (!alreadyCovered) {
      diagnostics.push(
        ...parseBlock(normErrMsg, languageId, status, diagnostics.length, 'error'),
      );
    }
  }

  const seen = new Set<string>();
  return diagnostics.filter((d) => {
    const key = `${d.severity}|${d.line ?? ''}|${d.column ?? ''}|${d.message.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function formatDiagnosticsSummary(
  diagnostics: ParsedDiagnostic[],
  status?: ExecutionStatus,
): DiagnosticsSummary {
  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
  const noteCount = diagnostics.filter((d) => d.severity === 'note').length;
  const runtimeExceptionCount = diagnostics.filter(
    (d) =>
      d.severity === 'error' &&
      (d.kind === 'runtime' || d.kind === 'memory' || d.kind === 'math' || d.kind === 'timeout'),
  ).length;
  const compileErrorCount = Math.max(0, errorCount - runtimeExceptionCount);

  const parts: string[] = [];
  if (errorCount > 0) {
    parts.push(`${errorCount} ${errorCount === 1 ? 'Error' : 'Errors'}`);
  }
  if (warningCount > 0) {
    parts.push(`${warningCount} ${warningCount === 1 ? 'Warning' : 'Warnings'}`);
  }
  if (noteCount > 0 && errorCount === 0 && warningCount === 0) {
    parts.push(`${noteCount} ${noteCount === 1 ? 'Note' : 'Notes'}`);
  }

  if (parts.length > 0) {
    return {
      errorCount,
      warningCount,
      noteCount,
      runtimeExceptionCount,
      compileErrorCount,
      headline: parts.join(' · '),
    };
  }

  if (status === 'timed_out') {
    return {
      errorCount,
      warningCount,
      noteCount,
      runtimeExceptionCount,
      compileErrorCount,
      headline: 'Time Limit Exceeded',
    };
  }
  if (status === 'compile_error') {
    return {
      errorCount,
      warningCount,
      noteCount,
      runtimeExceptionCount,
      compileErrorCount,
      headline: 'Compile Error',
    };
  }
  return {
    errorCount,
    warningCount,
    noteCount,
    runtimeExceptionCount,
    compileErrorCount,
    headline:
      diagnostics.length > 0
        ? `${diagnostics.length} ${diagnostics.length === 1 ? 'Message' : 'Messages'}`
        : 'No issues',
  };
}

export function formatDiagnosticsAsText(diagnostics: ParsedDiagnostic[]): string {
  return diagnostics
    .map((d) => {
      const loc =
        d.line !== null
          ? ` (${d.location ? `${d.location}:` : 'Line '}${d.line}${d.column !== null ? `:${d.column}` : ''})`
          : '';
      const codePart = d.code ? ` [${d.code}]` : '';
      const head = `[${d.severity.toUpperCase()}] ${d.category}${codePart}${loc}: ${d.title}`;
      const body = d.message !== d.title ? `\n  ${d.message}` : '';
      const hint = d.hint ? `\n  Hint: ${d.hint}` : '';
      return `${head}${body}${hint}`;
    })
    .join('\n\n');
}
