export interface EditorFontOption {
  id: string;
  label: string;
  cssFamily: string;
  supportsLigatures: boolean;
}

export const EDITOR_FONT_OPTIONS: EditorFontOption[] = [
  {
    id: 'default',
    label: 'Default',
    cssFamily:
      "'JetBrains Mono', 'Cascadia Code', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    supportsLigatures: false,
  },
  {
    id: 'fira-code',
    label: 'Fira Code',
    cssFamily: "'Fira Code', 'JetBrains Mono', monospace",
    supportsLigatures: true,
  },
  {
    id: 'jetbrains-mono',
    label: 'JetBrains Mono',
    cssFamily: "'JetBrains Mono', 'Fira Code', monospace",
    supportsLigatures: true,
  },
  {
    id: 'cascadia-code',
    label: 'Cascadia Code',
    cssFamily: "'Cascadia Code', Consolas, monospace",
    supportsLigatures: true,
  },
  {
    id: 'source-code-pro',
    label: 'Source Code Pro',
    cssFamily: "'Source Code Pro', monospace",
    supportsLigatures: false,
  },
  {
    id: 'roboto-mono',
    label: 'Roboto Mono',
    cssFamily: "'Roboto Mono', monospace",
    supportsLigatures: false,
  },
  {
    id: 'consolas',
    label: 'Consolas',
    cssFamily: 'Consolas, monospace',
    supportsLigatures: false,
  },
  {
    id: 'monaco',
    label: 'Monaco',
    cssFamily: 'Monaco, monospace',
    supportsLigatures: false,
  },
  {
    id: 'ubuntu-mono',
    label: 'Ubuntu Mono',
    cssFamily: "'Ubuntu Mono', monospace",
    supportsLigatures: false,
  },
];

export function findFontOption(value: string): EditorFontOption {
  const byId = EDITOR_FONT_OPTIONS.find((opt) => opt.id === value);
  if (byId) return byId;

  const byCss = EDITOR_FONT_OPTIONS.find((opt) => opt.cssFamily === value);
  if (byCss) return byCss;

  const normalized = value.toLowerCase();
  if (normalized.includes('fira code') && normalized.startsWith("'fira")) {
    return EDITOR_FONT_OPTIONS[1];
  }
  if (normalized.includes('cascadia code') && normalized.startsWith("'cascadia")) {
    return EDITOR_FONT_OPTIONS[3];
  }
  if (normalized.includes('source code pro')) {
    return EDITOR_FONT_OPTIONS[4];
  }
  if (normalized.includes('roboto mono')) {
    return EDITOR_FONT_OPTIONS[5];
  }
  if (normalized.includes('consolas') && normalized.startsWith('consolas')) {
    return EDITOR_FONT_OPTIONS[6];
  }
  if (normalized.includes('monaco') && normalized.startsWith('monaco')) {
    return EDITOR_FONT_OPTIONS[7];
  }
  if (normalized.includes('ubuntu mono')) {
    return EDITOR_FONT_OPTIONS[8];
  }
  return EDITOR_FONT_OPTIONS[0];
}

export function resolveEditorFontStack(
  fontFamilySetting: string,
  fontLigatures: boolean,
): string {
  const option = findFontOption(fontFamilySetting);
  if (fontLigatures && !option.supportsLigatures) {
    return "'Fira Code', 'JetBrains Mono', 'Cascadia Code', monospace";
  }
  return option.cssFamily;
}
