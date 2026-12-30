import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import type * as monacoType from 'monaco-editor';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Copy,
  FastForward,
  Gauge,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  SkipBack,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react';
import { LANGUAGE_MAP } from '../../data/languages';
import type {
  AppSettings,
  DebugTraceResult,
  EditorTab,
  LanguageDefinition,
} from '../../types/ide';
import {
  computeBeamViewportOpacity,
  computeDebugGlideDuration,
  computeDebugTargetScrollTop,
  computeTrailStretch,
  easeOutCubic,
  getDebugEventPalette,
  type DebugEventKind,
} from '../../utils/debugTraceMotion';
import { resolveEditorFontStack } from '../../utils/editorFonts';
import { analyzeCodeDiagnostics, type LiveDiagnostic } from '../../utils/liveDiagnostics';
import { ensureMonacoOfflineConfigured } from '../../utils/monacoSetup';
import { attachMonacoVim, type VimStatusState } from '../../utils/monacoVim';
import { ErrorBoundary } from '../ErrorBoundary';

ensureMonacoOfflineConfigured();

interface CodeEditorPaneProps {
  language: LanguageDefinition;
  code: string;
  tabs: EditorTab[];
  activeTabId: string;
  snippetTitlesById: Record<string, string>;
  isFullscreen: boolean;
  settings: AppSettings;
  languageSelector: ReactNode;
  bottomToolbar: ReactNode;
  debugTrace?: DebugTraceResult | null;
  debugStepIndex?: number;
  isDebugPlaying?: boolean;
  debugSpeedMs?: number;
  breakpoints?: number[];
  onToggleBreakpoint?: (line: number) => void;
  onJumpNextBreakpoint?: () => void;
  onClearBreakpoints?: () => void;
  onSelectTab: (tabId: string) => void;
  onAddTab: () => void;
  onCloseTab: (tabId: string) => void;
  onRenameTab?: (tabId: string, title: string) => void;
  onDuplicateTab?: (tabId: string) => void;
  onReorderTabs?: (fromTabId: string, toTabId: string) => void;
  onChange: (value: string) => void;
  onSave: () => void;
  onReset: () => void;
  onToggleFullscreen: () => void;
  onCursorChange: (line: number, column: number) => void;
  onRunShortcut: () => void;
  onStepFirst?: () => void;
  onStepBackward?: () => void;
  onStepForward?: () => void;
  onStepLast?: () => void;
  onToggleDebugPlay?: () => void;
  onChangeDebugSpeed?: (ms: number) => void;
  onSelectDebugStep?: (stepIndex: number) => void;
  onExitDebug?: () => void;
  onToggleVimMode?: () => void;
  jumpTarget?: { line: number; column?: number; nonce: number } | null;
}

const DEBUG_SPEED_PRESETS = [
  { label: '0.5x', ms: 900 },
  { label: '1x', ms: 450 },
  { label: '2x', ms: 200 },
  { label: '4x', ms: 85 },
];

export const CodeEditorPane = memo(function CodeEditorPane({
  language,
  code,
  tabs,
  activeTabId,
  snippetTitlesById,
  isFullscreen,
  settings,
  languageSelector,
  bottomToolbar,
  debugTrace,
  debugStepIndex = 0,
  isDebugPlaying = false,
  debugSpeedMs = 450,
  breakpoints = [],
  onToggleBreakpoint,
  onJumpNextBreakpoint,
  onClearBreakpoints,
  onSelectTab,
  onAddTab,
  onCloseTab,
  onRenameTab,
  onDuplicateTab,
  onReorderTabs,
  onChange,
  onSave,
  onReset,
  onToggleFullscreen,
  onCursorChange,
  onRunShortcut,
  onStepFirst,
  onStepBackward,
  onStepForward,
  onStepLast,
  onToggleDebugPlay,
  onChangeDebugSpeed,
  onSelectDebugStep,
  onExitDebug,
  onToggleVimMode,
  jumpTarget = null,
}: CodeEditorPaneProps) {
  const editorRef = useRef<monacoType.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monacoType | null>(null);
  const debugDecorationsRef = useRef<monacoType.editor.IEditorDecorationsCollection | null>(null);
  const breakpointDecorationsRef = useRef<monacoType.editor.IEditorDecorationsCollection | null>(null);
  const activeTabElementRef = useRef<HTMLDivElement | null>(null);
  const prevDebugLineRef = useRef<number | null>(null);
  const prevDebugEventRef = useRef<DebugEventKind>('line');
  const prevDebugTabRef = useRef<string>(activeTabId);
  const traceOverlayRef = useRef<HTMLDivElement | null>(null);
  const glideBeamRef = useRef<HTMLDivElement | null>(null);
  const activeSafeLineRef = useRef<number | null>(null);
  const editorDisposablesRef = useRef<monacoType.IDisposable[]>([]);
  const beamMotionRef = useRef<{
    currentDocY: number;
    startDocY: number;
    targetDocY: number;
    startTime: number;
    durationMs: number;
    lineHeight: number;
    animating: boolean;
    visible: boolean;
    rafId: number | null;
    totalDeltaY: number;
    progress: number;
  }>({
    currentDocY: 0,
    startDocY: 0,
    targetDocY: 0,
    startTime: 0,
    durationMs: 260,
    lineHeight: 20,
    animating: false,
    visible: false,
    rafId: null,
    totalDeltaY: 0,
    progress: 1,
  });
  const [diagnostics, setDiagnostics] = useState<LiveDiagnostic[]>([]);
  const [editorMountedTick, setEditorMountedTick] = useState(0);
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTabTitle, setEditingTabTitle] = useState('');
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [vimStatus, setVimStatus] = useState<VimStatusState>({
    mode: 'NORMAL',
    commandBuffer: '',
    countBuffer: '',
    statusNote: '',
  });

  const onToggleBreakpointRef = useRef(onToggleBreakpoint);
  onToggleBreakpointRef.current = onToggleBreakpoint;
  const onCursorChangeRef = useRef(onCursorChange);
  onCursorChangeRef.current = onCursorChange;
  const onRunShortcutRef = useRef(onRunShortcut);
  onRunShortcutRef.current = onRunShortcut;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const debugSpeedMsRef = useRef(debugSpeedMs);
  debugSpeedMsRef.current = debugSpeedMs;
  const isDebugPlayingRef = useRef(isDebugPlaying);
  isDebugPlayingRef.current = isDebugPlaying;

  const hasSteps = Boolean(debugTrace && debugTrace.steps.length > 0);
  const currentStep = hasSteps
    ? debugTrace!.steps[Math.min(Math.max(debugStepIndex, 0), debugTrace!.steps.length - 1)]
    : null;
  const activeDebugLine = currentStep?.line ?? null;
  const currentStepEvent: DebugEventKind = currentStep?.event ?? 'line';
  const currentEventPalette = getDebugEventPalette(currentStepEvent);
  const stepParity = debugStepIndex % 2 === 0 ? 'a' : 'b';

  useEffect(() => {
    activeTabElementRef.current?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: 'smooth',
    });
  }, [activeTabId, tabs.length]);

  const resolvedFontFamily = resolveEditorFontStack(
    settings.fontFamily,
    Boolean(settings.fontLigatures),
  );

  useEffect(() => {
    const editor = editorRef.current;
    const monacoInstance = monacoRef.current;
    if (!editor) return;
    editor.updateOptions({
      fontSize: settings.fontSize,
      fontFamily: resolvedFontFamily,
      fontLigatures: Boolean(settings.fontLigatures),
      tabSize: settings.tabSize,
      wordWrap: settings.wordWrap ? 'on' : 'off',
    });
    if (monacoInstance?.editor?.remeasureFonts) {
      monacoInstance.editor.remeasureFonts();
    }
  }, [
    settings.fontSize,
    resolvedFontFamily,
    settings.fontLigatures,
    settings.tabSize,
    settings.wordWrap,
  ]);

  const monacoTheme =
    settings.theme === 'light'
      ? 'codeforge-light'
      : settings.theme === 'midnight'
        ? 'codeforge-midnight'
        : settings.theme === 'high-contrast'
          ? 'codeforge-high-contrast'
          : 'codeforge-dark';

  useEffect(() => {
    const monacoInstance = monacoRef.current;
    if (monacoInstance?.editor?.setTheme) {
      monacoInstance.editor.setTheme(monacoTheme);
    }
  }, [monacoTheme]);

  // Attach or detach Vim modal keybindings
  useEffect(() => {
    const editor = editorRef.current;
    const monacoInstance = monacoRef.current;
    if (!editor || !monacoInstance || !settings.vimMode) {
      return;
    }
    return attachMonacoVim(editor, monacoInstance, {
      onStatusChange: (status) => setVimStatus(status),
      onSave: () => onSaveRef.current(),
      onRun: () => onRunShortcutRef.current(),
    });
  }, [settings.vimMode, editorMountedTick]);

  // Live inline syntax diagnostics (debounced, parse-only, never executes user code)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = analyzeCodeDiagnostics(language.id, code);
      setDiagnostics(next);
      const editor = editorRef.current;
      const monacoInstance = monacoRef.current;
      const model = editor?.getModel();
      if (model && monacoInstance) {
        monacoInstance.editor.setModelMarkers(
          model,
          'codeforge-diagnostics',
          next.map((d) => ({
            startLineNumber: d.startLineNumber,
            startColumn: d.startColumn,
            endLineNumber: d.endLineNumber,
            endColumn: d.endColumn,
            message: d.message,
            severity:
              d.severity === 'warning'
                ? monacoInstance.MarkerSeverity.Warning
                : monacoInstance.MarkerSeverity.Error,
          })),
        );
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [code, language.id, activeTabId, editorMountedTick]);

  useEffect(() => {
    const editor = editorRef.current;
    const monacoInstance = monacoRef.current;
    if (!editor || !monacoInstance) return;

    if (!breakpointDecorationsRef.current) {
      breakpointDecorationsRef.current = editor.createDecorationsCollection([]);
    }

    if (breakpoints.length === 0) {
      breakpointDecorationsRef.current.clear();
      return;
    }

    const model = editor.getModel();
    const maxLine = model ? model.getLineCount() : Number.MAX_SAFE_INTEGER;
    const validLines = breakpoints.filter((ln) => ln >= 1 && ln <= maxLine);

    breakpointDecorationsRef.current.set(
      validLines.map((ln) => ({
        range: new monacoInstance.Range(ln, 1, ln, 1),
        options: {
          isWholeLine: true,
          className: 'cf-breakpoint-line',
          glyphMarginClassName: 'cf-breakpoint-glyph',
          glyphMarginHoverMessage: { value: `Breakpoint at line ${ln} (click to remove)` },
        },
      })),
    );
  }, [breakpoints, activeTabId, code]);

  const paintBeamRef = useRef<() => void>(() => {});
  paintBeamRef.current = () => {
    const editor = editorRef.current;
    const overlay = traceOverlayRef.current;
    const beam = glideBeamRef.current;
    const motion = beamMotionRef.current;
    if (!overlay || !beam) return;
    if (!editor || !motion.visible || !activeSafeLineRef.current) {
      overlay.style.opacity = '0';
      return;
    }

    const scrollTop = editor.getScrollTop();
    const layoutInfo = editor.getLayoutInfo();
    const screenY = motion.currentDocY - scrollTop;
    const viewportOpacity = computeBeamViewportOpacity(
      screenY,
      motion.lineHeight,
      layoutInfo.height,
    );
    const { offsetY, extraHeight } = motion.animating
      ? computeTrailStretch(motion.totalDeltaY, motion.progress)
      : { offsetY: 0, extraHeight: 0 };

    overlay.style.height = `${motion.lineHeight}px`;
    overlay.style.transform = `translate3d(0, ${screenY.toFixed(2)}px, 0)`;
    overlay.style.opacity = viewportOpacity.toFixed(3);

    beam.style.height = `${(motion.lineHeight + extraHeight).toFixed(2)}px`;
    beam.style.transform = `translate3d(0, ${offsetY.toFixed(2)}px, 0)`;
  };

  useEffect(() => {
    return () => {
      const motion = beamMotionRef.current;
      if (motion.rafId !== null) {
        window.cancelAnimationFrame(motion.rafId);
        motion.rafId = null;
      }
      for (const disposable of editorDisposablesRef.current) {
        disposable.dispose();
      }
      editorDisposablesRef.current = [];
    };
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    const monacoInstance = monacoRef.current;
    const overlay = traceOverlayRef.current;
    const motion = beamMotionRef.current;
    if (!editor || !monacoInstance) return;

    if (!debugDecorationsRef.current) {
      debugDecorationsRef.current = editor.createDecorationsCollection([]);
    }

    const stopMotionLoop = () => {
      if (motion.rafId !== null) {
        window.cancelAnimationFrame(motion.rafId);
        motion.rafId = null;
      }
      motion.animating = false;
      motion.progress = 1;
      motion.totalDeltaY = 0;
    };

    const switchedTab = prevDebugTabRef.current !== activeTabId;
    if (switchedTab) {
      prevDebugTabRef.current = activeTabId;
      prevDebugLineRef.current = null;
      prevDebugEventRef.current = 'line';
      stopMotionLoop();
    }

    if (activeDebugLine && activeDebugLine >= 1) {
      const model = editor.getModel();
      const maxLine = model ? model.getLineCount() : activeDebugLine;
      const safeLine = Math.min(Math.max(1, activeDebugLine), maxLine);
      const prevLine = prevDebugLineRef.current;
      const prevEvent = prevDebugEventRef.current;
      const palette = getDebugEventPalette(currentStepEvent);

      if (overlay) {
        overlay.style.setProperty('--cf-dbg-rgb', palette.rgb);
        overlay.style.setProperty('--cf-dbg-solid', palette.solid);
      }

      const nextDecorations: monacoType.editor.IModelDeltaDecoration[] = [
        {
          range: new monacoInstance.Range(safeLine, 1, safeLine, 1),
          options: {
            isWholeLine: true,
            className: `cf-debug-event-${currentStepEvent} cf-debug-active-line-${stepParity}`,
            linesDecorationsClassName: `cf-debug-event-${currentStepEvent} cf-debug-active-gutter`,
            glyphMarginClassName: `cf-debug-event-${currentStepEvent} cf-debug-active-glyph-${stepParity}`,
          },
        },
      ];

      if (prevLine !== null && prevLine >= 1 && prevLine <= maxLine && prevLine !== safeLine) {
        nextDecorations.push({
          range: new monacoInstance.Range(prevLine, 1, prevLine, 1),
          options: {
            isWholeLine: true,
            className: `cf-debug-prev-event-${prevEvent} cf-debug-prev-line-${stepParity}`,
          },
        });
      }

      prevDebugLineRef.current = safeLine;
      prevDebugEventRef.current = currentStepEvent;
      activeSafeLineRef.current = safeLine;
      debugDecorationsRef.current.set(nextDecorations);

      const lineTop = editor.getTopForLineNumber(safeLine);
      const lineHeight = editor.getOption(monacoInstance.editor.EditorOption.lineHeight);
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

      motion.lineHeight = lineHeight;
      motion.visible = true;

      const shouldSnapInitial = prevLine === null || switchedTab || reducedMotion;
      if (shouldSnapInitial || Math.abs(lineTop - motion.currentDocY) < 0.5) {
        stopMotionLoop();
        motion.startDocY = lineTop;
        motion.currentDocY = lineTop;
        motion.targetDocY = lineTop;
        paintBeamRef.current();
      } else {
        if (motion.rafId !== null) {
          window.cancelAnimationFrame(motion.rafId);
          motion.rafId = null;
        }
        motion.startDocY = motion.currentDocY;
        motion.targetDocY = lineTop;
        motion.totalDeltaY = lineTop - motion.startDocY;
        motion.startTime = performance.now();
        motion.durationMs = computeDebugGlideDuration(
          debugSpeedMsRef.current,
          isDebugPlayingRef.current,
          reducedMotion,
        );
        motion.animating = true;
        motion.progress = 0;

        const tick = (now: number) => {
          const elapsed = now - motion.startTime;
          const t = motion.durationMs > 0 ? Math.min(1, elapsed / motion.durationMs) : 1;
          const eased = easeOutCubic(t);
          motion.progress = t;
          motion.currentDocY = motion.startDocY + motion.totalDeltaY * eased;
          paintBeamRef.current();

          if (t < 1 && motion.animating) {
            motion.rafId = window.requestAnimationFrame(tick);
          } else {
            motion.animating = false;
            motion.progress = 1;
            motion.totalDeltaY = 0;
            motion.currentDocY = motion.targetDocY;
            motion.rafId = null;
            paintBeamRef.current();
          }
        };

        paintBeamRef.current();
        motion.rafId = window.requestAnimationFrame(tick);
      }

      // Synchronized comfort-margin smooth scrolling keeps the active line away from viewport edges
      const targetScrollTop = computeDebugTargetScrollTop({
        lineTop,
        lineHeight,
        scrollTop: editor.getScrollTop(),
        viewportHeight: editor.getLayoutInfo().height,
        scrollHeight: editor.getScrollHeight(),
      });
      if (targetScrollTop !== null) {
        editor.setScrollPosition(
          { scrollTop: targetScrollTop },
          reducedMotion
            ? monacoInstance.editor.ScrollType.Immediate
            : monacoInstance.editor.ScrollType.Smooth,
        );
      }
    } else {
      stopMotionLoop();
      prevDebugLineRef.current = null;
      prevDebugEventRef.current = 'line';
      activeSafeLineRef.current = null;
      motion.visible = false;
      debugDecorationsRef.current.clear();
      paintBeamRef.current();
    }
  }, [activeDebugLine, hasSteps, debugStepIndex, activeTabId, currentStepEvent, stepParity, editorMountedTick]);

  const handleMount: OnMount = (editor, monacoInstance) => {
    editorRef.current = editor;
    monacoRef.current = monacoInstance;
    debugDecorationsRef.current = editor.createDecorationsCollection([]);
    breakpointDecorationsRef.current = editor.createDecorationsCollection([]);
    monacoInstance.editor.setTheme(monacoTheme);

    for (const disposable of editorDisposablesRef.current) {
      disposable.dispose();
    }

    const resyncLineGeometry = () => {
      const lineNum = activeSafeLineRef.current;
      const motion = beamMotionRef.current;
      if (!lineNum || !motion.visible) return;
      const lineHeight = editor.getOption(monacoInstance.editor.EditorOption.lineHeight);
      const lineTop = editor.getTopForLineNumber(lineNum);
      motion.lineHeight = lineHeight;
      motion.targetDocY = lineTop;
      if (!motion.animating) {
        motion.currentDocY = lineTop;
      }
      paintBeamRef.current();
    };

    editorDisposablesRef.current = [
      editor.onDidChangeCursorPosition((e) => {
        onCursorChangeRef.current(e.position.lineNumber, e.position.column);
      }),
      editor.onDidScrollChange(() => {
        paintBeamRef.current();
      }),
      editor.onDidLayoutChange(resyncLineGeometry),
      editor.onDidContentSizeChange(resyncLineGeometry),
      editor.onMouseDown((e) => {
        const targetType = e.target.type;
        const lineNum = e.target.position?.lineNumber;
        if (!lineNum) return;
        if (
          targetType === monacoInstance.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
          targetType === monacoInstance.editor.MouseTargetType.GUTTER_LINE_NUMBERS
        ) {
          onToggleBreakpointRef.current?.(lineNum);
        }
      }),
    ];

    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.Enter, () => {
      onRunShortcutRef.current();
    });

    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
      onSaveRef.current();
    });

    setEditorMountedTick((t) => t + 1);
  };

  const handleJumpToNextDiagnostic = () => {
    const editor = editorRef.current;
    if (!editor || diagnostics.length === 0) return;
    const pos = editor.getPosition();
    const curLine = pos?.lineNumber ?? 1;
    const curCol = pos?.column ?? 1;
    const nextDiag =
      diagnostics.find(
        (d) =>
          d.startLineNumber > curLine ||
          (d.startLineNumber === curLine && d.startColumn > curCol),
      ) ?? diagnostics[0];
    editor.setPosition({
      lineNumber: nextDiag.startLineNumber,
      column: nextDiag.startColumn,
    });
    editor.revealLineInCenter(nextDiag.startLineNumber);
    editor.focus();
  };

  const jumpNonce = jumpTarget?.nonce ?? 0;
  const jumpLine = jumpTarget?.line ?? 0;
  const jumpCol = jumpTarget?.column ?? 1;
  useEffect(() => {
    if (!jumpNonce || jumpLine < 1) return;
    const editor = editorRef.current;
    if (!editor) return;
    const model = editor.getModel();
    const clampedLine = model
      ? Math.min(Math.max(1, jumpLine), model.getLineCount())
      : jumpLine;
    const clampedCol = model
      ? Math.min(Math.max(1, jumpCol), model.getLineMaxColumn(clampedLine))
      : Math.max(1, jumpCol);
    editor.setPosition({ lineNumber: clampedLine, column: clampedCol });
    editor.revealLineInCenter(clampedLine);
    editor.focus();
  }, [jumpNonce, jumpLine, jumpCol]);

  const handleFormat = () => {
    const editor = editorRef.current;
    if (!editor) return;
    const action = editor.getAction('editor.action.formatDocument');
    if (action) {
      void action.run();
    }
  };

  const hasNextBreakpointAhead = Boolean(
    hasSteps &&
      debugTrace &&
      breakpoints.length > 0 &&
      debugTrace.steps.some((s, idx) => idx > debugStepIndex && breakpoints.includes(s.line)),
  );

  return (
    <div className="flex flex-col h-full w-full rounded-lg border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] overflow-hidden">
      {/* Editor card top header with language selector, scrollable workspace tabs, and actions */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="shrink-0">{languageSelector}</div>

          <div className="flex items-center gap-1 min-w-0 flex-1">
            <div
              role="tablist"
              aria-label="Open code tabs"
              onWheel={(e) => {
                if (e.deltaY !== 0) {
                  e.currentTarget.scrollLeft += e.deltaY;
                }
              }}
              className="flex items-center gap-1 min-w-0 overflow-x-auto cf-tab-scroll py-0.5"
            >
              {tabs.map((tab) => {
                const isActive = tab.id === activeTabId;
                const tabLang = LANGUAGE_MAP[tab.languageId];
                const tabDirty = tab.code !== tab.savedCodeSnapshot;
                const snippetTitle = tab.activeSnippetId
                  ? snippetTitlesById[tab.activeSnippetId]
                  : undefined;
                const isScratchpad = Boolean(!tab.activeSnippetId && tab.isScratchpad);
                const customTitle = tab.title?.trim();
                const label = customTitle
                  ? customTitle
                  : snippetTitle
                    ? snippetTitle
                    : isScratchpad
                      ? `Scratch ${tab.index}`
                      : `${tab.index} · ${tabLang?.shortName ?? tab.languageId}`;
                const isEditing = editingTabId === tab.id;

                const commitRename = () => {
                  if (onRenameTab) {
                    onRenameTab(tab.id, editingTabTitle.trim());
                  }
                  setEditingTabId(null);
                };

                return (
                  <div
                    key={tab.id}
                    ref={isActive ? activeTabElementRef : undefined}
                    role="tab"
                    aria-selected={isActive}
                    draggable={Boolean(onReorderTabs && !isEditing)}
                    onDragStart={(e) => {
                      if (!onReorderTabs || isEditing) return;
                      setDragTabId(tab.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', tab.id);
                    }}
                    onDragOver={(e) => {
                      if (!onReorderTabs || !dragTabId || dragTabId === tab.id) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      setDragOverTabId(tab.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverTabId === tab.id) setDragOverTabId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const fromId = dragTabId || e.dataTransfer.getData('text/plain');
                      setDragTabId(null);
                      setDragOverTabId(null);
                      if (onReorderTabs && fromId && fromId !== tab.id) {
                        onReorderTabs(fromId, tab.id);
                      }
                    }}
                    onDragEnd={() => {
                      setDragTabId(null);
                      setDragOverTabId(null);
                    }}
                    onMouseDown={(e) => {
                      if (e.button === 1 && tabs.length > 1) {
                        e.preventDefault();
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1 && tabs.length > 1) {
                        e.preventDefault();
                        e.stopPropagation();
                        onCloseTab(tab.id);
                      }
                    }}
                    className={`group flex items-center gap-1 px-2 py-1 rounded-md border text-xs transition-colors shrink-0 max-w-[175px] ${
                      dragOverTabId === tab.id
                        ? 'border-sky-400 bg-sky-500/15 ring-1 ring-sky-400/60'
                        : isActive
                          ? 'border-sky-500/60 bg-[var(--cf-bg-elevated)] text-[var(--cf-text-primary)] font-medium'
                          : isScratchpad
                            ? 'border-dashed border-[var(--cf-border)] bg-[var(--cf-bg-app)]/50 text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]/60'
                            : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)]/60 text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]/60'
                    } ${dragTabId === tab.id ? 'opacity-50' : ''}`}
                  >
                    {isEditing ? (
                      <input
                        type="text"
                        autoFocus
                        value={editingTabTitle}
                        onChange={(e) => setEditingTabTitle(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitRename();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setEditingTabId(null);
                          }
                        }}
                        aria-label="Rename tab"
                        className="w-24 px-1 py-0 text-xs font-mono rounded border border-sky-500/60 bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] focus:outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectTab(tab.id)}
                        onDoubleClick={() => {
                          if (!onRenameTab) return;
                          setEditingTabId(tab.id);
                          setEditingTabTitle(customTitle ?? label);
                        }}
                        title={
                          snippetTitle
                            ? `${snippetTitle} (${tabLang?.name ?? tab.languageId}) · Double-click to rename`
                            : `${tabLang?.name ?? tab.languageId} · ${isScratchpad ? 'Unsaved scratchpad' : `Tab ${tab.index}`} · Double-click to rename`
                        }
                        className="flex items-center gap-1.5 min-w-0 truncate text-left"
                      >
                        <span className={`truncate font-mono ${isScratchpad && !customTitle ? 'italic' : ''}`}>
                          {label}
                        </span>
                        {tabDirty && (
                          <span
                            aria-label="Unsaved changes"
                            title="Unsaved changes"
                            className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                          />
                        )}
                      </button>
                    )}
                    {onDuplicateTab && !isEditing && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDuplicateTab(tab.id);
                        }}
                        aria-label={`Duplicate ${label}`}
                        title="Duplicate tab"
                        className={`p-0.5 rounded text-[var(--cf-text-muted)] hover:text-sky-400 hover:bg-[var(--cf-bg-panel)] transition-opacity shrink-0 ${
                          isActive ? 'opacity-75 hover:opacity-100' : 'opacity-0 group-hover:opacity-75 hover:!opacity-100'
                        }`}
                      >
                        <Copy className="w-2.5 h-2.5" />
                      </button>
                    )}
                    {tabs.length > 1 && !isEditing && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCloseTab(tab.id);
                        }}
                        aria-label={`Close ${label}`}
                        title="Close tab"
                        className="p-0.5 rounded text-[var(--cf-text-muted)] hover:text-rose-400 hover:bg-[var(--cf-bg-panel)] transition-colors shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onAddTab}
              title="Add new tab"
              aria-label="Add new code tab"
              className="p-1.5 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-app)]/60 text-[var(--cf-text-muted)] hover:text-sky-400 hover:border-sky-500/50 hover:bg-[var(--cf-bg-elevated)] transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {diagnostics.length > 0 && (
            <button
              type="button"
              onClick={handleJumpToNextDiagnostic}
              title={`Line ${diagnostics[0].startLineNumber}: ${diagnostics[0].message} (Click to jump)`}
              className="flex items-center gap-1 px-2 py-1 text-xs font-mono rounded border border-rose-500/40 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 transition-colors whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>
                {diagnostics.length} {diagnostics.length === 1 ? 'issue' : 'issues'}
              </span>
            </button>
          )}
          {breakpoints.length > 0 && (
            <button
              type="button"
              onClick={onClearBreakpoints}
              title={`Clear ${breakpoints.length} breakpoint(s) (click gutter line numbers to toggle)`}
              className="flex items-center gap-1 px-2 py-1 text-xs font-mono rounded border border-rose-500/40 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 transition-colors whitespace-nowrap shrink-0"
            >
              <CircleDot className="w-3 h-3" />
              <span>{breakpoints.length} BP</span>
              <X className="w-3 h-3" />
            </button>
          )}
          {onToggleVimMode && (
            <button
              type="button"
              onClick={onToggleVimMode}
              title={settings.vimMode ? 'Disable Vim keybindings' : 'Enable Vim keybindings'}
              className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
                settings.vimMode
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25'
                  : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)]/60 text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
              }`}
            >
              VIM
            </button>
          )}
          {language.supportsFormatting && (
            <button
              type="button"
              onClick={handleFormat}
              title="Format code"
              aria-label="Format code"
              className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Format</span>
            </button>
          )}
          <button
            type="button"
            onClick={onSave}
            title="Save snippet (Ctrl/Cmd + S)"
            aria-label="Save snippet"
            className="p-1.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors"
          >
            <Save className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onReset}
            title="Reset to starter template"
            aria-label="Reset code"
            className="p-1.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? 'Exit fullscreen editor' : 'Fullscreen editor'}
            aria-label={isFullscreen ? 'Exit fullscreen editor' : 'Fullscreen editor'}
            className="p-1.5 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Monaco Editor Surface with ErrorBoundary fallback */}
      <div className="flex-1 min-h-0 relative bg-[var(--cf-bg-app)] overflow-hidden">
        <div
          ref={traceOverlayRef}
          aria-hidden="true"
          className="cf-debug-trace-overlay"
        >
          <div ref={glideBeamRef} className="cf-debug-glide-beam" />
          <div className="cf-debug-glide-sweep">
            <div
              key={`${activeTabId}-${debugStepIndex}-${currentStepEvent}`}
              className={`cf-debug-glide-sweep-inner-${stepParity}`}
            />
          </div>
        </div>
        <ErrorBoundary
          fallback={() => (
            <textarea
              value={code}
              onChange={(e) => onChange(e.target.value)}
              spellCheck={false}
              aria-label="Fallback code editor"
              className="w-full h-full p-4 bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] font-mono text-sm leading-relaxed resize-none focus:outline-none"
            />
          )}
        >
          <Editor
            height="100%"
            width="100%"
            language={language.monacoLanguage}
            value={code}
            theme={monacoTheme}
            loading={
              <div className="p-4 text-xs font-mono text-[var(--cf-text-muted)]">
                Initializing editor...
              </div>
            }
            onChange={(val) => onChange(val ?? '')}
            onMount={handleMount}
            options={{
              fontSize: settings.fontSize,
              fontFamily: resolvedFontFamily,
              fontLigatures: Boolean(settings.fontLigatures),
              tabSize: settings.tabSize,
              insertSpaces: true,
              wordWrap: settings.wordWrap ? 'on' : 'off',
              minimap: { enabled: false },
              lineNumbers: 'on',
              glyphMargin: true,
              matchBrackets: 'always',
              autoClosingBrackets: 'always',
              autoClosingQuotes: 'always',
              automaticLayout: true,
              scrollBeyondLastLine: false,
              padding: { top: 12, bottom: 12 },
              smoothScrolling: true,
              cursorBlinking: 'smooth',
              renderLineHighlight: 'line',
              suggestOnTriggerCharacters: true,
              quickSuggestions: true,
            }}
          />
        </ErrorBoundary>
      </div>

      {/* Debug Step Transport & Speed Control Bar */}
      {hasSteps && currentStep && debugTrace && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-t transition-colors duration-200 shrink-0 ${currentEventPalette.barBorderClass} ${currentEventPalette.barBgClass}`}
        >
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 transition-colors duration-200 ${
                isDebugPlaying ? `${currentEventPalette.dotClass} animate-ping` : currentEventPalette.dotClass
              }`}
            />
            <span className={`font-semibold whitespace-nowrap transition-colors duration-200 ${currentEventPalette.textClass}`}>
              Line {currentStep.line}
            </span>
            <span className="text-[var(--cf-text-muted)] truncate">
              · {currentStep.functionName}()
            </span>
            <span className="text-[var(--cf-text-muted)] whitespace-nowrap">
              · Step {debugStepIndex + 1}/{debugTrace.steps.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={onStepFirst}
              disabled={debugStepIndex <= 0}
              title="First step"
              aria-label="First step"
              className="p-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 disabled:pointer-events-none"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onStepBackward}
              disabled={debugStepIndex <= 0}
              title="Step backward"
              aria-label="Step backward"
              className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs font-medium text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 disabled:pointer-events-none"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={onToggleDebugPlay}
              title={isDebugPlaying ? 'Pause auto step' : 'Auto execute steps'}
              aria-label={isDebugPlaying ? 'Pause auto step' : 'Auto execute steps'}
              className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold transition-colors ${
                isDebugPlaying
                  ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                  : 'bg-sky-600 text-white hover:bg-sky-500'
              }`}
            >
              {isDebugPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Auto</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onStepForward}
              disabled={debugStepIndex >= debugTrace.steps.length - 1}
              title="Step forward"
              aria-label="Step forward"
              className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-xs font-medium text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 disabled:pointer-events-none"
            >
              <span>Forward</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            {onJumpNextBreakpoint && (
              <button
                type="button"
                onClick={onJumpNextBreakpoint}
                disabled={!hasNextBreakpointAhead}
                title={
                  breakpoints.length === 0
                    ? 'Click editor line numbers to set a breakpoint'
                    : hasNextBreakpointAhead
                      ? 'Continue to next breakpoint'
                      : 'No breakpoint hit ahead in trace'
                }
                aria-label="Continue to next breakpoint"
                className="flex items-center gap-1 px-2 py-1 rounded border border-rose-500/40 bg-rose-500/10 text-xs font-medium text-rose-400 hover:bg-rose-500/20 disabled:opacity-40 disabled:pointer-events-none"
              >
                <FastForward className="w-3.5 h-3.5" />
                <span>Next BP</span>
              </button>
            )}
            <button
              type="button"
              onClick={onStepLast}
              disabled={debugStepIndex >= debugTrace.steps.length - 1}
              title="Last step"
              aria-label="Last step"
              className="p-1 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] disabled:opacity-40 disabled:pointer-events-none"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>

            <input
              type="range"
              min={0}
              max={Math.max(0, debugTrace.steps.length - 1)}
              value={debugStepIndex}
              onChange={(e) => onSelectDebugStep?.(Number(e.target.value))}
              aria-label="Debug timeline step scrubber"
              className="w-20 sm:w-28 h-1.5 accent-amber-500 cursor-pointer mx-1"
            />

            <div className="flex items-center gap-1 pl-1 border-l border-[var(--cf-border)]">
              <Gauge className="w-3.5 h-3.5 text-[var(--cf-text-muted)] shrink-0" />
              <div className="flex items-center rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] p-0.5">
                {DEBUG_SPEED_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => onChangeDebugSpeed?.(preset.ms)}
                    className={`px-1.5 py-0.5 text-[11px] font-mono rounded transition-colors ${
                      debugSpeedMs === preset.ms
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={onExitDebug}
              title="Exit debugger"
              aria-label="Exit debugger"
              className="p-1 rounded text-[var(--cf-text-muted)] hover:text-rose-400 hover:bg-[var(--cf-bg-elevated)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Vim Mode Status Strip */}
      {settings.vimMode && (
        <div className="flex items-center justify-between gap-3 px-3 py-1 border-t border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[11px] font-mono shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`px-1.5 py-0.5 rounded font-bold tracking-wide ${
                vimStatus.mode === 'INSERT'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : vimStatus.mode === 'VISUAL' || vimStatus.mode === 'VISUAL_LINE'
                    ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                    : vimStatus.mode === 'COMMAND'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
              }`}
            >
              -- {vimStatus.mode === 'VISUAL_LINE' ? 'VISUAL LINE' : vimStatus.mode} --
            </span>
            {vimStatus.commandBuffer && (
              <span className="text-amber-300 font-semibold truncate">
                {vimStatus.commandBuffer}
              </span>
            )}
            {vimStatus.countBuffer && !vimStatus.commandBuffer && (
              <span className="text-[var(--cf-text-muted)]">{vimStatus.countBuffer}</span>
            )}
            {vimStatus.statusNote && (
              <span className="text-[var(--cf-text-muted)] truncate">
                {vimStatus.statusNote}
              </span>
            )}
          </div>
          <span className="text-[10px] text-[var(--cf-text-muted)] hidden sm:inline">
            V line · . repeat · :w save · :run · /search · Esc normal
          </span>
        </div>
      )}

      {/* Bottom Toolbar inside Editor Card */}
      {bottomToolbar}
    </div>
  );
});
