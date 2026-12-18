import { memo, useMemo, useRef, useState } from 'react';
import {
  ArchiveRestore,
  BookOpen,
  Copy,
  Download,
  FolderPlus,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { LANGUAGE_MAP, LANGUAGES } from '../../data/languages';
import { SNIPPET_TEMPLATES, type SnippetTemplate } from '../../data/snippetTemplates';
import type { Snippet, SnippetBackupPayload, SnippetFolder } from '../../types/ide';

interface SnippetDrawerProps {
  open: boolean;
  snippets: Snippet[];
  folders: SnippetFolder[];
  activeSnippetId: string | null;
  currentCode: string;
  currentStdin: string;
  currentLanguageId: string;
  customStarterCode?: Record<string, string>;
  onClose: () => void;
  onOpenSnippet: (snippet: Snippet) => void;
  onOpenTemplate?: (template: SnippetTemplate) => void;
  onSetCustomStarter?: (languageId: string, code: string) => Promise<void>;
  onResetCustomStarter?: (languageId: string) => Promise<void>;
  onCreateSnippet: (input: {
    title: string;
    languageId: string;
    code: string;
    stdin: string;
    description: string;
    tags: string[];
    folderId: string | null;
  }) => Promise<void>;
  onUpdateSnippet: (
    id: string,
    input: {
      title: string;
      languageId: string;
      code: string;
      stdin: string;
      description: string;
      tags: string[];
      folderId: string | null;
    },
  ) => Promise<void>;
  onDuplicateSnippet: (id: string) => Promise<void>;
  onDeleteSnippet: (id: string) => Promise<void>;
  onCreateFolder: (name: string) => Promise<void>;
  onDeleteFolder: (id: string) => Promise<void>;
  onExportBackup: () => Promise<SnippetBackupPayload>;
  onRestoreBackup: (payload: SnippetBackupPayload) => Promise<{
    foldersRestored: number;
    snippetsRestored: number;
    settingsRestored?: boolean;
  }>;
  onImportSourceFile: (languageId: string, filename: string, content: string) => void;
}

export const SnippetDrawer = memo(function SnippetDrawer({
  open,
  snippets,
  folders,
  activeSnippetId,
  currentCode,
  currentStdin,
  currentLanguageId,
  customStarterCode = {},
  onClose,
  onOpenSnippet,
  onOpenTemplate,
  onSetCustomStarter,
  onResetCustomStarter,
  onCreateSnippet,
  onUpdateSnippet,
  onDuplicateSnippet,
  onDeleteSnippet,
  onCreateFolder,
  onDeleteFolder,
  onExportBackup,
  onRestoreBackup,
  onImportSourceFile,
}: SnippetDrawerProps) {
  const [drawerMode, setDrawerMode] = useState<'library' | 'templates'>('library');
  const [templateCategory, setTemplateCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [languageFilter, setLanguageFilter] = useState('all');
  const [folderFilter, setFolderFilter] = useState<string>('all');
  const [newFolderName, setNewFolderName] = useState('');
  const [showFolderInput, setShowFolderInput] = useState(false);

  // Save / Edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingSnippetId, setEditingSnippetId] = useState<string | null>(null);
  const [confirmOverwriteId, setConfirmOverwriteId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [langId, setLangId] = useState(currentLanguageId);
  const [description, setDescription] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [folderId, setFolderId] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const importFileInputRef = useRef<HTMLInputElement>(null);
  const restoreBackupInputRef = useRef<HTMLInputElement>(null);

  const recentSnippets = useMemo(() => {
    return [...snippets]
      .filter((s) => s.lastOpenedAt)
      .sort((a, b) => (b.lastOpenedAt ?? '').localeCompare(a.lastOpenedAt ?? ''))
      .slice(0, 4);
  }, [snippets]);

  const filteredSnippets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snippets.filter((s) => {
      if (languageFilter !== 'all' && s.languageId !== languageFilter) return false;
      if (folderFilter === 'unfiled' && s.folderId !== null) return false;
      if (folderFilter !== 'all' && folderFilter !== 'unfiled' && s.folderId !== folderFilter) {
        return false;
      }
      if (!q) return true;
      const langName = LANGUAGE_MAP[s.languageId]?.name ?? s.languageId;
      const haystack = [s.title, s.description, langName, s.languageId, ...s.tags]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [snippets, searchQuery, languageFilter, folderFilter]);

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return SNIPPET_TEMPLATES.filter((tpl) => {
      if (languageFilter !== 'all' && tpl.languageId !== languageFilter) return false;
      if (templateCategory !== 'all' && tpl.category !== templateCategory) return false;
      if (!q) return true;
      const langName = LANGUAGE_MAP[tpl.languageId]?.name ?? tpl.languageId;
      const haystack = [tpl.title, tpl.description, tpl.category, langName, tpl.languageId, ...tpl.tags]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [searchQuery, languageFilter, templateCategory]);

  const hasCustomStarterForCurrent = Boolean(customStarterCode[currentLanguageId]);
  const currentLanguageName = LANGUAGE_MAP[currentLanguageId]?.name ?? currentLanguageId;

  if (!open) return null;

  const openSaveNewForm = () => {
    const lang = LANGUAGE_MAP[currentLanguageId];
    setEditingSnippetId(null);
    setConfirmOverwriteId(null);
    setTitle(`${lang?.name ?? currentLanguageId} Snippet`);
    setLangId(currentLanguageId);
    setDescription('');
    setTagsText(currentLanguageId);
    setFolderId('');
    setFormOpen(true);
  };

  const openEditForm = (snippet: Snippet) => {
    setEditingSnippetId(snippet.id);
    setConfirmOverwriteId(null);
    setTitle(snippet.title);
    setLangId(snippet.languageId);
    setDescription(snippet.description);
    setTagsText(snippet.tags.join(', '));
    setFolderId(snippet.folderId ?? '');
    setFormOpen(true);
  };

  const submitForm = async (forceOverwrite = false) => {
    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    if (editingSnippetId) {
      if (!forceOverwrite) {
        setConfirmOverwriteId(editingSnippetId);
        return;
      }
      const existing = snippets.find((s) => s.id === editingSnippetId);
      const useEditorBuffer = editingSnippetId === activeSnippetId;
      await onUpdateSnippet(editingSnippetId, {
        title: title.trim() || 'Untitled Snippet',
        languageId: langId,
        code: useEditorBuffer ? currentCode : existing?.code ?? currentCode,
        stdin: useEditorBuffer ? currentStdin : existing?.stdin ?? currentStdin,
        description: description.trim(),
        tags,
        folderId: folderId || null,
      });
      setStatusMessage('Snippet updated.');
    } else {
      await onCreateSnippet({
        title: title.trim() || 'Untitled Snippet',
        languageId: langId,
        code: currentCode,
        stdin: currentStdin,
        description: description.trim(),
        tags,
        folderId: folderId || null,
      });
      setStatusMessage('Snippet saved locally.');
    }
    setConfirmOverwriteId(null);
    setFormOpen(false);
  };

  const handleExportSnippetFile = (snippet: Snippet) => {
    const lang = LANGUAGE_MAP[snippet.languageId];
    const ext = lang?.extension ?? '.txt';
    const safeName = snippet.title.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase() || 'snippet';
    const blob = new Blob([snippet.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSourceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    const matched = LANGUAGES.find((l) => l.extension.toLowerCase() === ext);
    onImportSourceFile(matched?.id ?? currentLanguageId, file.name, text);
    setStatusMessage(`Imported ${file.name}.`);
    e.target.value = '';
  };

  const handleDownloadBackup = async () => {
    const backup = await onExportBackup();
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `codeforge-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage('Full workspace & snippets backup exported.');
  };

  const handleRestoreBackupChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as SnippetBackupPayload;
      const summary = await onRestoreBackup(parsed);
      setStatusMessage(
        `Restored ${summary.snippetsRestored} snippets, ${summary.foldersRestored} folders${summary.settingsRestored ? ', and settings/paths' : ''}.`,
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to restore backup');
    }
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-label="Snippet Manager"
        className="w-full max-w-2xl h-full bg-[var(--cf-bg-panel)] border-l border-[var(--cf-border)] flex flex-col shadow-2xl"
      >
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-[var(--cf-border)]">
          <div className="flex items-center gap-3 min-w-0">
            <div>
              <h2 className="text-base font-semibold text-[var(--cf-text-primary)]">
                Snippets &amp; Templates
              </h2>
              <p className="text-xs text-[var(--cf-text-muted)]">
                {snippets.length} saved locally · {SNIPPET_TEMPLATES.length} templates
              </p>
            </div>
            <div className="flex items-center rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setDrawerMode('library')}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                  drawerMode === 'library'
                    ? 'bg-sky-600 text-white'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                My Snippets ({snippets.length})
              </button>
              <button
                type="button"
                onClick={() => setDrawerMode('templates')}
                className={`flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                  drawerMode === 'templates'
                    ? 'bg-sky-600 text-white'
                    : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                }`}
              >
                <BookOpen className="w-3 h-3" />
                <span>Templates ({SNIPPET_TEMPLATES.length})</span>
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setDrawerMode('library');
                openSaveNewForm();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Current</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close snippets drawer"
              className="p-1.5 rounded-md text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Action, Custom Starter & Backup strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-b border-[var(--cf-border)] bg-[var(--cf-bg-app)]/50">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importFileInputRef}
              type="file"
              onChange={handleImportSourceFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importFileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import File</span>
            </button>

            <button
              type="button"
              onClick={() => setShowFolderInput((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>New Folder</span>
            </button>

            {onSetCustomStarter && (
              <button
                type="button"
                onClick={async () => {
                  await onSetCustomStarter(currentLanguageId, currentCode);
                  setStatusMessage(`Saved current ${currentLanguageName} buffer as default starter code.`);
                }}
                title={`Use current editor code as default starter for ${currentLanguageName}`}
                className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-sky-500/40 bg-sky-500/10 text-sky-400 hover:bg-sky-500/20"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Set {LANGUAGE_MAP[currentLanguageId]?.shortName ?? currentLanguageId} Starter</span>
              </button>
            )}

            {hasCustomStarterForCurrent && onResetCustomStarter && (
              <button
                type="button"
                onClick={async () => {
                  await onResetCustomStarter(currentLanguageId);
                  setStatusMessage(`Restored built-in starter code for ${currentLanguageName}.`);
                }}
                title={`Reset ${currentLanguageName} starter to default`}
                className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-amber-400 hover:bg-[var(--cf-bg-elevated)]"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Starter</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Backup JSON</span>
            </button>
            <input
              ref={restoreBackupInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleRestoreBackupChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => restoreBackupInputRef.current?.click()}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
            >
              <ArchiveRestore className="w-3.5 h-3.5" />
              <span>Restore</span>
            </button>
          </div>
        </div>

        {statusMessage && (
          <div className="flex items-center justify-between px-5 py-2 text-xs bg-sky-500/10 border-b border-sky-500/20 text-sky-300">
            <span>{statusMessage}</span>
            <button type="button" onClick={() => setStatusMessage(null)}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {showFolderInput && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newFolderName.trim()) return;
              await onCreateFolder(newFolderName.trim());
              setNewFolderName('');
              setShowFolderInput(false);
            }}
            className="flex items-center gap-2 px-5 py-2.5 border-b border-[var(--cf-border)] bg-[var(--cf-bg-app)]"
          >
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder / category name..."
              className="flex-1 px-2.5 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-medium rounded bg-sky-600 text-white hover:bg-sky-500"
            >
              Create
            </button>
          </form>
        )}

        {formOpen && (
          <div className="p-4 border-b border-[var(--cf-border)] bg-[var(--cf-bg-app)] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--cf-text-primary)]">
                {editingSnippetId ? 'Edit Snippet' : 'Save New Snippet'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setConfirmOverwriteId(null);
                }}
                className="text-xs text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[var(--cf-text-muted)] mb-1">Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--cf-text-muted)] mb-1">Language</label>
                <select
                  value={langId}
                  onChange={(e) => setLangId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[var(--cf-text-muted)] mb-1">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="algorithms, sorting, cli"
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--cf-text-muted)] mb-1">Folder</label>
                <select
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
                >
                  <option value="">Unfiled</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-[var(--cf-text-muted)] mb-1">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional notes about what this snippet tests..."
                className="w-full px-2.5 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
              />
            </div>

            {confirmOverwriteId ? (
              <div className="flex items-center justify-between gap-3 p-2.5 rounded border border-amber-500/40 bg-amber-500/10 text-xs">
                <span className="text-amber-200">
                  Overwrite saved snippet "{title}"?
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmOverwriteId(null)}
                    className="px-2.5 py-1 rounded border border-[var(--cf-border)] text-[var(--cf-text-primary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => submitForm(true)}
                    className="px-2.5 py-1 rounded bg-amber-600 text-white font-medium"
                  >
                    Confirm Overwrite
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => submitForm(false)}
                  className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                >
                  {editingSnippetId ? 'Save Changes' : 'Save Snippet'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Search & Filter bar */}
        <div className="p-4 border-b border-[var(--cf-border)] space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--cf-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search snippets by title, language, or tags..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] focus:outline-none focus:border-sky-500"
              />
            </div>

            <select
              value={languageFilter}
              onChange={(e) => setLanguageFilter(e.target.value)}
              aria-label="Filter snippets by language"
              className="px-2.5 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]"
            >
              <option value="all">All Languages</option>
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>

            {drawerMode === 'library' ? (
              <select
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
                aria-label="Filter snippets by folder"
                className="px-2.5 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]"
              >
                <option value="all">All Folders</option>
                <option value="unfiled">Unfiled</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={templateCategory}
                onChange={(e) => setTemplateCategory(e.target.value)}
                aria-label="Filter templates by category"
                className="px-2.5 py-1.5 text-xs rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]"
              >
                <option value="all">All Categories</option>
                <option value="Competitive">Competitive</option>
                <option value="Graphs">Graphs</option>
                <option value="Search & DP">Search &amp; DP</option>
                <option value="Starter">Starter</option>
              </select>
            )}
          </div>

          {drawerMode === 'library' && folders.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {folders.map((f) => (
                <div
                  key={f.id}
                  className="flex items-center gap-1.5 px-2 py-0.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)]"
                >
                  <button
                    type="button"
                    onClick={() => setFolderFilter(folderFilter === f.id ? 'all' : f.id)}
                    className={
                      folderFilter === f.id
                        ? 'text-sky-400 font-medium'
                        : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                    }
                  >
                    {f.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteFolder(f.id)}
                    title={`Delete folder ${f.name}`}
                    className="text-[var(--cf-text-muted)] hover:text-rose-400"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Snippet List or Templates Catalog */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--cf-border)]">
          {drawerMode === 'templates' ? (
            filteredTemplates.length === 0 ? (
              <div className="p-10 text-center text-sm text-[var(--cf-text-muted)]">
                No templates match your current filter.
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const lang = LANGUAGE_MAP[tpl.languageId];
                return (
                  <div
                    key={tpl.id}
                    className="p-4 hover:bg-[var(--cf-bg-elevated)]/40 transition-colors space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--cf-text-primary)]">
                            {tpl.title}
                          </span>
                          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded border border-sky-500/30 bg-sky-500/10 text-sky-400">
                            {tpl.category}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--cf-text-muted)] mt-1">
                          <span className="font-mono text-sky-400">
                            {lang?.name ?? tpl.languageId}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{tpl.tags.join(', ')}</span>
                        </div>
                        <p className="text-xs text-[var(--cf-text-muted)] mt-1.5">
                          {tpl.description}
                        </p>
                      </div>

                      <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5 shrink-0">
                        {onSetCustomStarter && (
                          <button
                            type="button"
                            onClick={async () => {
                              await onSetCustomStarter(tpl.languageId, tpl.code);
                              setStatusMessage(
                                `Set "${tpl.title}" as custom starter for ${lang?.name ?? tpl.languageId}.`,
                              );
                            }}
                            className="px-2.5 py-1.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] text-xs font-medium text-[var(--cf-text-primary)] whitespace-nowrap"
                          >
                            Use as Starter
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenTemplate?.(tpl)}
                          className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap"
                        >
                          Open in Tab
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )
          ) : (
            <>
              {recentSnippets.length > 0 && !searchQuery && languageFilter === 'all' && folderFilter === 'all' && (
            <div className="p-4 bg-[var(--cf-bg-app)]/40">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--cf-text-muted)] mb-2">
                <History className="w-3.5 h-3.5" />
                <span>Recently Opened</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {recentSnippets.map((s) => (
                  <button
                    key={`recent-${s.id}`}
                    type="button"
                    onClick={() => onOpenSnippet(s)}
                    className="flex items-center justify-between px-3 py-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] hover:bg-[var(--cf-bg-elevated)] text-left transition-colors"
                  >
                    <span className="text-xs font-medium text-[var(--cf-text-primary)] truncate">
                      {s.title}
                    </span>
                    <span className="text-[11px] font-mono text-sky-400 ml-2 shrink-0">
                      {LANGUAGE_MAP[s.languageId]?.shortName ?? s.languageId}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {filteredSnippets.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-[var(--cf-text-muted)]">
                {snippets.length === 0
                  ? 'No saved snippets yet. Save your active code locally to SQLite.'
                  : 'No snippets match your current search or filter.'}
              </p>
              {snippets.length === 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={openSaveNewForm}
                    className="px-3.5 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                  >
                    Save Current Code
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onCreateSnippet({
                        title: 'C++ Vector Accumulate',
                        languageId: 'cpp',
                        code: LANGUAGE_MAP.cpp.starterCode,
                        stdin: LANGUAGE_MAP.cpp.sampleInput,
                        description: 'Reads integers from stdin and sums them with std::accumulate.',
                        tags: ['cpp', 'stl', 'vectors'],
                        folderId: null,
                      });
                      await onCreateSnippet({
                        title: 'Python Stdin Statistics',
                        languageId: 'python',
                        code: LANGUAGE_MAP.python.starterCode,
                        stdin: LANGUAGE_MAP.python.sampleInput,
                        description: 'Computes count, sum, and mean from line-delimited numbers.',
                        tags: ['python', 'math', 'cli'],
                        folderId: null,
                      });
                      await onCreateSnippet({
                        title: 'C Stdin Square Calculator',
                        languageId: 'c',
                        code: LANGUAGE_MAP.c.starterCode,
                        stdin: LANGUAGE_MAP.c.sampleInput,
                        description: 'Reads name and integer from stdin using scanf and prints squared result.',
                        tags: ['c', 'systems', 'stdio'],
                        folderId: null,
                      });
                      setStatusMessage('Added 3 starter code snippets.');
                    }}
                    className="px-3.5 py-1.5 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] hover:bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)] text-xs font-medium"
                  >
                    Load Starter Snippets
                  </button>
                </div>
              )}
            </div>
          ) : (
            filteredSnippets.map((snippet) => {
              const lang = LANGUAGE_MAP[snippet.languageId];
              const folderName = folders.find((f) => f.id === snippet.folderId)?.name;
              const isActive = snippet.id === activeSnippetId;
              return (
                <div
                  key={snippet.id}
                  className={`p-4 hover:bg-[var(--cf-bg-elevated)]/40 transition-colors ${
                    isActive ? 'bg-sky-500/5' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenSnippet(snippet)}
                      className="text-left min-w-0 flex-1"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--cf-text-primary)] truncate">
                          {snippet.title}
                        </span>
                        {isActive && (
                          <span className="text-xs text-sky-400 font-medium shrink-0">
                            · Open
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--cf-text-muted)] mt-1">
                        <span className="font-mono text-sky-400">
                          {lang?.name ?? snippet.languageId}
                        </span>
                        {folderName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{folderName}</span>
                          </>
                        )}
                        {snippet.tags.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{snippet.tags.join(', ')}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(snippet.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      {snippet.description && (
                        <p className="text-xs text-[var(--cf-text-muted)] mt-1.5 line-clamp-2">
                          {snippet.description}
                        </p>
                      )}
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditForm(snippet)}
                        title="Edit snippet"
                        className="p-1.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(snippet.code)}
                        title="Copy code"
                        className="p-1.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDuplicateSnippet(snippet.id)}
                        title="Duplicate snippet"
                        className="p-1.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportSnippetFile(snippet)}
                        title="Export source file"
                        className="p-1.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(snippet.id)}
                        title="Delete snippet"
                        className="p-1.5 rounded text-[var(--cf-text-muted)] hover:text-rose-400 hover:bg-[var(--cf-bg-elevated)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {confirmDeleteId === snippet.id && (
                    <div className="mt-2.5 flex items-center justify-between gap-2 p-2.5 rounded border border-rose-500/30 bg-rose-500/10 text-xs">
                      <span className="text-rose-200">Delete "{snippet.title}" permanently?</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded border border-[var(--cf-border)] text-[var(--cf-text-primary)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteSnippet(snippet.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2 py-1 rounded bg-rose-600 text-white font-medium"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
            </>
          )}
        </div>
      </div>
    </div>
  );
});
