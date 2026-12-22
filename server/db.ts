import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  AppSettings,
  Snippet,
  SnippetBackupPayload,
  SnippetFolder,
} from '../src/types/ide.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DEFAULT_DB_PATH = path.join(DATA_DIR, 'codeforge.db');

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  fontSize: 14,
  fontFamily: 'default',
  fontLigatures: false,
  tabSize: 4,
  wordWrap: false,
  autosave: false,
  vimMode: false,
  defaultLanguage: 'cpp',
  defaultTimeoutMs: 10000,
  customPaths: {},
  customStarterCode: {},
  snippetStoragePath: DEFAULT_DB_PATH,
  updateFeedUrl: '',
};

export class CodeForgeDatabase {
  private db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath: string = DEFAULT_DB_PATH) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS snippets (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        language_id TEXT NOT NULL,
        code TEXT NOT NULL,
        stdin TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        folder_id TEXT NULL REFERENCES folders(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_opened_at TEXT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_snippets_language ON snippets(language_id);
      CREATE INDEX IF NOT EXISTS idx_snippets_updated ON snippets(updated_at DESC);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS recent_languages (
        language_id TEXT PRIMARY KEY,
        used_at TEXT NOT NULL
      );
    `);

    const existingSettings = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('app_settings') as { value_json: string } | undefined;

    if (!existingSettings) {
      this.db
        .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
        .run('app_settings', JSON.stringify({ ...DEFAULT_SETTINGS, snippetStoragePath: this.dbPath }));
    }
  }

  public getSettings(): AppSettings {
    const row = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('app_settings') as { value_json: string } | undefined;
    if (!row) {
      return { ...DEFAULT_SETTINGS, snippetStoragePath: this.dbPath };
    }
    try {
      const parsed = JSON.parse(row.value_json) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        customPaths: parsed.customPaths ?? {},
        customStarterCode: parsed.customStarterCode ?? {},
        snippetStoragePath: this.dbPath,
      };
    } catch {
      return { ...DEFAULT_SETTINGS, snippetStoragePath: this.dbPath };
    }
  }

  public updateSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getSettings();
    const merged: AppSettings = {
      ...current,
      ...patch,
      customPaths: patch.customPaths !== undefined ? patch.customPaths : current.customPaths,
      customStarterCode:
        patch.customStarterCode !== undefined
          ? patch.customStarterCode
          : current.customStarterCode ?? {},
      snippetStoragePath: this.dbPath,
    };
    this.db
      .prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)')
      .run('app_settings', JSON.stringify(merged));
    return merged;
  }

  public resetSettings(): AppSettings {
    const fresh: AppSettings = { ...DEFAULT_SETTINGS, snippetStoragePath: this.dbPath };
    this.db
      .prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)')
      .run('app_settings', JSON.stringify(fresh));
    return fresh;
  }

  public listFolders(): SnippetFolder[] {
    const rows = this.db
      .prepare('SELECT id, name, created_at FROM folders ORDER BY name ASC')
      .all() as { id: string; name: string; created_at: string }[];
    return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }));
  }

  public createFolder(name: string): SnippetFolder {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error('Folder name cannot be empty');
    }
    const existing = this.db
      .prepare('SELECT id, name, created_at FROM folders WHERE LOWER(name) = LOWER(?)')
      .get(trimmed) as { id: string; name: string; created_at: string } | undefined;
    if (existing) {
      return { id: existing.id, name: existing.name, createdAt: existing.created_at };
    }
    const folder: SnippetFolder = {
      id: crypto.randomUUID(),
      name: trimmed,
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare('INSERT INTO folders (id, name, created_at) VALUES (?, ?, ?)')
      .run(folder.id, folder.name, folder.createdAt);
    return folder;
  }

  public deleteFolder(folderId: string): void {
    this.db.prepare('DELETE FROM folders WHERE id = ?').run(folderId);
  }

  private mapSnippetRow(row: {
    id: string;
    title: string;
    language_id: string;
    code: string;
    stdin: string;
    description: string;
    tags_json: string;
    folder_id: string | null;
    created_at: string;
    updated_at: string;
    last_opened_at: string | null;
  }): Snippet {
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(row.tags_json);
      if (Array.isArray(parsed)) {
        tags = parsed.map((t) => String(t));
      }
    } catch {
      tags = [];
    }
    return {
      id: row.id,
      title: row.title,
      languageId: row.language_id,
      code: row.code,
      stdin: row.stdin,
      description: row.description,
      tags,
      folderId: row.folder_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastOpenedAt: row.last_opened_at,
    };
  }

  public listSnippets(filters?: {
    query?: string;
    languageId?: string;
    folderId?: string | null;
    tag?: string;
  }): Snippet[] {
    const rows = this.db
      .prepare('SELECT * FROM snippets ORDER BY updated_at DESC')
      .all() as Parameters<CodeForgeDatabase['mapSnippetRow']>[0][];
    const all = rows.map((r) => this.mapSnippetRow(r));
    if (!filters) return all;

    const q = filters.query?.trim().toLowerCase() ?? '';
    const langFilter = filters.languageId?.trim().toLowerCase() ?? '';
    const tagFilter = filters.tag?.trim().toLowerCase() ?? '';

    return all.filter((s) => {
      if (langFilter && langFilter !== 'all' && s.languageId.toLowerCase() !== langFilter) {
        return false;
      }
      if (filters.folderId !== undefined && filters.folderId !== 'all') {
        if (filters.folderId === null && s.folderId !== null) return false;
        if (filters.folderId !== null && s.folderId !== filters.folderId) return false;
      }
      if (tagFilter && !s.tags.some((t) => t.toLowerCase() === tagFilter)) {
        return false;
      }
      if (q) {
        const hay = [
          s.title,
          s.description,
          s.languageId,
          ...s.tags,
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }

  public getSnippet(id: string): Snippet | null {
    const row = this.db
      .prepare('SELECT * FROM snippets WHERE id = ?')
      .get(id) as Parameters<CodeForgeDatabase['mapSnippetRow']>[0] | undefined;
    return row ? this.mapSnippetRow(row) : null;
  }

  public createSnippet(input: {
    title: string;
    languageId: string;
    code: string;
    stdin?: string;
    description?: string;
    tags?: string[];
    folderId?: string | null;
  }): Snippet {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const title = input.title.trim() || 'Untitled Snippet';
    const tags = Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean)));
    const folderId = input.folderId ?? null;

    this.db
      .prepare(
        `INSERT INTO snippets (id, title, language_id, code, stdin, description, tags_json, folder_id, created_at, updated_at, last_opened_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        title,
        input.languageId,
        input.code,
        input.stdin ?? '',
        input.description ?? '',
        JSON.stringify(tags),
        folderId,
        now,
        now,
        now,
      );

    return this.getSnippet(id)!;
  }

  public updateSnippet(
    id: string,
    patch: Partial<{
      title: string;
      languageId: string;
      code: string;
      stdin: string;
      description: string;
      tags: string[];
      folderId: string | null;
      lastOpenedAt: string | null;
    }>,
  ): Snippet | null {
    const existing = this.getSnippet(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const nextTitle = patch.title !== undefined ? patch.title.trim() || existing.title : existing.title;
    const nextTags =
      patch.tags !== undefined
        ? Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean)))
        : existing.tags;

    this.db
      .prepare(
        `UPDATE snippets
         SET title = ?, language_id = ?, code = ?, stdin = ?, description = ?, tags_json = ?, folder_id = ?, updated_at = ?, last_opened_at = ?
         WHERE id = ?`,
      )
      .run(
        nextTitle,
        patch.languageId ?? existing.languageId,
        patch.code ?? existing.code,
        patch.stdin ?? existing.stdin,
        patch.description ?? existing.description,
        JSON.stringify(nextTags),
        patch.folderId !== undefined ? patch.folderId : existing.folderId,
        now,
        patch.lastOpenedAt !== undefined ? patch.lastOpenedAt : existing.lastOpenedAt,
        id,
      );

    return this.getSnippet(id);
  }

  public markSnippetOpened(id: string): Snippet | null {
    const now = new Date().toISOString();
    const res = this.db
      .prepare('UPDATE snippets SET last_opened_at = ? WHERE id = ?')
      .run(now, id);
    if (res.changes === 0) return null;
    return this.getSnippet(id);
  }

  public duplicateSnippet(id: string): Snippet | null {
    const existing = this.getSnippet(id);
    if (!existing) return null;
    return this.createSnippet({
      title: `${existing.title} (Copy)`,
      languageId: existing.languageId,
      code: existing.code,
      stdin: existing.stdin,
      description: existing.description,
      tags: existing.tags,
      folderId: existing.folderId,
    });
  }

  public deleteSnippet(id: string): boolean {
    const res = this.db.prepare('DELETE FROM snippets WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public exportBackup(): SnippetBackupPayload {
    return {
      version: 2,
      exportedAt: new Date().toISOString(),
      folders: this.listFolders(),
      snippets: this.listSnippets(),
      settings: this.getSettings(),
    };
  }

  public restoreBackup(payload: SnippetBackupPayload): {
    foldersRestored: number;
    snippetsRestored: number;
    settingsRestored?: boolean;
  } {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.snippets)) {
      throw new Error('Invalid backup archive format');
    }

    const folderIdMap = new Map<string, string>();
    let foldersRestored = 0;
    if (Array.isArray(payload.folders)) {
      for (const folder of payload.folders) {
        if (folder && typeof folder.name === 'string' && folder.name.trim()) {
          const created = this.createFolder(folder.name);
          folderIdMap.set(folder.id, created.id);
          foldersRestored++;
        }
      }
    }

    let snippetsRestored = 0;
    for (const s of payload.snippets) {
      if (!s || typeof s.title !== 'string' || typeof s.languageId !== 'string' || typeof s.code !== 'string') {
        continue;
      }
      const mappedFolder = s.folderId ? folderIdMap.get(s.folderId) ?? null : null;
      this.createSnippet({
        title: s.title,
        languageId: s.languageId,
        code: s.code,
        stdin: typeof s.stdin === 'string' ? s.stdin : '',
        description: typeof s.description === 'string' ? s.description : '',
        tags: Array.isArray(s.tags) ? s.tags.map(String) : [],
        folderId: mappedFolder,
      });
      snippetsRestored++;
    }

    let settingsRestored = false;
    if (payload.settings && typeof payload.settings === 'object') {
      this.updateSettings(payload.settings);
      settingsRestored = true;
    }

    return { foldersRestored, snippetsRestored, settingsRestored };
  }

  public recordRecentLanguage(languageId: string): string[] {
    this.db
      .prepare('INSERT OR REPLACE INTO recent_languages (language_id, used_at) VALUES (?, ?)')
      .run(languageId, new Date().toISOString());
    return this.getRecentLanguages();
  }

  public getRecentLanguages(): string[] {
    const rows = this.db
      .prepare('SELECT language_id FROM recent_languages ORDER BY used_at DESC LIMIT 8')
      .all() as { language_id: string }[];
    return rows.map((r) => r.language_id);
  }

  public close(): void {
    this.db.close();
  }
}
