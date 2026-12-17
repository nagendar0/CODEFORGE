import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { LANGUAGE_MAP, LANGUAGES } from '../src/data/languages.ts';
import type { LanguageDefinition, RuntimeStatus } from '../src/types/ide.ts';

const VERSION_FLAG_OVERRIDES: Record<string, string[]> = {
  java: ['-version'],
  javac: ['-version'],
  go: ['version'],
  dotnet: ['--version'],
  zig: ['version'],
  swift: ['--version'],
  kotlinc: ['-version'],
};

const WINDOWS_STORE_PYTHON_MSG = /Python was not found;\s*run without arguments to install/i;

function getWindowsPythonDirs(home: string): string[] {
  const dirs: string[] = [];
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const pythonPrograms = path.join(localAppData, 'Programs', 'Python');
  try {
    if (fs.existsSync(pythonPrograms)) {
      const entries = fs.readdirSync(pythonPrograms).sort().reverse();
      for (const entry of entries) {
        const dir = path.join(pythonPrograms, entry);
        dirs.push(dir, path.join(dir, 'Scripts'));
      }
    }
  } catch {
    // ignore inaccessible dir
  }
  try {
    const sysDrive = process.env.SystemDrive || 'C:';
    const rootEntries = fs.readdirSync(`${sysDrive}${path.sep}`);
    for (const entry of rootEntries) {
      if (/^Python3\d+$/i.test(entry)) {
        dirs.push(path.join(`${sysDrive}${path.sep}`, entry));
      }
    }
  } catch {
    // ignore inaccessible drive root
  }
  return dirs;
}

export function getExtraToolchainBinDirs(): string[] {
  const home = os.homedir();
  const dirs = [
    path.join(home, '.codeforge', 'bin'),
    path.join(home, '.cargo', 'bin'),
    path.join(home, 'go', 'bin'),
    path.join(home, '.dotnet'),
    path.join(home, '.codeforge', 'toolchains', 'dotnet'),
    path.join(home, '.local', 'share', 'swiftly', 'bin'),
  ];
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programData = process.env.ProgramData || 'C:\\ProgramData';
    dirs.push(
      'C:\\msys64\\ucrt64\\bin',
      'C:\\msys64\\mingw64\\bin',
      'C:\\mingw64\\bin',
      path.join(programFiles, 'LLVM', 'bin'),
      path.join(programFiles, 'Go', 'bin'),
      path.join(programFiles, 'dotnet'),
      path.join(programData, 'chocolatey', 'bin'),
      path.join(home, 'scoop', 'shims'),
      ...getWindowsPythonDirs(home),
    );
  } else {
    dirs.push(
      path.join(home, '.local', 'bin'),
      '/opt/homebrew/bin',
      '/opt/homebrew/sbin',
      '/home/linuxbrew/.linuxbrew/bin',
      '/usr/local/go/bin',
      '/usr/local/bin',
      '/Library/Developer/CommandLineTools/usr/bin',
      '/usr/bin',
      '/bin',
      '/snap/bin',
    );
  }
  return Array.from(new Set(dirs));
}

export function getAugmentedPath(basePath = process.env.PATH ?? ''): string {
  const sep = path.delimiter;
  const existing = basePath.split(sep).filter(Boolean);
  const extras = getExtraToolchainBinDirs().filter((dir) => fs.existsSync(dir));
  const merged = [...extras, ...existing];
  return Array.from(new Set(merged)).join(sep);
}

export function getDotnetRoot(): string | undefined {
  const codeforgeDotnet = path.join(os.homedir(), '.codeforge', 'toolchains', 'dotnet');
  if (fs.existsSync(codeforgeDotnet)) return codeforgeDotnet;
  const userDotnet = path.join(os.homedir(), '.dotnet');
  if (fs.existsSync(userDotnet)) return userDotnet;
  return process.env.DOTNET_ROOT;
}

function isWindowsStoreStub(filePath: string, sizeBytes: number): boolean {
  if (process.platform !== 'win32') return false;
  return sizeBytes === 0 && filePath.toLowerCase().includes('\\windowsapps\\');
}

function isExecutableFile(candidate: string): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    if (isWindowsStoreStub(candidate, stat.size)) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(candidate, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function runLookupCommand(cmd: string, binaryName: string, envPath: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      [binaryName],
      {
        timeout: 3000,
        shell: false,
        env: { ...process.env, PATH: envPath },
      },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        const lines = stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        resolve(lines);
      },
    );
  });
}

async function findExecutableCandidates(binaryName: string): Promise<string[]> {
  const isWin = process.platform === 'win32';
  const lookupCmd = isWin ? 'where' : 'which';
  const augmentedPath = getAugmentedPath();
  const pathDirs = augmentedPath.split(path.delimiter).filter(Boolean);
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];

  const found: string[] = [];
  const seen = new Set<string>();

  for (const dir of pathDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${binaryName}${ext}`);
      const key = isWin ? candidate.toLowerCase() : candidate;
      if (seen.has(key)) continue;
      if (isExecutableFile(candidate)) {
        seen.add(key);
        found.push(candidate);
      }
    }
  }

  if (found.length > 0) {
    return found;
  }

  const fromLookup = await runLookupCommand(lookupCmd, binaryName, augmentedPath);
  for (const matchPath of fromLookup) {
    const key = isWin ? matchPath.toLowerCase() : matchPath;
    if (!seen.has(key) && isExecutableFile(matchPath)) {
      seen.add(key);
      found.push(matchPath);
    }
  }
  return found;
}

interface ProbeOutcome {
  runnable: boolean;
  version: string | null;
}

function probeVersion(executablePath: string, binaryKey: string): Promise<ProbeOutcome> {
  const args = VERSION_FLAG_OVERRIDES[binaryKey] ?? ['--version'];
  const dotnetRoot = getDotnetRoot();
  return new Promise((resolve) => {
    execFile(
      executablePath,
      args,
      {
        timeout: 4000,
        shell: false,
        env: {
          ...process.env,
          PATH: getAugmentedPath(),
          ...(dotnetRoot ? { DOTNET_ROOT: dotnetRoot } : {}),
        },
      },
      (err, stdout, stderr) => {
        const combinedText = `${stdout ?? ''}\n${stderr ?? ''}`;
        if (WINDOWS_STORE_PYTHON_MSG.test(combinedText)) {
          resolve({ runnable: false, version: null });
          return;
        }
        const errCode = (err as NodeJS.ErrnoException | null)?.code;
        if (errCode === 'ENOENT' || errCode === 'EACCES') {
          resolve({ runnable: false, version: null });
          return;
        }
        const firstLine = combinedText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean);
        if (err && !firstLine) {
          resolve({ runnable: true, version: null });
          return;
        }
        resolve({
          runnable: true,
          version: firstLine ? firstLine.slice(0, 120) : 'Detected',
        });
      },
    );
  });
}

function validateCustomExecutable(customPath: string): { valid: boolean; reason?: string } {
  const resolved = path.resolve(customPath);
  if (!fs.existsSync(resolved)) {
    return { valid: false, reason: `Executable not found at ${resolved}` };
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    return { valid: false, reason: `Path is not a file: ${resolved}` };
  }
  if (process.platform !== 'win32') {
    try {
      fs.accessSync(resolved, fs.constants.X_OK);
    } catch {
      return { valid: false, reason: `File is not executable: ${resolved}` };
    }
  }
  return { valid: true };
}

export class RuntimeDetector {
  private cache = new Map<string, RuntimeStatus>();

  public async detectLanguage(
    lang: LanguageDefinition,
    customPaths: Record<string, string> = {},
    forceRefresh = false,
  ): Promise<RuntimeStatus> {
    const customPath = customPaths[lang.id]?.trim() || null;
    const cacheKey = `${lang.id}::${customPath ?? ''}`;
    if (!forceRefresh && this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
    }

    const checkedAt = new Date().toISOString();

    if (customPath) {
      const validation = validateCustomExecutable(customPath);
      if (!validation.valid) {
        const failed: RuntimeStatus = {
          languageId: lang.id,
          status: 'detection_failed',
          detectedBinary: path.basename(customPath),
          resolvedPath: customPath,
          version: null,
          customPath,
          missingDependency: validation.reason ?? 'Invalid custom executable path',
          checkedAt,
          errorMessage: validation.reason ?? null,
        };
        this.cache.set(cacheKey, failed);
        return failed;
      }
      const base = path.basename(customPath, path.extname(customPath));
      const probe = await probeVersion(customPath, base);
      if (!probe.runnable) {
        const failed: RuntimeStatus = {
          languageId: lang.id,
          status: 'detection_failed',
          detectedBinary: base,
          resolvedPath: path.resolve(customPath),
          version: null,
          customPath,
          missingDependency: `Unable to execute ${path.resolve(customPath)}`,
          checkedAt,
          errorMessage: `Unable to execute ${path.resolve(customPath)}`,
        };
        this.cache.set(cacheKey, failed);
        return failed;
      }
      const ready: RuntimeStatus = {
        languageId: lang.id,
        status: probe.version ? 'ready' : 'installed',
        detectedBinary: base,
        resolvedPath: path.resolve(customPath),
        version: probe.version ?? 'Executable verified',
        customPath,
        missingDependency: null,
        checkedAt,
      };
      this.cache.set(cacheKey, ready);
      return ready;
    }

    // Java requires both javac and java
    if (lang.id === 'java') {
      const javacCandidates = await findExecutableCandidates('javac');
      const javaCandidates = await findExecutableCandidates('java');
      const javacPath = javacCandidates[0] ?? null;
      const javaPath = javaCandidates[0] ?? null;
      if (!javacPath || !javaPath) {
        const missing =
          !javacPath && !javaPath
            ? 'javac and java (JDK)'
            : !javacPath
              ? 'javac (JDK compiler)'
              : 'java (JVM runtime)';
        const notInstalled: RuntimeStatus = {
          languageId: lang.id,
          status: 'not_installed',
          detectedBinary: null,
          resolvedPath: null,
          version: null,
          customPath: null,
          missingDependency: `Missing ${missing}`,
          checkedAt,
        };
        this.cache.set(cacheKey, notInstalled);
        return notInstalled;
      }
      const probe = await probeVersion(javacPath, 'javac');
      const ready: RuntimeStatus = {
        languageId: lang.id,
        status: 'ready',
        detectedBinary: 'javac',
        resolvedPath: javacPath,
        version: probe.version ?? 'JDK detected',
        customPath: null,
        missingDependency: null,
        checkedAt,
      };
      this.cache.set(cacheKey, ready);
      return ready;
    }

    for (const candidate of lang.binaries) {
      const foundPaths = await findExecutableCandidates(candidate);
      for (const foundPath of foundPaths) {
        const probe = await probeVersion(foundPath, candidate);
        if (!probe.runnable) {
          continue;
        }
        const status: RuntimeStatus = {
          languageId: lang.id,
          status: probe.version ? 'ready' : 'installed',
          detectedBinary: candidate,
          resolvedPath: foundPath,
          version: probe.version ?? `${candidate} detected`,
          customPath: null,
          missingDependency: null,
          checkedAt,
        };
        this.cache.set(cacheKey, status);
        return status;
      }
    }

    const notInstalled: RuntimeStatus = {
      languageId: lang.id,
      status: 'not_installed',
      detectedBinary: null,
      resolvedPath: null,
      version: null,
      customPath: null,
      missingDependency: `Missing runtime: ${lang.binaries.join(' or ')}`,
      checkedAt,
    };
    this.cache.set(cacheKey, notInstalled);
    return notInstalled;
  }

  public async detectAll(
    customPaths: Record<string, string> = {},
    forceRefresh = false,
  ): Promise<RuntimeStatus[]> {
    if (forceRefresh) {
      this.cache.clear();
    }
    return Promise.all(
      LANGUAGES.map((lang) => this.detectLanguage(lang, customPaths, forceRefresh)),
    );
  }

  public clearCache(): void {
    this.cache.clear();
  }
}

export { LANGUAGE_MAP };
