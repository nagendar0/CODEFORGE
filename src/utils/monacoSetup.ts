import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';

let initialized = false;

export function ensureMonacoOfflineConfigured(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const globalScope = window as unknown as {
    MonacoEnvironment?: {
      getWorker: (_moduleId: string, label: string) => Worker | undefined;
    };
  };

  globalScope.MonacoEnvironment = {
    getWorker(_moduleId: string, label: string) {
      try {
        if (label === 'json') return new jsonWorker();
        if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
        if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
        if (label === 'typescript' || label === 'javascript') return new tsWorker();
        return new editorWorker();
      } catch (err) {
        console.warn('Monaco worker creation failed, falling back to main thread:', err);
        return undefined;
      }
    },
  };

  loader.config({ monaco });

  monaco.editor.defineTheme('codeforge-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '64748b', fontStyle: 'italic' },
      { token: 'keyword', foreground: '38bdf8' },
      { token: 'string', foreground: 'a3e635' },
      { token: 'number', foreground: 'fbbf24' },
      { token: 'type', foreground: 'c084fc' },
    ],
    colors: {
      'editor.background': '#0b101b',
      'editor.foreground': '#e2e8f0',
      'editor.lineHighlightBackground': '#131d31',
      'editorLineNumber.foreground': '#475569',
      'editorLineNumber.activeForeground': '#94a3b8',
      'editor.selectionBackground': '#1d4ed844',
      'editorCursor.foreground': '#38bdf8',
      'editorIndentGuide.background1': '#1e293b',
      'editorBracketMatch.background': '#1e293b',
      'editorBracketMatch.border': '#38bdf8',
    },
  });

  monaco.editor.defineTheme('codeforge-midnight', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '7f8799', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'a78bfa' },
      { token: 'string', foreground: '86efac' },
      { token: 'number', foreground: 'fdba74' },
      { token: 'type', foreground: '67e8f9' },
    ],
    colors: {
      'editor.background': '#14151a',
      'editor.foreground': '#eceef4',
      'editor.lineHighlightBackground': '#1e212b',
      'editorLineNumber.foreground': '#565c6f',
      'editorLineNumber.activeForeground': '#cbd5e1',
      'editor.selectionBackground': '#6366f144',
      'editorCursor.foreground': '#a78bfa',
      'editorIndentGuide.background1': '#262934',
    },
  });

  monaco.editor.defineTheme('codeforge-high-contrast', {
    base: 'hc-black',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#000000',
      'editor.foreground': '#ffffff',
      'editor.lineHighlightBackground': '#141821',
      'editorCursor.foreground': '#38bdf8',
    },
  });

  monaco.editor.defineTheme('codeforge-light', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#f8fafc',
      'editor.foreground': '#0f172a',
      'editor.lineHighlightBackground': '#e2e8f066',
      'editorLineNumber.foreground': '#94a3b8',
      'editorLineNumber.activeForeground': '#334155',
      'editorCursor.foreground': '#0284c7',
    },
  });
}
