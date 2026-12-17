import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { LANGUAGES } from '../src/data/languages';
import type { LanguageDefinition, RuntimeStatus } from '../src/types/ide';

const execFileAsync = promisify(execFile);

const VERSION_FLAG_OVERRIDES: Record<string, string[]> = {
  java: ['-version'],
  javac: ['-version'],
  go: ['version'],
  dotnet: ['--version'],
  zig: ['version'],
  swift: ['--version'],
  kotlinc: ['-version'],
};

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
  if (process.platform !== 'win32') {
    dirs.push('/usr/local/go/bin', '/opt/homebrew/bin', '/usr/local/bin');
  }
  return dirs;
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

async function findExecutableInPath(binaryName: string): Promise<string | null> {
  const isWin = process.platform === 'win32';
  const lookupCmd = isWin ? 'where' : 'which';
  const augmentedPath = getAugmentedPath();

  // Check CodeForge-managed & user toolchain directories directly first
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of getExtraToolchainBinDirs()) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${binaryName}${ext}`);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore inaccessible candidate
      }
    }
  }

  try {
    const { stdout } = await execFileAsync(lookupCmd, [binaryName], {
      timeout: 3000,
      shell: false,
      env: {
        ...process.env,
        PATH: augmentedPath,
      },
    });
    const firstLine = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return firstLine ?? null;
  } catch {
    return null;
  }
}

async function probeVersion(executablePath: string, binaryKey: string): Promise<string | null> {
  const args = VERSION_FLAG_OVERRIDES[binaryKey] ?? ['--version'];
  const dotnetRoot = getDotnetRoot();
  try {
    const { stdout, stderr } = await execFileAsync(executablePath, args, {
      timeout: 4000,
      shell: false,
      env: {
        ...process.env,
        PATH: getAugmentedPath(),
        ...(dotnetRoot ? { DOTNET_ROOT: dotnetRoot } : {}),
      },
    });
    const combined = `${stdout}\n${stderr}`
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return combined ? combined.slice(0, 120) : 'Detected';
  } catch {
    return null;
  }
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
      const version = await probeVersion(customPath, base);
      const ready: RuntimeStatus = {
        languageId: lang.id,
        status: version ? 'ready' : 'installed',
        detectedBinary: base,
        resolvedPath: path.resolve(customPath),
        version: version ?? 'Executable verified',
        customPath,
        missingDependency: null,
        checkedAt,
      };
      this.cache.set(cacheKey, ready);
      return ready;
    }

    // Java requires both javac and java
    if (lang.id === 'java') {
      const javacPath = await findExecutableInPath('javac');
      const javaPath = await findExecutableInPath('java');
      if (!javacPath || !javaPath) {
        const missing = !javacPath && !javaPath ? 'javac and java (JDK)' : !javacPath ? 'javac (JDK compiler)' : 'java (JVM runtime)';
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
      const version = await probeVersion(javacPath, 'javac');
      const ready: RuntimeStatus = {
        languageId: lang.id,
        status: 'ready',
        detectedBinary: 'javac',
        resolvedPath: javacPath,
        version: version ?? 'JDK detected',
        customPath: null,
        missingDependency: null,
        checkedAt,
      };
      this.cache.set(cacheKey, ready);
      return ready;
    }

    for (const candidate of lang.binaries) {
      const foundPath = await findExecutableInPath(candidate);
      if (foundPath) {
        const version = await probeVersion(foundPath, candidate);
        const status: RuntimeStatus = {
          languageId: lang.id,
          status: version ? 'ready' : 'installed',
          detectedBinary: candidate,
          resolvedPath: foundPath,
          version: version ?? `${candidate} detected`,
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
