import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LANGUAGES, LANGUAGE_MAP, searchLanguages } from '../src/data/languages';
import { CodeForgeDatabase } from '../server/db';
import { DebugEngine } from '../server/debugEngine';
import { ExecutionEngine } from '../server/executionEngine';
import { RuntimeDetector } from '../server/runtimeDetector';
import { RuntimeInstaller } from '../server/runtimeInstaller';

describe('Language Registry & Search', () => {
  it('registers all 13 Systems & General languages with required adapter fields', () => {
    expect(LANGUAGES.length).toBe(13);
    for (const lang of LANGUAGES) {
      expect(['systems', 'general']).toContain(lang.category);
      expect(lang.id).toBeTruthy();
      expect(lang.name).toBeTruthy();
      expect(lang.extension.startsWith('.')).toBe(true);
      expect(lang.monacoLanguage).toBeTruthy();
      expect(lang.starterCode.length).toBeGreaterThan(0);
    }
    expect(LANGUAGE_MAP.javascript).toBeUndefined();
    expect(LANGUAGE_MAP.sql).toBeUndefined();
  });

  it('searches languages by query and category', () => {
    const cppMatches = searchLanguages('cpp');
    expect(cppMatches.some((l) => l.id === 'cpp')).toBe(true);

    const systems = searchLanguages('', 'systems');
    expect(systems.map((l) => l.id)).toEqual(
      expect.arrayContaining(['c', 'cpp', 'rust', 'go', 'zig']),
    );

    const general = searchLanguages('', 'general');
    expect(general.map((l) => l.id)).toEqual(
      expect.arrayContaining(['python', 'java', 'csharp', 'php', 'ruby', 'kotlin', 'swift', 'dart']),
    );
  });
});

describe('Runtime Detection', () => {
  it('detects installed runtimes and reports missing ones accurately', async () => {
    const detector = new RuntimeDetector();
    const statuses = await detector.detectAll({}, true);
    expect(statuses.length).toBe(LANGUAGES.length);

    const byId = Object.fromEntries(statuses.map((s) => [s.languageId, s]));
    expect(byId.python.status).toBe('ready');
    expect(byId.c.status).toBe('ready');
    expect(byId.cpp.status).toBe('ready');
  });

  it('flags invalid custom executable path as detection_failed', async () => {
    const detector = new RuntimeDetector();
    const status = await detector.detectLanguage(
      LANGUAGE_MAP.python,
      { python: '/nonexistent/path/to/python999' },
      true,
    );
    expect(status.status).toBe('detection_failed');
  });

  it('validates RuntimeInstaller allowlist and reports already-installed runtimes cleanly', async () => {
    const detector = new RuntimeDetector();
    const installer = new RuntimeInstaller(detector);

    await expect(installer.install('nonexistent_lang')).rejects.toThrow(/Unsupported language/);

    const pyInstall = await installer.install('python');
    expect(pyInstall.success).toBe(true);
    expect(pyInstall.alreadyInstalled).toBe(true);
    expect(pyInstall.runtime.status).toBe('ready');
  });
});

describe('Local Execution Engine', () => {
  const detector = new RuntimeDetector();
  const engine = new ExecutionEngine(detector);

  it('compiles and executes C code with custom stdin', async () => {
    const res = await engine.execute({
      jobId: 'test-c',
      languageId: 'c',
      code: `#include <stdio.h>
int main(void) {
  int a, b;
  if (scanf("%d %d", &a, &b) == 2) printf("SUM=%d\\n", a + b);
  return 0;
}`,
      stdin: '17 25\n',
    });
    expect(res.status).toBe('succeeded');
    expect(res.stdout.trim()).toBe('SUM=42');
    expect(res.exitCode).toBe(0);
  });

  it('compiles and executes C++ code with custom stdin', async () => {
    const res = await engine.execute({
      jobId: 'test-cpp',
      languageId: 'cpp',
      code: `#include <iostream>
#include <string>
int main() {
  std::string s;
  std::getline(std::cin, s);
  std::cout << "CPP:" << s << "\\n";
  return 0;
}`,
      stdin: 'OfflineEngine\n',
    });
    expect(res.status).toBe('succeeded');
    expect(res.stdout.trim()).toBe('CPP:OfflineEngine');
  });

  it('executes Python code with stdin', async () => {
    const res = await engine.execute({
      jobId: 'test-py',
      languageId: 'python',
      code: 'import sys\ndata = sys.stdin.read().strip()\nprint(f"PY:{data.upper()}")',
      stdin: 'codeforge',
    });
    expect(res.status).toBe('succeeded');
    expect(res.stdout.trim()).toBe('PY:CODEFORGE');
  });

  it('captures C compilation failures separately', async () => {
    const res = await engine.execute({
      jobId: 'test-compile-fail',
      languageId: 'c',
      code: 'int main(void) { undeclared_symbol = 5; return 0; }',
      stdin: '',
    });
    expect(res.status).toBe('compile_error');
    expect(res.phase).toBe('compile');
    expect(res.compileOutput.length).toBeGreaterThan(0);
  });

  it('captures runtime errors and non-zero exit codes', async () => {
    const res = await engine.execute({
      jobId: 'test-runtime-fail',
      languageId: 'python',
      code: 'raise ValueError("boom")',
      stdin: '',
    });
    expect(res.status).toBe('runtime_error');
    expect(res.exitCode).not.toBe(0);
    expect(res.stderr).toContain('ValueError: boom');
  });

  it('enforces execution timeout on infinite loops', async () => {
    const res = await engine.execute({
      jobId: 'test-timeout',
      languageId: 'python',
      code: 'while True: pass',
      stdin: '',
      timeoutMs: 1000,
    });
    expect(res.status).toBe('timed_out');
  }, 10000);

  it('terminates an active execution job when stopped by user', async () => {
    const jobId = 'test-stop-job';
    const promise = engine.execute({
      jobId,
      languageId: 'python',
      code: 'import time\ntime.sleep(30)',
      stdin: '',
      timeoutMs: 10000,
    });

    await new Promise((r) => setTimeout(r, 250));
    const stopped = engine.terminateJob(jobId);
    expect(stopped).toBe(true);

    const res = await promise;
    expect(res.status).toBe('terminated');
  }, 10000);

  it('honestly reports missing Java runtime when javac/java are not installed', async () => {
    const statuses = await detector.detectAll({}, false);
    const javaStatus = statuses.find((s) => s.languageId === 'java');
    if (javaStatus?.status === 'not_installed') {
      const res = await engine.execute({
        jobId: 'test-java-missing',
        languageId: 'java',
        code: 'public class Main { public static void main(String[] a) {} }',
        stdin: '',
      });
      expect(res.status).toBe('runtime_error');
      expect(res.errorMessage).toContain('Missing');
    }
  });
});

describe('Step-by-Step Debug Engine', () => {
  const detector = new RuntimeDetector();
  const debugEngine = new DebugEngine(detector);

  it('traces Python execution step-by-step with variable observer and incremental stdout', async () => {
    const trace = await debugEngine.trace({
      jobId: 'dbg-py-1',
      languageId: 'python',
      code: [
        'total = 0',
        'for i in range(1, 4):',
        '    total += i',
        '    print(f"step={total}")',
      ].join('\n'),
      stdin: '',
    });

    expect(trace.status).toBe('succeeded');
    expect(trace.steps.length).toBeGreaterThan(5);
    expect(trace.stdout).toContain('step=1');
    expect(trace.stdout).toContain('step=6');

    const firstStep = trace.steps[0];
    const lastStep = trace.steps[trace.steps.length - 1];
    expect(firstStep.stdout).toBe('');
    expect(lastStep.stdout).toContain('step=6');
    expect(lastStep.locals.some((v) => v.name === 'total' && v.value === '6')).toBe(true);
  });

  it('traces C++ execution step-by-step with variable observer and incremental cout output', async () => {
    const trace = await debugEngine.trace({
      jobId: 'dbg-cpp-1',
      languageId: 'cpp',
      code: `#include<bits/stdc++.h>
using namespace std;

int main() {
  int a = 3;
  int b = 4;
  int sum = a + b;
  cout << "SUM=" << sum << "\\n";
  return 0;
}`,
      stdin: '',
    });

    expect(trace.status).toBe('succeeded');
    expect(trace.steps.length).toBeGreaterThanOrEqual(4);
    expect(trace.stdout.trim()).toBe('SUM=7');

    const beforeCout = trace.steps.find((s) => s.line === 8);
    expect(beforeCout).toBeDefined();
    expect(beforeCout!.locals.some((v) => v.name === 'sum' && v.value === '7')).toBe(true);
    expect(beforeCout!.stdout).toBe('');

    const lastStep = trace.steps[trace.steps.length - 1];
    expect(lastStep.stdout.trim()).toBe('SUM=7');
  });

  it('traces C execution step-by-step and reports compile errors accurately', async () => {
    const bad = await debugEngine.trace({
      jobId: 'dbg-c-err',
      languageId: 'c',
      code: 'int main(void) { missing_var = 1; return 0; }',
      stdin: '',
    });
    expect(bad.status).toBe('compile_error');
    expect(bad.compileOutput.length).toBeGreaterThan(0);

    const ok = await debugEngine.trace({
      jobId: 'dbg-c-ok',
      languageId: 'c',
      code: `#include <stdio.h>
int main(void) {
  int x = 10;
  printf("C=%d\\n", x * 2);
  return 0;
}`,
      stdin: '',
    });
    expect(ok.status).toBe('succeeded');
    expect(ok.steps.length).toBeGreaterThanOrEqual(2);
    expect(ok.stdout.trim()).toBe('C=20');
  });

  it('reuses cached binaries cleanly for repeat C++ Run and Debug with updated stdin', async () => {
    const detector2 = new RuntimeDetector();
    const exec2 = new ExecutionEngine(detector2);
    const dbg2 = new DebugEngine(detector2);
    const cppStdinCode = `#include<bits/stdc++.h>
using namespace std;

int main() {
  int x = 0;
  cin >> x;
  cout << "VAL=" << (x * 10) << "\\n";
  return 0;
}`;

    const run1 = await exec2.execute({
      jobId: 'cache-run-1',
      languageId: 'cpp',
      code: cppStdinCode,
      stdin: '3\n',
    });
    expect(run1.status).toBe('succeeded');
    expect(run1.stdout.trim()).toBe('VAL=30');

    const run2 = await exec2.execute({
      jobId: 'cache-run-2',
      languageId: 'cpp',
      code: cppStdinCode,
      stdin: '9\n',
    });
    expect(run2.status).toBe('succeeded');
    expect(run2.compileDurationMs).toBe(0);
    expect(run2.stdout.trim()).toBe('VAL=90');

    const dbg1 = await dbg2.trace({
      jobId: 'cache-dbg-1',
      languageId: 'cpp',
      code: cppStdinCode,
      stdin: '4\n',
    });
    expect(dbg1.status).toBe('succeeded');
    expect(dbg1.stdout.trim()).toBe('VAL=40');

    const dbg2Run = await dbg2.trace({
      jobId: 'cache-dbg-2',
      languageId: 'cpp',
      code: cppStdinCode,
      stdin: '7\n',
    });
    expect(dbg2Run.status).toBe('succeeded');
    expect(dbg2Run.stdout.trim()).toBe('VAL=70');
    expect(dbg2Run.durationMs).toBeLessThan(500);
  });
});

describe('SQLite Snippet Persistence', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeforge-db-test-'));
  const dbPath = path.join(tempDir, 'test.db');

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  beforeAll(() => {
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
  });

  it('creates, searches, updates, duplicates, deletes, and persists across restart', () => {
    const db1 = new CodeForgeDatabase(dbPath);
    const folder = db1.createFolder('Algorithms');
    const s1 = db1.createSnippet({
      title: 'QuickSort in C++',
      languageId: 'cpp',
      code: 'int main() { return 0; }',
      stdin: '5 4 3',
      description: 'Partition sort',
      tags: ['sorting', 'cpp'],
      folderId: folder.id,
    });
    expect(s1.title).toBe('QuickSort in C++');

    const byTag = db1.listSnippets({ query: 'sorting' });
    expect(byTag.length).toBe(1);

    const updated = db1.updateSnippet(s1.id, { title: 'QuickSort Optimized' });
    expect(updated?.title).toBe('QuickSort Optimized');

    const copy = db1.duplicateSnippet(s1.id);
    expect(copy?.title).toBe('QuickSort Optimized (Copy)');
    db1.close();

    // Simulate application restart by opening a fresh DatabaseSync handle
    const db2 = new CodeForgeDatabase(dbPath);
    const persisted = db2.listSnippets();
    expect(persisted.length).toBe(2);
    expect(persisted.some((s) => s.title === 'QuickSort Optimized')).toBe(true);

    expect(db2.deleteSnippet(copy!.id)).toBe(true);
    expect(db2.listSnippets().length).toBe(1);

    const savedSettings = db2.updateSettings({
      fontSize: 16,
      fontFamily: 'fira-code',
      fontLigatures: true,
    });
    expect(savedSettings.fontSize).toBe(16);
    expect(savedSettings.fontFamily).toBe('fira-code');
    expect(savedSettings.fontLigatures).toBe(true);
    db2.close();
  });
});

describe('Editor Font & Ligature Settings', () => {
  it('resolves all 9 font options and switches to ligature-capable stack when enabled', async () => {
    const { EDITOR_FONT_OPTIONS, findFontOption, resolveEditorFontStack } = await import(
      '../src/utils/editorFonts'
    );
    expect(EDITOR_FONT_OPTIONS.map((f) => f.label)).toEqual([
      'Default',
      'Fira Code',
      'JetBrains Mono',
      'Cascadia Code',
      'Source Code Pro',
      'Roboto Mono',
      'Consolas',
      'Monaco',
      'Ubuntu Mono',
    ]);
    expect(findFontOption('default').label).toBe('Default');
    expect(resolveEditorFontStack('default', true)).toContain('Fira Code');
    expect(resolveEditorFontStack('jetbrains-mono', true)).toContain('JetBrains Mono');
    expect(resolveEditorFontStack('consolas', false)).toBe('Consolas, monospace');
  });
});

describe('App Update Checker', () => {
  it('compares semantic versions and detects up-to-date vs available updates', async () => {
    const {
      compareSemver,
      parseUpdateManifest,
      checkForAppUpdates,
      validateSafeHttpsUrl,
    } = await import('../server/updateChecker');

    expect(compareSemver('1.1.0', '1.0.0')).toBeGreaterThan(0);
    expect(compareSemver('v1.0.1', '1.0.0')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('1.0.0', '1.0.0-beta.1')).toBeGreaterThan(0);

    const parsedGh = parseUpdateManifest({
      tag_name: 'v1.4.2',
      body: 'Faster debugging and timer bar',
      html_url: 'https://github.com/example/codeforge/releases/tag/v1.4.2',
      published_at: '2026-12-16T00:00:00Z',
    });
    expect(parsedGh.version).toBe('1.4.2');
    expect(parsedGh.downloadUrl).toBe('https://github.com/example/codeforge/releases/tag/v1.4.2');

    // Rejects unsafe URLs (non-HTTPS, loopback, metadata, private IPs)
    await expect(validateSafeHttpsUrl('http://example.com/version.json')).rejects.toThrow(/https/i);
    await expect(validateSafeHttpsUrl('https://localhost/version.json')).rejects.toThrow();
    await expect(validateSafeHttpsUrl('https://127.0.0.1/version.json')).rejects.toThrow();
    await expect(validateSafeHttpsUrl('https://169.254.169.254/latest/meta-data')).rejects.toThrow();
    await expect(validateSafeHttpsUrl('https://10.0.0.5/version.json')).rejects.toThrow();

    const pkgVersion = (
      JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
        version: string;
      }
    ).version;

    // When installed matches manifest, reports using latest version
    const latestRes = await checkForAppUpdates({ currentVersionOverride: pkgVersion });
    expect(latestRes.status).toBe('up_to_date');
    expect(latestRes.message).toContain('latest version');

    // When installed is older (1.0.0) than manifest (1.1.0), reports new version available
    const updateRes = await checkForAppUpdates({ currentVersionOverride: '1.0.0' });
    expect(updateRes.status).toBe('update_available');
    expect(updateRes.latestVersion).toBe(pkgVersion);
    expect(updateRes.message).toContain('New version available');
  });
});

describe('Desktop Download Packages & Endpoints', () => {
  it('builds manifest descriptors and source tarball with valid SHA-256 hashes', async () => {
    const {
      getDownloadManifest,
      ensureSourceArchive,
    } = await import('../server/downloadPackages');

    const manifest = await getDownloadManifest('https://codeforge.example.com');
    expect(manifest.map((p) => p.id)).toEqual(['win', 'macos', 'linux', 'source']);
    for (const item of manifest) {
      expect(item.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(item.sizeBytes).toBeGreaterThan(10000);
      expect(item.launchSteps.length).toBeGreaterThan(0);
    }

    const source = await ensureSourceArchive();
    expect(fs.existsSync(source.filePath)).toBe(true);
    expect(source.sizeBytes).toBeGreaterThan(10000);
  });

  it('serves manifest, source tarball, checksums, and 404 for invalid target via Express app', async () => {
    const pkgVersion = (
      JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
        version: string;
      }
    ).version;
    const { createApp } = await import('../server');
    const { app, db } = createApp(':memory:');

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected port');
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const manifestRes = await fetch(`${baseUrl}/api/download/manifest`);
      expect(manifestRes.status).toBe(200);
      const manifestJson = (await manifestRes.json()) as { packages: Array<{ id: string }> };
      expect(manifestJson.packages.map((p) => p.id)).toEqual(['win', 'macos', 'linux', 'source']);

      const sourceRes = await fetch(`${baseUrl}/api/download/package/source`);
      expect(sourceRes.status).toBe(200);
      expect(sourceRes.headers.get('content-disposition')).toContain(
        `CodeForge-${pkgVersion}-source.tar.gz`,
      );

      const checksumRes = await fetch(`${baseUrl}/api/download/package/checksums`);
      expect(checksumRes.status).toBe(200);
      const checksumText = await checksumRes.text();
      expect(checksumText).toContain(`CodeForge-${pkgVersion}-source.tar.gz`);

      const invalidRes = await fetch(`${baseUrl}/api/download/package/unknown-os`);
      expect(invalidRes.status).toBe(404);

      const runtimesRes = await fetch(`${baseUrl}/api/runtimes?refresh=1`);
      expect(runtimesRes.status).toBe(200);
      expect(runtimesRes.headers.get('cache-control')).toContain('no-store');
      const runtimesJson = (await runtimesRes.json()) as {
        runtimes: Array<{ languageId: string; status: string; resolvedPath: string | null }>;
      };
      expect(runtimesJson.runtimes.length).toBe(LANGUAGES.length);
      const cppRt = runtimesJson.runtimes.find((r) => r.languageId === 'cpp');
      const pyRt = runtimesJson.runtimes.find((r) => r.languageId === 'python');
      expect(cppRt?.status).toBe('ready');
      expect(cppRt?.resolvedPath).toBeTruthy();
      expect(pyRt?.status).toBe('ready');
      expect(pyRt?.resolvedPath).toBeTruthy();

      const versionJsonRes = await fetch(`${baseUrl}/version.json`);
      expect(versionJsonRes.status).toBe(200);
      expect(versionJsonRes.headers.get('cache-control')).toContain('no-store');
      const versionJson = (await versionJsonRes.json()) as { version: string };
      expect(versionJson.version).toBe(pkgVersion);

      const outdatedCheckRes = await fetch(
        `${baseUrl}/api/updates/check?clientVersion=1.0.0`,
      );
      expect(outdatedCheckRes.status).toBe(200);
      expect(outdatedCheckRes.headers.get('cache-control')).toContain('no-store');
      const { updateInfo: outdatedCheck } = (await outdatedCheckRes.json()) as {
        updateInfo: {
          status: string;
          currentVersion: string;
          latestVersion: string | null;
          message: string;
        };
      };
      expect(outdatedCheck.status).toBe('update_available');
      expect(outdatedCheck.currentVersion).toBe('1.0.0');
      expect(outdatedCheck.latestVersion).toBe(pkgVersion);
      expect(outdatedCheck.message).toContain('New version available');

      const latestCheckRes = await fetch(
        `${baseUrl}/api/updates/check?clientVersion=${encodeURIComponent(pkgVersion)}`,
      );
      expect(latestCheckRes.status).toBe(200);
      expect(latestCheckRes.headers.get('cache-control')).toContain('no-store');
      const { updateInfo: latestCheck } = (await latestCheckRes.json()) as {
        updateInfo: {
          status: string;
          currentVersion: string;
          latestVersion: string | null;
          message: string;
        };
      };
      expect(latestCheck.status).toBe('up_to_date');
      expect(latestCheck.currentVersion).toBe(pkgVersion);
      expect(latestCheck.message).toBe(`You are using the latest version (v${pkgVersion}).`);

      const unknownApiRes = await fetch(`${baseUrl}/api/unknown-endpoint`);
      expect(unknownApiRes.status).toBe(404);
      expect(unknownApiRes.headers.get('cache-control')).toContain('no-store');
      expect(unknownApiRes.headers.get('content-type')).toContain('application/json');
      const unknownApiJson = (await unknownApiRes.json()) as { error: string };
      expect(unknownApiJson.error).toContain('Unknown API route');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      db.close();
    }
  });
});

describe('Bridge Runtime Status Normalization', () => {
  it('normalizes snake_case, active statuses, and fills missing languages without staying Checking', async () => {
    const { isRuntimeActive, normalizeRuntimeList } = await import(
      '../src/utils/runtimeStatus'
    );

    const normalized = normalizeRuntimeList([
      {
        language_id: 'cpp',
        status: 'active',
        detected_binary: 'g++',
        resolved_path: '/usr/bin/g++',
        version: 'g++ 12.2.0',
      },
      {
        languageId: 'python',
        status: 'Installed',
        detectedBinary: 'python3',
        resolvedPath: '/usr/bin/python3',
      },
    ]);

    expect(normalized.length).toBe(LANGUAGES.length);
    const byId = Object.fromEntries(normalized.map((r) => [r.languageId, r]));
    expect(isRuntimeActive(byId.cpp)).toBe(true);
    expect(byId.cpp.status).toBe('ready');
    expect(byId.cpp.resolvedPath).toBe('/usr/bin/g++');
    expect(isRuntimeActive(byId.python)).toBe(true);
    expect(byId.python.status).toBe('installed');
    expect(byId.rust.status).toBe('not_installed');

    expect(() => normalizeRuntimeList({ runtimes: [] })).toThrow();
    expect(() => normalizeRuntimeList({})).toThrow();
  });
});

describe('Browser Built-in Fallback Runtime (C/C++/Python)', () => {
  it('marks C, C++, and Python as ready when server is unavailable and runs/debugs C++ offline', async () => {
    const {
      getBrowserBuiltinRuntimes,
      executeInBrowser,
      debugInBrowser,
      isBrowserBuiltinLanguage,
    } = await import('../src/utils/browserRuntime');

    expect(isBrowserBuiltinLanguage('cpp')).toBe(true);
    expect(isBrowserBuiltinLanguage('python')).toBe(true);
    expect(isBrowserBuiltinLanguage('c')).toBe(true);
    expect(isBrowserBuiltinLanguage('rust')).toBe(false);

    const runtimes = getBrowserBuiltinRuntimes();
    expect(runtimes.length).toBe(LANGUAGES.length);
    const byId = Object.fromEntries(runtimes.map((r) => [r.languageId, r]));
    expect(byId.cpp.status).toBe('ready');
    expect(byId.python.status).toBe('ready');
    expect(byId.c.status).toBe('ready');
    expect(byId.rust.status).toBe('not_installed');

    const cppRun = await executeInBrowser({
      jobId: 'browser-cpp-1',
      languageId: 'cpp',
      code: '#include<bits/stdc++.h>\nusing namespace std;\nint main(){int a,b; cin>>a>>b; cout<<"SUM="<<(a+b)<<endl; return 0;}',
      stdin: '12 30',
      timeoutMs: 5000,
    });
    expect(cppRun.status).toBe('succeeded');
    expect(cppRun.exitCode).toBe(0);
    expect(cppRun.stdout).toContain('SUM=42');

    const cRun = await executeInBrowser({
      jobId: 'browser-c-1',
      languageId: 'c',
      code: '#include <stdio.h>\nint main(){ printf("HI_C\\n"); return 0; }',
      stdin: '',
      timeoutMs: 5000,
    });
    expect(cRun.status).toBe('succeeded');
    expect(cRun.stdout).toContain('HI_C');

    const cppDebug = await debugInBrowser({
      jobId: 'browser-cpp-dbg',
      languageId: 'cpp',
      code: '#include <iostream>\nusing namespace std;\nint main(){\n  int x = 5;\n  int y = x * 2;\n  cout << y << endl;\n  return 0;\n}',
      stdin: '',
      timeoutMs: 5000,
    });
    expect(cppDebug.status).toBe('succeeded');
    expect(cppDebug.steps.length).toBeGreaterThan(1);
    expect(cppDebug.stdout.trim()).toBe('10');

    // Regression: starter C++ (<bits/stdc++.h> registers NULL in global scope) and starter C
    const starterCppDbg = await debugInBrowser({
      jobId: 'browser-cpp-starter-dbg',
      languageId: 'cpp',
      code: LANGUAGE_MAP.cpp.starterCode,
      stdin: LANGUAGE_MAP.cpp.sampleInput,
      timeoutMs: 5000,
    });
    expect(starterCppDbg.status).toBe('succeeded');
    expect(starterCppDbg.steps.length).toBeGreaterThanOrEqual(1);
    expect(starterCppDbg.errorMessage).toBeNull();

    const ptrDbg = await debugInBrowser({
      jobId: 'browser-cpp-ptr-dbg',
      languageId: 'cpp',
      code: '#include<bits/stdc++.h>\nusing namespace std;\nint main(){\n  int x = 7;\n  int *p = &x;\n  int *uninitPtr;\n  cout << *p << endl;\n  return 0;\n}',
      stdin: '',
      timeoutMs: 5000,
    });
    expect(ptrDbg.status).toBe('succeeded');
    expect(ptrDbg.stdout.trim()).toBe('7');
    expect(ptrDbg.steps.some((s) => s.locals.some((v) => v.name === 'x' && v.value === '7'))).toBe(true);

    const starterCDbg = await debugInBrowser({
      jobId: 'browser-c-starter-dbg',
      languageId: 'c',
      code: LANGUAGE_MAP.c.starterCode,
      stdin: LANGUAGE_MAP.c.sampleInput,
      timeoutMs: 5000,
    });
    expect(starterCDbg.status).toBe('succeeded');
    expect(starterCDbg.steps.length).toBeGreaterThan(1);
    expect(starterCDbg.stdout).toContain('Squared count: 25');
  });

  it('resolves valid HTTPS direct installer downloads for all external runtimes without setup guides', async () => {
    const { resolveDirectRuntimeDownload } = await import(
      '../src/utils/runtimeDirectDownloads'
    );
    const externalIds = ['rust', 'go', 'zig', 'java', 'csharp', 'php', 'ruby', 'kotlin', 'swift', 'dart'];
    for (const id of externalIds) {
      const info = await resolveDirectRuntimeDownload(id);
      expect(info.languageId).toBe(id);
      expect(info.url).toMatch(/^https:\/\//);
      expect(info.filename.length).toBeGreaterThan(3);
    }
  });

  it('supports runtime uninstall protection for built-ins and clean status for external runtimes', async () => {
    const detector = new RuntimeDetector();
    const installer = new RuntimeInstaller(detector);

    const builtinAttempt = await installer.uninstall('cpp');
    expect(builtinAttempt.success).toBe(false);
    expect(builtinAttempt.method).toBe('built-in');

    const alreadyRemoved = await installer.uninstall('zig');
    expect(alreadyRemoved.success).toBe(true);
    expect(alreadyRemoved.action).toBe('uninstall');
    expect(alreadyRemoved.runtime.status).toBe('not_installed');

    const { createApp } = await import('../server');
    const { app, db } = createApp(':memory:');
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected port');
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/runtimes/uninstall`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ languageId: 'zig' }),
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        installResult: { success: boolean; runtime: { status: string } };
      };
      expect(data.installResult.success).toBe(true);
      expect(data.installResult.runtime.status).toBe('not_installed');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      db.close();
    }
  });
});

describe('Full Workspace Backup & Companion Loopback Bridge', () => {
  it('exports and restores settings & customPaths alongside snippets and folders', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeforge-backup-test-'));
    const db1Path = path.join(tempDir, 'source.db');
    const db2Path = path.join(tempDir, 'target.db');

    try {
      const db1 = new CodeForgeDatabase(db1Path);
      const folder = db1.createFolder('Interview Prep');
      db1.createSnippet({
        title: 'Two Sum C++',
        languageId: 'cpp',
        code: 'int main() { return 0; }',
        folderId: folder.id,
        tags: ['arrays'],
      });
      db1.updateSettings({
        fontSize: 17,
        fontFamily: 'jetbrains-mono',
        fontLigatures: true,
        customPaths: { rust: '/opt/rust/bin/rustc' },
      });

      const backup = db1.exportBackup();
      expect(backup.version).toBe(2);
      expect(backup.settings?.fontSize).toBe(17);
      expect(backup.settings?.fontFamily).toBe('jetbrains-mono');
      expect(backup.settings?.customPaths.rust).toBe('/opt/rust/bin/rustc');
      db1.close();

      const db2 = new CodeForgeDatabase(db2Path);
      const restoreRes = db2.restoreBackup(backup);
      expect(restoreRes.foldersRestored).toBe(1);
      expect(restoreRes.snippetsRestored).toBe(1);
      expect(restoreRes.settingsRestored).toBe(true);

      const restoredSettings = db2.getSettings();
      expect(restoredSettings.fontSize).toBe(17);
      expect(restoredSettings.fontFamily).toBe('jetbrains-mono');
      expect(restoredSettings.fontLigatures).toBe(true);
      expect(restoredSettings.customPaths.rust).toBe('/opt/rust/bin/rustc');
      db2.close();
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('serves CORS and Private Network Access preflight headers for local companion requests', async () => {
    const { createApp } = await import('../server');
    const { app, db } = createApp(':memory:');
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected port');
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const preflight = await fetch(`${baseUrl}/api/runtimes`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://codeforge.example.com',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Private-Network': 'true',
        },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
      expect(preflight.headers.get('access-control-allow-private-network')).toBe('true');

      const { ideBridge } = await import('../src/services/bridge');
      expect(ideBridge.setLocalServerUrl('http://127.0.0.1:3000/')).toBe('http://127.0.0.1:3000');
      expect(() => ideBridge.setLocalServerUrl('https://evil.example.com:3000')).toThrow(
        /localhost|127\.0\.0\.1/i,
      );
      expect(ideBridge.setLocalServerUrl('')).toBe('http://localhost:3000');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      db.close();
    }
  });
});

describe('Offline Speed & Bridge Short-Circuit Optimization', () => {
  it('bypasses redundant /api/* network round-trips once browser-builtin mode is active while preserving explicit refresh', async () => {
    const { ideBridge } = await import('../src/services/bridge');
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;

    try {
      ideBridge.resetConnectionCache();
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        return new Response('Not Found', {
          status: 404,
          headers: { 'Content-Type': 'text/plain' },
        });
      }) as typeof fetch;

      // Initial probe detects static/offline host once
      const initialRuntimes = await ideBridge.detectRuntimes(false);
      expect(initialRuntimes.find((r) => r.languageId === 'cpp')?.status).toBe('ready');
      expect(ideBridge.getBackendMode()).toBe('browser-builtin');
      expect(fetchCalls).toBe(1);

      // Subsequent calls must short-circuit locally with ZERO extra network calls
      fetchCalls = 0;
      const execRes = await ideBridge.executeProgram({
        jobId: 'offline-fast-cpp',
        languageId: 'cpp',
        code: '#include <iostream>\nusing namespace std;\nint main(){ cout << "FAST_OFFLINE\\n"; return 0; }',
        stdin: '',
        timeoutMs: 5000,
      });
      expect(execRes.status).toBe('succeeded');
      expect(execRes.stdout.trim()).toBe('FAST_OFFLINE');

      const cachedRuntimes = await ideBridge.detectRuntimes(false);
      expect(cachedRuntimes.length).toBe(LANGUAGES.length);
      const settings = await ideBridge.getSettings();
      expect(settings.defaultLanguage).toBeTruthy();
      const sysInfo = await ideBridge.getSystemInfo();
      expect(sysInfo.databasePath).toBeTruthy();
      const snippets = await ideBridge.listSnippets();
      expect(Array.isArray(snippets)).toBe(true);

      expect(fetchCalls).toBe(0);

      // Explicit refresh still probes /api/runtimes to reconnect if server returns
      let refreshedCount = 0;
      globalThis.fetch = (async () => {
        refreshedCount += 1;
        return new Response('Not Found', {
          status: 404,
          headers: { 'Content-Type': 'text/plain' },
        });
      }) as typeof fetch;
      await ideBridge.detectRuntimes(true);
      expect(refreshedCount).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
      ideBridge.resetConnectionCache();
    }
  });
});

describe('Offline Debugger Upgrades, Watch Evaluator, Test Cases & Templates', () => {
  it('traces Python offline step-by-step via Skulpt with function locals and live callStack', async () => {
    const skulptMainPath = path.resolve(process.cwd(), 'public/runtimes/skulpt.min.js');
    const skulptStdlibPath = path.resolve(process.cwd(), 'public/runtimes/skulpt-stdlib.js');
    const g = globalThis as unknown as {
      Sk?: unknown;
      window?: typeof globalThis;
      document?: { getElementById?: () => null };
    };
    const prevSk = g.Sk;
    const prevWindow = g.window;
    const prevDocument = g.document;

    try {
      if (!g.window) g.window = globalThis;
      if (!g.document) g.document = { getElementById: () => null };
      vm.runInThisContext(fs.readFileSync(skulptMainPath, 'utf8'), { filename: 'skulpt.min.js' });
      vm.runInThisContext(fs.readFileSync(skulptStdlibPath, 'utf8'), {
        filename: 'skulpt-stdlib.js',
      });

      const { debugInBrowser } = await import('../src/utils/browserRuntime');
      const pyTrace = await debugInBrowser({
        jobId: 'browser-py-step-dbg',
        languageId: 'python',
        code: [
          'def add(a, b):',
          '    total = a + b',
          '    return total',
          'ans = add(4, 5)',
          'print(ans)',
        ].join('\n'),
        stdin: '',
        timeoutMs: 5000,
      });

      expect(pyTrace.status).toBe('succeeded');
      expect(pyTrace.stdout.trim()).toBe('9');
      expect(pyTrace.steps.length).toBeGreaterThan(3);

      const insideAddStep = pyTrace.steps.find(
        (s) =>
          s.callStack?.some((f) => f.functionName === 'add') &&
          s.locals.some((v) => v.name === 'total' && v.value === '9'),
      );
      expect(insideAddStep).toBeDefined();
      expect(insideAddStep?.callStack?.map((f) => f.functionName)).toEqual(['<module>', 'add']);
    } finally {
      g.Sk = prevSk;
      g.window = prevWindow;
      g.document = prevDocument;
    }
  });

  it('tracks C++ callStack frames across helper functions in offline debugInBrowser', async () => {
    const { debugInBrowser } = await import('../src/utils/browserRuntime');
    const trace = await debugInBrowser({
      jobId: 'browser-cpp-callstack',
      languageId: 'cpp',
      code: [
        '#include <iostream>',
        'using namespace std;',
        'int add(int a, int b) {',
        '  int sum = a + b;',
        '  return sum;',
        '}',
        'int main() {',
        '  int res = add(3, 8);',
        '  cout << res << endl;',
        '  return 0;',
        '}',
      ].join('\n'),
      stdin: '',
      timeoutMs: 5000,
    });

    expect(trace.status).toBe('succeeded');
    expect(trace.stdout.trim()).toBe('11');
    const helperStep = trace.steps.find((s) =>
      s.callStack?.some((f) => f.functionName === 'add'),
    );
    expect(helperStep).toBeDefined();
    expect(helperStep?.callStack?.[0]?.functionName).toBe('main');
  });

  it('safely evaluates watch expressions and parses pointer/array memory shapes', async () => {
    const { evaluateWatchExpressions, parseVariableMemoryShape } = await import(
      '../src/utils/debugWatch'
    );

    const step = {
      stepIndex: 0,
      line: 4,
      event: 'line' as const,
      functionName: 'main',
      stdout: '',
      stderr: '',
      locals: [
        { name: 'a', type: 'int', value: '3' },
        { name: 'b', type: 'int', value: '4' },
        { name: 'nums', type: 'int[]', value: '[10, 20, 30]' },
        { name: 'p', type: 'int*', value: '-> 99' },
        { name: 'nullPtr', type: 'int*', value: 'nullptr' },
      ],
    };

    const evaluated = evaluateWatchExpressions(
      ['a + b * 2', 'nums[1]', 'len(nums)', '*p', 'missingVar'],
      step,
    );
    expect(evaluated.map((e) => [e.value, e.error])).toEqual([
      ['11', false],
      ['20', false],
      ['3', false],
      ['99', false],
      ['"missingVar" not in scope', true],
    ]);

    expect(parseVariableMemoryShape(step.locals[2])).toEqual({
      kind: 'array',
      elements: ['10', '20', '30'],
      truncated: false,
    });
    expect(parseVariableMemoryShape(step.locals[3])).toEqual({
      kind: 'pointer',
      isNull: false,
      target: '99',
    });
    expect(parseVariableMemoryShape(step.locals[4])).toEqual({
      kind: 'pointer',
      isNull: true,
      target: 'nullptr',
    });
  });

  it('normalizes test case expected vs actual output and validates snippet templates', async () => {
    const { doesOutputMatchExpected, normalizeTestOutput } = await import(
      '../src/utils/testCases'
    );
    const { SNIPPET_TEMPLATES } = await import('../src/data/snippetTemplates');

    expect(normalizeTestOutput('1 2  \r\n3\t\r\n')).toBe('1 2\n3');
    expect(doesOutputMatchExpected('7  \r\n15\n1\n', '7\n15\n1')).toBe(true);
    expect(doesOutputMatchExpected('7\n16\n1', '7\n15\n1')).toBe(false);

    expect(SNIPPET_TEMPLATES.length).toBeGreaterThanOrEqual(8);
    const ids = new Set(SNIPPET_TEMPLATES.map((t) => t.id));
    expect(ids.size).toBe(SNIPPET_TEMPLATES.length);
    for (const tpl of SNIPPET_TEMPLATES) {
      expect(LANGUAGE_MAP[tpl.languageId]).toBeDefined();
      expect(tpl.code.length).toBeGreaterThan(20);
      expect(tpl.expectedOutput.length).toBeGreaterThan(0);
    }
  });

  it('persists customStarterCode per language in SQLite settings across restarts', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeforge-starter-test-'));
    const dbPath = path.join(tempDir, 'starter.db');
    try {
      const db1 = new CodeForgeDatabase(dbPath);
      db1.updateSettings({
        customStarterCode: {
          cpp: '// custom fast template\nint main() { return 0; }\n',
        },
      });
      db1.close();

      const db2 = new CodeForgeDatabase(dbPath);
      const loaded = db2.getSettings();
      expect(loaded.customStarterCode?.cpp).toBe(
        '// custom fast template\nint main() { return 0; }\n',
      );
      db2.close();
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('Browser C++ STL Support (set, vector, map, string, algorithm, range-for)', () => {
  it('executes set<char>, unordered_set, classic for, and range-based for cleanly in browser', async () => {
    const { executeInBrowser, debugInBrowser } = await import('../src/utils/browserRuntime');

    const userSetCode = [
      '#include <iostream>',
      '#include <set>',
      '#include <string>',
      'using namespace std;',
      '',
      'int main() {',
      '    string word = "banana";',
      '    int number = 0;',
      '    set<char> b;',
      '',
      '    for(int i = 0; i < (int)word.size(); i++) {',
      '        b.insert(word[i]);',
      '    }',
      '    number = b.size();',
      '    cout << "count=" << number << " has_a=" << (b.find(\'a\') != b.end()) << " chars=";',
      '    for (char c : b) {',
      '        cout << c;',
      '    }',
      '    cout << endl;',
      '    return 0;',
      '}',
    ].join('\n');

    const runRes = await executeInBrowser({
      jobId: 'stl-set-char-run',
      languageId: 'cpp',
      code: userSetCode,
      stdin: '',
      timeoutMs: 5000,
    });
    expect(runRes.status).toBe('succeeded');
    expect(runRes.compileOutput).toBe('');
    expect(runRes.stdout.trim()).toBe('count=3 has_a=1 chars=abn');

    // Step debugger preserves 1:1 line numbers and displays readable set<char> variables
    const dbgRes = await debugInBrowser({
      jobId: 'stl-set-char-dbg',
      languageId: 'cpp',
      code: userSetCode,
      stdin: '',
      timeoutMs: 5000,
    });
    expect(dbgRes.status).toBe('succeeded');
    expect(dbgRes.stdout.trim()).toBe('count=3 has_a=1 chars=abn');
    const setVarStep = dbgRes.steps.find((s) =>
      s.locals.some(
        (v) => v.name === 'b' && v.type === 'set<char>' && v.value.includes("'a'") && v.value.includes("'n'"),
      ),
    );
    expect(setVarStep).toBeDefined();
    expect(setVarStep?.locals.some((v) => v.name.startsWith('__cf_'))).toBe(false);
    // Line numbers stay within 1..userSetCode.split('\n').length
    const maxLine = userSetCode.split('\n').length;
    expect(dbgRes.steps.every((s) => s.line >= 1 && s.line <= maxLine)).toBe(true);
  });

  it('supports vector, 2D vector, map, pair, stack, queue, priority_queue, sort, reverse, and std:: prefixes', async () => {
    const { executeInBrowser } = await import('../src/utils/browserRuntime');

    const stlCode = [
      '#include <bits/stdc++.h>',
      'using namespace std;',
      '',
      'int main() {',
      '    ios::sync_with_stdio(false);',
      '    cin.tie(nullptr);',
      '',
      '    vector<int> v = {5, 1, 4, 2, 3};',
      '    sort(v.begin(), v.end());',
      '    reverse(v.begin(), v.end());',
      '    cout << "v0=" << v[0] << ",v4=" << v.back() << ";";',
      '',
      '    vector<vector<int>> grid(2, vector<int>(3, 7));',
      '    grid[1][2] = 99;',
      '    cout << "g=" << grid[0][0] << "," << grid[1][2] << ";";',
      '',
      '    std::map<char, int> freq;',
      '    string s = "aabbc";',
      '    for (auto ch : s) freq[ch]++;',
      '    cout << "fa=" << freq[\'a\'] << ",fc=" << freq[\'c\'] << ";";',
      '',
      '    pair<int, string> p(42, "ok");',
      '    cout << "p=" << p.first << ":" << p.second << ";";',
      '',
      '    priority_queue<int, vector<int>, greater<int>> minpq;',
      '    minpq.push(30);',
      '    minpq.push(10);',
      '    minpq.push(20);',
      '    cout << "pq=" << minpq.top() << ";";',
      '',
      '    stack<int> st;',
      '    st.push(8);',
      '    st.push(16);',
      '    cout << "st=" << st.top() << ";";',
      '',
      '    queue<int> q;',
      '    q.push(11);',
      '    q.push(22);',
      '    cout << "q=" << q.front() << endl;',
      '    return 0;',
      '}',
    ].join('\n');

    const res = await executeInBrowser({
      jobId: 'stl-combo-run',
      languageId: 'cpp',
      code: stlCode,
      stdin: '',
      timeoutMs: 5000,
    });
    expect(res.status).toBe('succeeded');
    expect(res.errorMessage).toBeNull();
    expect(res.stdout.trim()).toBe('v0=5,v4=1;g=7,99;fa=2,fc=1;p=42:ok;pq=10;st=16;q=11');
  });

  it('supports ::iterator, it->first/second, rbegin/rend, string helper params, and BFS adjacency vectors', async () => {
    const { executeInBrowser, debugInBrowser } = await import('../src/utils/browserRuntime');

    const advancedCode = [
      '#include <bits/stdc++.h>',
      'using namespace std;',
      '',
      'bool hasUnique(string s) {',
      '    set<char> seen;',
      '    for (int i = 0; i < (int)s.size(); i++) {',
      '        if (seen.count(s[i])) return false;',
      '        seen.insert(s[i]);',
      '    }',
      '    return true;',
      '}',
      '',
      'int main() {',
      '    set<char> sc;',
      '    sc.insert(\'b\');',
      '    sc.insert(\'a\');',
      '    for (set<char>::iterator it = sc.begin(); it != sc.end(); it++) cout << *it;',
      '    cout << "|";',
      '',
      '    map<char, int> mp;',
      '    mp[\'y\'] = 2;',
      '    mp[\'x\'] = 1;',
      '    for (map<char, int>::const_iterator it = mp.begin(); it != mp.end(); ++it) {',
      '        cout << it->first << it->second;',
      '    }',
      '    cout << "|";',
      '',
      '    vector<int> rv = {1, 3, 2};',
      '    sort(rv.rbegin(), rv.rend());',
      '    for (int x : rv) cout << x;',
      '    cout << "|";',
      '',
      '    cout << hasUnique("abc") << hasUnique("aba") << "|";',
      '',
      '    int n = 4;',
      '    vector<vector<int>> adj(n);',
      '    adj[0].push_back(1);',
      '    adj[0].push_back(2);',
      '    adj[1].push_back(3);',
      '    vector<int> vis(n, 0);',
      '    queue<int> q;',
      '    q.push(0);',
      '    vis[0] = 1;',
      '    while (!q.empty()) {',
      '        int u = q.front();',
      '        q.pop();',
      '        cout << u;',
      '        for (int v : adj[u]) {',
      '            if (!vis[v]) {',
      '                vis[v] = 1;',
      '                q.push(v);',
      '            }',
      '        }',
      '    }',
      '    return 0;',
      '}',
    ].join('\n');

    const runRes = await executeInBrowser({
      jobId: 'stl-advanced-run',
      languageId: 'cpp',
      code: advancedCode,
      stdin: '',
      timeoutMs: 5000,
    });
    expect(runRes.status).toBe('succeeded');
    expect(runRes.errorMessage).toBeNull();
    expect(runRes.stdout).toBe('ab|x1y2|321|10|0123');

    const dbgRes = await debugInBrowser({
      jobId: 'stl-advanced-dbg',
      languageId: 'cpp',
      code: advancedCode,
      stdin: '',
      timeoutMs: 5000,
    });
    expect(dbgRes.status).toBe('succeeded');
    expect(dbgRes.errorMessage).toBeNull();
    expect(dbgRes.stdout).toBe('ab|x1y2|321|10|0123');
    expect(dbgRes.steps.length).toBeGreaterThan(10);
  });
});

describe('Browser C++ Full Datatype & Language Extension Support (Offline)', () => {
  it('supports fixed-width integers, 64-bit long long, unsigned wrap casts, floats, chars, and bools', async () => {
    const { executeInBrowser } = await import('../src/utils/browserRuntime');
    const code = [
      '#include <iostream>',
      '#include <cstdint>',
      '#include <iomanip>',
      'using namespace std;',
      'int main() {',
      '  int64_t a = 10000000000LL;',
      '  uint64_t b = 20000000000ULL;',
      '  int32_t c = -42;',
      '  uint16_t d = 65000;',
      '  uint8_t e = 200;',
      '  unsigned long long wrap = (unsigned long long)(-1);',
      '  long long x;',
      '  cin >> x;',
      '  long long shift = 1LL << 40;',
      '  float fl = 1.5f;',
      '  long double ld = 2.5;',
      '  bool ok = true;',
      '  cout << a << " " << b << " " << c << " " << d << " " << (int)e << " " << (wrap > 1000000000000ULL) << " " << (x + shift) << " " << ok << " " << fixed << setprecision(1) << (fl + ld) << endl;',
      '  return 0;',
      '}',
    ].join('\n');

    const res = await executeInBrowser({
      jobId: 'cpp-ext-primitives',
      languageId: 'cpp',
      code,
      stdin: '1234567890123',
      timeoutMs: 5000,
    });
    expect(res.status).toBe('succeeded');
    expect(res.errorMessage).toBeNull();
    expect(res.stdout.trim()).toBe('10000000000 20000000000 -42 65000 200 1 2334079517899 1 4.0');
  });

  it('supports enums, enum class, typedef/using aliases, #define/#ifdef macros, and multi-dim C arrays', async () => {
    const { executeInBrowser } = await import('../src/utils/browserRuntime');
    const code = [
      '#include <iostream>',
      '#include <vector>',
      'using namespace std;',
      '#define SQ(x) ((x) * (x))',
      '#ifdef SQ',
      '#define ACTIVE 1',
      '#else',
      '#define ACTIVE 0',
      '#endif',
      'enum Color { RED = 1, GREEN, BLUE = 5 };',
      'enum class Status { OK = 200, ERR = 500 };',
      'typedef long long ll;',
      'using vi = vector<int>;',
      'int main() {',
      '  ll n = 5;',
      '  vi v = {1, 2, 3};',
      '  Color c = GREEN;',
      '  Status s = Status::OK;',
      '  int cube[2][2][2] = {{{1, 2}, {3, 4}}, {{5, 6}, {7, 8}}};',
      '  int dp[3][3] = {0};',
      '  cout << SQ(n) << " " << ACTIVE << " " << c << " " << (int)s << " " << v.size() << " " << cube[1][1][1] << " " << dp[2][2] << endl;',
      '  return 0;',
      '}',
    ].join('\n');

    const res = await executeInBrowser({
      jobId: 'cpp-ext-macros-arrays',
      languageId: 'cpp',
      code,
      stdin: '',
      timeoutMs: 5000,
    });
    expect(res.status).toBe('succeeded');
    expect(res.errorMessage).toBeNull();
    expect(res.stdout.trim()).toBe('25 1 2 200 3 8 0');
  });

  it('supports structs/classes with constructors & methods, pointers, references, new/delete, lambdas, and braced args', async () => {
    const { executeInBrowser } = await import('../src/utils/browserRuntime');
    const code = [
      '#include <iostream>',
      '#include <vector>',
      '#include <algorithm>',
      '#include <utility>',
      'using namespace std;',
      'struct Item {',
      '  int id;',
      '  string name;',
      '  Item() : id(0), name("none") {}',
      '  Item(int i, string n) : id(i), name(n) {}',
      '  string label() { return name + "#" + to_string(id); }',
      '  void bump(int d) { id += d; }',
      '};',
      'void addTen(int& x) { x += 10; }',
      'int main() {',
      '  Item a(3, "pen");',
      '  Item b;',
      '  vector<Item> items;',
      '  items.push_back(a);',
      '  items[0].bump(2);',
      '  int* p = new int(42);',
      '  int* arr = new int[2];',
      '  arr[0] = 4; arr[1] = 6;',
      '  int v = 5;',
      '  addTen(v);',
      '  vector<pair<int, string>> vp;',
      '  vp.push_back(make_pair(2, "b"));',
      '  vp.push_back({1, "a"});',
      '  sort(vp.begin(), vp.end());',
      '  vector<int> nums = {1, 4, 2, 3};',
      '  sort(nums.begin(), nums.end(), [](int x, int y) { return x > y; });',
      '  for (int& n : nums) n += 1;',
      '  cout << a.label() << "|" << b.id << "|" << items[0].label() << "|" << *p + arr[1] << "|" << v << "|" << vp[0].second << "|" << nums[0] << endl;',
      '  delete p;',
      '  delete[] arr;',
      '  return 0;',
      '}',
    ].join('\n');

    const res = await executeInBrowser({
      jobId: 'cpp-ext-structs-lambdas',
      languageId: 'cpp',
      code,
      stdin: '',
      timeoutMs: 5000,
    });
    expect(res.status).toBe('succeeded');
    expect(res.errorMessage).toBeNull();
    expect(res.stdout.trim()).toBe('pen#3|0|pen#5|48|15|a|5');
  });

  it('supports std::array, std::bitset, std::tuple, structured bindings, and stringstream with clean debug locals', async () => {
    const { executeInBrowser, debugInBrowser } = await import('../src/utils/browserRuntime');
    const code = [
      '#include <iostream>',
      '#include <array>',
      '#include <bitset>',
      '#include <tuple>',
      '#include <sstream>',
      'using namespace std;',
      'int main() {',
      '  array<int, 3> arr = {10, 20, 30};',
      '  bitset<4> bs(string("1010"));',
      '  bs.flip(0);',
      '  tuple<int, string, double> t = make_tuple(7, string("hi"), 2.5);',
      '  auto [id, tag, score] = t;',
      '  stringstream ss("10 20 30");',
      '  int x, sum = 0;',
      '  while (ss >> x) sum += x;',
      '  stringstream csv("a,b,c");',
      '  string part, joined = "";',
      '  while (getline(csv, part, \',\')) joined += part;',
      '  cout << arr[1] << " " << bs.to_string() << " " << get<0>(t) << " " << id << " " << tag << " " << score << " " << sum << " " << joined << endl;',
      '  return 0;',
      '}',
    ].join('\n');

    const runRes = await executeInBrowser({
      jobId: 'cpp-ext-tuple-ss-run',
      languageId: 'cpp',
      code,
      stdin: '',
      timeoutMs: 5000,
    });
    expect(runRes.status).toBe('succeeded');
    expect(runRes.errorMessage).toBeNull();
    expect(runRes.stdout.trim()).toBe('20 1011 7 7 hi 2.5 60 abc');

    const dbgRes = await debugInBrowser({
      jobId: 'cpp-ext-tuple-ss-dbg',
      languageId: 'cpp',
      code,
      stdin: '',
      timeoutMs: 5000,
    });
    expect(dbgRes.status).toBe('succeeded');
    expect(dbgRes.errorMessage).toBeNull();
    expect(dbgRes.stdout.trim()).toBe('20 1011 7 7 hi 2.5 60 abc');
    const lastStep = dbgRes.steps[dbgRes.steps.length - 1];
    expect(lastStep?.locals.some((v) => v.name === 't' && v.type === 'tuple<int, string, double>')).toBe(true);
    expect(lastStep?.locals.some((v) => v.name === 'bs' && v.type === 'bitset<4>' && v.value === '1011')).toBe(true);
    expect(lastStep?.locals.some((v) => v.name.startsWith('__cf_'))).toBe(false);
    const lineCount = code.split('\n').length;
    expect(dbgRes.steps.every((s) => s.line >= 1 && s.line <= lineCount)).toBe(true);
  });
});

describe('Live Inline Syntax Diagnostics, Stress Tester, Vim Mode & Worker Cancellation', () => {
  it('detects C/C++ and Python syntax issues inline without executing user code', async () => {
    const { analyzeCodeDiagnostics } = await import('../src/utils/liveDiagnostics');

    // Valid C++ with STL + infinite loop must return 0 errors immediately without hanging
    const cleanInfiniteCpp = [
      '#include <bits/stdc++.h>',
      'using namespace std;',
      'int main() {',
      '  set<char> seen;',
      '  while (true) { seen.insert(\'a\'); }',
      '  return 0;',
      '}',
    ].join('\n');
    expect(analyzeCodeDiagnostics('cpp', cleanInfiniteCpp)).toEqual([]);

    // Missing semicolon in C++ should flag before running
    const brokenCpp = [
      '#include <iostream>',
      'using namespace std;',
      'int main() {',
      '  int x = 5',
      '  cout << x << endl;',
      '  return 0;',
      '}',
    ].join('\n');
    const cppErrors = analyzeCodeDiagnostics('cpp', brokenCpp);
    expect(cppErrors.length).toBeGreaterThanOrEqual(1);
    expect(cppErrors[0].severity).toBe('error');

    // Unclosed brace in C++ reports opening line
    const unclosedCpp = 'int main() {\n  int a = 1;\n';
    const braceErrors = analyzeCodeDiagnostics('cpp', unclosedCpp);
    expect(braceErrors.some((d) => d.message.includes("Unclosed '{'") && d.startLineNumber === 1)).toBe(true);

    // Valid Python returns 0 diagnostics
    const cleanPy = ['def solve(x):', '    if x > 0:', '        return x * 2', '    return 0'].join('\n');
    expect(analyzeCodeDiagnostics('python', cleanPy)).toEqual([]);

    // Missing colon & mixed tabs/spaces in Python
    const brokenPy = ['def solve(x)', '\t  return x'].join('\n');
    const pyErrors = analyzeCodeDiagnostics('python', brokenPy);
    expect(pyErrors.some((d) => d.startLineNumber === 1 && d.message.includes('":"'))).toBe(true);
    expect(pyErrors.some((d) => d.startLineNumber === 2 && d.message.includes('Mixed tabs and spaces'))).toBe(true);
  });

  it('generates deterministic stress inputs and discovers counterexamples against brute-force', async () => {
    const {
      compareStressOutputs,
      generatePresetStressInput,
      runStressTest,
    } = await import('../src/utils/stressTest');
    const { executeInBrowser } = await import('../src/utils/browserRuntime');

    const a1 = generatePresetStressInput('array', 42, { maxN: 6, minVal: 1, maxVal: 50 });
    const a2 = generatePresetStressInput('array', 42, { maxN: 6, minVal: 1, maxVal: 50 });
    expect(a1).toBe(a2);

    const treeInput = generatePresetStressInput('tree', 7, { maxN: 5, minVal: 1, maxVal: 5 });
    const treeLines = treeInput.trim().split('\n');
    const nTree = Number(treeLines[0]);
    expect(treeLines.length).toBe(nTree);

    expect(compareStressOutputs('10 \n', '10\n', true)).toBe(true);
    expect(compareStressOutputs('10 \n', '10\n', false)).toBe(false);

    const bruteCpp = [
      '#include <iostream>',
      'using namespace std;',
      'int main() {',
      '  int n; cin >> n;',
      '  long long s = 0, x;',
      '  for (int i = 0; i < n; i++) { cin >> x; s += x; }',
      '  cout << s << endl;',
      '  return 0;',
      '}',
    ].join('\n');

    // Buggy target forgets last element when n > 1
    const buggyCpp = [
      '#include <iostream>',
      'using namespace std;',
      'int main() {',
      '  int n; cin >> n;',
      '  long long s = 0, x;',
      '  for (int i = 0; i < n - 1; i++) { cin >> x; s += x; }',
      '  cout << s << endl;',
      '  return 0;',
      '}',
    ].join('\n');

    const stressRes = await runStressTest({
      targetLanguageId: 'cpp',
      targetCode: buggyCpp,
      bruteLanguageId: 'cpp',
      bruteCode: bruteCpp,
      generatorMode: 'preset',
      generatorPreset: 'array',
      presetOptions: { maxN: 6, minVal: 1, maxVal: 10 },
      generatorLanguageId: 'python',
      generatorCode: '',
      iterations: 15,
      startSeed: 10,
      timeoutMs: 3000,
      ignoreWhitespace: true,
      executeProgram: executeInBrowser,
    });

    expect(stressRes.status).toBe('mismatch');
    expect(stressRes.counterexample).not.toBeNull();
    expect(stressRes.counterexample?.verdict).toBe('WA');
    expect(stressRes.counterexample?.expectedOutput.trim()).not.toBe(
      stressRes.counterexample?.actualOutput.trim(),
    );

    const acRes = await runStressTest({
      targetLanguageId: 'cpp',
      targetCode: bruteCpp,
      bruteLanguageId: 'cpp',
      bruteCode: bruteCpp,
      generatorMode: 'preset',
      generatorPreset: 'array',
      presetOptions: { maxN: 5, minVal: 1, maxVal: 10 },
      generatorLanguageId: 'python',
      generatorCode: '',
      iterations: 4,
      startSeed: 1,
      timeoutMs: 3000,
      ignoreWhitespace: true,
      executeProgram: executeInBrowser,
    });
    expect(acRes.status).toBe('passed');
    expect(acRes.passed).toBe(4);
  });

  it('computes Vim motions, parses Ex commands, and persists vimMode in SQLite', async () => {
    const { computeVimMotion, parseVimExCommand } = await import('../src/utils/monacoVim');
    const lines = ['  int alpha = 10;', '  int beta = 20;', '', '  return 0;'];

    expect(computeVimMotion(lines, { lineNumber: 1, column: 1 }, '^')).toEqual({
      lineNumber: 1,
      column: 3,
    });
    expect(computeVimMotion(lines, { lineNumber: 1, column: 3 }, 'w')).toEqual({
      lineNumber: 1,
      column: 7,
    });
    expect(computeVimMotion(lines, { lineNumber: 1, column: 1 }, 'G')).toEqual({
      lineNumber: 4,
      column: 3,
    });
    expect(computeVimMotion(lines, { lineNumber: 4, column: 3 }, 'gg')).toEqual({
      lineNumber: 1,
      column: 3,
    });
    expect(computeVimMotion(lines, { lineNumber: 1, column: 3 }, 'j', 2)).toEqual({
      lineNumber: 3,
      column: 1,
    });

    expect(parseVimExCommand(':w')).toEqual({ type: 'save' });
    expect(parseVimExCommand(':run')).toEqual({ type: 'run' });
    expect(parseVimExCommand(':42')).toEqual({ type: 'goto_line', line: 42 });
    expect(parseVimExCommand('/needle')).toEqual({ type: 'search', pattern: 'needle' });

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeforge-vim-test-'));
    const dbPath = path.join(tempDir, 'vim.db');
    try {
      const db1 = new CodeForgeDatabase(dbPath);
      db1.updateSettings({ vimMode: true });
      db1.close();

      const db2 = new CodeForgeDatabase(dbPath);
      expect(db2.getSettings().vimMode).toBe(true);
      db2.close();
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('handles browser runtime cancellation gracefully when no worker is active', async () => {
    const { cancelBrowserExecution } = await import('../src/utils/browserRuntime');
    const { ideBridge } = await import('../src/services/bridge');

    expect(cancelBrowserExecution('non-existent-job')).toBe(false);
    expect(await ideBridge.stopExecution('non-existent-job')).toBe(false);
  });
});

describe('C/C++ Offline Correctness Regressions (vs native gcc/g++)', () => {
  it('matches native C/C++ numeric, formatting, and stdio behavior', async () => {
    const { executeInBrowserDirect } = await import('../src/utils/browserRuntime');
    const run = async (languageId: 'c' | 'cpp', code: string, stdin = '') => {
      const res = await executeInBrowserDirect({
        jobId: `reg-${Math.random().toString(36).slice(2, 8)}`,
        languageId,
        code,
        stdin,
        timeoutMs: 3000,
      });
      expect(res.status, res.compileOutput || res.stderr || res.errorMessage || '').toBe('succeeded');
      return res.stdout;
    };

    // Negative integer division truncates toward zero & unsigned wraps modulo 2^32
    expect(
      await run('cpp', '#include <iostream>\nusing namespace std;\nint main(){ cout << (-7/2) << " " << (-5/3) << " " << (-7%2) << " " << (-5%3) << "\\n"; }'),
    ).toBe('-3 -1 -1 -2\n');
    expect(
      await run('cpp', '#include <iostream>\nusing namespace std;\nint main(){ unsigned int x = 0; x -= 1; cout << x << "\\n"; }'),
    ).toBe('4294967295\n');
    expect(
      await run('c', '#include <stdio.h>\n#include <stdlib.h>\nint main(){ div_t d = div(-7, 3); printf("%d %d\\n", d.quot, d.rem); return 0; }'),
    ).toBe('-2 -1\n');

    // printf preserves comma-spaces, %lld works in pure C, puts adds newline, scanf reads stdin
    expect(
      await run('c', '#include <stdio.h>\nint main(){ printf("%d, %d, %d\\n", 1, 2, 3); puts("a"); puts("b"); return 0; }'),
    ).toBe('1, 2, 3\na\nb\n');
    expect(
      await run('c', '#include <stdio.h>\nint main(){ long long a = -9876543210LL; printf("%lld %i\\n", a, 7); return 0; }'),
    ).toBe('-9876543210 7\n');
    expect(
      await run('c', '#include <stdio.h>\nint main(){ char s[20]; int x; scanf("%19s %d", s, &x); printf("%s:%d\\n", s, x); return 0; }', 'hello 42'),
    ).toBe('hello:42\n');
    expect(
      await run('cpp', '#include <cstdio>\nint main(){ long long a, b; scanf("%lld %lld", &a, &b); printf("%lld\\n", a + b); return 0; }', '10000000000 20000000000'),
    ).toBe('30000000000\n');

    // boolalpha (with and without iomanip) and setprecision on integer-valued floats
    expect(
      await run('cpp', '#include <iostream>\nusing namespace std;\nint main(){ cout << boolalpha << true << " " << false << " " << noboolalpha << true << "\\n"; }'),
    ).toBe('true false 1\n');
    expect(
      await run('cpp', '#include <iostream>\n#include <iomanip>\nusing namespace std;\nint main(){ cout << setprecision(3) << 100.0 << " " << 1.5 << " " << 0.12345 << "\\n"; }'),
    ).toBe('100 1.5 0.123\n');

    // cin ! operator, bool 1/0, double 0, and pure C math helpers
    expect(
      await run('cpp', '#include <iostream>\nusing namespace std;\nint main(){ int n; if (!(cin >> n)) { cout << "EOF\\n"; return 0; } cout << n << "\\n"; }', ''),
    ).toBe('EOF\n');
    expect(
      await run('cpp', '#include <iostream>\nusing namespace std;\nint main(){ bool a, b; double d; cin >> a >> b >> d; cout << a << " " << b << " " << d << "\\n"; }', '1 0 0'),
    ).toBe('1 0 0\n');
    expect(
      await run('c', '#include <stdio.h>\n#include <math.h>\nint main(){ printf("%d %d %d %d\\n", (int)round(2.6), (int)trunc(-3.7), (int)cbrt(27.0), (int)log2(8.0)); return 0; }'),
    ).toBe('3 -3 3 3\n');
  });

  it('matches native C++ STL, structured bindings, lambdas, nested pairs, structs, and 2D init semantics', async () => {
    const { executeInBrowserDirect } = await import('../src/utils/browserRuntime');
    const run = async (code: string, stdin = '') => {
      const res = await executeInBrowserDirect({
        jobId: `reg-stl-${Math.random().toString(36).slice(2, 8)}`,
        languageId: 'cpp',
        code,
        stdin,
        timeoutMs: 3000,
      });
      expect(res.status, res.compileOutput || res.stderr || res.errorMessage || '').toBe('succeeded');
      return res.stdout;
    };

    // Deep-copy value semantics for vector
    expect(
      await run('#include <iostream>\n#include <vector>\nusing namespace std;\nint main(){ vector<int> a = {1,2,3}; vector<int> b = a; b[0] = 99; cout << a[0] << " " << b[0] << "\\n"; }'),
    ).toBe('1 99\n');

    // Descending set/map with greater<T> and bounds
    expect(
      await run('#include <iostream>\n#include <set>\nusing namespace std;\nint main(){ set<int, greater<int>> s = {10,20,30,40}; cout << *s.lower_bound(25) << " " << *s.upper_bound(20) << "\\n"; }'),
    ).toBe('20 10\n');

    // Structured bindings by reference mutate original map
    expect(
      await run('#include <iostream>\n#include <map>\nusing namespace std;\nint main(){ map<int,int> m; m[1]=10; m[2]=20; for (auto &[k,v] : m) v *= 10; for (auto [k,v] : m) cout << k << ":" << v << " "; cout << "\\n"; }'),
    ).toBe('1:100 2:200 \n');

    // Lambda ternary return type inference
    expect(
      await run('#include <iostream>\nusing namespace std;\nint main(){ auto f = [](int a){ return a > 0 ? 10 : -10; }; cout << f(5) << " " << f(-3) << "\\n"; }'),
    ).toBe('10 -10\n');

    // Nested pair brace-init in vector::push_back and initializer list
    expect(
      await run('#include <iostream>\n#include <vector>\n#include <utility>\nusing namespace std;\nint main(){ vector<pair<int, pair<int,int>>> v = {{1,{2,3}}}; v.push_back({4,{5,6}}); cout << v[0].second.first << " " << v[1].second.second << "\\n"; }'),
    ).toBe('2 6\n');

    // Struct sort & local variable shadowing struct field
    expect(
      await run('#include <iostream>\n#include <vector>\n#include <algorithm>\nusing namespace std;\nstruct P { int x, y; };\nint main(){ vector<P> v = {{3,1},{1,2},{2,0}}; sort(v.begin(), v.end(), [](P a, P b){ return a.x < b.x; }); for (auto p : v) cout << p.x << "," << p.y << " "; cout << "\\n"; }'),
    ).toBe('1,2 2,0 3,1 \n');
    expect(
      await run('#include <iostream>\nusing namespace std;\nstruct S { int x; int add(int v){ int x = 100; return x + v; } };\nint main(){ S s{5}; cout << s.add(3) << " " << s.x << "\\n"; }'),
    ).toBe('103 5\n');

    // 2D flat and partial array initializers
    expect(
      await run('#include <iostream>\nusing namespace std;\nint main(){ int a[2][3] = {1,2,3,4,5,6}; int b[2][3] = {{1},{4,5}}; cout << a[0][2] << " " << a[1][0] << " " << b[0][2] << " " << b[1][1] << " " << b[1][2] << "\\n"; }'),
    ).toBe('3 4 0 5 0\n');

    // bits/stdc++.h + labs/accumulate/sort template compatibility
    expect(
      await run('#include <bits/stdc++.h>\nusing namespace std;\nint main(){ vector<long long> v = {10000000000LL, 20000000000LL}; cout << accumulate(v.begin(), v.end(), 0LL) << " " << labs(-5L) << "\\n"; }'),
    ).toBe('30000000000 5\n');
  });

  it('computes exact 64-bit signed & unsigned integer arithmetic beyond 2^53', async () => {
    const { executeInBrowserDirect, debugInBrowser } = await import('../src/utils/browserRuntime');
    const run = async (code: string, stdin = '', languageId: 'c' | 'cpp' = 'cpp') => {
      const res = await executeInBrowserDirect({
        jobId: `int64-${Math.random().toString(36).slice(2, 8)}`,
        languageId,
        code,
        stdin,
        timeoutMs: 4000,
      });
      expect(res.status, res.compileOutput || res.stderr || res.errorMessage || '').toBe('succeeded');
      return res.stdout;
    };

    // Beyond 2^53 addition, multiplication, shift, unsigned max, LLONG_MAX/MIN
    expect(
      await run(`#include <iostream>
#include <climits>
#include <limits>
#include <string>
#include <numeric>
#include <sstream>
#include <vector>
#include <set>
using namespace std;
int main() {
  long long a = 9007199254740993LL;
  long long b = a + 1LL;
  long long c = a + 2;
  long long bigShift = 1LL << 60;
  unsigned long long umax = ULLONG_MAX;
  unsigned long long uwrap = (unsigned long long)(-1LL);
  long long s1 = stoll("9223372036854775806");
  unsigned long long s2 = stoull("18446744073709551615");
  long long cinVal;
  cin >> cinVal;
  stringstream ss("9007199254740995");
  long long ssVal = 0;
  ss >> ssVal;
  vector<long long> nums = {9007199254740993LL, 2LL, 4LL};
  long long total = accumulate(nums.begin(), nums.end(), 0LL);
  set<long long> uniq = {9007199254740993LL, 9007199254740994LL, 9007199254740993LL};
  cout << b << "|" << c << "|" << bigShift << "|" << LLONG_MAX << "|" << LLONG_MIN << "|"
       << umax << "|" << uwrap << "|" << (s1 + 1LL) << "|" << (s2 == ULLONG_MAX) << "|"
       << (cinVal + 1LL) << "|" << (ssVal == 9007199254740995LL) << "|"
       << total << "|" << uniq.size() << "|"
       << numeric_limits<unsigned long long>::max() << "\\n";
  return 0;
}`, '9007199254740997'),
    ).toBe(
      '9007199254740994|9007199254740995|1152921504606846976|9223372036854775807|-9223372036854775808|18446744073709551615|18446744073709551615|9223372036854775807|1|9007199254740998|1|9007199254740999|2|18446744073709551615\n',
    );

    // Pure C printf/scanf with %lld/%llu beyond 2^53 and mixed int/double ops
    expect(
      await run(`#include <stdio.h>
int main() {
  long long x = 0;
  unsigned long long y = 0;
  scanf("%lld %llu", &x, &y);
  printf("%lld %llu %d\\n", x + 1LL, y, (x + 1LL) > x);
  return 0;
}`, '9007199254740993 18446744073709551615', 'c'),
    ).toBe('9007199254740994 18446744073709551615 1\n');

    // Exact gcd / lcm / llabs / compound ops / debugger formatting without BigInt JSON crash
    const dbgCode = `#include <bits/stdc++.h>
using namespace std;
int main() {
  long long x = 9007199254740993LL;
  x += 1;
  long long g = gcd(1000000000000000000LL, 250000000000000000LL);
  long long ab = llabs(-9007199254740995LL);
  cout << x << " " << g << " " << ab << "\\n";
  return 0;
}`;
    const dbgRes = await debugInBrowser({
      jobId: 'int64-dbg',
      languageId: 'cpp',
      code: dbgCode,
      stdin: '',
      timeoutMs: 4000,
    });
    expect(dbgRes.status, dbgRes.errorMessage || '').toBe('succeeded');
    expect(dbgRes.stdout).toBe('9007199254740994 250000000000000000 9007199254740995\n');
    expect(
      dbgRes.steps.some((s) => s.locals.some((v) => v.name === 'x' && v.value === '9007199254740994')),
    ).toBe(true);
  });

  it('classifies competitive-programming verdicts and builds aligned side-by-side output diffs', async () => {
    const { buildOutputDiff, getExecutionVerdict, getTestCaseVerdict } = await import(
      '../src/utils/testCases'
    );

    expect(getTestCaseVerdict({ status: 'succeeded', passed: true })).toBe('AC');
    expect(getTestCaseVerdict({ status: 'succeeded', passed: false })).toBe('WA');
    expect(getTestCaseVerdict({ status: 'timed_out', passed: false })).toBe('TLE');
    expect(getTestCaseVerdict({ status: 'runtime_error', passed: false })).toBe('RE');
    expect(getTestCaseVerdict({ status: 'compile_error', passed: false })).toBe('CE');
    expect(getExecutionVerdict('succeeded')).toBe('AC');
    expect(getExecutionVerdict('timed_out')).toBe('TLE');
    expect(getExecutionVerdict('terminated')).toBeNull();

    const changedDiff = buildOutputDiff('1\n2\n3\n', '1\n9\n3\n4\n');
    expect(changedDiff.firstDiffLine).toBe(2);
    expect(changedDiff.mismatchCount).toBe(2);
    expect(changedDiff.hasTrailingWhitespaceOnlyDiff).toBe(false);
    expect(changedDiff.rows.map((r) => r.status)).toEqual(['match', 'changed', 'match', 'extra']);

    const wsDiff = buildOutputDiff('alpha\nbeta\n', 'alpha  \nbeta\n');
    expect(wsDiff.mismatchCount).toBe(0);
    expect(wsDiff.firstDiffLine).toBeNull();
    expect(wsDiff.hasTrailingWhitespaceOnlyDiff).toBe(true);
    expect(wsDiff.rows[0].status).toBe('whitespace');
  });
});

describe('Offline C++ STL Depth, Counterexample Shrinking, Checker Modes & Import/Export', () => {
  it('supports real multimap duplicate keys, bounds, and single vs key erase', async () => {
    const { executeInBrowserDirect } = await import('../src/utils/browserRuntime');
    const code = `#include <iostream>
#include <map>
using namespace std;
int main() {
  multimap<int, int> mm;
  mm.insert({2, 10});
  mm.insert({1, 5});
  mm.insert({2, 20});
  mm.emplace(2, 30);
  mm.insert({3, 40});
  cout << mm.size() << " " << mm.count(2) << " ";
  auto lo = mm.lower_bound(2);
  auto hi = mm.upper_bound(2);
  for (auto it = lo; it != hi; ++it) cout << it->second << ",";
  mm.erase(lo);
  cout << " " << mm.count(2) << " ";
  int rem = mm.erase(2);
  cout << rem << " " << mm.size() << "\\n";
  return 0;
}`;
    const res = await executeInBrowserDirect({
      jobId: 'test-multimap',
      languageId: 'cpp',
      code,
      stdin: '',
      timeoutMs: 3000,
    });
    expect(res.status, res.compileOutput || res.stderr || res.errorMessage || '').toBe('succeeded');
    expect(res.stdout).toBe('5 3 10,20,30, 2 2 2\n');
  });

  it('supports __builtin_* bit helpers, permutations, stable/partial/nth sort, string find_*_of, and cout hex/oct/dec', async () => {
    const { executeInBrowserDirect } = await import('../src/utils/browserRuntime');
    const run = async (code: string) => {
      const res = await executeInBrowserDirect({
        jobId: `wave1-${Math.random().toString(36).slice(2, 8)}`,
        languageId: 'cpp',
        code,
        stdin: '',
        timeoutMs: 3000,
      });
      expect(res.status, res.compileOutput || res.stderr || res.errorMessage || '').toBe('succeeded');
      return res.stdout;
    };

    expect(
      await run(`#include <iostream>
using namespace std;
int main() {
  long long big = (1LL << 40) | (1LL << 5) | 1LL;
  cout << __builtin_popcount(13) << " "
       << __builtin_popcountl(big) << " "
       << __builtin_popcountll(big) << " "
       << __builtin_clz(1) << " "
       << __builtin_clzll(1LL << 40) << " "
       << __builtin_ctz(8) << " "
       << __builtin_ctzll(1LL << 40) << " "
       << __builtin_parity(7) << " "
       << __builtin_parityll(big) << "\\n";
}`),
    ).toBe('3 3 3 31 23 3 40 1 1\n');

    expect(
      await run(`#include <iostream>
#include <vector>
#include <algorithm>
using namespace std;
int main() {
  vector<int> v = {1, 2, 3};
  int cnt = 0;
  do { cnt++; } while (next_permutation(v.begin(), v.end()));
  cout << cnt << " ";
  vector<int> p = {3, 2, 1};
  prev_permutation(p.begin(), p.end());
  for (int x : p) cout << x;
  cout << " ";
  vector<int> a = {5, 1, 4, 2, 3};
  nth_element(a.begin(), a.begin() + 2, a.end());
  cout << a[2] << " ";
  vector<int> b = {9, 4, 7, 1, 3};
  partial_sort(b.begin(), b.begin() + 3, b.end());
  cout << b[0] << b[1] << b[2] << " ";
  vector<int> c = {3, 1, 2, 1};
  stable_sort(c.begin(), c.end());
  for (int x : c) cout << x;
  cout << "\\n";
}`),
    ).toBe('6 312 3 134 1123\n');

    expect(
      await run(`#include <iostream>
#include <string>
using namespace std;
int main() {
  string s = "   hello world   ";
  cout << s.find_first_not_of(" ") << " "
       << s.find_last_not_of(" ") << " "
       << s.find_first_of("aeiou") << " "
       << s.find_last_of("aeiou") << "\\n";
}`),
    ).toBe('3 13 4 10\n');

    expect(
      await run(`#include <iostream>
using namespace std;
int main() {
  long long big = 0x123456789abcdef0LL;
  cout << hex << 255 << " " << -1 << " " << big << " " << oct << 64 << " " << dec << 42 << "\\n";
}`),
    ).toBe('ff ffffffff 123456789abcdef0 100 42\n');
  });

  it('shrinks stress-test counterexamples to minimal failing inputs', async () => {
    const { shrinkCounterexample } = await import('../src/utils/stressTest');
    const { executeInBrowserDirect } = await import('../src/utils/browserRuntime');

    const bruteCpp = `#include <iostream>
using namespace std;
int main() {
  int n; cin >> n;
  long long s = 0, x;
  for (int i = 0; i < n; i++) { cin >> x; s += x; }
  cout << s << "\\n";
}`;
    // Fails whenever any element is > 10 or array has > 1 element
    const buggyCpp = `#include <iostream>
using namespace std;
int main() {
  int n; cin >> n;
  long long s = 0, x;
  for (int i = 0; i < n - 1; i++) { cin >> x; s += x; }
  cout << s << "\\n";
}`;
    const initialInput = '6\n5 8 3 9 4 7\n';
    const shrinkRes = await shrinkCounterexample({
      counterexample: {
        iteration: 1,
        seed: 1,
        verdict: 'WA',
        input: initialInput,
        expectedOutput: '36\n',
        actualOutput: '29\n',
        targetDurationMs: 1,
        bruteDurationMs: 1,
      },
      preset: 'array',
      targetLanguageId: 'cpp',
      targetCode: buggyCpp,
      bruteLanguageId: 'cpp',
      bruteCode: bruteCpp,
      timeoutMs: 3000,
      ignoreWhitespace: true,
      executeProgram: executeInBrowserDirect,
    });

    expect(shrinkRes.shrunk).toBe(true);
    expect(shrinkRes.shrunkBytes).toBeLessThan(shrinkRes.originalBytes);
    expect(shrinkRes.counterexample.verdict).toBe('WA');
    expect(shrinkRes.counterexample.input.trim().split('\n')[0]).toBe('1');
  });

  it('supports exact, token, float_1e6, and float_1e9 checker modes and test case import/export', async () => {
    const {
      buildOutputDiff,
      doesOutputMatchExpected,
      parseImportedTestCases,
      serializeTestCasesJson,
    } = await import('../src/utils/testCases');

    expect(doesOutputMatchExpected('1 2\n3\n', '1\n2   3', 'exact')).toBe(false);
    expect(doesOutputMatchExpected('1 2\n3\n', '1\n2   3', 'token')).toBe(true);
    expect(doesOutputMatchExpected('3.141592\n', '3.1415926\n', 'float_1e6')).toBe(true);
    expect(doesOutputMatchExpected('3.141592\n', '3.1415926\n', 'float_1e9')).toBe(false);
    expect(doesOutputMatchExpected('1000000.001\n', '1000000.0015\n', 'float_1e9')).toBe(true);

    const tokenDiff = buildOutputDiff('1 2 3', '1 9 3', 'token');
    expect(tokenDiff.mismatchCount).toBe(1);
    expect(tokenDiff.firstDiffLine).toBe(2);
    expect(tokenDiff.rows.map((r) => r.status)).toEqual(['match', 'changed', 'match']);

    const floatDiff = buildOutputDiff('1.0 2.0', '1.0000004 2.00001', 'float_1e6');
    expect(floatDiff.mismatchCount).toBe(1);
    expect(floatDiff.firstDiffLine).toBe(2);

    const exported = serializeTestCasesJson([
      { id: '1', name: 'Sample 1', stdin: '3\n1 2 3\n', expectedOutput: '6\n' },
    ]);
    const fromJson = parseImportedTestCases(exported);
    expect(fromJson).toHaveLength(1);
    expect(fromJson[0].name).toBe('Sample 1');
    expect(fromJson[0].stdin).toBe('3\n1 2 3\n');

    const fromBlocks = parseImportedTestCases(
      'Sample Input 1:\n2 3\nSample Output 1:\n5\n\nSample Input 2:\n10 20\nSample Output 2:\n30\n',
    );
    expect(fromBlocks).toHaveLength(2);
    expect(fromBlocks[0].stdin).toBe('2 3\n');
    expect(fromBlocks[0].expectedOutput).toBe('5\n');
    expect(fromBlocks[1].expectedOutput).toBe('30\n');

    const fromSep = parseImportedTestCases('4 5\n---\n9\n---\n7 8\n---\n15');
    expect(fromSep).toHaveLength(2);
    expect(fromSep[1].stdin).toBe('7 8\n');
    expect(fromSep[1].expectedOutput).toBe('15\n');
  });

  it('parses GCC/G++ multi-line errors, warnings, notes, and snippets cleanly', async () => {
    const { formatDiagnosticsAsText, formatDiagnosticsSummary, parseExecutionErrors } = await import(
      '../src/utils/errorFormatter'
    );
    const gccRaw = [
      "main.cpp:4:5: error: 'x' was not declared in this scope",
      '    4 |     x = 10;',
      '      |     ^',
      "main.cpp:6:9: warning: unused variable 'tmp' [-Wunused-variable]",
      '    6 |     int tmp = 0;',
      '      |         ^~~',
      'main.cpp:1:1: note: declared earlier',
    ].join('\n');

    const diags = parseExecutionErrors({
      languageId: 'cpp',
      status: 'compile_error',
      compileOutput: gccRaw,
    });
    expect(diags).toHaveLength(3);
    expect(diags[0]).toMatchObject({
      severity: 'error',
      kind: 'name',
      category: 'Name Error',
      line: 4,
      column: 5,
      location: 'main.cpp',
    });
    expect(diags[0].snippet).toContain('x = 10;');
    expect(diags[0].hint).toContain('x');
    expect(diags[1]).toMatchObject({
      severity: 'warning',
      kind: 'warning',
      category: 'Unused Warning',
      code: '-Wunused-variable',
      line: 6,
      column: 9,
    });
    expect(diags[2]).toMatchObject({
      severity: 'note',
      kind: 'note',
    });

    const summary = formatDiagnosticsSummary(diags, 'compile_error');
    expect(summary).toEqual({
      errorCount: 1,
      warningCount: 1,
      noteCount: 1,
      runtimeExceptionCount: 0,
      compileErrorCount: 1,
      headline: '1 Error · 1 Warning',
    });

    const formatted = formatDiagnosticsAsText(diags);
    expect(formatted).toContain('[ERROR] Name Error (main.cpp:4:5)');
    expect(formatted).toContain('[WARNING] Unused Warning [-Wunused-variable] (main.cpp:6:9)');
    expect(formatted).toContain('Hint:');
  });

  it('parses and deduplicates JSCPP C++ errors and extracts line/hints', async () => {
    const { parseExecutionErrors } = await import('../src/utils/errorFormatter');
    const parseMsg = "Line 7: Parsing failure: Expected ';' but '}' found";
    const diags = parseExecutionErrors({
      languageId: 'cpp',
      status: 'compile_error',
      compileOutput: parseMsg,
      errorMessage: parseMsg,
    });
    expect(diags).toHaveLength(1);
    expect(diags[0].line).toBe(7);
    expect(diags[0].category).toBe('Syntax Error');
    expect(diags[0].hint).toContain(';');

    const tleDiags = parseExecutionErrors({
      languageId: 'cpp',
      status: 'timed_out',
      stderr: 'Time limit exceeded',
      errorMessage: 'Execution timed out after 2000 ms.',
    });
    expect(tleDiags).toHaveLength(1);
    expect(tleDiags[0].category).toBe('Timeout');
    expect(tleDiags[0].code).toBe('TLE');
  });

  it('parses Python tracebacks, Skulpt errors, Rust, and Go diagnostics', async () => {
    const { parseExecutionErrors } = await import('../src/utils/errorFormatter');
    const pyTraceback = [
      'Traceback (most recent call last):',
      '  File "<stdin>", line 3, in <module>',
      '    print(1 / 0)',
      'ZeroDivisionError: division by zero',
    ].join('\n');
    const pyDiags = parseExecutionErrors({
      languageId: 'python',
      status: 'runtime_error',
      stderr: pyTraceback,
    });
    expect(pyDiags).toHaveLength(1);
    expect(pyDiags[0]).toMatchObject({
      severity: 'error',
      code: 'ZeroDivisionError',
      kind: 'math',
      category: 'Math Exception',
      line: 3,
      location: '<stdin>',
    });
    expect(pyDiags[0].snippet).toContain('print(1 / 0)');
    expect(pyDiags[0].hint).toContain('divisor');

    const skulptSyntax = parseExecutionErrors({
      languageId: 'python',
      status: 'compile_error',
      compileOutput: 'SyntaxError: bad input on line 2',
    });
    expect(skulptSyntax[0]).toMatchObject({
      code: 'SyntaxError',
      category: 'Syntax Error',
      line: 2,
    });

    const rustDiags = parseExecutionErrors({
      languageId: 'rust',
      status: 'compile_error',
      compileOutput: [
        'error[E0308]: mismatched types',
        ' --> src/main.rs:5:12',
        '  |',
        '5 |     let x: i32 = "hi";',
        '  |            ^^^ expected `i32`, found `&str`',
      ].join('\n'),
    });
    expect(rustDiags).toHaveLength(1);
    expect(rustDiags[0]).toMatchObject({
      code: 'E0308',
      line: 5,
      column: 12,
      location: 'main.rs',
    });

    const goDiags = parseExecutionErrors({
      languageId: 'go',
      status: 'compile_error',
      compileOutput: './main.go:8:2: undefined: fmt',
    });
    expect(goDiags).toHaveLength(1);
    expect(goDiags[0]).toMatchObject({
      line: 8,
      column: 2,
      location: 'main.go',
    });
  });

  it('classifies Python syntax errors as compile_error in browser runtime', async () => {
    const skulptMainPath = path.resolve(process.cwd(), 'public/runtimes/skulpt.min.js');
    const skulptStdlibPath = path.resolve(process.cwd(), 'public/runtimes/skulpt-stdlib.js');
    const g = globalThis as unknown as {
      Sk?: unknown;
      window?: typeof globalThis;
      document?: { getElementById?: () => null };
    };
    const prevSk = g.Sk;
    const prevWindow = g.window;
    const prevDocument = g.document;
    try {
      if (!g.window) g.window = globalThis;
      if (!g.document) g.document = { getElementById: () => null };
      vm.runInThisContext(fs.readFileSync(skulptMainPath, 'utf8'), { filename: 'skulpt.min.js' });
      vm.runInThisContext(fs.readFileSync(skulptStdlibPath, 'utf8'), {
        filename: 'skulpt-stdlib.js',
      });
      const { executeInBrowserDirect } = await import('../src/utils/browserRuntime');
      const res = await executeInBrowserDirect({
        jobId: 'py-syntax-check',
        languageId: 'python',
        code: 'if True\n  print(1)\n',
        stdin: '',
        timeoutMs: 3000,
      });
      expect(res.status).toBe('compile_error');
      expect(res.phase).toBe('compile');
      expect(res.compileOutput).toMatch(/SyntaxError/i);
    } finally {
      g.Sk = prevSk;
      g.window = prevWindow;
      g.document = prevDocument;
    }
  });

  it('categorizes granular compiler warnings and runtime exceptions with jumpable frames', async () => {
    const { formatDiagnosticsSummary, parseExecutionErrors } = await import(
      '../src/utils/errorFormatter'
    );

    const gccWarnings = [
      'main.cpp:5:18: warning: comparison of integer expressions of different signedness [-Wsign-compare]',
      'main.cpp:11:1: warning: control reaches end of non-void function [-Wreturn-type]',
    ].join('\n');
    const warnDiags = parseExecutionErrors({
      languageId: 'cpp',
      status: 'succeeded',
      compileOutput: gccWarnings,
    });
    expect(warnDiags).toHaveLength(2);
    expect(warnDiags[0]).toMatchObject({
      severity: 'warning',
      kind: 'warning',
      category: 'Sign Warning',
      code: '-Wsign-compare',
      line: 5,
      column: 18,
    });
    expect(warnDiags[1]).toMatchObject({
      severity: 'warning',
      kind: 'warning',
      category: 'Return Warning',
      code: '-Wreturn-type',
      line: 11,
      column: 1,
    });

    const javaExc = [
      'Exception in thread "main" java.lang.NullPointerException: Cannot invoke "String.length()" because "s" is null',
      '    at Main.helper(Main.java:14)',
      '    at Main.main(Main.java:5)',
    ].join('\n');
    const javaDiags = parseExecutionErrors({
      languageId: 'java',
      status: 'runtime_error',
      stderr: javaExc,
    });
    expect(javaDiags).toHaveLength(1);
    expect(javaDiags[0]).toMatchObject({
      kind: 'memory',
      category: 'Memory Exception',
      code: 'NullPointerException',
      line: 14,
      location: 'Main.java',
    });
    expect(javaDiags[0].frames).toHaveLength(2);
    expect(formatDiagnosticsSummary(javaDiags, 'runtime_error').runtimeExceptionCount).toBe(1);

    const goPanic = [
      'panic: runtime error: index out of range [5] with length 3',
      'goroutine 1 [running]:',
      'main.main()',
      '\t/tmp/main.go:9 +0x18',
    ].join('\n');
    const goDiags = parseExecutionErrors({
      languageId: 'go',
      status: 'runtime_error',
      stderr: goPanic,
    });
    expect(goDiags[0]).toMatchObject({
      kind: 'memory',
      category: 'Bounds Exception',
      line: 9,
      location: 'main.go',
    });

    const rustPanic = "thread 'main' panicked at 'index out of bounds: the len is 3 but the index is 5', src/main.rs:8:5";
    const rustDiags = parseExecutionErrors({
      languageId: 'rust',
      status: 'runtime_error',
      stderr: rustPanic,
    });
    expect(rustDiags[0]).toMatchObject({
      kind: 'memory',
      category: 'Bounds Exception',
      line: 8,
      column: 5,
      location: 'main.rs',
    });

    const multiPy = [
      'Traceback (most recent call last):',
      '  File "<stdin>", line 6, in <module>',
      '    solve()',
      '  File "<stdin>", line 3, in solve',
      '    print(arr[10])',
      '  File "/usr/lib/python3.11/internal.py", line 99, in _helper',
      '    raise IndexError("list index out of range")',
      'IndexError: list index out of range',
    ].join('\n');
    const pyDiags = parseExecutionErrors({
      languageId: 'python',
      status: 'runtime_error',
      stderr: multiPy,
    });
    expect(pyDiags[0]).toMatchObject({
      kind: 'memory',
      category: 'Bounds Exception',
      code: 'IndexError',
      line: 3,
      location: '<stdin>',
    });
    expect(pyDiags[0].frames).toHaveLength(3);
  });

  it('generates safe one-click quick fixes for common C++ and Python errors', async () => {
    const { parseExecutionErrors } = await import('../src/utils/errorFormatter');
    const { getQuickFixesForDiagnostic } = await import('../src/utils/errorQuickFixes');

    // C++ missing semicolon
    const semiCode = 'int main() {\n    int x = 5\n    return 0;\n}\n';
    const semiDiag = parseExecutionErrors({
      languageId: 'cpp',
      status: 'compile_error',
      compileOutput: "main.cpp:3:5: error: expected ';' before 'return'",
    })[0];
    const semiFixes = getQuickFixesForDiagnostic(semiDiag, semiCode, 'cpp');
    expect(semiFixes.length).toBeGreaterThan(0);
    expect(semiFixes[0].apply(semiCode)?.code).toContain('int x = 5;');

    // C++ missing #include <vector> + using namespace std;
    const vecCode = '#include <iostream>\nint main() {\n    vector<int> a;\n    return 0;\n}\n';
    const vecDiag = parseExecutionErrors({
      languageId: 'cpp',
      status: 'compile_error',
      compileOutput: "main.cpp:3:5: error: 'vector' was not declared in this scope",
    })[0];
    const vecFixes = getQuickFixesForDiagnostic(vecDiag, vecCode, 'cpp');
    const incFix = vecFixes.find((f) => f.label.includes('<vector>'));
    const stdFix = vecFixes.find((f) => f.label.includes('using namespace std'));
    expect(incFix?.apply(vecCode)?.code).toContain('#include <vector>');
    expect(stdFix?.apply(vecCode)?.code).toContain('using namespace std;');

    // C++ -Wsign-compare
    const signCode = '#include <vector>\nint main() {\n    std::vector<int> v;\n    for (int i = 0; i < v.size(); i++) {}\n}\n';
    const signDiag = parseExecutionErrors({
      languageId: 'cpp',
      status: 'succeeded',
      compileOutput: 'main.cpp:4:23: warning: comparison of integer expressions of different signedness [-Wsign-compare]',
    })[0];
    const signFixes = getQuickFixesForDiagnostic(signDiag, signCode, 'cpp');
    expect(signFixes[0].apply(signCode)?.code).toContain('(int)v.size()');

    // Python missing colon + NameError import + tabs
    const colonCode = 'if x > 0\n    print(x)\n';
    const colonDiag = parseExecutionErrors({
      languageId: 'python',
      status: 'compile_error',
      compileOutput: 'SyntaxError: expected \':\' on line 1',
    })[0];
    const colonFix = getQuickFixesForDiagnostic(colonDiag, colonCode, 'python').find((f) =>
      f.label.includes(':'),
    );
    expect(colonFix?.apply(colonCode)?.code).toBe('if x > 0:\n    print(x)\n');

    const pyNameCode = 'q = deque([1, 2, 3])\nprint(q)\n';
    const pyNameDiag = parseExecutionErrors({
      languageId: 'python',
      status: 'runtime_error',
      stderr: "NameError: name 'deque' is not defined on line 1",
    })[0];
    const pyNameFix = getQuickFixesForDiagnostic(pyNameDiag, pyNameCode, 'python')[0];
    expect(pyNameFix.apply(pyNameCode)?.code).toContain('from collections import deque');

    const tabCode = 'def f():\n\treturn 1\n';
    const tabDiag = parseExecutionErrors({
      languageId: 'python',
      status: 'compile_error',
      compileOutput: 'IndentationError: unexpected indent on line 2',
    })[0];
    const tabFix = getQuickFixesForDiagnostic(tabDiag, tabCode, 'python').find((f) =>
      f.label.toLowerCase().includes('tabs'),
    );
    expect(tabFix?.apply(tabCode)?.code).toBe('def f():\n    return 1\n');
  });

  it('tracks run history per tab with cap, timing deltas, verdicts, and diffs', async () => {
    const {
      appendRunHistoryEntry,
      buildLineComparisonDiff,
      clearTabRunHistory,
      deriveRunVerdict,
      formatDurationDelta,
      removeRunHistoryEntry,
    } = await import('../src/utils/runHistory');

    expect(deriveRunVerdict('compile_error')).toBe('CE');
    expect(deriveRunVerdict('timed_out')).toBe('TLE');
    expect(deriveRunVerdict('runtime_error')).toBe('RE');
    expect(deriveRunVerdict('succeeded', { passed: 2, total: 3 })).toBe('WA');
    expect(deriveRunVerdict('succeeded', { passed: 3, total: 3 })).toBe('AC');

    expect(formatDurationDelta(30, 50)).toEqual({ label: '-20 ms', improved: true, regressed: false });
    expect(formatDurationDelta(80, 50)).toEqual({ label: '+30 ms', improved: false, regressed: true });
    expect(formatDurationDelta(50, 50)).toEqual({ label: '±0 ms', improved: false, regressed: false });

    let map = {};
    for (let i = 1; i <= 4; i++) {
      map = appendRunHistoryEntry(
        map,
        {
          id: `r${i}`,
          tabId: 'tab-1',
          timestamp: new Date().toISOString(),
          languageId: 'cpp',
          status: 'succeeded',
          verdict: 'AC',
          durationMs: i * 10,
          compileDurationMs: 1,
          exitCode: 0,
          code: `// v${i}`,
          stdin: '',
          stdout: `out ${i}`,
          stderr: '',
          compileOutput: '',
          errorMessage: null,
          runtimeUsed: 'Built-in C++',
        },
        3,
      );
    }
    expect((map as Record<string, Array<{ id: string }>>)['tab-1'].map((e) => e.id)).toEqual([
      'r4',
      'r3',
      'r2',
    ]);
    map = removeRunHistoryEntry(map, 'tab-1', 'r3');
    expect((map as Record<string, Array<{ id: string }>>)['tab-1'].map((e) => e.id)).toEqual([
      'r4',
      'r2',
    ]);
    map = clearTabRunHistory(map, 'tab-1');
    expect((map as Record<string, unknown>)['tab-1']).toBeUndefined();

    const diff = buildLineComparisonDiff('a\nb\nc', 'a\nx\nc\nd');
    expect(diff.changedCount).toBe(2);
    expect(diff.rows.map((r) => r.status)).toEqual(['same', 'changed', 'same', 'added']);
  });

  it('raises CPython-accurate EOFError on exhausted stdin in offline Python runtime', async () => {
    const skulptMainPath = path.resolve(process.cwd(), 'public/runtimes/skulpt.min.js');
    const skulptStdlibPath = path.resolve(process.cwd(), 'public/runtimes/skulpt-stdlib.js');
    const g = globalThis as unknown as {
      Sk?: unknown;
      window?: typeof globalThis;
      document?: { getElementById?: () => null };
    };
    const prevSk = g.Sk;
    const prevWindow = g.window;
    const prevDocument = g.document;
    try {
      if (!g.window) g.window = globalThis;
      if (!g.document) g.document = { getElementById: () => null };
      vm.runInThisContext(fs.readFileSync(skulptMainPath, 'utf8'), { filename: 'skulpt.min.js' });
      vm.runInThisContext(fs.readFileSync(skulptStdlibPath, 'utf8'), {
        filename: 'skulpt-stdlib.js',
      });
      const { executeInBrowserDirect } = await import('../src/utils/browserRuntime');
      const res = await executeInBrowserDirect({
        jobId: 'py-eof-check',
        languageId: 'python',
        code: [
          'vals = []',
          'while True:',
          '    try:',
          '        vals.append(int(input()))',
          '    except EOFError:',
          '        break',
          'print(len(vals), sum(vals))',
        ].join('\n'),
        stdin: '5\n10\n15\n',
        timeoutMs: 3000,
      });
      expect(res.status).toBe('succeeded');
      expect(res.stdout.trim()).toBe('3 30');
    } finally {
      g.Sk = prevSk;
      g.window = prevWindow;
      g.document = prevDocument;
    }
  });

  it('matches native Python sys.stdin APIs and native C++ unsigned 32-bit comparison/shift', async () => {
    const skulptMainPath = path.resolve(process.cwd(), 'public/runtimes/skulpt.min.js');
    const skulptStdlibPath = path.resolve(process.cwd(), 'public/runtimes/skulpt-stdlib.js');
    const g = globalThis as unknown as {
      Sk?: unknown;
      window?: typeof globalThis;
      document?: { getElementById?: () => null };
    };
    const prevSk = g.Sk;
    const prevWindow = g.window;
    const prevDocument = g.document;
    try {
      if (!g.window) g.window = globalThis;
      if (!g.document) g.document = { getElementById: () => null };
      vm.runInThisContext(fs.readFileSync(skulptMainPath, 'utf8'), { filename: 'skulpt.min.js' });
      vm.runInThisContext(fs.readFileSync(skulptStdlibPath, 'utf8'), {
        filename: 'skulpt-stdlib.js',
      });
      const { executeInBrowserDirect } = await import('../src/utils/browserRuntime');
      const { LANGUAGES } = await import('../src/data/languages');

      // Default Python starter code (uses sys.stdin.read())
      const pyLang = LANGUAGES.find((l) => l.id === 'python')!;
      const starterRes = await executeInBrowserDirect({
        jobId: 'py-starter-reg',
        languageId: 'python',
        code: pyLang.starterCode,
        stdin: pyLang.sampleInput,
        timeoutMs: 3000,
      });
      expect(starterRes.status).toBe('succeeded');
      expect(starterRes.stdout).toBe('Count: 3, Sum: 60, Avg: 20.00\n');

      // Mixing input() with sys.stdin.read() and readline()/readlines()
      const mixRes = await executeInBrowserDirect({
        jobId: 'py-mix-reg',
        languageId: 'python',
        code: [
          'import sys',
          'n = int(input())',
          'first = sys.stdin.readline().strip()',
          'rest = sys.stdin.read().split()',
          'print(n, first, rest)',
        ].join('\n'),
        stdin: '2\nalpha\nbeta gamma\n',
        timeoutMs: 3000,
      });
      expect(mixRes.status).toBe('succeeded');
      expect(mixRes.stdout).toBe("2 alpha ['beta', 'gamma']\n");

      const linesRes = await executeInBrowserDirect({
        jobId: 'py-readlines-reg',
        languageId: 'python',
        code: 'import sys\nprint([l.strip() for l in sys.stdin.readlines()])\n',
        stdin: 'x\ny\n',
        timeoutMs: 3000,
      });
      expect(linesRes.status).toBe('succeeded');
      expect(linesRes.stdout).toBe("['x', 'y']\n");

      // C++ 32-bit unsigned vs signed comparison and logical right shift
      const cppRes = await executeInBrowserDirect({
        jobId: 'cpp-u32-reg',
        languageId: 'cpp',
        code: [
          '#include <iostream>',
          'using namespace std;',
          'int main() {',
          '    unsigned int u = 1;',
          '    int s = -1;',
          '    unsigned int um = 4294967295u;',
          '    unsigned int x = 1u << 31;',
          '    cout << (s < u) << " " << (u < s) << " " << (s == um) << " " << (x >> 1) << endl;',
          '}',
        ].join('\n'),
        stdin: '',
        timeoutMs: 3000,
      });
      expect(cppRes.status).toBe('succeeded');
      expect(cppRes.stdout).toBe('0 1 1 1073741824\n');
    } finally {
      g.Sk = prevSk;
      g.window = prevWindow;
      g.document = prevDocument;
    }
  });
});


