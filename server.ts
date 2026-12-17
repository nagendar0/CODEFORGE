import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { CodeForgeDatabase } from './server/db.ts';
import { prewarmCppBitsPch } from './server/cppPchCache.ts';
import { DebugEngine } from './server/debugEngine.ts';
import {
  ensureSourceArchive,
  getDownloadManifest,
  syncStaticDownloadFiles,
} from './server/downloadPackages.ts';
import { CODEFORGE_TEMP_ROOT, ExecutionEngine } from './server/executionEngine.ts';
import { RuntimeDetector } from './server/runtimeDetector.ts';
import { RuntimeInstaller } from './server/runtimeInstaller.ts';
import { checkForAppUpdates, getCurrentAppVersion } from './server/updateChecker.ts';
import { LANGUAGE_MAP } from './src/data/languages.ts';
import type { AppSettings, ExecutionRequest, SnippetBackupPayload } from './src/types/ide.ts';

const PORT = 3000;

export function createApp(dbPath?: string) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/version.json') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  const db = new CodeForgeDatabase(dbPath);
  const detector = new RuntimeDetector();
  const engine = new ExecutionEngine(detector);
  const debugEngine = new DebugEngine(detector);
  const installer = new RuntimeInstaller(detector);

  // Warm C++ & Python detection and GCC precompiled headers in background on server boot
  if (dbPath !== ':memory:' && process.env.NODE_ENV !== 'test') {
    void (async () => {
      try {
        const settings = db.getSettings();
        const [cppStatus] = await Promise.all([
          detector.detectLanguage(LANGUAGE_MAP.cpp, settings.customPaths, false),
          detector.detectLanguage(LANGUAGE_MAP.python, settings.customPaths, false),
        ]);
        if (cppStatus.resolvedPath) {
          prewarmCppBitsPch(cppStatus.resolvedPath);
        }
        await syncStaticDownloadFiles(
          path.resolve(process.cwd(), 'public', 'downloads'),
          `http://localhost:${PORT}`,
        );
      } catch {
        // non-fatal warm-up error
      }
    })();
  }

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, mode: 'local-node', platform: process.platform });
  });

  app.get('/api/runtimes', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const settings = db.getSettings();
      const runtimes = await detector.detectAll(settings.customPaths, refresh);
      res.json({ runtimes });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to detect runtimes' });
    }
  });

  app.post('/api/runtimes/install', async (req, res) => {
    try {
      const body = req.body as { languageId?: unknown };
      if (!body || typeof body.languageId !== 'string' || !LANGUAGE_MAP[body.languageId]) {
        res.status(400).json({ error: 'Valid languageId is required' });
        return;
      }
      const settings = db.getSettings();
      const installResult = await installer.install(body.languageId, settings.customPaths);
      res.json({ installResult });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to install runtime',
      });
    }
  });

  app.post('/api/runtimes/uninstall', async (req, res) => {
    try {
      const body = req.body as { languageId?: unknown };
      if (!body || typeof body.languageId !== 'string' || !LANGUAGE_MAP[body.languageId]) {
        res.status(400).json({ error: 'Valid languageId is required' });
        return;
      }
      const settings = db.getSettings();
      const installResult = await installer.uninstall(body.languageId, settings.customPaths);
      res.json({ installResult });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to uninstall runtime',
      });
    }
  });

  app.post('/api/execute', async (req, res) => {
    try {
      const body = req.body as Partial<ExecutionRequest>;
      if (!body || typeof body.languageId !== 'string' || typeof body.code !== 'string') {
        res.status(400).json({ error: 'languageId and code are required strings' });
        return;
      }
      const settings = db.getSettings();
      const execReq: ExecutionRequest = {
        jobId: typeof body.jobId === 'string' && body.jobId ? body.jobId : `${Date.now()}`,
        languageId: body.languageId,
        code: body.code,
        stdin: typeof body.stdin === 'string' ? body.stdin : '',
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : settings.defaultTimeoutMs,
        customCompilerPath: typeof body.customCompilerPath === 'string' ? body.customCompilerPath : undefined,
      };
      db.recordRecentLanguage(execReq.languageId);
      const result = await engine.execute(execReq, settings.customPaths);
      res.json({ result });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Execution failure' });
    }
  });

  app.post('/api/debug', async (req, res) => {
    try {
      const body = req.body as Partial<ExecutionRequest>;
      if (!body || typeof body.languageId !== 'string' || typeof body.code !== 'string') {
        res.status(400).json({ error: 'languageId and code are required strings' });
        return;
      }
      const settings = db.getSettings();
      const execReq: ExecutionRequest = {
        jobId: typeof body.jobId === 'string' && body.jobId ? body.jobId : `dbg-${Date.now()}`,
        languageId: body.languageId,
        code: body.code,
        stdin: typeof body.stdin === 'string' ? body.stdin : '',
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : settings.defaultTimeoutMs,
        customCompilerPath: typeof body.customCompilerPath === 'string' ? body.customCompilerPath : undefined,
      };
      db.recordRecentLanguage(execReq.languageId);
      const trace = await debugEngine.trace(execReq, settings.customPaths);
      res.json({ trace });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Debug failure' });
    }
  });

  app.post('/api/execute/:jobId/stop', (req, res) => {
    const killed = engine.terminateJob(req.params.jobId);
    res.json({ stopped: killed });
  });

  app.get('/api/recent-languages', (_req, res) => {
    res.json({ recentLanguages: db.getRecentLanguages() });
  });

  app.post('/api/recent-languages', (req, res) => {
    const { languageId } = req.body as { languageId?: string };
    if (!languageId || typeof languageId !== 'string') {
      res.status(400).json({ error: 'languageId is required' });
      return;
    }
    res.json({ recentLanguages: db.recordRecentLanguage(languageId) });
  });

  // Folders
  app.get('/api/folders', (_req, res) => {
    res.json({ folders: db.listFolders() });
  });

  app.post('/api/folders', (req, res) => {
    try {
      const { name } = req.body as { name?: string };
      if (!name || typeof name !== 'string') {
        res.status(400).json({ error: 'Folder name is required' });
        return;
      }
      const folder = db.createFolder(name);
      res.status(201).json({ folder });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create folder' });
    }
  });

  app.delete('/api/folders/:id', (req, res) => {
    db.deleteFolder(req.params.id);
    res.json({ deleted: true });
  });

  // Snippets
  app.get('/api/snippets', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const languageId = typeof req.query.languageId === 'string' ? req.query.languageId : undefined;
    const folderIdParam = typeof req.query.folderId === 'string' ? req.query.folderId : undefined;
    const folderId =
      folderIdParam === 'unfiled'
        ? null
        : folderIdParam && folderIdParam !== 'all'
          ? folderIdParam
          : undefined;
    const tag = typeof req.query.tag === 'string' ? req.query.tag : undefined;
    res.json({ snippets: db.listSnippets({ query, languageId, folderId, tag }) });
  });

  app.post('/api/snippets', (req, res) => {
    const body = req.body as {
      title?: string;
      languageId?: string;
      code?: string;
      stdin?: string;
      description?: string;
      tags?: string[];
      folderId?: string | null;
    };
    if (!body || typeof body.languageId !== 'string' || typeof body.code !== 'string') {
      res.status(400).json({ error: 'languageId and code are required' });
      return;
    }
    const snippet = db.createSnippet({
      title: body.title ?? 'Untitled Snippet',
      languageId: body.languageId,
      code: body.code,
      stdin: body.stdin,
      description: body.description,
      tags: body.tags,
      folderId: body.folderId ?? null,
    });
    res.status(201).json({ snippet });
  });

  app.put('/api/snippets/:id', (req, res) => {
    const updated = db.updateSnippet(req.params.id, req.body);
    if (!updated) {
      res.status(404).json({ error: 'Snippet not found' });
      return;
    }
    res.json({ snippet: updated });
  });

  app.post('/api/snippets/:id/open', (req, res) => {
    const updated = db.markSnippetOpened(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Snippet not found' });
      return;
    }
    res.json({ snippet: updated });
  });

  app.post('/api/snippets/:id/duplicate', (req, res) => {
    const duplicated = db.duplicateSnippet(req.params.id);
    if (!duplicated) {
      res.status(404).json({ error: 'Snippet not found' });
      return;
    }
    res.status(201).json({ snippet: duplicated });
  });

  app.delete('/api/snippets/:id', (req, res) => {
    const deleted = db.deleteSnippet(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Snippet not found' });
      return;
    }
    res.json({ deleted: true });
  });

  // Backup & Restore
  app.get('/api/backup', (_req, res) => {
    res.json({ backup: db.exportBackup() });
  });

  app.post('/api/backup/restore', (req, res) => {
    try {
      const payload = (req.body as { backup?: SnippetBackupPayload }).backup ?? (req.body as SnippetBackupPayload);
      const summary = db.restoreBackup(payload);
      res.json(summary);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid backup payload' });
    }
  });

  // Settings
  app.get('/api/settings', (_req, res) => {
    res.json({ settings: db.getSettings() });
  });

  app.put('/api/settings', (req, res) => {
    const patch = req.body as Partial<AppSettings>;
    const updated = db.updateSettings(patch);
    detector.clearCache();
    res.json({ settings: updated });
  });

  app.post('/api/settings/reset', (_req, res) => {
    const settings = db.resetSettings();
    detector.clearCache();
    res.json({ settings });
  });

  // System storage & temp cleanup
  app.get('/api/system/info', (_req, res) => {
    const stats = engine.getTempStats();
    res.json({
      info: {
        databasePath: db.dbPath,
        tempDirectory: CODEFORGE_TEMP_ROOT,
        tempEntryCount: stats.entryCount,
        tempSizeBytes: stats.totalBytes,
        platform: process.platform,
        arch: os.arch(),
        backendKind: 'local-node',
      },
    });
  });

  app.post('/api/system/cleanup-temp', (_req, res) => {
    const cleaned = engine.cleanupAllTemp();
    res.json(cleaned);
  });

  app.get('/version.json', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const currentVersion = getCurrentAppVersion();
    const versionFile = path.resolve(process.cwd(), 'public', 'version.json');
    if (fs.existsSync(versionFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(versionFile, 'utf8')) as Record<string, unknown>;
        res.json({ ...parsed, version: currentVersion });
        return;
      } catch {
        // fallback below
      }
    }
    res.json({ version: currentVersion });
  });

  // App updates & version check
  const sanitizeClientVersion = (raw: unknown): string | undefined => {
    if (typeof raw !== 'string') return undefined;
    const cleaned = raw.trim().replace(/^v/i, '');
    return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(cleaned) ? cleaned : undefined;
  };

  app.get('/api/updates/check', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const settings = db.getSettings();
    const clientVersion = sanitizeClientVersion(req.query.clientVersion);
    const updateInfo = await checkForAppUpdates({
      feedUrl: settings.updateFeedUrl,
      currentVersionOverride: clientVersion,
    });
    res.json({ updateInfo });
  });

  app.post('/api/updates/check', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body ?? {}) as { feedUrl?: unknown; clientVersion?: unknown };
    const settings = db.getSettings();
    const overrideUrl = typeof body.feedUrl === 'string' ? body.feedUrl : settings.updateFeedUrl;
    const clientVersion = sanitizeClientVersion(body.clientVersion);
    const updateInfo = await checkForAppUpdates({
      feedUrl: overrideUrl,
      currentVersionOverride: clientVersion,
    });
    res.json({ updateInfo });
  });

  // Desktop installer & source bundle downloads
  const resolveRequestOrigin = (req: express.Request): string => {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const rawProto = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
    const proto = rawProto?.split(',')[0]?.trim();
    const safeProto = proto === 'https' || proto === 'http' ? proto : req.protocol || 'http';

    const forwardedHost = req.headers['x-forwarded-host'];
    const rawHost = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
    const host = rawHost?.split(',')[0]?.trim() || req.get('host') || `localhost:${PORT}`;
    return `${safeProto}://${host}`;
  };

  app.get('/api/download/manifest', async (req, res) => {
    try {
      const packages = await getDownloadManifest(resolveRequestOrigin(req));
      res.json({ packages });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate download manifest',
      });
    }
  });

  app.get('/api/download/package/:target', async (req, res) => {
    try {
      const rawTarget = req.params.target;
      const origin = resolveRequestOrigin(req);

      if (rawTarget === 'checksums') {
        const archive = await ensureSourceArchive();
        const appVersion = getCurrentAppVersion();
        const lines = `${archive.sha256}  CodeForge-${appVersion}-source.tar.gz\n`;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="CodeForge-${appVersion}-SHA256SUMS.txt"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(lines);
        return;
      }

      if (rawTarget === 'source') {
        const archive = await ensureSourceArchive();
        const appVersion = getCurrentAppVersion();
        res.setHeader('Content-Type', 'application/gzip');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="CodeForge-${appVersion}-source.tar.gz"`,
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.sendFile(archive.filePath);
        return;
      }

      res.status(404).json({ error: 'Unknown download target' });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to prepare download package',
      });
    }
  });

  app.all('/api/*', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: `Unknown API route: ${req.method} ${req.path}` });
  });

  return { app, db, detector, engine };
}

async function startServer() {
  const { app } = createApp();
  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd =
    fs.existsSync(distDir) &&
    (process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start');

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // Vite 8 still injects /@vite/client and unconditionally attempts a WebSocket
    // connection to port 24678 even when hmr/ws are false in middlewareMode.
    // Serve a compatible no-WebSocket ESM shim so dev CSS & module hooks work
    // cleanly behind HTTPS reverse proxies without uncaught WebSocket errors.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = void 0;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
const dataMap = new Map();
function createHotContext(ownerPath) {
  if (!dataMap.has(ownerPath)) dataMap.set(ownerPath, {});
  return {
    get data() {
      return dataMap.get(ownerPath);
    },
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
const { HTMLElement = class {} } = globalThis;
class ErrorOverlay extends HTMLElement {
  constructor(err) {
    super();
    if (err) {
      console.error("[vite]", err.message || err);
    }
  }
  close() {
    this.remove?.();
  }
}
export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`.trimStart());
    });

    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CodeForge local IDE server listening on http://localhost:${PORT}`);
  });
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start CodeForge server:', err);
    process.exit(1);
  });
}
