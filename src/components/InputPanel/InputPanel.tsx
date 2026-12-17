import { ChevronDown, ChevronUp, Eraser, FileInput } from 'lucide-react';

interface InputPanelProps {
  stdin: string;
  sampleInput: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onChange: (value: string) => void;
  onClear: () => void;
}

export function InputPanel({
  stdin,
  sampleInput,
  collapsed,
  onToggleCollapse,
  onChange,
  onClear,
}: InputPanelProps) {
  return (
    <div className="flex flex-col h-full rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shrink-0">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-semibold tracking-wide text-[var(--cf-text-primary)]">
            Input
          </h2>
          <span className="text-xs text-[var(--cf-text-muted)] font-mono tabular-nums">
            · {stdin.length} chars
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {sampleInput && !collapsed && (
            <button
              type="button"
              onClick={() => onChange(sampleInput)}
              className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors whitespace-nowrap shrink-0"
            >
              <FileInput className="w-3 h-3" />
              <span>Sample</span>
            </button>
          )}
          {!collapsed && (
            <button
              type="button"
              onClick={onClear}
              disabled={!stdin}
              className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[var(--cf-border)] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
            >
              <Eraser className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            title={collapsed ? 'Expand Input' : 'Collapse Input'}
            aria-label={collapsed ? 'Expand Input' : 'Collapse Input'}
            className="p-1 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]"
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <textarea
          value={stdin}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          placeholder="Enter custom program stdin here (preserved across runs)..."
          aria-label="Standard input"
          className="flex-1 w-full p-3 bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] font-mono text-xs leading-relaxed resize-none focus:outline-none placeholder:text-[var(--cf-text-muted)]/60"
        />
      )}
    </div>
  );
}
