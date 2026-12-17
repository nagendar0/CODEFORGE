import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { LANGUAGE_MAP } from '../src/data/languages.ts';
import type { RuntimeInstallResult } from '../src/types/ide.ts';
import type { RuntimeDetector } from './runtimeDetector.ts';

export const CODEFORGE_TOOLCHAIN_HOME = path.join(os.homedir(), '.codeforge');
export const CODEFORGE_BIN_DIR = path.join(CODEFORGE_TOOLCHAIN_HOME, 'bin');
export const CODEFORGE_TOOLCHAINS_DIR = path.join(CODEFORGE_TOOLCHAIN_HOME, 'toolchains');

interface CommandStep {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

const MAX_LOG_BYTES = 128 * 1024;

function runInstallProcess(
  command: string,
  args: string[],
  timeoutMs = 10 * 60 * 1000,
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<{ exitCode: number | null; output: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let out = '';
    const append = (chunk: Buffer) => {
      if (out.length < MAX_LOG_BYTES) {
        out += chunk.toString('utf8').slice(0, MAX_LOG_BYTES - out.length);
      }
    };

    let child;
    try {
      child = spawn(command, args, {
        shell: false,
        env: {
          ...process.env,
          DEBIAN_FRONTEND: 'noninteractive',
          ...extraEnv,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({
        exitCode: 1,
        output: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        resolve({
          exitCode: 124,
          output: `${out}\nInstallation timed out after ${Math.round(timeoutMs / 1000)}s.`,
        });
      }
    }, timeoutMs);

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: 1, output: `${out}\n${err.message}`.trim() });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code, output: out.trim() });
    });
  });
}

async function commandExists(bin: string): Promise<boolean> {
  const lookup = process.platform === 'win32' ? 'where' : 'which';
  const res = await runInstallProcess(lookup, [bin], 3000);
  return res.exitCode === 0 && res.output.length > 0;
}

function withSudoIfNeeded(cmd: string, args: string[]): CommandStep {
  const needsSudo = typeof process.getuid === 'function' && process.getuid() !== 0;
  if (needsSudo) {
    return { command: 'sudo', args: ['-n', cmd, ...args] };
  }
  return { command: cmd, args };
}

function hasAptCacheLists(): boolean {
  try {
    const dir = '/var/lib/apt/lists';
    if (!fs.existsSync(dir)) return false;
    return fs.readdirSync(dir).some((f) => f.endsWith('_Packages') || f.endsWith('.lz4'));
  } catch {
    return false;
  }
}

async function downloadToFile(url: string, destPath: string): Promise<void> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
}

function ensureSymlink(targetPath: string, linkPath: string): void {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  try {
    if (fs.existsSync(linkPath) || fs.lstatSync(linkPath)) {
      fs.rmSync(linkPath, { force: true });
    }
  } catch {
    // link does not exist yet
  }
  fs.symlinkSync(targetPath, linkPath);
}

export class RuntimeInstaller {
  private detector: RuntimeDetector;
  private activeInstalls = new Map<string, Promise<RuntimeInstallResult>>();

  constructor(detector: RuntimeDetector) {
    this.detector = detector;
  }

  public async install(
    languageId: string,
    customPaths: Record<string, string> = {},
  ): Promise<RuntimeInstallResult> {
    const lang = LANGUAGE_MAP[languageId];
    if (!lang) {
      throw new Error(`Unsupported language identifier: ${languageId}`);
    }

    const existingPromise = this.activeInstalls.get(languageId);
    if (existingPromise) {
      return existingPromise;
    }

    const job = this.runInstall(languageId, customPaths).finally(() => {
      this.activeInstalls.delete(languageId);
    });
    this.activeInstalls.set(languageId, job);
    return job;
  }

  private async runInstall(
    languageId: string,
    customPaths: Record<string, string>,
  ): Promise<RuntimeInstallResult> {
    const lang = LANGUAGE_MAP[languageId]!;
    const current = await this.detector.detectLanguage(lang, customPaths, true);
    if (current.status === 'ready' || current.status === 'installed') {
      return {
        languageId,
        success: true,
        alreadyInstalled: true,
        method: 'already-installed',
        logs: `${lang.name} is already installed (${current.version ?? current.resolvedPath}).`,
        errorMessage: null,
        runtime: current,
      };
    }

    fs.mkdirSync(CODEFORGE_BIN_DIR, { recursive: true });
    fs.mkdirSync(CODEFORGE_TOOLCHAINS_DIR, { recursive: true });

    let method = '';
    const logChunks: string[] = [];
    let installError: string | null = null;

    try {
      if (process.platform === 'linux') {
        const res = await this.installOnLinux(languageId, customPaths, logChunks);
        method = res.method;
        installError = res.errorMessage;
      } else if (process.platform === 'darwin') {
        const res = await this.installOnMacOS(languageId, logChunks);
        method = res.method;
        installError = res.errorMessage;
      } else if (process.platform === 'win32') {
        const res = await this.installOnWindows(languageId, logChunks);
        method = res.method;
        installError = res.errorMessage;
      } else {
        method = 'unsupported-platform';
        installError = `Direct installation is not supported on ${process.platform}.`;
      }
    } catch (err) {
      installError = err instanceof Error ? err.message : String(err);
      logChunks.push(installError);
    }

    const refreshed = await this.detector.detectLanguage(lang, customPaths, true);
    const verifiedReady = refreshed.status === 'ready' || refreshed.status === 'installed';
    const logs = logChunks.filter(Boolean).join('\n').trim();

    if (!installError && verifiedReady) {
      return {
        languageId,
        success: true,
        method,
        logs: logs || `Installed ${lang.name} (${refreshed.version ?? refreshed.resolvedPath}).`,
        errorMessage: null,
        runtime: refreshed,
      };
    }

    return {
      languageId,
      success: false,
      method: method || 'failed',
      logs,
      errorMessage:
        installError ||
        refreshed.missingDependency ||
        `Installer finished, but ${lang.name} binary was not detected.`,
      runtime: refreshed,
    };
  }

  private async installViaApt(packages: string[], logChunks: string[]): Promise<string | null> {
    if (!hasAptCacheLists()) {
      const updateStep = withSudoIfNeeded('apt-get', ['update']);
      const upd = await runInstallProcess(updateStep.command, updateStep.args);
      if (upd.output) logChunks.push(upd.output);
      if (upd.exitCode !== 0) {
        return `apt-get update failed (exit ${upd.exitCode}). Check permissions or internet connection.`;
      }
    }
    const installStep = withSudoIfNeeded('apt-get', ['install', '-y', ...packages]);
    const inst = await runInstallProcess(installStep.command, installStep.args);
    if (inst.output) logChunks.push(inst.output);
    if (inst.exitCode !== 0) {
      return `apt-get install failed (exit ${inst.exitCode}).`;
    }
    return null;
  }

  private async installOnLinux(
    languageId: string,
    customPaths: Record<string, string>,
    logChunks: string[],
  ): Promise<{ method: string; errorMessage: string | null }> {
    const hasApt = await commandExists('apt-get');
    const hasDnf = !hasApt && (await commandExists('dnf'));
    const hasPacman = !hasApt && !hasDnf && (await commandExists('pacman'));

    const aptMap: Record<string, string[]> = {
      c: ['gcc'],
      cpp: ['g++'],
      rust: ['rustc', 'cargo'],
      go: ['golang-go'],
      python: ['python3'],
      java: ['default-jdk'],
      php: ['php-cli'],
      ruby: ['ruby-full'],
    };

    const dnfMap: Record<string, string[]> = {
      c: ['gcc'],
      cpp: ['gcc-c++'],
      rust: ['rust', 'cargo'],
      go: ['golang'],
      zig: ['zig'],
      python: ['python3'],
      java: ['java-21-openjdk-devel'],
      php: ['php-cli'],
      ruby: ['ruby'],
    };

    const pacmanMap: Record<string, string[]> = {
      c: ['gcc'],
      cpp: ['gcc'],
      rust: ['rust'],
      go: ['go'],
      zig: ['zig'],
      python: ['python'],
      java: ['jdk-openjdk'],
      php: ['php'],
      ruby: ['ruby'],
      kotlin: ['kotlin'],
      dart: ['dart'],
    };

    if (hasApt && aptMap[languageId]) {
      const err = await this.installViaApt(aptMap[languageId], logChunks);
      return { method: `apt-get (${aptMap[languageId].join(' ')})`, errorMessage: err };
    }

    if (hasDnf && dnfMap[languageId]) {
      const step = withSudoIfNeeded('dnf', ['install', '-y', ...dnfMap[languageId]]);
      const res = await runInstallProcess(step.command, step.args);
      if (res.output) logChunks.push(res.output);
      return {
        method: `dnf (${dnfMap[languageId].join(' ')})`,
        errorMessage: res.exitCode === 0 ? null : `dnf install failed (exit ${res.exitCode}).`,
      };
    }

    if (hasPacman && pacmanMap[languageId]) {
      const step = withSudoIfNeeded('pacman', ['-S', '--noconfirm', ...pacmanMap[languageId]]);
      const res = await runInstallProcess(step.command, step.args);
      if (res.output) logChunks.push(res.output);
      return {
        method: `pacman (${pacmanMap[languageId].join(' ')})`,
        errorMessage: res.exitCode === 0 ? null : `pacman install failed (exit ${res.exitCode}).`,
      };
    }

    // Official direct toolchain archives for Zig, Kotlin, Dart, C# (.NET) on Linux
    const archKey = os.arch() === 'arm64' ? 'aarch64' : 'x86_64';

    if (languageId === 'zig') {
      const indexRes = await fetch('https://ziglang.org/download/index.json');
      if (!indexRes.ok) {
        return { method: 'zig-archive', errorMessage: `Failed to fetch Zig index (HTTP ${indexRes.status})` };
      }
      const indexJson = (await indexRes.json()) as Record<string, Record<string, { tarball?: string }>>;
      const releaseKey = Object.keys(indexJson).find((k) => k !== 'master') ?? 'master';
      const targetKey = `${archKey}-linux`;
      const tarballUrl = indexJson[releaseKey]?.[targetKey]?.tarball;
      if (!tarballUrl) {
        return { method: 'zig-archive', errorMessage: `No Zig archive found for ${targetKey}` };
      }
      const tmpArchive = path.join(os.tmpdir(), `zig-${Date.now()}.tar.xz`);
      const zigDest = path.join(CODEFORGE_TOOLCHAINS_DIR, 'zig');
      fs.rmSync(zigDest, { recursive: true, force: true });
      fs.mkdirSync(zigDest, { recursive: true });
      await downloadToFile(tarballUrl, tmpArchive);
      const untar = await runInstallProcess('tar', ['-xf', tmpArchive, '-C', zigDest, '--strip-components=1']);
      fs.rmSync(tmpArchive, { force: true });
      if (untar.output) logChunks.push(untar.output);
      if (untar.exitCode !== 0) {
        return { method: 'zig-archive', errorMessage: `Failed to extract Zig archive (exit ${untar.exitCode}).` };
      }
      ensureSymlink(path.join(zigDest, 'zig'), path.join(CODEFORGE_BIN_DIR, 'zig'));
      logChunks.push(`Installed Zig from ${tarballUrl}`);
      return { method: 'official-tarball', errorMessage: null };
    }

    if (languageId === 'kotlin') {
      const javaStatus = await this.detector.detectLanguage(LANGUAGE_MAP.java, customPaths, true);
      if (javaStatus.status !== 'ready' && javaStatus.status !== 'installed') {
        if (hasApt) {
          const jErr = await this.installViaApt(['default-jdk', 'unzip'], logChunks);
          if (jErr) return { method: 'kotlin-archive', errorMessage: jErr };
        }
      }
      const relRes = await fetch('https://api.github.com/repos/JetBrains/kotlin/releases/latest', {
        headers: { 'User-Agent': 'CodeForge-IDE' },
      });
      if (!relRes.ok) {
        return { method: 'kotlin-archive', errorMessage: `Failed to fetch Kotlin release (HTTP ${relRes.status})` };
      }
      const relJson = (await relRes.json()) as { assets?: { name: string; browser_download_url: string }[] };
      const asset = relJson.assets?.find(
        (a) => a.name.startsWith('kotlin-compiler-') && a.name.endsWith('.zip'),
      );
      if (!asset) {
        return { method: 'kotlin-archive', errorMessage: 'Kotlin compiler zip asset not found.' };
      }
      const tmpZip = path.join(os.tmpdir(), `kotlin-${Date.now()}.zip`);
      const ktDest = path.join(CODEFORGE_TOOLCHAINS_DIR, 'kotlin');
      fs.rmSync(ktDest, { recursive: true, force: true });
      fs.mkdirSync(ktDest, { recursive: true });
      await downloadToFile(asset.browser_download_url, tmpZip);
      const unzipRes = await runInstallProcess('unzip', ['-q', '-o', tmpZip, '-d', ktDest]);
      fs.rmSync(tmpZip, { force: true });
      if (unzipRes.output) logChunks.push(unzipRes.output);
      if (unzipRes.exitCode !== 0) {
        return { method: 'kotlin-archive', errorMessage: `Failed to extract Kotlin zip (exit ${unzipRes.exitCode}).` };
      }
      ensureSymlink(path.join(ktDest, 'kotlinc', 'bin', 'kotlinc'), path.join(CODEFORGE_BIN_DIR, 'kotlinc'));
      logChunks.push(`Installed Kotlin from ${asset.name}`);
      return { method: 'official-release', errorMessage: null };
    }

    if (languageId === 'dart') {
      const dartArch = os.arch() === 'arm64' ? 'arm64' : 'x64';
      const url = `https://storage.googleapis.com/dart-archive/channels/stable/release/latest/sdk/dartsdk-linux-${dartArch}-release.zip`;
      const tmpZip = path.join(os.tmpdir(), `dart-${Date.now()}.zip`);
      const dartDest = path.join(CODEFORGE_TOOLCHAINS_DIR, 'dart');
      fs.rmSync(dartDest, { recursive: true, force: true });
      fs.mkdirSync(dartDest, { recursive: true });
      await downloadToFile(url, tmpZip);
      const unzipRes = await runInstallProcess('unzip', ['-q', '-o', tmpZip, '-d', dartDest]);
      fs.rmSync(tmpZip, { force: true });
      if (unzipRes.output) logChunks.push(unzipRes.output);
      if (unzipRes.exitCode !== 0) {
        return { method: 'dart-archive', errorMessage: `Failed to extract Dart SDK (exit ${unzipRes.exitCode}).` };
      }
      ensureSymlink(path.join(dartDest, 'dart-sdk', 'bin', 'dart'), path.join(CODEFORGE_BIN_DIR, 'dart'));
      logChunks.push(`Installed Dart SDK from ${url}`);
      return { method: 'official-sdk', errorMessage: null };
    }

    if (languageId === 'csharp') {
      const scriptPath = path.join(os.tmpdir(), `dotnet-install-${Date.now()}.sh`);
      const dotnetDest = path.join(CODEFORGE_TOOLCHAINS_DIR, 'dotnet');
      await downloadToFile('https://dot.net/v1/dotnet-install.sh', scriptPath);
      fs.chmodSync(scriptPath, 0o755);
      const res = await runInstallProcess('bash', [
        scriptPath,
        '--channel',
        '8.0',
        '--install-dir',
        dotnetDest,
      ]);
      fs.rmSync(scriptPath, { force: true });
      if (res.output) logChunks.push(res.output);
      if (res.exitCode !== 0) {
        return { method: 'dotnet-install', errorMessage: `dotnet-install failed (exit ${res.exitCode}).` };
      }
      ensureSymlink(path.join(dotnetDest, 'dotnet'), path.join(CODEFORGE_BIN_DIR, 'dotnet'));
      return { method: 'dotnet-install.sh', errorMessage: null };
    }

    if (languageId === 'swift') {
      if (hasApt) {
        const swiftlyArch = os.arch() === 'arm64' ? 'aarch64' : 'x86_64';
        const swiftlyUrl = `https://download.swift.org/swiftly/linux/swiftly-${swiftlyArch}.tar.gz`;
        const tmpArchive = path.join(os.tmpdir(), `swiftly-${Date.now()}.tar.gz`);
        const tmpExtractDir = path.join(os.tmpdir(), `swiftly-extract-${Date.now()}`);
        try {
          fs.mkdirSync(tmpExtractDir, { recursive: true });
          await downloadToFile(swiftlyUrl, tmpArchive);
          const untar = await runInstallProcess('tar', ['-xzf', tmpArchive, '-C', tmpExtractDir]);
          if (untar.output) logChunks.push(untar.output);
          if (untar.exitCode === 0) {
            const swiftlyInstaller = path.join(tmpExtractDir, 'swiftly');
            const initRes = await runInstallProcess(swiftlyInstaller, [
              'init',
              '--quiet-shell-onchange',
              '-y',
            ]);
            if (initRes.output) logChunks.push(initRes.output);
            if (initRes.exitCode === 0) {
              const swiftlyBin = path.join(os.homedir(), '.local', 'share', 'swiftly', 'bin', 'swift');
              if (fs.existsSync(swiftlyBin)) {
                ensureSymlink(swiftlyBin, path.join(CODEFORGE_BIN_DIR, 'swift'));
                return { method: 'swiftly', errorMessage: null };
              }
            }
          }
        } finally {
          fs.rmSync(tmpArchive, { force: true });
          fs.rmSync(tmpExtractDir, { recursive: true, force: true });
        }
      }
      return {
        method: 'swift-linux',
        errorMessage: 'Automatic Swift installation requires swiftly or official distro packages on this Linux host.',
      };
    }

    return {
      method: 'linux-pkg',
      errorMessage: 'No supported package manager (apt-get, dnf, pacman) detected on this Linux system.',
    };
  }

  private async installOnMacOS(
    languageId: string,
    logChunks: string[],
  ): Promise<{ method: string; errorMessage: string | null }> {
    const hasBrew = await commandExists('brew');
    if (!hasBrew) {
      return {
        method: 'homebrew',
        errorMessage: 'Homebrew (brew) is required for one-click installation on macOS.',
      };
    }
    const brewMap: Record<string, { args: string[] }> = {
      c: { args: ['install', 'gcc'] },
      cpp: { args: ['install', 'gcc'] },
      rust: { args: ['install', 'rust'] },
      go: { args: ['install', 'go'] },
      zig: { args: ['install', 'zig'] },
      python: { args: ['install', 'python'] },
      java: { args: ['install', 'openjdk'] },
      csharp: { args: ['install', '--cask', 'dotnet-sdk'] },
      php: { args: ['install', 'php'] },
      ruby: { args: ['install', 'ruby'] },
      kotlin: { args: ['install', 'kotlin'] },
      swift: { args: ['install', 'swift'] },
      dart: { args: ['install', 'dart-lang/dart/dart'] },
    };
    const spec = brewMap[languageId];
    if (!spec) {
      return { method: 'homebrew', errorMessage: `No Homebrew recipe mapped for ${languageId}.` };
    }
    const res = await runInstallProcess('brew', spec.args);
    if (res.output) logChunks.push(res.output);
    return {
      method: `brew ${spec.args.join(' ')}`,
      errorMessage: res.exitCode === 0 ? null : `Homebrew install failed (exit ${res.exitCode}).`,
    };
  }

  private async installOnWindows(
    languageId: string,
    logChunks: string[],
  ): Promise<{ method: string; errorMessage: string | null }> {
    const hasWinget = await commandExists('winget');
    const hasChoco = !hasWinget && (await commandExists('choco'));
    const wingetIds: Record<string, string> = {
      c: 'LLVM.LLVM',
      cpp: 'LLVM.LLVM',
      rust: 'Rustlang.Rustup',
      go: 'GoLang.Go',
      zig: 'zig.zig',
      python: 'Python.Python.3.12',
      java: 'EclipseAdoptium.Temurin.21.JDK',
      csharp: 'Microsoft.DotNet.SDK.8',
      php: 'PHP.PHP',
      ruby: 'RubyInstallerTeam.Ruby.3.3',
      kotlin: 'JetBrains.Kotlin',
      dart: 'Google.DartSDK',
      swift: 'Swift.Toolchain',
    };
    if (hasWinget && wingetIds[languageId]) {
      const id = wingetIds[languageId];
      const res = await runInstallProcess('winget', [
        'install',
        '--id',
        id,
        '-e',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ]);
      if (res.output) logChunks.push(res.output);
      return {
        method: `winget (${id})`,
        errorMessage: res.exitCode === 0 ? null : `winget install failed (exit ${res.exitCode}).`,
      };
    }
    if (hasChoco) {
      const chocoMap: Record<string, string> = {
        c: 'mingw',
        cpp: 'mingw',
        rust: 'rust',
        go: 'golang',
        zig: 'zig',
        python: 'python',
        java: 'temurin21',
        csharp: 'dotnet-8.0-sdk',
        php: 'php',
        ruby: 'ruby',
        kotlin: 'kotlinc',
        dart: 'dart-sdk',
      };
      const pkg = chocoMap[languageId];
      if (pkg) {
        const res = await runInstallProcess('choco', ['install', pkg, '-y']);
        if (res.output) logChunks.push(res.output);
        return {
          method: `choco (${pkg})`,
          errorMessage: res.exitCode === 0 ? null : `choco install failed (exit ${res.exitCode}).`,
        };
      }
    }
    return {
      method: 'windows-pkg',
      errorMessage: 'No winget or Chocolatey package manager detected on Windows.',
    };
  }

  public async uninstall(
    languageId: string,
    customPaths: Record<string, string> = {},
  ): Promise<RuntimeInstallResult> {
    const lang = LANGUAGE_MAP[languageId];
    if (!lang) {
      throw new Error(`Unsupported language identifier: ${languageId}`);
    }

    const existingPromise = this.activeInstalls.get(languageId);
    if (existingPromise) {
      return existingPromise;
    }

    const job = this.runUninstall(languageId, customPaths).finally(() => {
      this.activeInstalls.delete(languageId);
    });
    this.activeInstalls.set(languageId, job);
    return job;
  }

  private async runUninstall(
    languageId: string,
    customPaths: Record<string, string>,
  ): Promise<RuntimeInstallResult> {
    const lang = LANGUAGE_MAP[languageId]!;
    const current = await this.detector.detectLanguage(lang, customPaths, true);

    if (lang.builtin) {
      return {
        languageId,
        success: false,
        action: 'uninstall',
        method: 'built-in',
        logs: '',
        errorMessage: `${lang.name} is built into CodeForge and cannot be uninstalled.`,
        runtime: current,
      };
    }

    if (current.status !== 'ready' && current.status !== 'installed') {
      return {
        languageId,
        success: true,
        action: 'uninstall',
        method: 'not-installed',
        logs: `${lang.name} is already uninstalled.`,
        errorMessage: null,
        runtime: current,
      };
    }

    let method = '';
    const logChunks: string[] = [];
    let uninstallError: string | null = null;

    try {
      // Clean any CodeForge-managed toolchain files and bin symlinks first
      const toolchainFolderMap: Record<string, string> = {
        zig: 'zig',
        kotlin: 'kotlin',
        dart: 'dart',
        csharp: 'dotnet',
      };
      const managedDir = toolchainFolderMap[languageId];
      if (managedDir) {
        const targetDir = path.join(CODEFORGE_TOOLCHAINS_DIR, managedDir);
        if (fs.existsSync(targetDir)) {
          fs.rmSync(targetDir, { recursive: true, force: true });
          method = 'codeforge-toolchain';
          logChunks.push(`Removed ${targetDir}`);
        }
      }
      for (const bin of lang.binaries) {
        const linkPath = path.join(CODEFORGE_BIN_DIR, bin);
        try {
          if (fs.existsSync(linkPath) || fs.lstatSync(linkPath)) {
            fs.rmSync(linkPath, { force: true });
            logChunks.push(`Removed ${linkPath}`);
            if (!method) method = 'codeforge-bin';
          }
        } catch {
          // ignore non-existent symlink
        }
      }

      if (languageId === 'rust' && (await commandExists('rustup'))) {
        const res = await runInstallProcess('rustup', ['self', 'uninstall', '-y']);
        if (res.output) logChunks.push(res.output);
        method = 'rustup self uninstall';
        if (res.exitCode !== 0) {
          uninstallError = `rustup uninstall failed (exit ${res.exitCode}).`;
        }
      }

      const afterLocalCheck = await this.detector.detectLanguage(lang, customPaths, true);
      if (afterLocalCheck.status === 'ready' || afterLocalCheck.status === 'installed') {
        if (process.platform === 'linux') {
          const res = await this.uninstallOnLinux(languageId, logChunks);
          method = res.method || method;
          uninstallError = res.errorMessage;
        } else if (process.platform === 'darwin') {
          const res = await this.uninstallOnMacOS(languageId, logChunks);
          method = res.method || method;
          uninstallError = res.errorMessage;
        } else if (process.platform === 'win32') {
          const res = await this.uninstallOnWindows(languageId, logChunks);
          method = res.method || method;
          uninstallError = res.errorMessage;
        }
      }
    } catch (err) {
      uninstallError = err instanceof Error ? err.message : String(err);
      logChunks.push(uninstallError);
    }

    const refreshed = await this.detector.detectLanguage(lang, customPaths, true);
    const removedCleanly = refreshed.status === 'not_installed';
    const logs = logChunks.filter(Boolean).join('\n').trim();

    if (!uninstallError && removedCleanly) {
      return {
        languageId,
        success: true,
        action: 'uninstall',
        method: method || 'removed',
        logs: logs || `Uninstalled ${lang.name}.`,
        errorMessage: null,
        runtime: refreshed,
      };
    }

    return {
      languageId,
      success: false,
      action: 'uninstall',
      method: method || 'failed',
      logs,
      errorMessage:
        uninstallError ??
        `${lang.name} binary is still present at ${refreshed.resolvedPath ?? 'system PATH'}.`,
      runtime: refreshed,
    };
  }

  private async uninstallOnLinux(
    languageId: string,
    logChunks: string[],
  ): Promise<{ method: string; errorMessage: string | null }> {
    const hasApt = await commandExists('apt-get');
    const hasDnf = !hasApt && (await commandExists('dnf'));
    const hasPacman = !hasApt && !hasDnf && (await commandExists('pacman'));

    const aptMap: Record<string, string[]> = {
      c: ['gcc'],
      cpp: ['g++'],
      rust: ['rustc', 'cargo'],
      go: ['golang-go'],
      java: ['default-jdk'],
      php: ['php-cli'],
      ruby: ['ruby-full'],
    };
    const dnfMap: Record<string, string[]> = {
      c: ['gcc'],
      cpp: ['gcc-c++'],
      rust: ['rust', 'cargo'],
      go: ['golang'],
      zig: ['zig'],
      java: ['java-21-openjdk-devel'],
      php: ['php-cli'],
      ruby: ['ruby'],
    };
    const pacmanMap: Record<string, string[]> = {
      c: ['gcc'],
      cpp: ['gcc'],
      rust: ['rust'],
      go: ['go'],
      zig: ['zig'],
      java: ['jdk-openjdk'],
      php: ['php'],
      ruby: ['ruby'],
      kotlin: ['kotlin'],
      dart: ['dart'],
    };

    if (hasApt && aptMap[languageId]) {
      const step = withSudoIfNeeded('apt-get', ['remove', '-y', ...aptMap[languageId]]);
      const res = await runInstallProcess(step.command, step.args);
      if (res.output) logChunks.push(res.output);
      return {
        method: `apt-get remove (${aptMap[languageId].join(' ')})`,
        errorMessage: res.exitCode === 0 ? null : `apt-get remove failed (exit ${res.exitCode}).`,
      };
    }

    if (hasDnf && dnfMap[languageId]) {
      const step = withSudoIfNeeded('dnf', ['remove', '-y', ...dnfMap[languageId]]);
      const res = await runInstallProcess(step.command, step.args);
      if (res.output) logChunks.push(res.output);
      return {
        method: `dnf remove (${dnfMap[languageId].join(' ')})`,
        errorMessage: res.exitCode === 0 ? null : `dnf remove failed (exit ${res.exitCode}).`,
      };
    }

    if (hasPacman && pacmanMap[languageId]) {
      const step = withSudoIfNeeded('pacman', ['-R', '--noconfirm', ...pacmanMap[languageId]]);
      const res = await runInstallProcess(step.command, step.args);
      if (res.output) logChunks.push(res.output);
      return {
        method: `pacman -R (${pacmanMap[languageId].join(' ')})`,
        errorMessage: res.exitCode === 0 ? null : `pacman remove failed (exit ${res.exitCode}).`,
      };
    }

    return {
      method: 'linux-uninstall',
      errorMessage: 'No supported package manager or managed toolchain found to uninstall.',
    };
  }

  private async uninstallOnMacOS(
    languageId: string,
    logChunks: string[],
  ): Promise<{ method: string; errorMessage: string | null }> {
    const hasBrew = await commandExists('brew');
    if (!hasBrew) {
      return {
        method: 'homebrew',
        errorMessage: 'Homebrew (brew) is required for one-click uninstall on macOS.',
      };
    }
    const brewMap: Record<string, { args: string[] }> = {
      c: { args: ['uninstall', 'gcc'] },
      cpp: { args: ['uninstall', 'gcc'] },
      rust: { args: ['uninstall', 'rust'] },
      go: { args: ['uninstall', 'go'] },
      zig: { args: ['uninstall', 'zig'] },
      java: { args: ['uninstall', 'openjdk'] },
      csharp: { args: ['uninstall', '--cask', 'dotnet-sdk'] },
      php: { args: ['uninstall', 'php'] },
      ruby: { args: ['uninstall', 'ruby'] },
      kotlin: { args: ['uninstall', 'kotlin'] },
      swift: { args: ['uninstall', 'swift'] },
      dart: { args: ['uninstall', 'dart'] },
    };
    const spec = brewMap[languageId];
    if (!spec) {
      return { method: 'homebrew', errorMessage: `No Homebrew formula mapped for ${languageId}.` };
    }
    const res = await runInstallProcess('brew', spec.args);
    if (res.output) logChunks.push(res.output);
    return {
      method: `brew ${spec.args.join(' ')}`,
      errorMessage: res.exitCode === 0 ? null : `Homebrew uninstall failed (exit ${res.exitCode}).`,
    };
  }

  private async uninstallOnWindows(
    languageId: string,
    logChunks: string[],
  ): Promise<{ method: string; errorMessage: string | null }> {
    const hasWinget = await commandExists('winget');
    const hasChoco = !hasWinget && (await commandExists('choco'));
    const wingetIds: Record<string, string> = {
      c: 'LLVM.LLVM',
      cpp: 'LLVM.LLVM',
      rust: 'Rustlang.Rustup',
      go: 'GoLang.Go',
      zig: 'zig.zig',
      java: 'EclipseAdoptium.Temurin.21.JDK',
      csharp: 'Microsoft.DotNet.SDK.8',
      php: 'PHP.PHP',
      ruby: 'RubyInstallerTeam.Ruby.3.3',
      kotlin: 'JetBrains.Kotlin',
      dart: 'Google.DartSDK',
      swift: 'Swift.Toolchain',
    };
    if (hasWinget && wingetIds[languageId]) {
      const id = wingetIds[languageId];
      const res = await runInstallProcess('winget', ['uninstall', '--id', id, '-e']);
      if (res.output) logChunks.push(res.output);
      return {
        method: `winget uninstall (${id})`,
        errorMessage: res.exitCode === 0 ? null : `winget uninstall failed (exit ${res.exitCode}).`,
      };
    }
    if (hasChoco) {
      const chocoMap: Record<string, string> = {
        c: 'mingw',
        cpp: 'mingw',
        rust: 'rust',
        go: 'golang',
        zig: 'zig',
        java: 'temurin21',
        csharp: 'dotnet-8.0-sdk',
        php: 'php',
        ruby: 'ruby',
        kotlin: 'kotlinc',
        dart: 'dart-sdk',
      };
      const pkg = chocoMap[languageId];
      if (pkg) {
        const res = await runInstallProcess('choco', ['uninstall', pkg, '-y']);
        if (res.output) logChunks.push(res.output);
        return {
          method: `choco uninstall (${pkg})`,
          errorMessage: res.exitCode === 0 ? null : `choco uninstall failed (exit ${res.exitCode}).`,
        };
      }
    }
    return {
      method: 'windows-pkg',
      errorMessage: 'No winget or Chocolatey package manager detected on Windows.',
    };
  }
}
