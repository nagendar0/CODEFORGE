import JSCPP from 'JSCPP';
import { LANGUAGES } from '../data/languages';
import {
  CPP_STDLIB_EXTRA_GLOBAL_KEYS,
  formatCppStlTypeName,
  formatCppStlValue,
  installCppStlIncludes,
  preprocessCppWithStl,
  type StlTypeSpec,
} from './cppStlSupport';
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

interface SkulptSuspensionFrame {
  $lineno?: number;
  $filename?: string;
  $loc?: Record<string, unknown>;
  $gbl?: Record<string, unknown>;
  $tmps?: Record<string, unknown>;
  $blk?: unknown;
  child?: SkulptSuspensionFrame | null;
  resume?: () => unknown;
}

interface SkulptGlobal {
  python3: unknown;
  builtinFiles?: { files?: Record<string, string> };
  builtin?: {
    func?: new (...args: unknown[]) => unknown;
  };
  ffi?: {
    remapToJs?: (val: unknown) => unknown;
  };
  configure: (opts: Record<string, unknown>) => void;
  importMainWithBody: (
    name: string,
    dumpJS: boolean,
    body: string,
    canSuspend: boolean,
  ) => unknown;
  misceval: {
    asyncToPromise: (
      fn: () => unknown,
      suspHandlers?: Record<string, (susp: SkulptSuspensionFrame) => Promise<unknown>>,
    ) => Promise<unknown>;
    objectRepr?: (val: unknown) => { v?: string } | string;
  };
  execLimit?: number;
  timeoutMsg?: () => string;
}

const PYTHON_SKIP_GLOBALS = new Set([
  '__name__',
  '__doc__',
  '__package__',
  '__loader__',
  '__spec__',
  '__file__',
  '__cached__',
  '__builtins__',
  'sys',
  'math',
  'heapq',
  'collections',
  'itertools',
  'functools',
  'bisect',
  're',
  'random',
  'json',
  'string',
]);

function inferPythonFrameName(lines: string[], lineno: number, isModuleFrame: boolean): string {
  if (isModuleFrame) return '<module>';
  const zeroIdx = Math.min(Math.max(0, lineno - 1), lines.length - 1);
  const currentLine = lines[zeroIdx] ?? '';
  const curIndent = (currentLine.match(/^(\s*)/)?.[1].length ?? 0);

  for (let idx = zeroIdx; idx >= 0; idx--) {
    const raw = lines[idx];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = raw.match(/^(\s*)/)?.[1].length ?? 0;
    const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
    if (defMatch && (idx === zeroIdx || indent < curIndent || indent === 0)) {
      return defMatch[1];
    }
    if (indent === 0 && !trimmed.startsWith('@') && !defMatch) {
      break;
    }
  }
  return 'function';
}

function formatPythonValueSafely(
  Sk: SkulptGlobal,
  val: unknown,
): { value: string; type: string; skip?: boolean } {
  if (val === null || val === undefined) {
    return { value: 'None', type: 'NoneType' };
  }
  if (typeof val === 'object') {
    const obj = val as {
      tp$name?: string;
      func_code?: unknown;
      im_func?: unknown;
      ob$type?: { tp$name?: string };
    };
    const tpName = obj.tp$name || obj.ob$type?.tp$name || '';
    if (
      tpName === 'function' ||
      tpName === 'builtin_function_or_method' ||
      tpName === 'type' ||
      tpName === 'module' ||
      obj.func_code !== undefined ||
      obj.im_func !== undefined
    ) {
      return { value: '', type: tpName || 'function', skip: true };
    }
    try {
      if (Sk.ffi?.remapToJs) {
        const jsVal = Sk.ffi.remapToJs(val);
        if (jsVal === null) return { value: 'None', type: 'NoneType' };
        if (typeof jsVal === 'boolean') return { value: jsVal ? 'True' : 'False', type: 'bool' };
        if (typeof jsVal === 'number') {
          return {
            value: String(jsVal),
            type: tpName || (Number.isInteger(jsVal) ? 'int' : 'float'),
          };
        }
        if (typeof jsVal === 'string') {
          const clipped = jsVal.length > 96 ? `${jsVal.slice(0, 93)}...` : jsVal;
          return { value: JSON.stringify(clipped), type: 'str' };
        }
        if (Array.isArray(jsVal)) {
          const preview = jsVal.slice(0, 24).map((x) =>
            typeof x === 'string' ? JSON.stringify(x) : x === null ? 'None' : String(x),
          );
          const suffix = jsVal.length > 24 ? ', ...' : '';
          return {
            value: `[${preview.join(', ')}${suffix}]`,
            type: tpName || 'list',
          };
        }
        if (typeof jsVal === 'object') {
          const jsonStr = JSON.stringify(jsVal);
          const clipped = jsonStr.length > 100 ? `${jsonStr.slice(0, 97)}...` : jsonStr;
          return { value: clipped, type: tpName || 'dict' };
        }
      }
    } catch {
      // Fallback to objectRepr
    }
    try {
      const repr = Sk.misceval?.objectRepr?.(val);
      const reprStr = typeof repr === 'string' ? repr : repr?.v;
      if (reprStr) {
        const clipped = reprStr.length > 100 ? `${reprStr.slice(0, 97)}...` : reprStr;
        return { value: clipped, type: tpName || 'object' };
      }
    } catch {
      // ignore repr failures
    }
    return { value: `<${tpName || 'object'}>`, type: tpName || 'object' };
  }
  return { value: String(val), type: typeof val };
}

function extractPythonFrameVariables(
  Sk: SkulptGlobal,
  activeFrame: SkulptSuspensionFrame,
  moduleFrame: SkulptSuspensionFrame,
  prevMap: Map<string, string>,
): DebugVariable[] {
  const vars: DebugVariable[] = [];
  const seen = new Set<string>();

  const collectFromBag = (bag: Record<string, unknown> | undefined, skipBuiltins: boolean) => {
    if (!bag || typeof bag !== 'object') return;
    for (const [name, rawVal] of Object.entries(bag)) {
      if (seen.has(name)) continue;
      if (name.startsWith('$') || name.startsWith('__')) continue;
      if (skipBuiltins && PYTHON_SKIP_GLOBALS.has(name)) continue;
      const formatted = formatPythonValueSafely(Sk, rawVal);
      if (formatted.skip) continue;
      seen.add(name);
      const prevVal = prevMap.get(name);
      vars.push({
        name,
        value: formatted.value,
        type: formatted.type,
        changed: prevVal !== undefined && prevVal !== formatted.value,
      });
    }
  };

  if (activeFrame !== moduleFrame) {
    collectFromBag(activeFrame.$loc, true);
    collectFromBag(activeFrame.$tmps, true);
  }
  collectFromBag(moduleFrame.$loc, true);
  if (activeFrame === moduleFrame) {
    collectFromBag(activeFrame.$tmps, true);
  }

  return vars.slice(0, 40);
}

interface CppFunctionRange {
  name: string;
  startLine: number;
  endLine: number;
}

function extractCppFunctionRanges(code: string): CppFunctionRange[] {
  const lines = code.split('\n');
  const ranges: CppFunctionRange[] = [];
  const skipNames = new Set(['if', 'for', 'while', 'switch', 'catch', 'else', 'sizeof']);

  let braceDepth = 0;
  let pendingName: string | null = null;
  let pendingStartLine = 1;
  let activeFn: CppFunctionRange | null = null;

  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const lineNum = idx + 1;
    const cleaned = raw.replace(/\/\/.*$/, '').replace(/"(?:\\.|[^"])*"/g, '""');

    if (braceDepth === 0 && !cleaned.trimStart().startsWith('#')) {
      const m = cleaned.match(/\b([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const)?\s*(\{)?\s*$/);
      if (m && !skipNames.has(m[1])) {
        pendingName = m[1];
        pendingStartLine = lineNum;
      }
    }

    for (const ch of cleaned) {
      if (ch === '{') {
        if (braceDepth === 0 && pendingName) {
          activeFn = { name: pendingName, startLine: pendingStartLine, endLine: lineNum };
          pendingName = null;
        }
        braceDepth++;
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        if (braceDepth === 0 && activeFn) {
          activeFn.endLine = lineNum;
          ranges.push(activeFn);
          activeFn = null;
        }
      }
    }
  }

  if (activeFn) {
    activeFn.endLine = lines.length;
    ranges.push(activeFn);
  }

  return ranges;
}

function resolveCppFunctionAtLine(ranges: CppFunctionRange[], line: number): string {
  for (const r of ranges) {
    if (line >= r.startLine && line <= r.endLine) {
      return r.name;
    }
  }
  return 'main';
}

declare global {
  interface Window {
    Sk?: SkulptGlobal;
  }
}

let activeCppStlSpecs: Map<string, StlTypeSpec> | null = null;

function ensureJscppIncludes(): void {
  installCppStlIncludes(
    JSCPP as unknown as { includes: Record<string, { load: (rt: unknown) => void }> },
    () => activeCppStlSpecs,
  );
}

function preprocessCppForBrowser(code: string): {
  code: string;
  specs: Map<string, StlTypeSpec>;
} {
  return preprocessCppWithStl(code);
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

function getLoadedSkulpt(): SkulptGlobal | undefined {
  if (typeof window !== 'undefined' && window.Sk?.builtinFiles?.files) {
    return window.Sk;
  }
  const g = globalThis as unknown as { Sk?: SkulptGlobal };
  if (g.Sk?.builtinFiles?.files) {
    return g.Sk;
  }
  return undefined;
}

async function evalScriptInWorker(srcUrl: string): Promise<void> {
  const g = globalThis as unknown as { window?: unknown };
  if (typeof g.window === 'undefined') {
    g.window = globalThis;
  }
  const resp = await fetch(srcUrl);
  if (!resp.ok) {
    throw new Error(`Failed to fetch runtime script (${srcUrl}): HTTP ${resp.status}`);
  }
  const code = await resp.text();
  // eslint-disable-next-line no-eval
  (0, eval)(code);
}

async function ensureSkulpt(origin?: string): Promise<SkulptGlobal> {
  const existing = getLoadedSkulpt();
  if (existing) {
    return existing;
  }
  if (typeof document === 'undefined') {
    if (typeof fetch === 'function' && typeof self !== 'undefined') {
      if (skulptLoadPromise) return skulptLoadPromise;
      const base = origin || (typeof location !== 'undefined' ? location.origin : '');
      const skUrl = base ? new URL('/runtimes/skulpt.min.js', base).toString() : '/runtimes/skulpt.min.js';
      const stdUrl = base
        ? new URL('/runtimes/skulpt-stdlib.js', base).toString()
        : '/runtimes/skulpt-stdlib.js';
      skulptLoadPromise = (async () => {
        await evalScriptInWorker(skUrl);
        await evalScriptInWorker(stdUrl);
        const loaded = getLoadedSkulpt();
        if (!loaded) {
          throw new Error('Built-in Python engine failed to initialize in worker.');
        }
        return loaded;
      })().catch((err) => {
        skulptLoadPromise = null;
        throw err;
      });
      return skulptLoadPromise;
    }
    throw new Error('Built-in Python engine is only initialized in a DOM or preloaded Skulpt context.');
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

export function prewarmBrowserRuntimesDirect(options?: {
  includePython?: boolean;
  origin?: string;
}): void {
  ensureJscppIncludes();
  if (options?.includePython !== false) {
    void ensureSkulpt(options?.origin).catch(() => {
      // Ignore background prewarm failures (e.g. partial asset cache or headless env)
    });
  }
}

export function prewarmBrowserRuntimes(options?: { includePython?: boolean }): void {
  ensureJscppIncludes();
  if (typeof Worker !== 'undefined' && typeof window !== 'undefined') {
    const worker = getOrCreateRuntimeWorker();
    if (worker) {
      worker.postMessage({
        type: 'prewarm',
        includePython: options?.includePython !== false,
        origin: window.location.origin,
      });
      return;
    }
  }
  if (options?.includePython !== false && typeof window !== 'undefined' && typeof document !== 'undefined') {
    void ensureSkulpt().catch(() => {
      // Ignore background prewarm failures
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

interface SkulptStdinState {
  raw: string;
  pos: number;
}

const activeSkulptStdin = new WeakMap<object, SkulptStdinState>();
const patchedSkulptPrototypes = new WeakSet<object>();

function ensureSkulptEofError(Sk: unknown): void {
  const skAny = Sk as unknown as {
    builtin: Record<string, unknown> & { Exception?: (...args: unknown[]) => unknown };
    builtins?: Record<string, unknown>;
    abstr?: {
      buildNativeClass?: (
        name: string,
        opts: { base: unknown; constructor: (...args: unknown[]) => void },
      ) => unknown;
    };
  };
  if (skAny.builtin.EOFError) return;
  const BaseExc = skAny.builtin.Exception;
  const buildNative = skAny.abstr?.buildNativeClass;
  if (typeof BaseExc === 'function' && typeof buildNative === 'function') {
    const EofCtor = buildNative('EOFError', {
      base: BaseExc,
      constructor: function (this: unknown, ...args: unknown[]) {
        (BaseExc as (...a: unknown[]) => unknown).apply(this, args);
      },
    });
    skAny.builtin.EOFError = EofCtor;
    if (skAny.builtins) {
      skAny.builtins.EOFError = EofCtor;
    }
  }
}

function readSkulptStdinLine(state: SkulptStdinState): string {
  if (state.pos >= state.raw.length) return '';
  const nlIdx = state.raw.indexOf('\n', state.pos);
  if (nlIdx === -1) {
    const rest = state.raw.slice(state.pos);
    state.pos = state.raw.length;
    return rest;
  }
  const line = state.raw.slice(state.pos, nlIdx + 1);
  state.pos = nlIdx + 1;
  return line;
}

function configureSkulptStdin(Sk: unknown, stdin: string | undefined): () => string {
  ensureSkulptEofError(Sk);
  const skKey = Sk as object;
  const state: SkulptStdinState = {
    raw: (stdin ?? '').replace(/\r\n/g, '\n'),
    pos: 0,
  };
  activeSkulptStdin.set(skKey, state);

  const skAny = Sk as unknown as {
    builtin: {
      file: {
        $readline?: (self: { fileno?: number }, ...args: unknown[]) => unknown;
        prototype: {
          read?: unknown;
          readline?: unknown;
          readlines?: unknown;
        };
      };
      func: new (fn: (...args: unknown[]) => unknown) => unknown;
      str: new (v: string) => unknown;
      list: new (items: unknown[]) => unknown;
      EOFError?: new (msg: string) => Error;
    };
    ffi: { remapToJs: (v: unknown) => unknown };
  };

  if (!patchedSkulptPrototypes.has(skKey)) {
    patchedSkulptPrototypes.add(skKey);
    const fileCtor = skAny.builtin.file;
    const origRead = fileCtor.prototype.read as { meth?: (...args: unknown[]) => unknown } | ((...args: unknown[]) => unknown);
    const origReadlines = fileCtor.prototype.readlines;
    const origDollarReadline = fileCtor.$readline;

    fileCtor.prototype.read = new skAny.builtin.func(function (...args: unknown[]) {
      const self = args[0] as { fileno?: number } | undefined;
      const sizeArg = args[1];
      if (self?.fileno === 0) {
        const st = activeSkulptStdin.get(skKey);
        if (!st || st.pos >= st.raw.length) return new skAny.builtin.str('');
        const rawSize = sizeArg === undefined ? -1 : Number(skAny.ffi.remapToJs(sizeArg));
        if (!Number.isFinite(rawSize) || rawSize < 0) {
          const out = st.raw.slice(st.pos);
          st.pos = st.raw.length;
          return new skAny.builtin.str(out);
        }
        const out = st.raw.slice(st.pos, st.pos + rawSize);
        st.pos = Math.min(st.raw.length, st.pos + rawSize);
        return new skAny.builtin.str(out);
      }
      if (typeof origRead === 'function') return origRead(self, sizeArg);
      const fn = (origRead as { meth?: (...a: unknown[]) => unknown })?.meth;
      if (typeof fn === 'function') return fn(self, sizeArg);
      return new skAny.builtin.str('');
    });

    fileCtor.$readline = function (self: { fileno?: number }, ...args: unknown[]) {
      if (self?.fileno === 0) {
        const st = activeSkulptStdin.get(skKey);
        return new skAny.builtin.str(st ? readSkulptStdinLine(st) : '');
      }
      return origDollarReadline ? origDollarReadline(self, ...args) : new skAny.builtin.str('');
    };

    fileCtor.prototype.readline = new skAny.builtin.func(function (...args: unknown[]) {
      const self = args[0] as { fileno?: number };
      return fileCtor.$readline?.(self);
    });

    fileCtor.prototype.readlines = new skAny.builtin.func(function (...args: unknown[]) {
      const self = args[0] as { fileno?: number } | undefined;
      if (self?.fileno === 0) {
        const st = activeSkulptStdin.get(skKey);
        const lines: unknown[] = [];
        if (st) {
          while (st.pos < st.raw.length) {
            lines.push(new skAny.builtin.str(readSkulptStdinLine(st)));
          }
        }
        return new skAny.builtin.list(lines);
      }
      const origFn =
        typeof origReadlines === 'function'
          ? origReadlines
          : (origReadlines as { meth?: (...a: unknown[]) => unknown })?.meth;
      return typeof origFn === 'function' ? origFn(self) : new skAny.builtin.list([]);
    });

    // Ensure `input()` raises EOFError on exhausted stdin and strips a single trailing '\n',
    // while `sys.stdin.readline()` returns '' on EOF and keeps '\n' (matching CPython).
    const skBuiltinAny = skAny.builtin as unknown as Record<string, unknown>;
    const skBuiltinsObj = (Sk as unknown as { builtins?: Record<string, unknown> }).builtins;
    const origRawInput = skBuiltinAny.raw_input as ((prompt?: unknown) => unknown) | undefined;
    const patchedInputImpl = function (prompt?: unknown) {
      const st = activeSkulptStdin.get(skKey);
      if (st) {
        if (prompt !== undefined && prompt !== null) {
          const promptStr = String(skAny.ffi.remapToJs(prompt) ?? '');
          const skOutput = (Sk as unknown as { output?: (s: string) => void }).output;
          if (promptStr && typeof skOutput === 'function') {
            skOutput(promptStr);
          }
        }
        const line = readSkulptStdinLine(st);
        if (line === '') {
          const EofCtor = skAny.builtin.EOFError;
          if (EofCtor) throw new EofCtor('EOF when reading a line');
          throw new Error('EOFError: EOF when reading a line');
        }
        return new skAny.builtin.str(line.endsWith('\n') ? line.slice(0, -1) : line);
      }
      return origRawInput ? origRawInput(prompt) : new skAny.builtin.str('');
    };
    skBuiltinAny.raw_input = patchedInputImpl;
    skBuiltinAny.input = patchedInputImpl;
    if (skBuiltinsObj) {
      skBuiltinsObj.input = new skAny.builtin.func(patchedInputImpl);
      if ('raw_input' in skBuiltinsObj) {
        skBuiltinsObj.raw_input = skBuiltinsObj.input;
      }
    }
  }

  return () => {
    const st = activeSkulptStdin.get(skKey);
    if (!st) return '';
    const line = readSkulptStdinLine(st);
    if (line === '') {
      const EofCtor = skAny.builtin.EOFError;
      if (EofCtor) throw new EofCtor('EOF when reading a line');
      throw new Error('EOFError: EOF when reading a line');
    }
    return line.endsWith('\n') ? line.slice(0, -1) : line;
  };
}

interface JscppRuntimeValue {
  t?: unknown;
  v?: unknown;
}

interface JscppRuntimeScope {
  variables?: Record<string, unknown>;
}

interface JscppRuntimeLike {
  scope?: JscppRuntimeScope[];
  makeTypeString?: (t: unknown) => string;
  makeValueString?: (val: unknown, options?: Record<string, unknown>) => string;
  isPrimitiveType?: (val: unknown) => boolean;
  isPointerType?: (val: unknown) => boolean;
  isNormalPointerType?: (val: unknown) => boolean;
  isArrayType?: (val: unknown) => boolean;
  isFunctionType?: (t: unknown) => boolean;
  isClassType?: (val: unknown) => boolean;
}

const JSCPP_STDLIB_GLOBAL_KEYS = new Set([
  'cin',
  'cout',
  'endl',
  'NULL',
  'RAND_MAX',
  'fixed',
  'setprecision',
  'setw',
  'setfill',
  'main',
  ...CPP_STDLIB_EXTRA_GLOBAL_KEYS,
]);

function isValidJscppValue(val: unknown): val is JscppRuntimeValue & { t: unknown; v: unknown } {
  return Boolean(val && typeof val === 'object' && 't' in val && 'v' in val);
}

function formatJscppValueSafely(
  rt: JscppRuntimeLike,
  val: unknown,
  depth = 0,
): string {
  if (val === null || val === undefined) return 'nullptr';
  if (typeof val !== 'object') return String(val);
  if (!isValidJscppValue(val) || val.t === null || val.t === undefined) {
    return 'uninitialized';
  }
  if (depth > 2) return '...';

  try {
    if (typeof val.t === 'object' && rt.isFunctionType?.(val.t)) {
      return '<function>';
    }

    if (typeof val.t === 'object' && rt.isNormalPointerType?.(val)) {
      const ptrObj = val.v as { target?: unknown } | null | undefined;
      if (!ptrObj || ptrObj.target === null || ptrObj.target === undefined) {
        return 'nullptr';
      }
      if (depth >= 1) return '->...';
      return `-> ${formatJscppValueSafely(rt, ptrObj.target, depth + 1)}`;
    }

    if (typeof val.t === 'object' && rt.isArrayType?.(val)) {
      const arrObj = val.v as { position?: number; target?: unknown[] } | null | undefined;
      if (!arrObj || !Array.isArray(arrObj.target)) {
        return '[]';
      }
      const eleType = (val.t as { eleType?: { name?: string } }).eleType;
      if (eleType?.name === 'char') {
        try {
          if (typeof rt.makeValueString === 'function') {
            return rt.makeValueString(val, { noPointer: true, noArray: true });
          }
        } catch {
          // fall through to manual char array formatting
        }
      }
      const start = Math.max(0, Number(arrObj.position ?? 0));
      const slice = arrObj.target.slice(start, start + 24);
      const formatted = slice.map((item) =>
        item === null || item === undefined
          ? 'uninitialized'
          : formatJscppValueSafely(rt, item, depth + 1),
      );
      return arrObj.target.length - start > 24
        ? `[${formatted.join(', ')}, ...]`
        : `[${formatted.join(', ')}]`;
    }

    if (typeof val.t === 'object' && rt.isPrimitiveType?.(val)) {
      if (typeof val.v === 'number' && Number.isNaN(val.v)) {
        return 'uninitialized';
      }
      if (typeof rt.makeValueString === 'function') {
        return String(rt.makeValueString(val, { noPointer: true, noArray: true }) ?? '');
      }
      return String(val.v ?? '');
    }

    if (typeof val.t === 'object' && rt.isClassType?.(val)) {
      const stlFormatted = formatCppStlValue(
        val,
        (inner, d) => formatJscppValueSafely(rt, inner, d),
        depth,
      );
      if (stlFormatted !== null) return stlFormatted;
      return '<object>';
    }

    if (typeof rt.makeValueString === 'function') {
      return String(rt.makeValueString(val, { noPointer: true, noArray: true }) ?? '');
    }
  } catch {
    // Fall back safely if JSCPP internal helper hits an edge-case shape
  }

  if (val.v === null || val.v === undefined) return 'nullptr';
  if (typeof val.v === 'bigint') return val.v.toString();
  if (typeof val.v === 'number' && Number.isNaN(val.v)) return 'uninitialized';
  if (typeof val.v === 'object') {
    try {
      return JSON.stringify(val.v, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    } catch {
      return '<value>';
    }
  }
  return String(val.v);
}

function readJscppVariablesSafely(
  dbg: unknown,
  prevMap: Map<string, string>,
): DebugVariable[] {
  const rt = (dbg as { rt?: JscppRuntimeLike } | null | undefined)?.rt;
  if (!rt?.scope || !Array.isArray(rt.scope)) {
    return [];
  }

  const locals: DebugVariable[] = [];
  const usedNames = new Set<string>();

  for (let scopeIndex = rt.scope.length - 1; scopeIndex >= 0; scopeIndex--) {
    const vars = rt.scope[scopeIndex]?.variables;
    if (!vars || typeof vars !== 'object') continue;

    for (const name of Object.keys(vars)) {
      if (usedNames.has(name)) continue;
      if (name.startsWith('__cf_')) continue;
      if (scopeIndex === 0 && JSCPP_STDLIB_GLOBAL_KEYS.has(name)) continue;

      const rawVal = vars[name];
      if (!isValidJscppValue(rawVal) || rawVal.t === null || rawVal.t === undefined) {
        continue;
      }
      if (scopeIndex === 0 && typeof rawVal.t === 'object' && rt.isFunctionType?.(rawVal.t)) {
        continue;
      }

      let typeStr = 'auto';
      try {
        if (typeof rt.makeTypeString === 'function') {
          typeStr = formatCppStlTypeName(rt.makeTypeString(rawVal.t) || 'auto');
        }
      } catch {
        typeStr = 'auto';
      }

      const valStr = formatJscppValueSafely(rt, rawVal, 0);
      const prev = prevMap.get(name);
      usedNames.add(name);
      locals.push({
        name,
        type: typeStr,
        value: valStr,
        changed: prev !== undefined && prev !== valStr,
      });
    }
  }

  return locals;
}

type PendingWorkerJob =
  | {
      kind: 'execute';
      request: ExecutionRequest;
      resolve: (res: ExecutionResult) => void;
      reject: (err: unknown) => void;
    }
  | {
      kind: 'debug';
      request: ExecutionRequest;
      resolve: (res: DebugTraceResult) => void;
      reject: (err: unknown) => void;
    };

let runtimeWorker: Worker | null = null;
let runtimeWorkerFailed = false;
const pendingWorkerJobs = new Map<string, PendingWorkerJob>();

function buildTerminatedExecutionResult(request: ExecutionRequest): ExecutionResult {
  return {
    jobId: request.jobId,
    languageId: request.languageId,
    status: 'terminated',
    phase: 'run',
    stdout: '',
    stderr: '',
    compileOutput: '',
    exitCode: null,
    durationMs: 0,
    compileDurationMs: 0,
    truncated: false,
    runtimeUsed:
      request.languageId === 'cpp'
        ? 'Built-in C++'
        : request.languageId === 'c'
          ? 'Built-in C'
          : 'Built-in Python',
    errorMessage: 'Execution terminated by user.',
  };
}

function buildTerminatedDebugTrace(request: ExecutionRequest): DebugTraceResult {
  return {
    jobId: request.jobId,
    languageId: request.languageId,
    status: 'terminated',
    steps: [],
    totalSteps: 0,
    truncatedTrace: false,
    stdout: '',
    stderr: '',
    compileOutput: '',
    exitCode: null,
    durationMs: 0,
    runtimeUsed:
      request.languageId === 'cpp'
        ? 'Built-in C++'
        : request.languageId === 'c'
          ? 'Built-in C'
          : 'Built-in Python',
    errorMessage: 'Debug trace terminated by user.',
  };
}

function getOrCreateRuntimeWorker(): Worker | null {
  if (runtimeWorkerFailed || typeof Worker === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  if (runtimeWorker) return runtimeWorker;

  try {
    const worker = new Worker(new URL('../workers/browserRuntime.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<{
      type: 'execute_result' | 'debug_result' | 'error';
      jobId: string;
      result?: ExecutionResult;
      trace?: DebugTraceResult;
      error?: string;
    }>) => {
      const data = event.data;
      if (!data?.jobId) return;
      const pending = pendingWorkerJobs.get(data.jobId);
      if (!pending) return;
      pendingWorkerJobs.delete(data.jobId);

      if (data.type === 'execute_result' && pending.kind === 'execute' && data.result) {
        pending.resolve(data.result);
      } else if (data.type === 'debug_result' && pending.kind === 'debug' && data.trace) {
        pending.resolve(data.trace);
      } else {
        pending.reject(new Error(data.error || 'Offline worker execution failed.'));
      }
    };
    worker.onerror = (err) => {
      runtimeWorker = null;
      runtimeWorkerFailed = true;
      for (const [id, pending] of pendingWorkerJobs.entries()) {
        pendingWorkerJobs.delete(id);
        if (pending.kind === 'execute') {
          void executeInBrowserDirect(pending.request).then(pending.resolve, pending.reject);
        } else {
          void debugInBrowserDirect(pending.request).then(pending.resolve, pending.reject);
        }
      }
      void err;
    };
    runtimeWorker = worker;
    return worker;
  } catch {
    runtimeWorkerFailed = true;
    return null;
  }
}

export function cancelBrowserExecution(jobId: string): boolean {
  const pending = pendingWorkerJobs.get(jobId);
  if (!pending && !runtimeWorker) {
    return false;
  }
  if (runtimeWorker) {
    try {
      runtimeWorker.terminate();
    } catch {
      // ignore termination failure
    }
    runtimeWorker = null;
  }
  for (const [id, job] of pendingWorkerJobs.entries()) {
    pendingWorkerJobs.delete(id);
    if (job.kind === 'execute') {
      job.resolve(buildTerminatedExecutionResult(job.request));
    } else {
      job.resolve(buildTerminatedDebugTrace(job.request));
    }
  }
  return Boolean(pending);
}

export async function executeInBrowser(request: ExecutionRequest): Promise<ExecutionResult> {
  const worker = getOrCreateRuntimeWorker();
  if (!worker) {
    return executeInBrowserDirect(request);
  }
  return new Promise<ExecutionResult>((resolve, reject) => {
    pendingWorkerJobs.set(request.jobId, { kind: 'execute', request, resolve, reject });
    worker.postMessage({
      type: 'execute',
      jobId: request.jobId,
      request,
      origin: typeof window !== 'undefined' ? window.location.origin : undefined,
    });
  });
}

export async function executeInBrowserDirect(
  request: ExecutionRequest,
  origin?: string,
): Promise<ExecutionResult> {
  const started = performance.now();
  const timeoutMs = Math.min(Math.max(request.timeoutMs || 10000, 1000), 30000);

  if (request.languageId === 'cpp' || request.languageId === 'c') {
    ensureJscppIncludes();
    let stdout = '';
    let inputConsumed = false;
    const prepared = preprocessCppForBrowser(request.code);
    activeCppStlSpecs = prepared.specs;

    try {
      const exitCode = JSCPP.run(prepared.code, request.stdin ?? '', {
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
      const isParse =
        /parsing failure|syntax|expected|undeclared|not defined|cannot find|type mismatch|too many arguments|too few arguments|redefinition|conflicting/i.test(
          msg,
        );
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
    } finally {
      activeCppStlSpecs = null;
    }
  }

  if (request.languageId === 'python') {
    const Sk = await ensureSkulpt(origin);
    let stdout = '';
    const inputfun = configureSkulptStdin(Sk, request.stdin);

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
      inputfun,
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
      const isSyntax = /SyntaxError|IndentationError|TabError|ParseError/i.test(msg);
      return {
        jobId: request.jobId,
        languageId: 'python',
        status: isTimeout ? 'timed_out' : isSyntax ? 'compile_error' : 'runtime_error',
        phase: isSyntax ? 'compile' : 'run',
        stdout,
        stderr: isSyntax ? '' : msg,
        compileOutput: isSyntax ? msg : '',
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
  const worker = getOrCreateRuntimeWorker();
  if (!worker) {
    return debugInBrowserDirect(request);
  }
  return new Promise<DebugTraceResult>((resolve, reject) => {
    pendingWorkerJobs.set(request.jobId, { kind: 'debug', request, resolve, reject });
    worker.postMessage({
      type: 'debug',
      jobId: request.jobId,
      request,
      origin: typeof window !== 'undefined' ? window.location.origin : undefined,
    });
  });
}

export async function debugInBrowserDirect(
  request: ExecutionRequest,
  origin?: string,
): Promise<DebugTraceResult> {
  const started = performance.now();
  const timeoutMs = Math.min(Math.max(request.timeoutMs || 10000, 1000), 30000);

  if (request.languageId === 'cpp' || request.languageId === 'c') {
    ensureJscppIncludes();
    let stdout = '';
    let inputConsumed = false;
    const prepared = preprocessCppForBrowser(request.code);
    const preparedCode = prepared.code;
    const fnRanges = extractCppFunctionRanges(preparedCode);
    activeCppStlSpecs = prepared.specs;

    try {
      const dbg = JSCPP.run(preparedCode, request.stdin ?? '', {
        debug: true,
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

      const steps: DebugStep[] = [];
      let prevVarMap = new Map<string, string>();
      let truncated = false;
      const fnStack: Array<{ functionName: string; line: number; scopeDepth: number }> = [];
      let prevSnapshotSig = '';

      while (true) {
        const node = dbg.nextNode();
        const lineNum =
          node && typeof node.sLine === 'number' && node.sLine >= 1 ? node.sLine : -1;

        if (lineNum >= 1) {
          const dbgRt = (dbg as unknown as { rt?: JscppRuntimeLike })?.rt;
          const currScopeDepth = Array.isArray(dbgRt?.scope) ? dbgRt.scope.length : 1;
          const fnName = resolveCppFunctionAtLine(fnRanges, lineNum);

          while (
            fnStack.length > 1 &&
            currScopeDepth < fnStack[fnStack.length - 1].scopeDepth
          ) {
            fnStack.pop();
          }

          let eventKind: DebugStep['event'] = 'line';
          if (fnStack.length === 0) {
            fnStack.push({ functionName: fnName, line: lineNum, scopeDepth: currScopeDepth });
          } else {
            const top = fnStack[fnStack.length - 1];
            if (top.functionName === fnName) {
              if (currScopeDepth >= top.scopeDepth + 2) {
                fnStack.push({ functionName: fnName, line: lineNum, scopeDepth: currScopeDepth });
                eventKind = 'call';
              } else {
                top.line = lineNum;
              }
            } else if (currScopeDepth > top.scopeDepth) {
              fnStack.push({ functionName: fnName, line: lineNum, scopeDepth: currScopeDepth });
              eventKind = 'call';
            } else {
              const existingIdx = fnStack.findIndex((f) => f.functionName === fnName);
              if (existingIdx >= 0) {
                fnStack.length = existingIdx + 1;
                fnStack[existingIdx].line = lineNum;
                fnStack[existingIdx].scopeDepth = currScopeDepth;
                eventKind = 'return';
              } else {
                fnStack[fnStack.length - 1] = {
                  functionName: fnName,
                  line: lineNum,
                  scopeDepth: currScopeDepth,
                };
              }
            }
          }

          const locals = readJscppVariablesSafely(dbg, prevVarMap);
          const varsSig = locals.map((v) => `${v.name}=${v.value}`).join('|');
          const sig = `${lineNum}:${fnName}:${fnStack.length}:${stdout.length}:${varsSig}`;

          if (sig !== prevSnapshotSig) {
            prevSnapshotSig = sig;
            prevVarMap = new Map(locals.map((v) => [v.name, v.value]));

            steps.push({
              stepIndex: steps.length,
              line: lineNum,
              functionName: fnName,
              event: eventKind,
              stdout,
              stderr: '',
              locals,
              callStack: fnStack.map((f, idx) => ({
                functionName: f.functionName,
                line: f.line,
                depth: idx,
              })),
            });

            if (steps.length >= MAX_BROWSER_STEPS) {
              truncated = true;
              break;
            }
          }
        }

        const status = dbg.next();
        if (status !== false) break;
      }

      if (steps.length === 0) {
        const mainLine =
          preparedCode
            .split('\n')
            .findIndex((l) => /\bmain\s*\(/.test(l)) + 1 || 1;
        steps.push({
          stepIndex: 0,
          line: mainLine,
          functionName: 'main',
          event: 'return',
          stdout,
          stderr: '',
          locals: readJscppVariablesSafely(dbg, prevVarMap),
          callStack: [{ functionName: 'main', line: mainLine, depth: 0 }],
        });
      } else {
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
    } finally {
      activeCppStlSpecs = null;
    }
  }

  if (request.languageId === 'python') {
    const Sk = await ensureSkulpt(origin);
    let stdout = '';
    const inputfun = configureSkulptStdin(Sk, request.stdin);
    const sourceLines = request.code.split('\n');
    const steps: DebugStep[] = [];
    let prevVarMap = new Map<string, string>();
    let prevDepth = 1;
    let truncated = false;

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
      inputfun,
      inputfunTakesPrompt: false,
      debugging: true,
      __future__: Sk.python3,
    });

    try {
      await Sk.misceval.asyncToPromise(
        () => Sk.importMainWithBody('main', false, request.code, true),
        {
          'Sk.debug': (susp: SkulptSuspensionFrame) => {
            if (!truncated) {
              const rawFrames: SkulptSuspensionFrame[] = [];
              let cur: SkulptSuspensionFrame | null | undefined = susp;
              while (cur) {
                if (
                  typeof cur.$lineno === 'number' &&
                  cur.$lineno >= 1 &&
                  (!cur.$filename || cur.$filename === 'main.py' || cur.$filename === '<stdin>')
                ) {
                  rawFrames.push(cur);
                }
                cur = cur.child;
              }

              if (rawFrames.length > 0) {
                const moduleFrame = rawFrames[0];
                const activeFrame = rawFrames[rawFrames.length - 1];
                const callStack = rawFrames.map((fr, idx) => ({
                  functionName: inferPythonFrameName(
                    sourceLines,
                    fr.$lineno ?? 1,
                    idx === 0,
                  ),
                  line: fr.$lineno ?? 1,
                  depth: idx,
                }));
                const activeMeta = callStack[callStack.length - 1];
                const locals = extractPythonFrameVariables(
                  Sk,
                  activeFrame,
                  moduleFrame,
                  prevVarMap,
                );
                prevVarMap = new Map(locals.map((v) => [v.name, v.value]));

                const eventKind: DebugStep['event'] =
                  rawFrames.length > prevDepth
                    ? 'call'
                    : rawFrames.length < prevDepth
                      ? 'return'
                      : 'line';
                prevDepth = rawFrames.length;

                steps.push({
                  stepIndex: steps.length,
                  line: activeMeta.line,
                  event: eventKind,
                  functionName: activeMeta.functionName,
                  locals,
                  callStack,
                  stdout,
                  stderr: '',
                });

                if (steps.length >= MAX_BROWSER_STEPS) {
                  truncated = true;
                }
              }
            }
            return Promise.resolve(susp.resume?.());
          },
        },
      );

      if (steps.length === 0) {
        const firstLine =
          sourceLines.findIndex((l) => l.trim() && !l.trim().startsWith('#')) + 1 || 1;
        steps.push({
          stepIndex: 0,
          line: firstLine,
          functionName: '<module>',
          event: 'return',
          stdout,
          stderr: '',
          locals: [],
          callStack: [{ functionName: '<module>', line: firstLine, depth: 0 }],
        });
      } else {
        steps[steps.length - 1] = {
          ...steps[steps.length - 1],
          stdout,
        };
      }

      return {
        jobId: request.jobId,
        languageId: 'python',
        status: 'succeeded',
        steps,
        totalSteps: steps.length,
        truncatedTrace: truncated,
        stdout,
        stderr: '',
        compileOutput: '',
        exitCode: 0,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        runtimeUsed: 'Built-in Python',
        errorMessage: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = /time limit exceeded/i.test(msg);
      const isSyntax = /SyntaxError|IndentationError|ParseError/i.test(msg);
      if (steps.length > 0) {
        const last = steps[steps.length - 1];
        steps[steps.length - 1] = {
          ...last,
          event: 'exception',
          stdout,
          stderr: msg,
        };
      }
      return {
        jobId: request.jobId,
        languageId: 'python',
        status: isTimeout ? 'timed_out' : isSyntax ? 'compile_error' : 'runtime_error',
        steps,
        totalSteps: steps.length,
        truncatedTrace: truncated,
        stdout,
        stderr: isSyntax ? '' : msg,
        compileOutput: isSyntax ? msg : '',
        exitCode: isTimeout ? null : 1,
        durationMs: Math.max(1, Math.round(performance.now() - started)),
        runtimeUsed: 'Built-in Python',
        errorMessage: isTimeout ? `Execution timed out after ${timeoutMs} ms.` : msg,
      };
    }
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
