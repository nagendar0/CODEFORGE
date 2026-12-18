import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { LANGUAGE_MAP } from '../src/data/languages.ts';
import type {
  DebugStep,
  DebugTraceResult,
  DebugVariable,
  ExecutionRequest,
  RuntimeStatus,
} from '../src/types/ide.ts';
import { ensureCppBitsPchDir, getReadyCppBitsPchDir } from './cppPchCache.ts';
import { getAugmentedPath, getDotnetRoot, type RuntimeDetector } from './runtimeDetector.ts';

const MAX_CODE_BYTES = 512 * 1024;
const MAX_DEBUG_STEPS = 1500;
const MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_DEBUG_BIN_CACHE_ENTRIES = 30;
const DEBUG_TEMP_ROOT = path.join(os.tmpdir(), 'codeforge-debug');
const DEBUG_BIN_CACHE_ROOT = path.resolve(path.join(os.tmpdir(), 'codeforge-debug-bin-cache'));

interface SubprocessOutcome {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  terminated: boolean;
  durationMs: number;
}

interface ScopedVar {
  name: string;
  type: string;
}

interface ScopeFrame {
  kind: 'top' | 'class' | 'namespace' | 'func' | 'block';
  funcName: string;
  vars: ScopedVar[];
}

function buildSanitizedEnv(): NodeJS.ProcessEnv {
  const safeKeys = [
    'PATH',
    'SystemRoot',
    'COMSPEC',
    'WINDIR',
    'PATHEXT',
    'HOME',
    'USERPROFILE',
    'LANG',
    'LC_ALL',
    'TERM',
    'DOTNET_ROOT',
  ];
  const env: NodeJS.ProcessEnv = {};
  for (const key of safeKeys) {
    if (process.env[key]) {
      env[key] = process.env[key];
    }
  }
  env.PATH = getAugmentedPath(env.PATH);
  const dotnetRoot = getDotnetRoot();
  if (dotnetRoot) {
    env.DOTNET_ROOT = dotnetRoot;
  }
  return env;
}

function computeChangedFlags(steps: DebugStep[]): DebugStep[] {
  let prevMap = new Map<string, string>();
  return steps.map((step, idx) => {
    const nextMap = new Map<string, string>();
    const locals = step.locals.map((v) => {
      nextMap.set(v.name, v.value);
      const changed = idx > 0 && (!prevMap.has(v.name) || prevMap.get(v.name) !== v.value);
      return { ...v, changed };
    });
    prevMap = nextMap;
    return { ...step, locals };
  });
}

function buildPythonTracerScript(userFilePath: string, traceFilePath: string, maxSteps: number): string {
  return `import io
import json
import os
import sys
import traceback

USER_FILE = os.path.abspath(${JSON.stringify(userFilePath)})
TRACE_FILE = ${JSON.stringify(traceFilePath)}
MAX_STEPS = ${maxSteps}

stdout_buf = io.StringIO()
stderr_buf = io.StringIO()

class _TeeStream(io.TextIOBase):
    def __init__(self, buf):
        self.buf = buf
    def write(self, s):
        if not isinstance(s, str):
            s = str(s)
        self.buf.write(s)
        return len(s)
    def flush(self):
        pass

sys.stdout = _TeeStream(stdout_buf)
sys.stderr = _TeeStream(stderr_buf)

steps = []
truncated_trace = False

def _format_value(val):
    try:
        r = repr(val)
    except Exception:
        r = f"<{type(val).__name__}>"
    if len(r) > 120:
        r = r[:117] + "..."
    return r

def _extract_locals(frame):
    out = []
    skip = {"__builtins__", "__name__", "__doc__", "__package__", "__loader__", "__spec__", "__file__", "__cached__"}
    for name, val in frame.f_locals.items():
        if name in skip or name.startswith("__cf_"):
            continue
        if callable(val) and getattr(val, "__module__", None) is not None and type(val).__name__ in ("function", "type", "module", "builtin_function_or_method"):
            continue
        if type(val).__name__ == "module":
            continue
        out.append({
            "name": str(name),
            "value": _format_value(val),
            "type": type(val).__name__,
        })
    return out[:40]

def _build_call_stack(frame):
    stack = []
    cur = frame
    while cur is not None:
        try:
            fn_file = os.path.abspath(cur.f_code.co_filename)
        except Exception:
            break
        if fn_file != USER_FILE:
            break
        stack.append({
            "functionName": cur.f_code.co_name,
            "line": int(cur.f_lineno),
        })
        cur = cur.f_back
    stack.reverse()
    for idx, entry in enumerate(stack):
        entry["depth"] = idx
    return stack

def _record(frame, event):
    global truncated_trace
    if len(steps) >= MAX_STEPS:
        truncated_trace = True
        return
    steps.append({
        "stepIndex": len(steps),
        "line": int(frame.f_lineno),
        "event": event,
        "functionName": frame.f_code.co_name,
        "locals": _extract_locals(frame),
        "callStack": _build_call_stack(frame),
        "stdout": stdout_buf.getvalue(),
        "stderr": stderr_buf.getvalue(),
    })

def _tracer(frame, event, arg):
    try:
        filename = os.path.abspath(frame.f_code.co_filename)
    except Exception:
        return None
    if filename != USER_FILE:
        return None
    if event in ("call", "line", "return", "exception"):
        _record(frame, event)
    if len(steps) >= MAX_STEPS:
        return None
    return _tracer

with open(USER_FILE, "r", encoding="utf-8") as f:
    source = f.read()

status = "succeeded"
exit_code = 0
compile_output = ""
error_message = None

try:
    code_obj = compile(source, USER_FILE, "exec")
except SyntaxError as exc:
    status = "compile_error"
    exit_code = 1
    compile_output = f'File "main.py", line {exc.lineno or 1}\\n  {exc.text or ""}\\nSyntaxError: {exc.msg}'
    error_message = f"SyntaxError: {exc.msg}"
else:
    exec_globals = {"__name__": "__main__", "__file__": USER_FILE}
    sys.settrace(_tracer)
    try:
        exec(code_obj, exec_globals, exec_globals)
    except SystemExit as exc:
        code_val = exc.code if isinstance(exc.code, int) else 0
        exit_code = code_val
        if code_val != 0:
            status = "runtime_error"
            error_message = f"Process exited with code {code_val}"
    except Exception as exc:
        status = "runtime_error"
        exit_code = 1
        tb_str = traceback.format_exc()
        stderr_buf.write(tb_str)
        error_message = f"{type(exc).__name__}: {exc}"
    finally:
        sys.settrace(None)

payload = {
    "status": status,
    "steps": steps,
    "truncatedTrace": truncated_trace,
    "stdout": stdout_buf.getvalue(),
    "stderr": stderr_buf.getvalue(),
    "compileOutput": compile_output,
    "exitCode": exit_code,
    "errorMessage": error_message,
}

with open(TRACE_FILE, "w", encoding="utf-8") as tf:
    json.dump(payload, tf)
`;
}

function buildCppTraceHeader(traceJsonlPath: string, stdoutCapturePath: string, maxSteps: number): string {
  return `#pragma once
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <initializer_list>
#include <iostream>
#include <sstream>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>

struct __cf_VarEntry {
  std::string name;
  std::string value;
  std::string type;
};

template <typename T>
inline std::string __cf_type_label() {
  using D = std::decay_t<T>;
  if constexpr (std::is_same_v<D, bool>) return "bool";
  else if constexpr (std::is_same_v<D, char>) return "char";
  else if constexpr (std::is_same_v<D, int>) return "int";
  else if constexpr (std::is_same_v<D, long>) return "long";
  else if constexpr (std::is_same_v<D, long long>) return "long long";
  else if constexpr (std::is_same_v<D, unsigned int>) return "unsigned int";
  else if constexpr (std::is_same_v<D, size_t>) return "size_t";
  else if constexpr (std::is_same_v<D, float>) return "float";
  else if constexpr (std::is_same_v<D, double>) return "double";
  else if constexpr (std::is_same_v<D, std::string>) return "string";
  else if constexpr (std::is_convertible_v<D, std::string_view>) return "string";
  else return "value";
}

template <typename T>
inline std::string __cf_format_val(const T& val) {
  using D = std::decay_t<T>;
  if constexpr (std::is_same_v<D, bool>) {
    return val ? "true" : "false";
  } else if constexpr (std::is_same_v<D, char>) {
    std::string s = "'";
    s += val;
    s += "'";
    return s;
  } else if constexpr (std::is_convertible_v<D, std::string_view>) {
    std::string s(val);
    if (s.size() > 100) s = s.substr(0, 97) + "...";
    return "\\"" + s + "\\"";
  } else if constexpr (requires(std::ostream& os, const T& x) { os << x; }) {
    std::ostringstream oss;
    oss << val;
    std::string s = oss.str();
    if (s.size() > 100) s = s.substr(0, 97) + "...";
    return s;
  } else if constexpr (requires(const T& x) { x.first; x.second; }) {
    return "(" + __cf_format_val(val.first) + ", " + __cf_format_val(val.second) + ")";
  } else if constexpr (requires(const T& x) { x.begin(); x.end(); }) {
    std::string out = "[";
    size_t i = 0;
    for (const auto& item : val) {
      if (i > 0) out += ", ";
      if (i >= 10) { out += "..."; break; }
      out += __cf_format_val(item);
      i++;
    }
    out += "]";
    return out;
  } else {
    return "<object>";
  }
}

template <typename T>
inline __cf_VarEntry __cf_make_var(const char* name, const T& val) {
  return __cf_VarEntry{name, __cf_format_val(val), __cf_type_label<T>()};
}

inline std::string __cf_json_escape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (unsigned char c : s) {
    if (c == '"') out += "\\\\\\"";
    else if (c == '\\\\') out += "\\\\\\\\";
    else if (c == '\\n') out += "\\\\n";
    else if (c == '\\r') out += "\\\\r";
    else if (c == '\\t') out += "\\\\t";
    else if (c < 0x20) {
      char buf[8];
      std::snprintf(buf, sizeof(buf), "\\\\u%04x", c);
      out += buf;
    } else {
      out += static_cast<char>(c);
    }
  }
  return out;
}

struct __cf_TraceRuntime {
  std::ofstream traceOut;
  int stepCount = 0;
  bool truncated = false;
  int lastLine = 1;
  std::string lastFn = "main";

  __cf_TraceRuntime() {
    const char* envStdout = std::getenv("__CF_STDOUT_FILE");
    const char* envTrace = std::getenv("__CF_TRACE_FILE");
    const char* stdoutPath = (envStdout && envStdout[0]) ? envStdout : ${JSON.stringify(stdoutCapturePath)};
    const char* tracePath = (envTrace && envTrace[0]) ? envTrace : ${JSON.stringify(traceJsonlPath)};
    std::freopen(stdoutPath, "w+", stdout);
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    std::ios::sync_with_stdio(true);
    traceOut.open(tracePath, std::ios::out | std::ios::trunc);
  }

  ~__cf_TraceRuntime() {
    std::cout.flush();
    std::fflush(stdout);
    traceOut.flush();
    traceOut.close();
  }

  size_t currentStdoutLen() {
    std::cout.flush();
    std::fflush(stdout);
    long pos = std::ftell(stdout);
    return pos > 0 ? static_cast<size_t>(pos) : 0;
  }

  void record(int line, const char* fn, const char* event, std::initializer_list<__cf_VarEntry> vars) {
    if (stepCount >= ${maxSteps}) {
      truncated = true;
      return;
    }
    lastLine = line;
    lastFn = fn ? fn : "main";
    size_t stdoutLen = currentStdoutLen();
    traceOut << "{\\"stepIndex\\":" << stepCount
             << ",\\"line\\":" << line
             << ",\\"event\\":\\"" << event << "\\""
             << ",\\"functionName\\":\\"" << __cf_json_escape(lastFn) << "\\""
             << ",\\"stdoutLen\\":" << stdoutLen
             << ",\\"locals\\":[";
    bool first = true;
    for (const auto& v : vars) {
      if (!first) traceOut << ",";
      first = false;
      traceOut << "{\\"name\\":\\"" << __cf_json_escape(v.name)
               << "\\",\\"value\\":\\"" << __cf_json_escape(v.value)
               << "\\",\\"type\\":\\"" << __cf_json_escape(v.type) << "\\"}";
    }
    traceOut << "]}\\n";
    traceOut.flush();
    stepCount++;
  }
};

inline __cf_TraceRuntime __cf_rt;

inline void __cf_step(int line, const char* fn, const char* event, std::initializer_list<__cf_VarEntry> vars) {
  __cf_rt.record(line, fn, event, vars);
}
`;
}

function buildCTraceHeader(traceJsonlPath: string, stdoutCapturePath: string, maxSteps: number): string {
  return `#ifndef __CF_TRACE_RT_H
#define __CF_TRACE_RT_H
#include <stdio.h>
#include <stdlib.h>

static FILE* __cf_trace_fp = NULL;
static int __cf_step_count = 0;

__attribute__((constructor))
static void __cf_init_trace(void) {
  const char* envStdout = getenv("__CF_STDOUT_FILE");
  const char* envTrace = getenv("__CF_TRACE_FILE");
  const char* stdoutPath = (envStdout && envStdout[0]) ? envStdout : ${JSON.stringify(stdoutCapturePath)};
  const char* tracePath = (envTrace && envTrace[0]) ? envTrace : ${JSON.stringify(traceJsonlPath)};
  freopen(stdoutPath, "w+", stdout);
  setvbuf(stdout, NULL, _IONBF, 0);
  __cf_trace_fp = fopen(tracePath, "w");
}

__attribute__((destructor))
static void __cf_close_trace(void) {
  fflush(stdout);
  if (__cf_trace_fp) {
    fflush(__cf_trace_fp);
    fclose(__cf_trace_fp);
    __cf_trace_fp = NULL;
  }
}

static void __cf_step_c(int line, const char* fn, const char* event) {
  if (!__cf_trace_fp || __cf_step_count >= ${maxSteps}) return;
  fflush(stdout);
  long pos = ftell(stdout);
  if (pos < 0) pos = 0;
  fprintf(__cf_trace_fp, "{\\"stepIndex\\":%d,\\"line\\":%d,\\"event\\":\\"%s\\",\\"functionName\\":\\"%s\\",\\"stdoutLen\\":%ld,\\"locals\\":[]}\\n",
          __cf_step_count, line, event, fn ? fn : "main", pos);
  fflush(__cf_trace_fp);
  __cf_step_count++;
}
#endif
`;
}

const NON_TYPE_KEYWORDS = new Set([
  'return',
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'default',
  'break',
  'continue',
  'goto',
  'throw',
  'try',
  'catch',
  'using',
  'typedef',
  'struct',
  'class',
  'enum',
  'namespace',
  'template',
  'public',
  'private',
  'protected',
  'delete',
  'new',
  'cout',
  'cin',
  'cerr',
  'printf',
  'scanf',
  'puts',
  'putchar',
  'sizeof',
  'static_assert',
  '__cf_step',
  '__cf_step_c',
]);

function extractDeclaratorsFromStatement(stmtText: string): ScopedVar[] {
  const trimmed = stmtText.trim();
  if (!trimmed) return [];
  const firstWordMatch = trimmed.match(/^([A-Za-z_]\w*)/);
  if (firstWordMatch && NON_TYPE_KEYWORDS.has(firstWordMatch[1])) {
    return [];
  }
  // Ignore obvious expressions with stream operators, assignment-only, or function calls before any second word
  if (/^[A-Za-z_]\w*\s*(\(|=|<<|>>|\+\+|--|\+=|-=|\*=|\/=|\[|\.|->)/.test(trimmed)) {
    return [];
  }

  // Split top-level commas (outside <> () [] {}) to support `int a = 1, b = 2;`
  const parts: string[] = [];
  let current = '';
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let inStr: string | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inStr) {
      current += ch;
      if (ch === '\\' && i + 1 < trimmed.length) {
        current += trimmed[++i];
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      current += ch;
      continue;
    }
    if (ch === '<') angle++;
    else if (ch === '>' && angle > 0) angle--;
    else if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === '{') brace++;
    else if (ch === '}' && brace > 0) brace--;
    else if (ch === ',' && angle === 0 && paren === 0 && bracket === 0 && brace === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current) parts.push(current);
  if (parts.length === 0) return [];

  // Parse the first declarator (contains both type and variable name)
  const firstLhs = parts[0].split('=')[0].replace(/\[[^\]]*\]/g, '').trim();
  const withoutTrailingCall = firstLhs.replace(/\(.*$/, '').replace(/\{.*$/, '').trim();
  const firstTokens = withoutTrailingCall.match(/[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*/g) ?? [];
  if (firstTokens.length < 2) return [];

  const firstVar = firstTokens[firstTokens.length - 1];
  if (NON_TYPE_KEYWORDS.has(firstVar)) return [];
  const baseType = firstTokens.slice(0, -1).join(' ');
  const found: ScopedVar[] = [{ name: firstVar, type: baseType }];

  for (let i = 1; i < parts.length; i++) {
    const lhs = parts[i].split('=')[0].replace(/\[[^\]]*\]/g, '').replace(/[*&\s]+/g, ' ').trim();
    const m = lhs.match(/^([A-Za-z_]\w*)/);
    if (m && !NON_TYPE_KEYWORDS.has(m[1])) {
      found.push({ name: m[1], type: baseType });
    }
  }
  return found;
}

function extractParamVars(paramsText: string): ScopedVar[] {
  const trimmed = paramsText.trim();
  if (!trimmed || trimmed === 'void') return [];
  const out: ScopedVar[] = [];
  for (const part of trimmed.split(',')) {
    const vars = extractDeclaratorsFromStatement(part);
    for (const v of vars) out.push(v);
  }
  return out;
}

function instrumentCppOrCSource(
  source: string,
  isCpp: boolean,
  headerFilename: string,
  captureLocals: boolean,
): string {
  const lines = source.split('\n');
  // If C++ starts with `#include <bits/stdc++.h>` (allowing leading whitespace/comments),
  // insert the trace header RIGHT AFTER it so GCC can still load `bits/stdc++.h.gch`.
  const leadingBitsMatch = isCpp
    ? source.match(/^((?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*)(#\s*include\s*<\s*bits\/stdc\+\+\.h\s*>[^\n]*)/)
    : null;
  const insertHeaderAfterIdx = leadingBitsMatch ? leadingBitsMatch[0].length : -1;
  let insertedDeferredHeader = insertHeaderAfterIdx === -1;
  const out: string[] = insertedDeferredHeader ? [`#include "${headerFilename}"`] : [];
  const scopeStack: ScopeFrame[] = [{ kind: 'top', funcName: 'global', vars: [] }];

  const currentFuncName = () => {
    for (let i = scopeStack.length - 1; i >= 0; i--) {
      if (scopeStack[i].kind === 'func') return scopeStack[i].funcName;
    }
    return 'main';
  };

  const inExecutableBody = () => {
    for (let i = scopeStack.length - 1; i >= 0; i--) {
      const k = scopeStack[i].kind;
      if (k === 'class') return false;
      if (k === 'func' || k === 'block') return true;
    }
    return false;
  };

  const allVarsInScope = (): ScopedVar[] => {
    const seen = new Set<string>();
    const list: ScopedVar[] = [];
    for (let i = 1; i < scopeStack.length; i++) {
      for (const v of scopeStack[i].vars) {
        if (!seen.has(v.name)) {
          seen.add(v.name);
          list.push(v);
        }
      }
    }
    return list.slice(0, 20);
  };

  const makeStepCall = (lineNum: number, event: 'line' | 'return'): string => {
    const fn = currentFuncName();
    if (!isCpp) {
      return `__cf_step_c(${lineNum}, ${JSON.stringify(fn)}, ${JSON.stringify(event)});`;
    }
    const vars = captureLocals ? allVarsInScope() : [];
    const entries = vars.map((v) => `__cf_make_var(${JSON.stringify(v.name)}, ${v.name})`).join(', ');
    return `__cf_step(${lineNum}, ${JSON.stringify(fn)}, ${JSON.stringify(event)}, {${entries}});`;
  };

  let inBlockComment = false;
  let expectingControlBlock = false;
  let pendingForVars: ScopedVar[] = [];
  let pendingFuncParams: ScopedVar[] = [];
  let pendingFuncName: string | null = null;
  let inPreprocessorCont = false;
  let stmtStart = true;
  let stmtBuffer = '';

  const len = source.length;
  let lineNum = 1;
  let i = 0;

  // Token-aware character pass preserving `#line` / original line numbers
  let bodyOut = '';
  let lastLineHeaderEmitted = -1;

  const isTopLevelStmtCandidate = () => inExecutableBody() && stmtStart;

  while (i < len) {
    if (!insertedDeferredHeader && i >= insertHeaderAfterIdx) {
      bodyOut += `\n#include "${headerFilename}"`;
      insertedDeferredHeader = true;
    }
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    if (ch === '\n') {
      bodyOut += '\n';
      stmtBuffer += '\n';
      lineNum++;
      if (inPreprocessorCont) {
        const prevLine = lines[lineNum - 2] ?? '';
        if (!prevLine.trimEnd().endsWith('\\')) {
          inPreprocessorCont = false;
        }
      }
      i++;
      continue;
    }

    // Block comment
    if (inBlockComment) {
      bodyOut += ch;
      if (ch === '*' && next === '/') {
        bodyOut += '/';
        inBlockComment = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }

    // Preprocessor directive at start of line
    if ((i === 0 || source[i - 1] === '\n' || inPreprocessorCont) && ch === '#' && !inPreprocessorCont) {
      const nlIdx = source.indexOf('\n', i);
      const lineText = nlIdx === -1 ? source.slice(i) : source.slice(i, nlIdx);
      bodyOut += lineText;
      if (lineText.trimEnd().endsWith('\\')) {
        inPreprocessorCont = true;
      }
      i += lineText.length;
      continue;
    }
    if (inPreprocessorCont) {
      const nlIdx = source.indexOf('\n', i);
      const lineText = nlIdx === -1 ? source.slice(i) : source.slice(i, nlIdx);
      bodyOut += lineText;
      if (!lineText.trimEnd().endsWith('\\')) {
        inPreprocessorCont = false;
      }
      i += lineText.length;
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      const nlIdx = source.indexOf('\n', i);
      const rest = nlIdx === -1 ? source.slice(i) : source.slice(i, nlIdx);
      bodyOut += rest;
      i += rest.length;
      continue;
    }

    // Block comment start
    if (ch === '/' && next === '*') {
      bodyOut += '/*';
      inBlockComment = true;
      i += 2;
      continue;
    }

    // String or char literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let lit = quote;
      i++;
      while (i < len) {
        const c = source[i];
        lit += c;
        if (c === '\n') lineNum++;
        if (c === '\\' && i + 1 < len) {
          lit += source[++i];
          i++;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      bodyOut += lit;
      stmtBuffer += lit;
      stmtStart = false;
      continue;
    }

    if (/\s/.test(ch)) {
      bodyOut += ch;
      stmtBuffer += ch;
      i++;
      continue;
    }

    // Handle brace opening
    if (ch === '{') {
      const trimmedBefore = stmtBuffer.trim();
      const isControlBlock = expectingControlBlock;
      expectingControlBlock = false;

      if (!inExecutableBody()) {
        if (/\b(class|struct|enum)\b/.test(trimmedBefore)) {
          scopeStack.push({ kind: 'class', funcName: '', vars: [] });
        } else if (/\bnamespace\b/.test(trimmedBefore)) {
          scopeStack.push({ kind: 'namespace', funcName: '', vars: [] });
        } else if (pendingFuncName) {
          scopeStack.push({ kind: 'func', funcName: pendingFuncName, vars: [...pendingFuncParams] });
          pendingFuncParams = [];
          pendingFuncName = null;
        } else {
          scopeStack.push({ kind: 'block', funcName: currentFuncName(), vars: [] });
        }
      } else if (isControlBlock) {
        scopeStack.push({
          kind: 'block',
          funcName: currentFuncName(),
          vars: [...pendingForVars],
        });
        pendingForVars = [];
      } else {
        // Initializer list `{ ... }` vs compound block `{ ... }`
        const isInitList = /=\s*$/.test(trimmedBefore) || /\breturn\s*$/.test(trimmedBefore);
        scopeStack.push({
          kind: isInitList ? 'class' : 'block',
          funcName: currentFuncName(),
          vars: [],
        });
      }

      bodyOut += '{';
      stmtBuffer = '';
      stmtStart = inExecutableBody();
      i++;
      continue;
    }

    // Handle brace closing
    if (ch === '}') {
      const popped = scopeStack.pop();
      if (popped?.kind === 'func' && lastLineHeaderEmitted !== lineNum) {
        bodyOut += ` ${makeStepCall(lineNum, 'return')} `;
        lastLineHeaderEmitted = lineNum;
      }
      bodyOut += '}';
      stmtBuffer = '';
      stmtStart = inExecutableBody();
      expectingControlBlock = false;
      i++;
      continue;
    }

    // Top-level function signature detection before `{`
    if (!inExecutableBody() && ch === '(') {
      const fnMatch = stmtBuffer.trim().match(/([A-Za-z_]\w*)\s*$/);
      if (fnMatch && !NON_TYPE_KEYWORDS.has(fnMatch[1])) {
        pendingFuncName = fnMatch[1];
        // Read matching `)` to extract parameters
        let depth = 1;
        let j = i + 1;
        let params = '';
        while (j < len && depth > 0) {
          const pc = source[j];
          if (pc === '(') depth++;
          else if (pc === ')') depth--;
          if (depth > 0) params += pc;
          j++;
        }
        pendingFuncParams = extractParamVars(params);
      }
    }

    // Check if we're at the start of an executable statement
    if (isTopLevelStmtCandidate()) {
      // Skip labels like `case 1:` or `default:`
      const restOfLine = source.slice(i, source.indexOf('\n', i) === -1 ? len : source.indexOf('\n', i));
      const isCaseOrLabel = /^(case\b[^:]*:|default\s*:)/.test(restOfLine);
      const isElseKeyword = /^else\b/.test(restOfLine);

      if (!isCaseOrLabel && !isElseKeyword && ch !== ';') {
        if (lastLineHeaderEmitted !== lineNum) {
          bodyOut += `${makeStepCall(lineNum, 'line')} `;
          lastLineHeaderEmitted = lineNum;
        }
      }
      stmtStart = false;

      // Handle control keywords (`if`, `for`, `while`, `else`)
      const ctrlMatch = restOfLine.match(/^(if|for|while)\s*\(/);
      if (ctrlMatch) {
        const kw = ctrlMatch[1];
        // Copy keyword + balanced (...) directly
        const openIdx = i + restOfLine.indexOf('(');
        const prefix = source.slice(i, openIdx + 1);
        let depth = 1;
        let j = openIdx + 1;
        let insideParen = '';
        let inQ: string | null = null;
        while (j < len && depth > 0) {
          const pc = source[j];
          if (pc === '\n') lineNum++;
          if (inQ) {
            insideParen += pc;
            if (pc === '\\' && j + 1 < len) {
              insideParen += source[++j];
            } else if (pc === inQ) {
              inQ = null;
            }
            j++;
            continue;
          }
          if (pc === '"' || pc === "'") {
            inQ = pc;
            insideParen += pc;
            j++;
            continue;
          }
          if (pc === '(') depth++;
          else if (pc === ')') depth--;
          if (depth > 0) insideParen += pc;
          j++;
        }
        bodyOut += `${prefix}${insideParen})`;
        if (kw === 'for') {
          const initPart = insideParen.split(';')[0] ?? '';
          pendingForVars = extractDeclaratorsFromStatement(initPart);
        } else {
          pendingForVars = [];
        }
        i = j;
        stmtBuffer = '';
        // Peek past whitespace to see if `{` follows; if not, single-statement body!
        let k = i;
        while (k < len && /\s/.test(source[k])) k++;
        if (source[k] === '{') {
          expectingControlBlock = true;
          stmtStart = false;
        } else {
          // Single-statement control body: push temp block or keep stmtStart true only if we don't break `if (...) stmt;`
          // Note: keep brace-less single statement untouched to never break `if/else` chains
          pendingForVars = [];
          stmtStart = false;
        }
        continue;
      }

      if (isElseKeyword) {
        bodyOut += 'else';
        i += 4;
        stmtBuffer = '';
        let k = i;
        while (k < len && /\s/.test(source[k])) k++;
        if (source[k] === '{') {
          expectingControlBlock = true;
          stmtStart = false;
        } else {
          stmtStart = false;
        }
        continue;
      }

      if (isCaseOrLabel) {
        const colonIdx = restOfLine.indexOf(':');
        const labelSlice = restOfLine.slice(0, colonIdx + 1);
        bodyOut += labelSlice;
        i += labelSlice.length;
        stmtBuffer = '';
        stmtStart = true;
        continue;
      }
    }

    if (ch === ';') {
      if (inExecutableBody() && captureLocals) {
        const declVars = extractDeclaratorsFromStatement(stmtBuffer);
        if (declVars.length > 0) {
          const topScope = scopeStack[scopeStack.length - 1];
          topScope.vars.push(...declVars);
        }
      }
      bodyOut += ';';
      stmtBuffer = '';
      stmtStart = inExecutableBody();
      i++;
      continue;
    }

    bodyOut += ch;
    stmtBuffer += ch;
    i++;
  }

  out.push(bodyOut);
  return out.join('\n');
}

export class DebugEngine {
  private detector: RuntimeDetector;
  private debugBinCache = new Map<string, string>();

  constructor(detector: RuntimeDetector) {
    this.detector = detector;
    fs.mkdirSync(DEBUG_TEMP_ROOT, { recursive: true });
    fs.mkdirSync(DEBUG_BIN_CACHE_ROOT, { recursive: true });
  }

  private computeDebugCacheKey(
    langId: string,
    compilerPath: string,
    compilerVersion: string | null,
    code: string,
  ): string {
    return crypto
      .createHash('sha256')
      .update(`dbg\0${langId}\0${path.resolve(compilerPath)}\0${compilerVersion ?? ''}\0${code}`)
      .digest('hex');
  }

  private resolveDebugCachePath(cacheKey: string, exeExt: string): string {
    if (!/^[0-9a-f]{64}$/.test(cacheKey)) {
      throw new Error('Invalid debug cache key');
    }
    const target = path.resolve(DEBUG_BIN_CACHE_ROOT, `${cacheKey}${exeExt}`);
    if (!target.startsWith(DEBUG_BIN_CACHE_ROOT + path.sep)) {
      throw new Error('Debug cache path outside cache root');
    }
    return target;
  }

  private getCachedDebugBinary(cacheKey: string, exeExt: string): string | null {
    const memPath = this.debugBinCache.get(cacheKey);
    if (memPath && fs.existsSync(memPath)) {
      this.debugBinCache.delete(cacheKey);
      this.debugBinCache.set(cacheKey, memPath);
      return memPath;
    }
    if (memPath) {
      this.debugBinCache.delete(cacheKey);
    }
    try {
      const diskPath = this.resolveDebugCachePath(cacheKey, exeExt);
      if (fs.existsSync(diskPath) && fs.statSync(diskPath).isFile()) {
        this.debugBinCache.set(cacheKey, diskPath);
        return diskPath;
      }
    } catch {
      // ignore disk probe failure
    }
    return null;
  }

  private storeCachedDebugBinary(cacheKey: string, exeExt: string, sourceBinPath: string): void {
    try {
      if (!fs.existsSync(sourceBinPath)) return;
      fs.mkdirSync(DEBUG_BIN_CACHE_ROOT, { recursive: true });
      const targetPath = this.resolveDebugCachePath(cacheKey, exeExt);
      const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
      fs.copyFileSync(sourceBinPath, tmpPath);
      if (process.platform !== 'win32') {
        fs.chmodSync(tmpPath, 0o755);
      }
      fs.renameSync(tmpPath, targetPath);

      this.debugBinCache.delete(cacheKey);
      this.debugBinCache.set(cacheKey, targetPath);

      while (this.debugBinCache.size > MAX_DEBUG_BIN_CACHE_ENTRIES) {
        const oldestKey = this.debugBinCache.keys().next().value;
        if (!oldestKey) break;
        const oldestPath = this.debugBinCache.get(oldestKey);
        this.debugBinCache.delete(oldestKey);
        if (oldestPath && fs.existsSync(oldestPath)) {
          try {
            fs.unlinkSync(oldestPath);
          } catch {
            // ignore unlink race
          }
        }
      }
    } catch {
      // caching is best-effort
    }
  }

  private runSubprocess(
    command: string,
    args: string[],
    cwd: string,
    stdinData: string,
    timeoutMs: number,
    extraEnv?: Record<string, string>,
  ): Promise<SubprocessOutcome> {
    return new Promise((resolve, reject) => {
      const start = performance.now();
      const useDetached = process.platform !== 'win32';
      let child;
      try {
        child = spawn(command, args, {
          cwd,
          env: {
            ...buildSanitizedEnv(),
            TMPDIR: cwd,
            TEMP: cwd,
            TMP: cwd,
            ...extraEnv,
          },
          shell: false,
          detached: useDetached,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        reject(err);
        return;
      }

      let stdoutBuf = Buffer.alloc(0);
      let stderrBuf = Buffer.alloc(0);
      let timedOut = false;
      let settled = false;

      const killTree = () => {
        if (!child.pid) return;
        try {
          if (process.platform === 'win32') {
            spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: false });
          } else {
            process.kill(-child.pid, 'SIGKILL');
          }
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
            // already exited
          }
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killTree();
      }, timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdoutBuf.length < MAX_OUTPUT_BYTES) {
          stdoutBuf = Buffer.concat([stdoutBuf, chunk.subarray(0, MAX_OUTPUT_BYTES - stdoutBuf.length)]);
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrBuf.length < MAX_OUTPUT_BYTES) {
          stderrBuf = Buffer.concat([stderrBuf, chunk.subarray(0, MAX_OUTPUT_BYTES - stderrBuf.length)]);
        }
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          stdout: stdoutBuf.toString('utf8'),
          stderr: stderrBuf.toString('utf8'),
          exitCode: code,
          timedOut,
          terminated: false,
          durationMs: Math.round(performance.now() - start),
        });
      });

      if (child.stdin) {
        child.stdin.on('error', () => {
          // ignore early close
        });
        if (stdinData) {
          child.stdin.write(stdinData);
        }
        child.stdin.end();
      }
    });
  }

  public async trace(
    req: ExecutionRequest,
    customPaths: Record<string, string> = {},
  ): Promise<DebugTraceResult> {
    const lang = LANGUAGE_MAP[req.languageId];
    if (!lang) {
      return {
        jobId: req.jobId,
        languageId: req.languageId,
        status: 'compile_error',
        steps: [],
        totalSteps: 0,
        truncatedTrace: false,
        stdout: '',
        stderr: '',
        compileOutput: '',
        exitCode: 1,
        durationMs: 0,
        runtimeUsed: null,
        errorMessage: `Unsupported language identifier: ${req.languageId}`,
      };
    }

    if (Buffer.byteLength(req.code, 'utf8') > MAX_CODE_BYTES) {
      return {
        jobId: req.jobId,
        languageId: lang.id,
        status: 'compile_error',
        steps: [],
        totalSteps: 0,
        truncatedTrace: false,
        stdout: '',
        stderr: '',
        compileOutput: '',
        exitCode: 1,
        durationMs: 0,
        runtimeUsed: null,
        errorMessage: 'Source code exceeds 512 KB execution limit.',
      };
    }

    if (lang.id !== 'python' && lang.id !== 'cpp' && lang.id !== 'c') {
      return {
        jobId: req.jobId,
        languageId: lang.id,
        status: 'runtime_error',
        steps: [],
        totalSteps: 0,
        truncatedTrace: false,
        stdout: '',
        stderr: '',
        compileOutput: '',
        exitCode: null,
        durationMs: 0,
        runtimeUsed: null,
        errorMessage: `Step-by-step debugger currently supports C++, C, and Python. Use Run Code for ${lang.name}.`,
      };
    }

    const effectivePaths = req.customCompilerPath
      ? { ...customPaths, [lang.id]: req.customCompilerPath }
      : customPaths;
    const runtime: RuntimeStatus = await this.detector.detectLanguage(lang, effectivePaths, false);

    if (runtime.status === 'not_installed' || runtime.status === 'detection_failed' || !runtime.resolvedPath) {
      return {
        jobId: req.jobId,
        languageId: lang.id,
        status: 'runtime_error',
        steps: [],
        totalSteps: 0,
        truncatedTrace: false,
        stdout: '',
        stderr: runtime.missingDependency ?? 'Runtime is not installed.',
        compileOutput: '',
        exitCode: null,
        durationMs: 0,
        runtimeUsed: null,
        errorMessage: runtime.missingDependency ?? 'Runtime not available on this system.',
      };
    }

    const timeoutMs = Math.min(Math.max(req.timeoutMs ?? lang.defaultTimeoutMs, 1000), 60000);
    const workDir = fs.mkdtempSync(path.join(DEBUG_TEMP_ROOT, `${lang.id}-`));

    try {
      if (lang.id === 'python') {
        return await this.tracePython(req, runtime, workDir, timeoutMs);
      }
      return await this.traceCOrCpp(req, lang.id === 'cpp', runtime, workDir, timeoutMs);
    } finally {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
    }
  }

  private async tracePython(
    req: ExecutionRequest,
    runtime: RuntimeStatus,
    workDir: string,
    timeoutMs: number,
  ): Promise<DebugTraceResult> {
    const userFile = path.join(workDir, 'main.py');
    const tracerFile = path.join(workDir, '__cf_py_tracer.py');
    const traceOutFile = path.join(workDir, '__cf_trace.json');

    fs.writeFileSync(userFile, req.code, 'utf8');
    fs.writeFileSync(
      tracerFile,
      buildPythonTracerScript(userFile, traceOutFile, MAX_DEBUG_STEPS),
      'utf8',
    );

    const outcome = await this.runSubprocess(
      runtime.resolvedPath!,
      [tracerFile],
      workDir,
      req.stdin,
      timeoutMs,
    );

    if (outcome.timedOut) {
      return {
        jobId: req.jobId,
        languageId: 'python',
        status: 'timed_out',
        steps: [],
        totalSteps: 0,
        truncatedTrace: false,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        compileOutput: '',
        exitCode: outcome.exitCode,
        durationMs: outcome.durationMs,
        runtimeUsed: runtime.version ?? runtime.detectedBinary,
        errorMessage: `Execution exceeded timeout of ${timeoutMs} ms.`,
      };
    }

    if (!fs.existsSync(traceOutFile)) {
      return {
        jobId: req.jobId,
        languageId: 'python',
        status: 'runtime_error',
        steps: [],
        totalSteps: 0,
        truncatedTrace: false,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        compileOutput: '',
        exitCode: outcome.exitCode,
        durationMs: outcome.durationMs,
        runtimeUsed: runtime.version ?? runtime.detectedBinary,
        errorMessage: outcome.stderr || 'Debugger did not produce a trace.',
      };
    }

    const parsed = JSON.parse(fs.readFileSync(traceOutFile, 'utf8')) as {
      status: DebugTraceResult['status'];
      steps: DebugStep[];
      truncatedTrace: boolean;
      stdout: string;
      stderr: string;
      compileOutput: string;
      exitCode: number | null;
      errorMessage: string | null;
    };

    const steps = computeChangedFlags(parsed.steps ?? []);
    return {
      jobId: req.jobId,
      languageId: 'python',
      status: parsed.status,
      steps,
      totalSteps: steps.length,
      truncatedTrace: Boolean(parsed.truncatedTrace),
      stdout: parsed.stdout ?? '',
      stderr: parsed.stderr ?? '',
      compileOutput: parsed.compileOutput ?? '',
      exitCode: parsed.exitCode,
      durationMs: outcome.durationMs,
      runtimeUsed: runtime.version ?? runtime.detectedBinary,
      errorMessage: parsed.errorMessage ?? null,
    };
  }

  private async traceCOrCpp(
    req: ExecutionRequest,
    isCpp: boolean,
    runtime: RuntimeStatus,
    workDir: string,
    timeoutMs: number,
  ): Promise<DebugTraceResult> {
    const langId = isCpp ? 'cpp' : 'c';
    const ext = isCpp ? '.cpp' : '.c';
    const exeExt = process.platform === 'win32' ? '.exe' : '';
    const origSrc = path.join(workDir, `main${ext}`);
    const origBin = path.join(workDir, `orig${exeExt}`);
    const stdFlag = isCpp ? '-std=c++20' : '-std=c17';
    const traceJsonlPath = path.join(workDir, '__cf_trace.jsonl');
    const stdoutCapturePath = path.join(workDir, '__cf_stdout.txt');
    const traceEnv = {
      __CF_TRACE_FILE: traceJsonlPath,
      __CF_STDOUT_FILE: stdoutCapturePath,
    };

    const cacheKey = this.computeDebugCacheKey(
      langId,
      runtime.resolvedPath!,
      runtime.version,
      req.code,
    );
    const cachedDebugBin = this.getCachedDebugBinary(cacheKey, exeExt);

    let compileDurationMs = 0;
    let compileWarnings = '';
    let runBin = cachedDebugBin;

    if (!runBin) {
      const pchDir = isCpp ? getReadyCppBitsPchDir(runtime.resolvedPath!, '-O0') : null;
      const pchArgs = pchDir ? ['-I', pchDir] : [];

      const headerName = isCpp ? '__cf_trace_rt.hpp' : '__cf_trace_rt.h';
      const headerPath = path.join(workDir, headerName);
      const tracedSrc = path.join(workDir, `__cf_traced${ext}`);
      const tracedBin = path.join(workDir, `traced${exeExt}`);

      fs.writeFileSync(
        headerPath,
        isCpp
          ? buildCppTraceHeader('__cf_trace.jsonl', '__cf_stdout.txt', MAX_DEBUG_STEPS)
          : buildCTraceHeader('__cf_trace.jsonl', '__cf_stdout.txt', MAX_DEBUG_STEPS),
        'utf8',
      );

      // Fast path: compile instrumented binary directly in a single pass
      const firstInstrumented = instrumentCppOrCSource(req.code, isCpp, headerName, isCpp);
      fs.writeFileSync(tracedSrc, firstInstrumented, 'utf8');

      const firstCompile = await this.runSubprocess(
        runtime.resolvedPath!,
        [stdFlag, '-O0', '-pipe', ...pchArgs, tracedSrc, '-o', tracedBin],
        workDir,
        '',
        timeoutMs,
      );
      compileDurationMs += firstCompile.durationMs;

      if (isCpp && !pchDir && process.env.NODE_ENV !== 'test') {
        const cppPath = runtime.resolvedPath!;
        setTimeout(() => {
          void ensureCppBitsPchDir(cppPath, '-O0');
        }, 50);
      }

      if (firstCompile.timedOut) {
        return {
          jobId: req.jobId,
          languageId: langId,
          status: 'timed_out',
          steps: [],
          totalSteps: 0,
          truncatedTrace: false,
          stdout: '',
          stderr: '',
          compileOutput: [firstCompile.stderr, firstCompile.stdout].filter(Boolean).join('\n'),
          exitCode: firstCompile.exitCode,
          durationMs: compileDurationMs,
          runtimeUsed: runtime.version ?? runtime.detectedBinary,
          errorMessage: `Compilation exceeded timeout of ${timeoutMs} ms.`,
        };
      }

      if (firstCompile.exitCode === 0) {
        runBin = tracedBin;
        compileWarnings = firstCompile.stderr.trim();
        this.storeCachedDebugBinary(cacheKey, exeExt, tracedBin);
      } else {
        // Verify original source so syntax/type errors report unmodified clean line diagnostics
        fs.writeFileSync(origSrc, req.code, 'utf8');
        const origCompile = await this.runSubprocess(
          runtime.resolvedPath!,
          [stdFlag, '-O0', '-Wall', '-pipe', ...pchArgs, origSrc, '-o', origBin],
          workDir,
          '',
          timeoutMs,
        );
        compileDurationMs += origCompile.durationMs;

        if (origCompile.timedOut) {
          return {
            jobId: req.jobId,
            languageId: langId,
            status: 'timed_out',
            steps: [],
            totalSteps: 0,
            truncatedTrace: false,
            stdout: '',
            stderr: '',
            compileOutput: [origCompile.stderr, origCompile.stdout].filter(Boolean).join('\n'),
            exitCode: origCompile.exitCode,
            durationMs: compileDurationMs,
            runtimeUsed: runtime.version ?? runtime.detectedBinary,
            errorMessage: `Compilation exceeded timeout of ${timeoutMs} ms.`,
          };
        }

        if (origCompile.exitCode !== 0) {
          const msg = [origCompile.stderr, origCompile.stdout].filter(Boolean).join('\n').trim();
          return {
            jobId: req.jobId,
            languageId: langId,
            status: 'compile_error',
            steps: [],
            totalSteps: 0,
            truncatedTrace: false,
            stdout: '',
            stderr: '',
            compileOutput: msg || `Compiler exited with code ${origCompile.exitCode}`,
            exitCode: origCompile.exitCode,
            durationMs: compileDurationMs,
            runtimeUsed: runtime.version ?? runtime.detectedBinary,
            errorMessage: 'Compilation failed.',
          };
        }

        // Original code is valid: try line+stdout-only instrumentation if C++ var capture failed
        let compiledLineOnly = false;
        if (isCpp) {
          const lineOnlyInstrumented = instrumentCppOrCSource(req.code, true, headerName, false);
          fs.writeFileSync(tracedSrc, lineOnlyInstrumented, 'utf8');
          const lineCompile = await this.runSubprocess(
            runtime.resolvedPath!,
            [stdFlag, '-O0', '-pipe', ...pchArgs, tracedSrc, '-o', tracedBin],
            workDir,
            '',
            timeoutMs,
          );
          compileDurationMs += lineCompile.durationMs;
          compiledLineOnly = lineCompile.exitCode === 0;
        }

        if (compiledLineOnly) {
          runBin = tracedBin;
          compileWarnings = origCompile.stderr.trim();
          this.storeCachedDebugBinary(cacheKey, exeExt, tracedBin);
        } else {
          // Fallback to running original binary as single final output
          const fallbackRun = await this.runSubprocess(origBin, [], workDir, req.stdin, timeoutMs);
          return {
            jobId: req.jobId,
            languageId: langId,
            status: fallbackRun.exitCode === 0 ? 'succeeded' : 'runtime_error',
            steps: [
              {
                stepIndex: 0,
                line: 1,
                event: 'line',
                functionName: 'main',
                locals: [],
                stdout: fallbackRun.stdout,
                stderr: fallbackRun.stderr,
              },
            ],
            totalSteps: 1,
            truncatedTrace: false,
            stdout: fallbackRun.stdout,
            stderr: fallbackRun.stderr,
            compileOutput: origCompile.stderr.trim(),
            exitCode: fallbackRun.exitCode,
            durationMs: compileDurationMs + fallbackRun.durationMs,
            runtimeUsed: runtime.version ?? runtime.detectedBinary,
            errorMessage:
              fallbackRun.exitCode === 0 ? null : `Process exited with code ${fallbackRun.exitCode}`,
          };
        }
      }
    }

    const runOutcome = await this.runSubprocess(runBin, [], workDir, req.stdin, timeoutMs, traceEnv);

    const capturedStdout = fs.existsSync(stdoutCapturePath)
      ? fs.readFileSync(stdoutCapturePath, 'utf8')
      : runOutcome.stdout;
    const rawJsonl = fs.existsSync(traceJsonlPath)
      ? fs.readFileSync(traceJsonlPath, 'utf8')
      : '';

    const parsedSteps: DebugStep[] = [];
    const cppCallStack: Array<{ functionName: string; line: number }> = [];
    for (const lineStr of rawJsonl.split(/\r?\n/)) {
      if (!lineStr.trim()) continue;
      try {
        const rec = JSON.parse(lineStr) as {
          stepIndex: number;
          line: number;
          event: 'line' | 'call' | 'return' | 'exception';
          functionName: string;
          stdoutLen: number;
          locals: DebugVariable[];
        };
        const fn = rec.functionName ?? 'main';
        const line = rec.line;
        const ev = rec.event ?? 'line';
        const existingIdx = cppCallStack.findIndex((f) => f.functionName === fn);
        if (existingIdx >= 0) {
          cppCallStack.length = existingIdx + 1;
          cppCallStack[existingIdx].line = line;
        } else {
          cppCallStack.push({ functionName: fn, line });
        }
        const callStackSnapshot = cppCallStack.map((f, depth) => ({
          functionName: f.functionName,
          line: f.line,
          depth,
        }));
        if (ev === 'return' && cppCallStack.length > 1) {
          cppCallStack.pop();
        }
        const sliceLen = Math.max(0, Math.min(rec.stdoutLen ?? 0, capturedStdout.length));
        parsedSteps.push({
          stepIndex: parsedSteps.length,
          line,
          event: ev,
          functionName: fn,
          locals: rec.locals ?? [],
          callStack: callStackSnapshot,
          stdout: capturedStdout.slice(0, sliceLen),
          stderr: '',
        });
      } catch {
        // ignore malformed partial line
      }
    }

    // Ensure final stdout/stderr is visible on the last step if output flushed right on process exit
    if (parsedSteps.length > 0) {
      const last = parsedSteps[parsedSteps.length - 1];
      if (last.stdout.length < capturedStdout.length || runOutcome.stderr) {
        parsedSteps[parsedSteps.length - 1] = {
          ...last,
          stdout: capturedStdout,
          stderr: runOutcome.stderr,
        };
      }
    }

    const steps = computeChangedFlags(parsedSteps);
    const totalDuration = compileDurationMs + runOutcome.durationMs;

    if (runOutcome.timedOut) {
      return {
        jobId: req.jobId,
        languageId: langId,
        status: 'timed_out',
        steps,
        totalSteps: steps.length,
        truncatedTrace: steps.length >= MAX_DEBUG_STEPS,
        stdout: capturedStdout,
        stderr: runOutcome.stderr,
        compileOutput: compileWarnings,
        exitCode: runOutcome.exitCode,
        durationMs: totalDuration,
        runtimeUsed: runtime.version ?? runtime.detectedBinary,
        errorMessage: `Execution exceeded timeout of ${timeoutMs} ms.`,
      };
    }

    const succeeded = runOutcome.exitCode === 0;
    return {
      jobId: req.jobId,
      languageId: langId,
      status: succeeded ? 'succeeded' : 'runtime_error',
      steps,
      totalSteps: steps.length,
      truncatedTrace: steps.length >= MAX_DEBUG_STEPS,
      stdout: capturedStdout,
      stderr: runOutcome.stderr,
      compileOutput: compileWarnings,
      exitCode: runOutcome.exitCode,
      durationMs: totalDuration,
      runtimeUsed: runtime.version ?? runtime.detectedBinary,
      errorMessage: succeeded ? null : `Process exited with code ${runOutcome.exitCode}`,
    };
  }
}
