import JSCPP, { type JSCPPDebuggerVariable } from 'JSCPP';
import { LANGUAGES } from '../data/languages';
import type {
  DebugStep,
  DebugTraceResult,
  DebugVariable,
  ExecutionRequest,
  ExecutionResult,
  RuntimeStatus,
} from '../types/ide';

const BROWSER_BUILTIN_LANGUAGES = new Set(['c', 'cpp', 'python']);
const MAX_BROWSER_STEPS = 400;

interface SkulptGlobal {
  python3: unknown;
  builtinFiles?: { files?: Record<string, string> };
  configure: (opts: Record<string, unknown>) => void;
  importMainWithBody: (
    name: string,
    dumpJS: boolean,
    body: string,
    canSuspend: boolean,
  ) => unknown;
  misceval: {
    asyncToPromise: (fn: () => unknown) => Promise<unknown>;
  };
  execLimit?: number;
  timeoutMsg?: () => string;
}

declare global {
  interface Window {
    Sk?: SkulptGlobal;
  }
}

let jscppIncludesReady = false;
function ensureJscppIncludes(): void {
  if (jscppIncludesReady) return;
  jscppIncludesReady = true;
  const inc = JSCPP.includes;
  const coreNames = ['iostream', 'cstdio', 'cmath', 'cstring', 'cstdlib', 'cctype', 'iomanip'];
  inc.bits_stdcpp = {
    load(rt: unknown) {
      for (const name of coreNames) {
        inc[name]?.load(rt);
      }
    },
  };
}

function preprocessCppForBrowser(code: string): string {
  return code
    .replace(/^(\s*#include)\s*</gm, '$1 <')
    .replace(/<bits\/stdc\+\+\.h>/g, '<bits_stdcpp>');
}

let skulptLoadPromise: Promise<SkulptGlobal> | null = null;

function loadScriptTag(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-cf-runtime="${src}"]`);
    if (existing) {
      if (existing.getAttribute('data-loaded') === '1') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error(`Failed to load runtime script ${src}`)),
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.setAttribute('data-cf-runtime', src);
    script.onload = () => {
      script.setAttribute('data-loaded', '1');
      resolve();
    };
    script.onerror = () => {
      reject(new Error(`Failed to load built-in runtime script (${src}).`));
    };
    document.head.appendChild(script);
  });
}

function preloadScriptAsset(src: string): void {
  if (typeof document === 'undefined') return;
  if (document.querySelector(`link[rel="preload"][href="${src}"], script[data-cf-runtime="${src}"]`)) {
    return;
  }
  const link = document.createElement('link');
  link.rel = 'preload';
  link.as = 'script';
  link.href = src;
  document.head.appendChild(link);
}

async function ensureSkulpt(): Promise<SkulptGlobal> {
  if (typeof window !== 'undefined' && window.Sk?.builtinFiles?.files) {
    return window.Sk;
  }
  if (skulptLoadPromise) return skulptLoadPromise;

  skulptLoadPromise = (async () => {
    preloadScriptAsset('/runtimes/skulpt-stdlib.js');
    await loadScriptTag('/runtimes/skulpt.min.js');
    await loadScriptTag('/runtimes/skulpt-stdlib.js');
    if (!window.Sk) {
      throw new Error('Built-in Python engine failed to initialize.');
    }
    return window.Sk;
  })().catch((err) => {
    skulptLoadPromise = null;
    throw err;
  });

  return skulptLoadPromise;
}

export function prewarmBrowserRuntimes(options?: { includePython?: boolean }): void {
  ensureJscppIncludes();
  if (options?.includePython !== false && typeof window !== 'undefined' && typeof document !== 'undefined') {
    void ensureSkulpt().catch(() => {
      // Ignore background prewarm failures (e.g. partial asset cache or headless env)
    });
  }
}

export function isBrowserBuiltinLanguage(languageId: string): boolean {
  return BROWSER_BUILTIN_LANGUAGES.has(languageId);
}

const BROWSER_DOWNLOADED_RUNTIMES_KEY = 'codeforge_browser_downloaded_runtimes_v1';

interface DownloadedRuntimeRecord {
  filename: string;
  osLabel: string;
  url: string;
  downloadedAt: string;
}

function readDownloadedRuntimes(): Record<string, DownloadedRuntimeRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(BROWSER_DOWNLOADED_RUNTIMES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, DownloadedRuntimeRecord>) : {};
  } catch {
    return {};
  }
}

export function markBrowserRuntimeDownloaded(
  languageId: string,
  info: { filename: string; osLabel: string; url: string },
): RuntimeStatus {
  const records = readDownloadedRuntimes();
  records[languageId] = {
    ...info,
    downloadedAt: new Date().toISOString(),
  };
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(BROWSER_DOWNLOADED_RUNTIMES_KEY, JSON.stringify(records));
    }
  } catch {
    // ignore storage quota errors
  }
  return getBrowserBuiltinRuntimes().find((r) => r.languageId === languageId)!;
}

export function unmarkBrowserRuntimeDownloaded(languageId: string): RuntimeStatus {
  const records = readDownloadedRuntimes();
  delete records[languageId];
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(BROWSER_DOWNLOADED_RUNTIMES_KEY, JSON.stringify(records));
    }
  } catch {
    // ignore storage quota errors
  }
  return getBrowserBuiltinRuntimes().find((r) => r.languageId === languageId)!;
}

export function getBrowserBuiltinRuntimes(): RuntimeStatus[] {
  const checkedAt = new Date().toISOString();
  const downloadedMap = readDownloadedRuntimes();
  return LANGUAGES.map((lang) => {
    if (lang.id === 'cpp') {
      return {
        languageId: 'cpp',
        status: 'ready',
        detectedBinary: 'Built-in C++',
        resolvedPath: 'Built-in Engine',
        version: 'Built-in Offline C++ Engine',
        customPath: null,
        missingDependency: null,
        checkedAt,
      };
    }
    if (lang.id === 'python') {
      return {
        languageId: 'python',
        status: 'ready',
        detectedBinary: 'Built-in Python',
        resolvedPath: 'Built-in Engine',
        version: 'Built-in Offline Python 3 Engine',
        customPath: null,
        missingDependency: null,
        checkedAt,
      };
    }
    if (lang.id === 'c') {
      return {
        languageId: 'c',
        status: 'ready',
        detectedBinary: 'Built-in C',
        resolvedPath: 'Built-in Engine',
        version: 'Built-in Offline C Engine',
        customPath: null,
        missingDependency: null,
        checkedAt,
      };
    }
    const downloaded = downloadedMap[lang.id];
    if (downloaded) {
      return {
        languageId: lang.id,
        status: 'installed',
        detectedBinary: lang.binaries[0] ?? lang.id,
        resolvedPath: downloaded.filename,
        version: `Downloaded (${downloaded.osLabel})`,
        customPath: null,
        missingDependency: null,
        checkedAt,
      };
    }
    return {
      languageId: lang.id,
      status: 'not_installed',
      detectedBinary: null,
      resolvedPath: null,
      version: null,
      customPath: null,
      missingDependency: `Missing runtime: ${lang.binaries.join(' or ')} — click Install to download`,
      checkedAt,
    };
  });
}

function formatJscppError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function mapJscppVars(
  rawVars: JSCPPDebuggerVariable[] | undefined,
  prevMap: Map<string, string>,
): DebugVariable[] {
  if (!Array.isArray(rawVars)) return [];
  const locals: DebugVariable[] = [];
  for (const entry of rawVars) {
    if (!entry || !entry.name) continue;
    const valStr =
      typeof entry.value === 'object' && entry.value !== null
        ? JSON.stringify(entry.value)
        : String(entry.value ?? '');
    const typeStr = String(entry.type ?? 'auto');
    const prev = prevMap.get(entry.name);
    locals.push({
      name: entry.name,
      type: typeStr,
      value: valStr,
      changed: prev !== undefined && prev !== valStr,
    });
  }
  return locals;
}

export async function executeInBrowser(request: ExecutionRequest): Promise<ExecutionResult> {
  const started = performance.now();
  const timeoutMs = Math.min(Math.max(request.timeoutMs || 10000, 1000), 30000);

  if (request.languageId === 'cpp' || request.languageId === 'c') {
    ensureJscppIncludes();
    let stdout = '';
    let inputConsumed = false;
    const preparedCode = preprocessCppForBrowser(request.code);

    try {
      const exitCode = JSCPP.run(preparedCode, request.stdin ?? '', {
        maxTimeout: timeoutMs,
        unsigned_overflow: 'warn',
        stdio: {
          drain() {
            if (inputConsumed) return null;
            inputConsumed = true;
            return request.stdin ?? '';
          },
          write(chunk: string) {
            stdout += chunk;
          },
        },
      });

      const codeNum = typeof exitCode === 'number' ? exitCode : 0;
      return {
        jobId: request.jobId,
        languageId: request.languageId,
        status: codeNum === 0 ? 'succeeded' : 'runtime_error',
        phase: 'run',
        stdout,
        stderr: '',
        compileOutput: '',
        exitCode: codeNum,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        compileDurationMs: 1,
        truncated: false,
        runtimeUsed: request.languageId === 'cpp' ? 'Built-in C++' : 'Built-in C',
        errorMessage: null,
      };
    } catch (err) {
      const msg = formatJscppError(err);
      const isTimeout = /time limit exceeded/i.test(msg);
      const isParse = /parsing failure|syntax|expected|undeclared|not defined/i.test(msg);
      return {
        jobId: request.jobId,
        languageId: request.languageId,
        status: isTimeout ? 'timed_out' : isParse ? 'compile_error' : 'runtime_error',
        phase: isParse ? 'compile' : 'run',
        stdout,
        stderr: isParse ? '' : msg,
        compileOutput: isParse ? msg : '',
        exitCode: isTimeout ? null : 1,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        compileDurationMs: 0,
        truncated: false,
        runtimeUsed: request.languageId === 'cpp' ? 'Built-in C++' : 'Built-in C',
        errorMessage: isTimeout
          ? `Execution timed out after ${timeoutMs} ms.`
          : msg,
      };
    }
  }

  if (request.languageId === 'python') {
    const Sk = await ensureSkulpt();
    let stdout = '';
    const stdinLines = (request.stdin ?? '').split(/\r?\n/);

    Sk.execLimit = timeoutMs;
    Sk.configure({
      output: (text: string) => {
        stdout += text;
      },
      read: (filename: string) => {
        const files = Sk.builtinFiles?.files;
        if (!files || !files[filename]) {
          throw new Error(`Built-in Python library file not found: ${filename}`);
        }
        return files[filename];
      },
      inputfun: () => (stdinLines.length > 0 ? (stdinLines.shift() ?? '') : ''),
      inputfunTakesPrompt: false,
      __future__: Sk.python3,
    });

    try {
      await Sk.misceval.asyncToPromise(() =>
        Sk.importMainWithBody('<stdin>', false, request.code, true),
      );
      return {
        jobId: request.jobId,
        languageId: 'python',
        status: 'succeeded',
        phase: 'run',
        stdout,
        stderr: '',
        compileOutput: '',
        exitCode: 0,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        compileDurationMs: 0,
        truncated: false,
        runtimeUsed: 'Built-in Python',
        errorMessage: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = /time limit exceeded/i.test(msg);
      return {
        jobId: request.jobId,
        languageId: 'python',
        status: isTimeout ? 'timed_out' : 'runtime_error',
        phase: 'run',
        stdout,
        stderr: msg,
        compileOutput: '',
        exitCode: isTimeout ? null : 1,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        compileDurationMs: 0,
        truncated: false,
        runtimeUsed: 'Built-in Python',
        errorMessage: isTimeout ? `Execution timed out after ${timeoutMs} ms.` : null,
      };
    }
  }

  return {
    jobId: request.jobId,
    languageId: request.languageId,
    status: 'runtime_error',
    phase: 'validation',
    stdout: '',
    stderr: '',
    compileOutput: '',
    exitCode: null,
    durationMs: 0,
    compileDurationMs: 0,
    truncated: false,
    runtimeUsed: null,
    errorMessage: `${request.languageId} requires the local CodeForge server or native desktop app to run.`,
  };
}

export async function debugInBrowser(request: ExecutionRequest): Promise<DebugTraceResult> {
  const started = performance.now();

  if (request.languageId === 'cpp' || request.languageId === 'c') {
    ensureJscppIncludes();
    let stdout = '';
    let inputConsumed = false;
    const preparedCode = preprocessCppForBrowser(request.code);

    try {
      const dbg = JSCPP.run(preparedCode, request.stdin ?? '', {
        debug: true,
        maxTimeout: request.timeoutMs || 10000,
        unsigned_overflow: 'warn',
        stdio: {
          drain() {
            if (inputConsumed) return null;
            inputConsumed = true;
            return request.stdin ?? '';
          },
          write(chunk: string) {
            stdout += chunk;
          },
        },
      });

      const steps: DebugStep[] = [];
      let prevVarMap = new Map<string, string>();
      let truncated = false;

      while (true) {
        const node = dbg.nextNode();
        const lineNum = node?.sLine ?? 1;
        const locals = mapJscppVars(dbg.variable?.(), prevVarMap);
        prevVarMap = new Map(locals.map((v) => [v.name, v.value]));

        steps.push({
          stepIndex: steps.length,
          line: lineNum,
          functionName: 'main',
          event: 'line',
          stdout,
          stderr: '',
          locals,
        });

        if (steps.length >= MAX_BROWSER_STEPS) {
          truncated = true;
          break;
        }
        const status = dbg.next();
        if (status !== false) break;
      }

      if (steps.length > 0) {
        steps[steps.length - 1] = {
          ...steps[steps.length - 1],
          stdout,
        };
      }

      return {
        jobId: request.jobId,
        languageId: request.languageId,
        status: 'succeeded',
        steps,
        totalSteps: steps.length,
        truncatedTrace: truncated,
        stdout,
        stderr: '',
        compileOutput: '',
        exitCode: 0,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        runtimeUsed: request.languageId === 'cpp' ? 'Built-in C++' : 'Built-in C',
        errorMessage: null,
      };
    } catch (err) {
      const msg = formatJscppError(err);
      return {
        jobId: request.jobId,
        languageId: request.languageId,
        status: 'compile_error',
        steps: [],
        totalSteps: 0,
        truncatedTrace: false,
        stdout,
        stderr: '',
        compileOutput: msg,
        exitCode: 1,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        runtimeUsed: request.languageId === 'cpp' ? 'Built-in C++' : 'Built-in C',
        errorMessage: msg,
      };
    }
  }

  if (request.languageId === 'python') {
    const res = await executeInBrowser(request);
    const firstNonEmptyLine =
      request.code
        .split('\n')
        .findIndex((l) => l.trim() && !l.trim().startsWith('#')) + 1 || 1;
    const steps: DebugStep[] =
      res.status === 'succeeded'
        ? [
            {
              stepIndex: 0,
              line: firstNonEmptyLine,
              functionName: '<module>',
              event: 'return',
              stdout: res.stdout,
              stderr: res.stderr,
              locals: [],
            },
          ]
        : [];
    return {
      jobId: request.jobId,
      languageId: 'python',
      status: res.status === 'succeeded' ? 'succeeded' : 'runtime_error',
      steps,
      totalSteps: steps.length,
      truncatedTrace: false,
      stdout: res.stdout,
      stderr: res.stderr,
      compileOutput: res.compileOutput,
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      runtimeUsed: 'Built-in Python',
      errorMessage: res.errorMessage,
    };
  }

  return {
    jobId: request.jobId,
    languageId: request.languageId,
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
    errorMessage: `${request.languageId} debugging requires the local CodeForge server.`,
  };
}
