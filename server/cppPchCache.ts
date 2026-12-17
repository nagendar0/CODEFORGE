import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { getAugmentedPath } from './runtimeDetector';

const execFileAsync = promisify(execFile);

export type CppPchOptLevel = '-O0' | '-O2';

const PCH_CACHE_ROOT = path.resolve(path.join(os.homedir(), '.codeforge', 'pch'));
const PCH_INDEX_PATH = path.join(PCH_CACHE_ROOT, 'index.json');
const readyPchDirs = new Map<string, string>();
const inflightPchBuilds = new Map<string, Promise<string | null>>();
let buildQueueTail: Promise<unknown> = Promise.resolve();
let indexLoaded = false;

function makeKey(compilerPath: string, optLevel: CppPchOptLevel): string {
  return `${path.resolve(compilerPath)}::${optLevel}`;
}

function resolveInsidePchRoot(subpath: string): string {
  const target = path.resolve(PCH_CACHE_ROOT, subpath);
  if (target !== PCH_CACHE_ROOT && !target.startsWith(PCH_CACHE_ROOT + path.sep)) {
    throw new Error('Invalid PCH cache path outside cache root');
  }
  return target;
}

function loadIndexOnce(): void {
  if (indexLoaded) return;
  indexLoaded = true;
  try {
    if (!fs.existsSync(PCH_INDEX_PATH)) return;
    const parsed = JSON.parse(fs.readFileSync(PCH_INDEX_PATH, 'utf8')) as Record<string, string>;
    for (const [k, dir] of Object.entries(parsed)) {
      if (typeof dir === 'string') {
        const resolvedDir = path.resolve(dir);
        if (
          resolvedDir.startsWith(PCH_CACHE_ROOT + path.sep) &&
          fs.existsSync(path.join(resolvedDir, 'bits', 'stdc++.h.gch'))
        ) {
          readyPchDirs.set(k, resolvedDir);
        }
      }
    }
  } catch {
    // ignore corrupt index
  }
}

function saveIndexEntry(key: string, pchDir: string): void {
  try {
    fs.mkdirSync(PCH_CACHE_ROOT, { recursive: true });
    let current: Record<string, string> = {};
    if (fs.existsSync(PCH_INDEX_PATH)) {
      try {
        current = JSON.parse(fs.readFileSync(PCH_INDEX_PATH, 'utf8')) as Record<string, string>;
      } catch {
        current = {};
      }
    }
    current[key] = pchDir;
    const tmpIndex = `${PCH_INDEX_PATH}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpIndex, JSON.stringify(current, null, 2), 'utf8');
    fs.renameSync(tmpIndex, PCH_INDEX_PATH);
  } catch {
    // best-effort index persistence
  }
}

async function detectGccVersionLine(compilerPath: string): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync(compilerPath, ['--version'], {
      timeout: 4000,
      shell: false,
      env: { ...process.env, PATH: getAugmentedPath() },
    });
    const text = `${stdout}\n${stderr}`;
    // Only GCC / g++ supports bits/stdc++.h.gch via -I <pchDir>
    if (!/g\+\+|gcc|Free Software Foundation/i.test(text) || /clang/i.test(text)) {
      return null;
    }
    const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? 'gcc';
    return firstLine.slice(0, 120);
  } catch {
    return null;
  }
}

async function locateBitsStdcxxHeader(compilerPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    let stderr = '';
    const child = spawn(compilerPath, ['-H', '-E', '-x', 'c++', '-'], {
      shell: false,
      env: { ...process.env, PATH: getAugmentedPath() },
      stdio: ['pipe', 'ignore', 'pipe'],
    });

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve(null);
    }, 5000);

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 32768) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });

    child.on('close', () => {
      clearTimeout(timer);
      const match = stderr.match(/^\.\s+([^\r\n]*bits[\\/]+stdc\+\+\.h)\s*$/m);
      const headerPath = match?.[1]?.trim();
      if (headerPath && fs.existsSync(headerPath)) {
        resolve(headerPath);
      } else {
        resolve(null);
      }
    });

    child.stdin?.on('error', () => {
      // ignore early close
    });
    child.stdin?.write('#include <bits/stdc++.h>\n');
    child.stdin?.end();
  });
}

function getExpectedPchDir(
  compilerPath: string,
  versionLine: string,
  optLevel: CppPchOptLevel,
  headerPath: string,
): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${path.resolve(compilerPath)}\0${versionLine}\0${optLevel}\0${headerPath}`)
    .digest('hex')
    .slice(0, 24);
  return resolveInsidePchRoot(hash);
}

/**
 * Synchronous, zero-latency check returning an already-built PCH include dir if ready.
 * Uses persisted index on first check so previously warmed PCHs work instantly across restarts.
 */
export function getReadyCppBitsPchDir(
  compilerPath: string,
  optLevel: CppPchOptLevel,
): string | null {
  loadIndexOnce();
  const key = makeKey(compilerPath, optLevel);
  const cached = readyPchDirs.get(key);
  if (cached) {
    const gchPath = path.join(cached, 'bits', 'stdc++.h.gch');
    if (fs.existsSync(gchPath)) {
      return cached;
    }
    readyPchDirs.delete(key);
  }
  return null;
}

/**
 * Ensures `bits/stdc++.h.gch` is built for the given GCC C++ compiler & optimization level.
 * Serializes builds globally so multiple compilers never compete for CPU cores.
 */
export function ensureCppBitsPchDir(
  compilerPath: string,
  optLevel: CppPchOptLevel,
): Promise<string | null> {
  const existing = getReadyCppBitsPchDir(compilerPath, optLevel);
  if (existing) return Promise.resolve(existing);

  const key = makeKey(compilerPath, optLevel);
  const inflight = inflightPchBuilds.get(key);
  if (inflight) return inflight;

  const task = buildQueueTail
    .catch(() => null)
    .then(async (): Promise<string | null> => {
      try {
        const versionLine = await detectGccVersionLine(compilerPath);
        if (!versionLine) return null;

        const headerPath = await locateBitsStdcxxHeader(compilerPath);
        if (!headerPath) return null;

        const pchDir = getExpectedPchDir(compilerPath, versionLine, optLevel, headerPath);
        const bitsDir = path.join(pchDir, 'bits');
        const gchPath = path.join(bitsDir, 'stdc++.h.gch');

        if (fs.existsSync(gchPath)) {
          readyPchDirs.set(key, pchDir);
          saveIndexEntry(key, pchDir);
          return pchDir;
        }

        fs.mkdirSync(bitsDir, { recursive: true });
        const tmpGchPath = path.join(bitsDir, `stdc++.h.gch.tmp-${process.pid}-${Date.now()}`);

        const built = await new Promise<boolean>((resolve) => {
          const child = spawn(
            compilerPath,
            ['-std=c++20', optLevel, '-Wall', '-x', 'c++-header', headerPath, '-o', tmpGchPath],
            {
              shell: false,
              env: { ...process.env, PATH: getAugmentedPath() },
              stdio: 'ignore',
            },
          );
          const timer = setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {
              // ignore
            }
            resolve(false);
          }, 25000);

          child.on('error', () => {
            clearTimeout(timer);
            resolve(false);
          });
          child.on('close', (code) => {
            clearTimeout(timer);
            resolve(code === 0 && fs.existsSync(tmpGchPath));
          });
        });

        if (built) {
          fs.renameSync(tmpGchPath, gchPath);
          readyPchDirs.set(key, pchDir);
          saveIndexEntry(key, pchDir);
          return pchDir;
        }

        try {
          if (fs.existsSync(tmpGchPath)) fs.unlinkSync(tmpGchPath);
        } catch {
          // ignore
        }
        return null;
      } catch {
        return null;
      } finally {
        inflightPchBuilds.delete(key);
      }
    });

  buildQueueTail = task;
  inflightPchBuilds.set(key, task);
  return task;
}

const prewarmedCompilers = new Set<string>();

/**
 * Asynchronously warms GCC precompiled headers (-O2 first for Run Code, then -O0 for Debug)
 * sequentially without ever blocking server startup or active compilations.
 */
export function prewarmCppBitsPch(compilerPath: string): void {
  if (!compilerPath) return;
  const resolved = path.resolve(compilerPath);
  if (prewarmedCompilers.has(resolved)) return;
  prewarmedCompilers.add(resolved);
  void ensureCppBitsPchDir(resolved, '-O2').then(() => ensureCppBitsPchDir(resolved, '-O0'));
}
