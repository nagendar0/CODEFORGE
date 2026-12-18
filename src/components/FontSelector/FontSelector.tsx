import { memo, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Type } from 'lucide-react';
import { EDITOR_FONT_OPTIONS, findFontOption } from '../../utils/editorFonts';

interface FontSelectorProps {
  fontFamily: string;
  onSelectFont: (fontId: string) => void;
}

export const FontSelector = memo(function FontSelector({ fontFamily, onSelectFont }: FontSelectorProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedFont = findFontOption(fontFamily);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Select editor font family"
        title="Editor Font Family"
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
          open
            ? 'border-sky-500 bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)]'
            : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)]/60 text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
        }`}
      >
        <Type className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <span className="hidden sm:inline">{selectedFont.label}</span>
        {open ? (
          <ChevronUp className="w-3.5 h-3.5 text-[var(--cf-text-muted)] shrink-0" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5 text-[var(--cf-text-muted)] shrink-0" />
        )}
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Editor font family options"
          className="absolute right-0 top-full mt-1.5 w-52 p-1 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shadow-2xl z-50 max-h-72 overflow-y-auto"
        >
          {EDITOR_FONT_OPTIONS.map((font) => {
            const isSelected = font.id === selectedFont.id;
            return (
              <button
                key={font.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onSelectFont(font.id);
                  setOpen(false);
                }}
                className={`w-full flex items-center gap-2 px-2.5 py-2 rounded text-left text-xs transition-colors ${
                  isSelected
                    ? 'bg-sky-600 text-white font-medium'
                    : 'text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
                }`}
              >
                <span className="w-4 flex items-center justify-center shrink-0">
                  {isSelected && <Check className="w-3.5 h-3.5" />}
                </span>
                <span>{font.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});
