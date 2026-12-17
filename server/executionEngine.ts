import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { LANGUAGE_MAP } from '../src/data/languages.ts';
import type { ExecutionRequest, ExecutionResult, RuntimeStatus } from '../src/types/ide.ts';
import { ensureCppBitsPchDir, getReadyCppBitsPchDir } from './cppPchCache.ts';
import { getAugmentedPath, getDotnetRoot, type RuntimeDetector } from './runtimeDetector.ts';

const MAX_OUTPUT_BYTES = 256 * 1024; // 256 KB stdout/stderr cap per stream
const MAX_CODE_BYTES = 512 * 1024; // 512 KB source code safety limit
const MAX_BIN_CACHE_ENTRIES = 40;
const SINGLE_BIN_COMPILED_LANGS = new Set(['c', 'cpp', 'rust', 'go', 'zig']);

export const CODEFORGE_TEMP_ROOT = path.join(os.tmpdir(), 'codeforge-runs');
export const CODEFORGE_BIN_CACHE_ROOT = path.resolve(path.join(os.tmpdir(), 'codeforge-bin-cache'));

interface BinCacheEntry {
  binPath: string;
  compileWarnings: string;
}

interface ActiveJob {
  jobId: string;
  kill: () => void;
  terminated: boolean;
}

interface SubprocessOutcome {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  terminated: boolean;
  truncated: boolean;
  durationMs: number;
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

export class ExecutionEngine {
  private activeJobs = new Map<string, ActiveJob>();
  private binCache = new Map<string, BinCacheEntry>();
  private detector: RuntimeDetector;
  private cachedBaseEnv: NodeJS.ProcessEnv | null = null;

  constructor(detector: RuntimeDetector) {
    this.detector = detector;
    fs.mkdirSync(CODEFORGE_TEMP_ROOT, { recursive: true });
    fs.mkdirSync(CODEFORGE_BIN_CACHE_ROOT, { recursive: true });
  }

  private getBaseEnv(): NodeJS.ProcessEnv {
    if (!this.cachedBaseEnv) {
      this.cachedBaseEnv = buildSanitizedEnv();
    }
    return this.cachedBaseEnv;
  }

  private computeBinCacheKey(
    langId: string,
    compilerPath: string,
    compilerVersion: string | null,
    flagsKey: string,
    code: string,
  ): string {
    return crypto
      .createHash('sha256')
      .update(`${langId}\0${path.resolve(compilerPath)}\0${compilerVersion ?? ''}\0${flagsKey}\0${code}`)
      .digest('hex');
  }

  private resolveCachedBinaryPath(cacheKey: string, exeExt: string): string {
    if (!/^[0-9a-f]{64}$/.test(cacheKey)) {
      throw new Error('Invalid binary cache key');
    }
    const target = path.resolve(CODEFORGE_BIN_CACHE_ROOT, `${cacheKey}${exeExt}`);
    if (!target.startsWith(CODEFORGE_BIN_CACHE_ROOT + path.sep)) {
      throw new Error('Binary cache path outside cache root');
    }
    return target;
  }

  private getCachedBinary(cacheKey: string, exeExt: string): BinCacheEntry | null {
    const existing = this.binCache.get(cacheKey);
    if (existing && fs.existsSync(existing.binPath)) {
      this.binCache.delete(cacheKey);
      this.binCache.set(cacheKey, existing);
      return existing;
    }
    if (existing) {
      this.binCache.delete(cacheKey);
    }
    try {
      const diskPath = this.resolveCachedBinaryPath(cacheKey, exeExt);
      if (fs.existsSync(diskPath) && fs.statSync(diskPath).isFile()) {
        const entry: BinCacheEntry = { binPath: diskPath, compileWarnings: '' };
        this.binCache.set(cacheKey, entry);
        return entry;
      }
    } catch {
      // ignore disk probe failure
    }
    return null;
  }

  private storeCachedBinary(
    cacheKey: string,
    exeExt: string,
    sourceBinPath: string,
    compileWarnings: string,
  ): void {
    try {
      if (!fs.existsSync(sourceBinPath)) return;
      fs.mkdirSync(CODEFORGE_BIN_CACHE_ROOT, { recursive: true });
      const targetPath = this.resolveCachedBinaryPath(cacheKey, exeExt);
      const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
      fs.copyFileSync(sourceBinPath, tmpPath);
      if (process.platform !== 'win32') {
        fs.chmodSync(tmpPath, 0o755);
      }
      fs.renameSync(tmpPath, targetPath);

      this.binCache.delete(cacheKey);
      this.binCache.set(cacheKey, { binPath: targetPath, compileWarnings });

      while (this.binCache.size > MAX_BIN_CACHE_ENTRIES) {
        const oldestKey = this.binCache.keys().next().value;
        if (!oldestKey) break;
        const oldest = this.binCache.get(oldestKey);
        this.binCache.delete(oldestKey);
        if (oldest && fs.existsSync(oldest.binPath)) {
          try {
            fs.unlinkSync(oldest.binPath);
          } catch {
            // ignore unlink race
          }
        }
      }
    } catch {
      // caching is best-effort
    }
  }

  public terminateJob(jobId: string): boolean {
    const job = this.activeJobs.get(jobId);
    if (!job) return false;
    job.terminated = true;
    job.kill();
    return true;
  }

  public getTempStats(): { entryCount: number; totalBytes: number } {
    if (!fs.existsSync(CODEFORGE_TEMP_ROOT)) {
      return { entryCount: 0, totalBytes: 0 };
    }
    let entryCount = 0;
    let totalBytes = 0;
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else {
          entryCount++;
          try {
            totalBytes += fs.statSync(full).size;
          } catch {
            // ignore transient files
          }
        }
      }
    };
    walk(CODEFORGE_TEMP_ROOT);
    return { entryCount, totalBytes };
  }

  public cleanupAllTemp(): { removedEntries: number } {
    if (!fs.existsSync(CODEFORGE_TEMP_ROOT)) {
      return { removedEntries: 0 };
    }
    const entries = fs.readdirSync(CODEFORGE_TEMP_ROOT);
    let removedEntries = 0;
    for (const name of entries) {
      const target = path.join(CODEFORGE_TEMP_ROOT, name);
      try {
        fs.rmSync(target, { recursive: true, force: true });
        removedEntries++;
      } catch {
        // ignore locked active directory
      }
    }
    return { removedEntries };
  }

  private runSubprocess(
    jobId: string,
    command: string,
    args: string[],
    cwd: string,
    stdinData: string,
    timeoutMs: number,
  ): Promise<SubprocessOutcome> {
    return new Promise((resolve, reject) => {
      const start = performance.now();
      const useDetached = process.platform !== 'win32';
      let child;
      try {
        child = spawn(command, args, {
          cwd,
          env: {
            ...this.getBaseEnv(),
            TMPDIR: cwd,
            TEMP: cwd,
            TMP: cwd,
          },
          shell: false,
          detached: useDetached,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        reject(err);
        return;
      }

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let stdoutLen = 0;
      let stderrLen = 0;
      let truncated = false;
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

      const jobRecord: ActiveJob = {
        jobId,
        kill: killTree,
        terminated: false,
      };
      this.activeJobs.set(jobId, jobRecord);

      const timer = setTimeout(() => {
        timedOut = true;
        killTree();
      }, timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdoutLen < MAX_OUTPUT_BYTES) {
          const remaining = MAX_OUTPUT_BYTES - stdoutLen;
          const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          stdoutChunks.push(slice);
          stdoutLen += slice.length;
          if (chunk.length > remaining) truncated = true;
        } else {
          truncated = true;
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrLen < MAX_OUTPUT_BYTES) {
          const remaining = MAX_OUTPUT_BYTES - stderrLen;
          const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          stderrChunks.push(slice);
          stderrLen += slice.length;
          if (chunk.length > remaining) truncated = true;
        } else {
          truncated = true;
        }
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.activeJobs.delete(jobId);
        reject(err);
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const wasTerminated = jobRecord.terminated;
        this.activeJobs.delete(jobId);
        resolve({
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
          exitCode: code,
          timedOut,
          terminated: wasTerminated,
          truncated,
          durationMs: Math.round(performance.now() - start),
        });
      });

      if (child.stdin) {
        child.stdin.on('error', () => {
          // Process might exit before consuming stdin
        });
        if (stdinData) {
          child.stdin.write(stdinData);
        }
        child.stdin.end();
      }
    });
  }

  public async execute(
    req: ExecutionRequest,
    customPaths: Record<string, string> = {},
  ): Promise<ExecutionResult> {
    const lang = LANGUAGE_MAP[req.languageId];
    if (!lang) {
      return {
        jobId: req.jobId,
        languageId: req.languageId,
        status: 'compile_error',
        phase: 'validation',
        stdout: '',
        stderr: '',
        compileOutput: '',
        exitCode: 1,
        durationMs: 0,
        compileDurationMs: 0,
        truncated: false,
        runtimeUsed: null,
        errorMessage: `Unsupported language identifier: ${req.languageId}`,
      };
    }

    if (Buffer.byteLength(req.code, 'utf8') > MAX_CODE_BYTES) {
      return {
        jobId: req.jobId,
        languageId: req.languageId,
        status: 'compile_error',
        phase: 'validation',
        stdout: '',
        stderr: '',
        compileOutput: '',
        exitCode: 1,
        durationMs: 0,
        compileDurationMs: 0,
        truncated: false,
        runtimeUsed: null,
        errorMessage: 'Source code exceeds 512 KB execution limit.',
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
        phase: 'validation',
        stdout: '',
        stderr: runtime.missingDependency ?? 'Required compiler or runtime is not installed.',
        compileOutput: '',
        exitCode: null,
        durationMs: 0,
        compileDurationMs: 0,
        truncated: false,
        runtimeUsed: null,
        errorMessage: runtime.missingDependency ?? 'Runtime not available on this system.',
      };
    }

    const timeoutMs = Math.min(Math.max(req.timeoutMs ?? lang.defaultTimeoutMs, 1000), 60000);
    const workDir = fs.mkdtempSync(path.join(CODEFORGE_TEMP_ROOT, `${lang.id}-`));
    const srcPath = path.join(workDir, lang.defaultFilename);

    try {
      fs.writeFileSync(srcPath, req.code, 'utf8');
      const exeExt = process.platform === 'win32' ? '.exe' : '';
      const outBin = path.join(workDir, `program${exeExt}`);

      let compileOutcome: SubprocessOutcome | null = null;
      let runCmd = runtime.resolvedPath;
      let runArgs: string[] = [srcPath];
      let cachedEntry: BinCacheEntry | null = null;
      let pendingCacheKey: string | null = null;

      if (SINGLE_BIN_COMPILED_LANGS.has(lang.id)) {
        const flagsKey =
          lang.id === 'c'
            ? '-std=c17 -O0 -Wall -pipe'
            : lang.id === 'cpp'
              ? '-std=c++20 -O0 -Wall -pipe'
              : lang.id;
        pendingCacheKey = this.computeBinCacheKey(
          lang.id,
          runtime.resolvedPath,
          runtime.version,
          flagsKey,
          req.code,
        );
        cachedEntry = this.getCachedBinary(pendingCacheKey, exeExt);
      }

      if (cachedEntry) {
        runCmd = cachedEntry.binPath;
        runArgs = [];
      } else if (lang.id === 'c') {
        compileOutcome = await this.runSubprocess(
          req.jobId,
          runtime.resolvedPath,
          ['-std=c17', '-O0', '-Wall', '-pipe', srcPath, '-o', outBin],
          workDir,
          '',
          timeoutMs,
        );
        runCmd = outBin;
        runArgs = [];
      } else if (lang.id === 'cpp') {
        const pchDir = getReadyCppBitsPchDir(runtime.resolvedPath, '-O0');
        const cppArgs = [
          '-std=c++20',
          '-O0',
          '-Wall',
          '-pipe',
          ...(pchDir ? ['-I', pchDir] : []),
          srcPath,
          '-o',
          outBin,
        ];
        compileOutcome = await this.runSubprocess(
          req.jobId,
          runtime.resolvedPath,
          cppArgs,
          workDir,
          '',
          timeoutMs,
        );
        if (!pchDir && process.env.NODE_ENV !== 'test') {
          const cppPath = runtime.resolvedPath;
          setTimeout(() => {
            void ensureCppBitsPchDir(cppPath, '-O0');
          }, 50);
        }
        runCmd = outBin;
        runArgs = [];
      } else if (lang.id === 'rust') {
        compileOutcome = await this.runSubprocess(
          req.jobId,
          runtime.resolvedPath,
          [srcPath, '-o', outBin],
          workDir,
          '',
          timeoutMs,
        );
        runCmd = outBin;
        runArgs = [];
      } else if (lang.id === 'go') {
        compileOutcome = await this.runSubprocess(
          req.jobId,
          runtime.resolvedPath,
          ['build', '-o', outBin, srcPath],
          workDir,
          '',
          timeoutMs,
        );
        runCmd = outBin;
        runArgs = [];
      } else if (lang.id === 'zig') {
        compileOutcome = await this.runSubprocess(
          req.jobId,
          runtime.resolvedPath,
          ['build-exe', srcPath, `-femit-bin=${outBin}`],
          workDir,
          '',
          timeoutMs,
        );
        runCmd = outBin;
        runArgs = [];
      } else if (lang.id === 'java') {
        compileOutcome = await this.runSubprocess(
          req.jobId,
          runtime.resolvedPath,
          [srcPath],
          workDir,
          '',
          timeoutMs,
        );
        const javaExec = path.join(path.dirname(runtime.resolvedPath), process.platform === 'win32' ? 'java.exe' : 'java');
        runCmd = fs.existsSync(javaExec) ? javaExec : 'java';
        runArgs = ['-cp', workDir, 'Main'];
      } else if (lang.id === 'kotlin') {
        const jarPath = path.join(workDir, 'program.jar');
        compileOutcome = await this.runSubprocess(
          req.jobId,
          runtime.resolvedPath,
          [srcPath, '-include-runtime', '-d', jarPath],
          workDir,
          '',
          timeoutMs,
        );
        runCmd = 'java';
        runArgs = ['-jar', jarPath];
      } else if (lang.id === 'csharp') {
        const csproj = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net8.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
</Project>`;
        fs.writeFileSync(path.join(workDir, 'App.csproj'), csproj, 'utf8');
        compileOutcome = await this.runSubprocess(
          req.jobId,
          runtime.resolvedPath,
          ['build', '--nologo', '-o', path.join(workDir, 'out')],
          workDir,
          '',
          timeoutMs,
        );
        runCmd = runtime.resolvedPath;
        runArgs = [path.join(workDir, 'out', 'App.dll')];
      } else if (lang.id === 'dart') {
        runArgs = ['run', srcPath];
      }

      if (compileOutcome) {
        if (compileOutcome.terminated) {
          return {
            jobId: req.jobId,
            languageId: lang.id,
            status: 'terminated',
            phase: 'compile',
            stdout: '',
            stderr: '',
            compileOutput: [compileOutcome.stdout, compileOutcome.stderr].filter(Boolean).join('\n'),
            exitCode: compileOutcome.exitCode,
            durationMs: compileOutcome.durationMs,
            compileDurationMs: compileOutcome.durationMs,
            truncated: compileOutcome.truncated,
            runtimeUsed: runtime.version ?? runtime.detectedBinary,
            errorMessage: 'Compilation stopped by user.',
          };
        }
        if (compileOutcome.timedOut) {
          return {
            jobId: req.jobId,
            languageId: lang.id,
            status: 'timed_out',
            phase: 'compile',
            stdout: '',
            stderr: '',
            compileOutput: [compileOutcome.stdout, compileOutcome.stderr].filter(Boolean).join('\n'),
            exitCode: compileOutcome.exitCode,
            durationMs: compileOutcome.durationMs,
            compileDurationMs: compileOutcome.durationMs,
            truncated: compileOutcome.truncated,
            runtimeUsed: runtime.version ?? runtime.detectedBinary,
            errorMessage: `Compilation exceeded timeout of ${timeoutMs} ms.`,
          };
        }
        if (compileOutcome.exitCode !== 0) {
          const compilerMsg = [compileOutcome.stderr, compileOutcome.stdout].filter(Boolean).join('\n').trim();
          return {
            jobId: req.jobId,
            languageId: lang.id,
            status: 'compile_error',
            phase: 'compile',
            stdout: '',
            stderr: '',
            compileOutput: compilerMsg || `Compiler exited with code ${compileOutcome.exitCode}`,
            exitCode: compileOutcome.exitCode,
            durationMs: compileOutcome.durationMs,
            compileDurationMs: compileOutcome.durationMs,
            truncated: compileOutcome.truncated,
            runtimeUsed: runtime.version ?? runtime.detectedBinary,
            errorMessage: 'Compilation failed.',
          };
        }
      }

      const compileWarnings = cachedEntry
        ? cachedEntry.compileWarnings
        : compileOutcome
          ? [compileOutcome.stderr, compileOutcome.stdout].filter(Boolean).join('\n').trim()
          : '';

      if (!cachedEntry && pendingCacheKey && compileOutcome && compileOutcome.exitCode === 0) {
        this.storeCachedBinary(pendingCacheKey, exeExt, outBin, compileWarnings);
      }

      const runOutcome = await this.runSubprocess(
        req.jobId,
        runCmd,
        runArgs,
        workDir,
        req.stdin,
        timeoutMs,
      );

      const compileMs = compileOutcome?.durationMs ?? 0;

      if (runOutcome.terminated) {
        return {
          jobId: req.jobId,
          languageId: lang.id,
          status: 'terminated',
          phase: 'run',
          stdout: runOutcome.stdout,
          stderr: runOutcome.stderr,
          compileOutput: compileWarnings,
          exitCode: runOutcome.exitCode,
          durationMs: compileMs + runOutcome.durationMs,
          compileDurationMs: compileMs,
          truncated: runOutcome.truncated,
          runtimeUsed: runtime.version ?? runtime.detectedBinary,
          errorMessage: 'Execution terminated by user.',
        };
      }

      if (runOutcome.timedOut) {
        return {
          jobId: req.jobId,
          languageId: lang.id,
          status: 'timed_out',
          phase: 'run',
          stdout: runOutcome.stdout,
          stderr: runOutcome.stderr,
          compileOutput: compileWarnings,
          exitCode: runOutcome.exitCode,
          durationMs: compileMs + runOutcome.durationMs,
          compileDurationMs: compileMs,
          truncated: runOutcome.truncated,
          runtimeUsed: runtime.version ?? runtime.detectedBinary,
          errorMessage: `Execution exceeded timeout of ${timeoutMs} ms.`,
        };
      }

      const succeeded = runOutcome.exitCode === 0;
      return {
        jobId: req.jobId,
        languageId: lang.id,
        status: succeeded ? 'succeeded' : 'runtime_error',
        phase: 'run',
        stdout: runOutcome.stdout,
        stderr: runOutcome.stderr,
        compileOutput: compileWarnings,
        exitCode: runOutcome.exitCode,
        durationMs: compileMs + runOutcome.durationMs,
        compileDurationMs: compileMs,
        truncated: runOutcome.truncated,
        runtimeUsed: runtime.version ?? runtime.detectedBinary,
        errorMessage: succeeded ? null : `Process exited with code ${runOutcome.exitCode}`,
      };
    } catch (err) {
      return {
        jobId: req.jobId,
        languageId: lang.id,
        status: 'runtime_error',
        phase: 'run',
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        compileOutput: '',
        exitCode: null,
        durationMs: 0,
        compileDurationMs: 0,
        truncated: false,
        runtimeUsed: runtime.version ?? runtime.detectedBinary,
        errorMessage: err instanceof Error ? err.message : 'Execution failed.',
      };
    } finally {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
    }
  }
}
