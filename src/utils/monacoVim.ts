import type * as monacoType from 'monaco-editor';

export type VimMode = 'NORMAL' | 'INSERT' | 'VISUAL' | 'VISUAL_LINE' | 'COMMAND';

export interface VimStatusState {
  mode: VimMode;
  commandBuffer: string;
  countBuffer: string;
  statusNote: string;
}

export interface VimPosition {
  lineNumber: number;
  column: number;
}

export type VimMotionKey =
  | 'h'
  | 'j'
  | 'k'
  | 'l'
  | 'w'
  | 'b'
  | 'e'
  | '0'
  | '^'
  | '$'
  | 'gg'
  | 'G'
  | '{'
  | '}';

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

function clampPos(lines: string[], lineNumber: number, column: number): VimPosition {
  const safeLine = Math.min(Math.max(1, lineNumber), Math.max(1, lines.length));
  const lineLen = (lines[safeLine - 1] ?? '').length;
  const safeCol = Math.min(Math.max(1, column), Math.max(1, lineLen + 1));
  return { lineNumber: safeLine, column: safeCol };
}

export function computeVimMotion(
  lines: string[],
  pos: VimPosition,
  motion: VimMotionKey,
  count = 1,
): VimPosition {
  const safeLines = lines.length > 0 ? lines : [''];
  const n = Math.max(1, count);
  let line = Math.min(Math.max(1, pos.lineNumber), safeLines.length);
  let col = Math.max(1, pos.column);

  switch (motion) {
    case 'h':
      return clampPos(safeLines, line, Math.max(1, col - n));
    case 'l': {
      const maxCol = Math.max(1, safeLines[line - 1].length);
      return clampPos(safeLines, line, Math.min(maxCol, col + n));
    }
    case 'j': {
      const targetLine = Math.min(safeLines.length, line + n);
      const maxCol = Math.max(1, safeLines[targetLine - 1].length);
      return clampPos(safeLines, targetLine, Math.min(col, maxCol));
    }
    case 'k': {
      const targetLine = Math.max(1, line - n);
      const maxCol = Math.max(1, safeLines[targetLine - 1].length);
      return clampPos(safeLines, targetLine, Math.min(col, maxCol));
    }
    case '0':
      return { lineNumber: line, column: 1 };
    case '^': {
      const text = safeLines[line - 1];
      const firstNonWs = text.search(/\S/);
      return { lineNumber: line, column: firstNonWs >= 0 ? firstNonWs + 1 : 1 };
    }
    case '$': {
      const len = safeLines[line - 1].length;
      return { lineNumber: line, column: Math.max(1, len) };
    }
    case 'gg': {
      const targetLine = Math.min(safeLines.length, Math.max(1, count > 1 ? count : 1));
      const firstNonWs = safeLines[targetLine - 1].search(/\S/);
      return { lineNumber: targetLine, column: firstNonWs >= 0 ? firstNonWs + 1 : 1 };
    }
    case 'G': {
      const targetLine =
        count > 1 ? Math.min(safeLines.length, count) : safeLines.length;
      const firstNonWs = safeLines[targetLine - 1].search(/\S/);
      return { lineNumber: targetLine, column: firstNonWs >= 0 ? firstNonWs + 1 : 1 };
    }
    case '}': {
      let cur = line;
      for (let step = 0; step < n; step++) {
        while (cur < safeLines.length && safeLines[cur - 1].trim() === '') cur++;
        while (cur < safeLines.length && safeLines[cur - 1].trim() !== '') cur++;
      }
      return { lineNumber: Math.min(safeLines.length, cur), column: 1 };
    }
    case '{': {
      let cur = line;
      for (let step = 0; step < n; step++) {
        while (cur > 1 && safeLines[cur - 1].trim() === '') cur--;
        while (cur > 1 && safeLines[cur - 1].trim() !== '') cur--;
      }
      return { lineNumber: Math.max(1, cur), column: 1 };
    }
    case 'w': {
      let l = line;
      let c = col - 1;
      for (let step = 0; step < n; step++) {
        const text = safeLines[l - 1];
        if (c < text.length) {
          if (isWordChar(text[c])) {
            while (c < text.length && isWordChar(text[c])) c++;
          } else if (!/\s/.test(text[c])) {
            while (c < text.length && !isWordChar(text[c]) && !/\s/.test(text[c])) c++;
          }
          while (c < text.length && /\s/.test(text[c])) c++;
        }
        if (c >= text.length) {
          if (l < safeLines.length) {
            l++;
            c = 0;
            while (c < safeLines[l - 1].length && /\s/.test(safeLines[l - 1][c])) c++;
          } else {
            c = Math.max(0, text.length - 1);
            break;
          }
        }
      }
      return clampPos(safeLines, l, c + 1);
    }
    case 'e': {
      let l = line;
      let c = col - 1;
      for (let step = 0; step < n; step++) {
        c++;
        while (l <= safeLines.length) {
          const text = safeLines[l - 1];
          while (c < text.length && /\s/.test(text[c])) c++;
          if (c < text.length) {
            if (isWordChar(text[c])) {
              while (c + 1 < text.length && isWordChar(text[c + 1])) c++;
            } else {
              while (c + 1 < text.length && !isWordChar(text[c + 1]) && !/\s/.test(text[c + 1])) c++;
            }
            break;
          }
          if (l < safeLines.length) {
            l++;
            c = 0;
          } else {
            c = Math.max(0, text.length - 1);
            break;
          }
        }
      }
      return clampPos(safeLines, l, c + 1);
    }
    case 'b': {
      let l = line;
      let c = col - 1;
      for (let step = 0; step < n; step++) {
        c--;
        while (l >= 1) {
          const text = safeLines[l - 1];
          while (c >= 0 && /\s/.test(text[c])) c--;
          if (c >= 0) {
            if (isWordChar(text[c])) {
              while (c - 1 >= 0 && isWordChar(text[c - 1])) c--;
            } else {
              while (c - 1 >= 0 && !isWordChar(text[c - 1]) && !/\s/.test(text[c - 1])) c--;
            }
            break;
          }
          if (l > 1) {
            l--;
            c = safeLines[l - 1].length - 1;
          } else {
            c = 0;
            break;
          }
        }
      }
      return clampPos(safeLines, l, c + 1);
    }
  }
}

export type ParsedVimExCommand =
  | { type: 'save' }
  | { type: 'run' }
  | { type: 'save_and_run' }
  | { type: 'goto_line'; line: number }
  | { type: 'search'; pattern: string }
  | { type: 'unknown'; raw: string };

export function parseVimExCommand(raw: string): ParsedVimExCommand {
  const trimmed = raw.trim();
  if (trimmed.startsWith('/')) {
    return { type: 'search', pattern: trimmed.slice(1) };
  }
  const cmd = trimmed.startsWith(':') ? trimmed.slice(1).trim() : trimmed;
  if (cmd === 'w' || cmd === 'write') return { type: 'save' };
  if (cmd === 'run' || cmd === '!run' || cmd === 'r') return { type: 'run' };
  if (cmd === 'wq' || cmd === 'wrun' || cmd === 'x') return { type: 'save_and_run' };
  if (/^\d+$/.test(cmd)) {
    return { type: 'goto_line', line: Math.max(1, Number(cmd)) };
  }
  return { type: 'unknown', raw: trimmed };
}

export interface AttachMonacoVimOptions {
  onStatusChange: (status: VimStatusState) => void;
  onSave?: () => void;
  onRun?: () => void;
}

export function attachMonacoVim(
  editor: monacoType.editor.IStandaloneCodeEditor,
  monacoInstance: typeof monacoType,
  options: AttachMonacoVimOptions,
): () => void {
  let mode: VimMode = 'NORMAL';
  let commandBuffer = '';
  let countBuffer = '';
  let pendingOp: '' | 'd' | 'c' | 'y' | 'g' | '>' | '<' = '';
  let statusNote = '';
  let yankRegister = '';
  let yankLinewise = false;
  let lastSearch = '';
  let visualAnchor: VimPosition | null = null;
  type RecordedVimEdit =
    | { kind: 'dd'; count: number }
    | { kind: 'cc'; count: number }
    | { kind: 'op_motion'; op: 'd' | 'c'; motion: VimMotionKey; count: number }
    | { kind: 'x'; count: number }
    | { kind: 'X'; count: number }
    | { kind: 'D' }
    | { kind: 'S' }
    | { kind: 'J' }
    | { kind: 'p' }
    | { kind: 'P' }
    | { kind: 'indent' }
    | { kind: 'outdent' };
  let lastEdit: RecordedVimEdit | null = null;

  const isVisualMode = () => mode === 'VISUAL' || mode === 'VISUAL_LINE';

  const applyVisualLineSelection = (anchorLine: number, cursorLine: number) => {
    const model = editor.getModel();
    if (!model) return;
    const sLine = Math.min(anchorLine, cursorLine);
    const eLine = Math.max(anchorLine, cursorLine);
    editor.setSelection(
      new monacoInstance.Selection(sLine, 1, eLine, model.getLineMaxColumn(eLine)),
    );
  };

  const syncUi = () => {
    editor.updateOptions({
      cursorStyle: mode === 'INSERT' ? 'line' : 'block',
    });
    options.onStatusChange({
      mode,
      commandBuffer: pendingOp ? `${countBuffer}${pendingOp}` : commandBuffer,
      countBuffer,
      statusNote,
    });
  };

  const setMode = (nextMode: VimMode, note = '') => {
    mode = nextMode;
    statusNote = note;
    if (nextMode !== 'COMMAND') {
      commandBuffer = '';
    }
    if (nextMode !== 'NORMAL' && nextMode !== 'VISUAL' && nextMode !== 'VISUAL_LINE') {
      pendingOp = '';
      countBuffer = '';
    }
    if (nextMode !== 'VISUAL' && nextMode !== 'VISUAL_LINE') {
      visualAnchor = null;
    }
    syncUi();
  };

  const getLines = (): string[] => {
    const model = editor.getModel();
    return model ? model.getLinesContent() : [''];
  };

  const getPos = (): VimPosition => {
    const p = editor.getPosition();
    return { lineNumber: p?.lineNumber ?? 1, column: p?.column ?? 1 };
  };

  const moveTo = (pos: VimPosition) => {
    if (mode === 'VISUAL_LINE' && visualAnchor) {
      applyVisualLineSelection(visualAnchor.lineNumber, pos.lineNumber);
    } else if (mode === 'VISUAL' && visualAnchor) {
      editor.setSelection(
        new monacoInstance.Selection(
          visualAnchor.lineNumber,
          visualAnchor.column,
          pos.lineNumber,
          pos.column,
        ),
      );
    } else {
      editor.setPosition(pos);
    }
    editor.revealPositionInCenterIfOutsideViewport(pos);
  };

  const findAndJump = (pattern: string, reverse = false) => {
    if (!pattern) return;
    const model = editor.getModel();
    if (!model) return;
    const pos = getPos();
    const matches = model.findMatches(pattern, false, false, false, null, false);
    if (matches.length === 0) {
      statusNote = `Pattern not found: ${pattern}`;
      syncUi();
      return;
    }
    let chosen = matches[0];
    if (!reverse) {
      chosen =
        matches.find(
          (m) =>
            m.range.startLineNumber > pos.lineNumber ||
            (m.range.startLineNumber === pos.lineNumber && m.range.startColumn > pos.column),
        ) ?? matches[0];
    } else {
      const reversed = [...matches].reverse();
      chosen =
        reversed.find(
          (m) =>
            m.range.startLineNumber < pos.lineNumber ||
            (m.range.startLineNumber === pos.lineNumber && m.range.startColumn < pos.column),
        ) ?? reversed[0];
    }
    moveTo({ lineNumber: chosen.range.startLineNumber, column: chosen.range.startColumn });
    statusNote = '';
    syncUi();
  };

  const executeRangeEdit = (
    startLine: number,
    startCol: number,
    endLine: number,
    endCol: number,
    text: string,
  ) => {
    editor.executeEdits('vim', [
      {
        range: new monacoInstance.Range(startLine, startCol, endLine, endCol),
        text,
        forceMoveMarkers: true,
      },
    ]);
  };

  const deleteLines = (startLine: number, count: number, enterInsert = false) => {
    const model = editor.getModel();
    if (!model) return;
    const totalLines = model.getLineCount();
    const sLine = Math.min(Math.max(1, startLine), totalLines);
    const eLine = Math.min(totalLines, sLine + count - 1);
    const extracted = [];
    for (let l = sLine; l <= eLine; l++) {
      extracted.push(model.getLineContent(l));
    }
    yankRegister = extracted.join('\n');
    yankLinewise = true;

    if (enterInsert) {
      const indent = (model.getLineContent(sLine).match(/^(\s*)/)?.[1] ?? '');
      executeRangeEdit(sLine, 1, eLine, model.getLineMaxColumn(eLine), indent);
      editor.setPosition({ lineNumber: sLine, column: indent.length + 1 });
      setMode('INSERT');
      return;
    }

    if (sLine === 1 && eLine === totalLines) {
      executeRangeEdit(1, 1, totalLines, model.getLineMaxColumn(totalLines), '');
      editor.setPosition({ lineNumber: 1, column: 1 });
    } else if (eLine < totalLines) {
      executeRangeEdit(sLine, 1, eLine + 1, 1, '');
      editor.setPosition({ lineNumber: sLine, column: 1 });
    } else {
      const prevMax = model.getLineMaxColumn(sLine - 1);
      executeRangeEdit(sLine - 1, prevMax, eLine, model.getLineMaxColumn(eLine), '');
      editor.setPosition({ lineNumber: Math.max(1, sLine - 1), column: 1 });
    }
  };

  const yankLines = (startLine: number, count: number) => {
    const model = editor.getModel();
    if (!model) return;
    const totalLines = model.getLineCount();
    const sLine = Math.min(Math.max(1, startLine), totalLines);
    const eLine = Math.min(totalLines, sLine + count - 1);
    const extracted = [];
    for (let l = sLine; l <= eLine; l++) {
      extracted.push(model.getLineContent(l));
    }
    yankRegister = extracted.join('\n');
    yankLinewise = true;
    statusNote = `${eLine - sLine + 1} line(s) yanked`;
    syncUi();
  };

  syncUi();

  const disposable = editor.onKeyDown((e) => {
    const browserEvent = e.browserEvent;
    const key = browserEvent.key;

    // Allow global app shortcuts (Cmd/Ctrl+K, Cmd/Ctrl+S, Cmd/Ctrl+Enter, Cmd/Ctrl+Shift+P, F-keys)
    if (
      (e.ctrlKey || e.metaKey) &&
      ['k', 'K', 's', 'S', 'Enter', 'p', 'P', 'c', 'C', 'v', 'V', 'a', 'A', 'z', 'Z'].includes(key)
    ) {
      if (!(e.ctrlKey && !e.metaKey && (key === 'r' || key === 'R' || key === '['))) {
        return;
      }
    }

    if (key === 'Escape' || (e.ctrlKey && key === '[')) {
      e.preventDefault();
      e.stopPropagation();
      if (mode === 'INSERT') {
        const pos = getPos();
        if (pos.column > 1) {
          editor.setPosition({ lineNumber: pos.lineNumber, column: pos.column - 1 });
        }
      } else if (isVisualMode()) {
        const pos = getPos();
        editor.setPosition(pos);
      }
      setMode('NORMAL');
      return;
    }

    if (mode === 'INSERT') {
      return;
    }

    if (mode === 'COMMAND') {
      e.preventDefault();
      e.stopPropagation();
      if (key === 'Backspace') {
        commandBuffer = commandBuffer.slice(0, -1);
        if (!commandBuffer) {
          setMode('NORMAL');
        } else {
          syncUi();
        }
        return;
      }
      if (key === 'Enter') {
        const parsed = parseVimExCommand(commandBuffer);
        setMode('NORMAL');
        if (parsed.type === 'save') {
          options.onSave?.();
          statusNote = 'Saved';
          syncUi();
        } else if (parsed.type === 'run') {
          options.onRun?.();
          statusNote = 'Running...';
          syncUi();
        } else if (parsed.type === 'save_and_run') {
          options.onSave?.();
          options.onRun?.();
        } else if (parsed.type === 'goto_line') {
          const lines = getLines();
          const target = Math.min(lines.length, parsed.line);
          editor.setPosition({ lineNumber: target, column: 1 });
          editor.revealLineInCenter(target);
        } else if (parsed.type === 'search') {
          lastSearch = parsed.pattern;
          findAndJump(lastSearch, false);
        } else {
          statusNote = `Unknown command: ${parsed.raw}`;
          syncUi();
        }
        return;
      }
      if (key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        commandBuffer += key;
        syncUi();
      }
      return;
    }

    // NORMAL or VISUAL mode
    if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    if (e.ctrlKey && (key === 'r' || key === 'R')) {
      editor.trigger('vim', 'redo', null);
      return;
    }

    // Numeric count prefix (0 only counts if countBuffer already non-empty)
    if (/^[1-9]$/.test(key) || (key === '0' && countBuffer.length > 0)) {
      countBuffer += key;
      syncUi();
      return;
    }

    const count = countBuffer ? Math.max(1, parseInt(countBuffer, 10) || 1) : 1;
    const lines = getLines();
    const pos = getPos();
    const model = editor.getModel();

    // Handle pending two-char operators
    if (pendingOp === 'g') {
      pendingOp = '';
      countBuffer = '';
      if (key === 'g') {
        moveTo(computeVimMotion(lines, pos, 'gg', count));
      }
      syncUi();
      return;
    }

    if (pendingOp === '>' && key === '>') {
      pendingOp = '';
      countBuffer = '';
      lastEdit = { kind: 'indent' };
      editor.trigger('vim', 'editor.action.indentLines', null);
      syncUi();
      return;
    }
    if (pendingOp === '<' && key === '<') {
      pendingOp = '';
      countBuffer = '';
      lastEdit = { kind: 'outdent' };
      editor.trigger('vim', 'editor.action.outdentLines', null);
      syncUi();
      return;
    }

    if (pendingOp === 'd' || pendingOp === 'c' || pendingOp === 'y') {
      const op = pendingOp;
      pendingOp = '';
      countBuffer = '';
      if (key === op) {
        if (op === 'd') {
          lastEdit = { kind: 'dd', count };
          deleteLines(pos.lineNumber, count, false);
        } else if (op === 'c') {
          lastEdit = { kind: 'cc', count };
          deleteLines(pos.lineNumber, count, true);
        } else {
          yankLines(pos.lineNumber, count);
        }
        syncUi();
        return;
      }
      if (key === 'w' || key === '$' || key === 'e' || key === 'b' || key === '0' || key === '^') {
        const dest = computeVimMotion(lines, pos, key as VimMotionKey, count);
        const startIsBefore =
          pos.lineNumber < dest.lineNumber ||
          (pos.lineNumber === dest.lineNumber && pos.column <= dest.column);
        const s = startIsBefore ? pos : dest;
        const t = startIsBefore ? dest : pos;
        const endCol = key === '$' || key === 'e' ? t.column + 1 : t.column;
        if (model) {
          const range = new monacoInstance.Range(s.lineNumber, s.column, t.lineNumber, endCol);
          yankRegister = model.getValueInRange(range);
          yankLinewise = false;
          if (op === 'd' || op === 'c') {
            lastEdit = { kind: 'op_motion', op, motion: key as VimMotionKey, count };
            executeRangeEdit(s.lineNumber, s.column, t.lineNumber, endCol, '');
            editor.setPosition(s);
            if (op === 'c') setMode('INSERT');
          } else {
            statusNote = 'Yanked selection';
          }
        }
        syncUi();
        return;
      }
      syncUi();
      return;
    }

    // Visual Line mode actions
    if (mode === 'VISUAL_LINE') {
      const sel = editor.getSelection();
      if ((key === 'd' || key === 'x' || key === 'c' || key === 'y') && sel) {
        const sLine = sel.startLineNumber;
        const lineCount = Math.max(1, sel.endLineNumber - sel.startLineNumber + 1);
        if (key === 'y') {
          yankLines(sLine, lineCount);
          editor.setPosition({ lineNumber: sLine, column: 1 });
          setMode('NORMAL', `${lineCount} line(s) yanked`);
          return;
        }
        lastEdit = { kind: key === 'c' ? 'cc' : 'dd', count: lineCount };
        deleteLines(sLine, lineCount, key === 'c');
        if (key !== 'c') setMode('NORMAL');
        return;
      }
      if ((key === '>' || key === '<') && sel) {
        lastEdit = { kind: key === '>' ? 'indent' : 'outdent' };
        editor.trigger(
          'vim',
          key === '>' ? 'editor.action.indentLines' : 'editor.action.outdentLines',
          null,
        );
        editor.setPosition({ lineNumber: sel.startLineNumber, column: 1 });
        setMode('NORMAL');
        return;
      }
    }

    // Visual mode actions
    if (mode === 'VISUAL') {
      const sel = editor.getSelection();
      if ((key === 'd' || key === 'x' || key === 'c' || key === 'y') && sel && model) {
        yankRegister = model.getValueInRange(sel);
        yankLinewise = false;
        if (key === 'y') {
          editor.setPosition({ lineNumber: sel.startLineNumber, column: sel.startColumn });
          setMode('NORMAL', 'Yanked selection');
          return;
        }
        executeRangeEdit(
          sel.startLineNumber,
          sel.startColumn,
          sel.endLineNumber,
          sel.endColumn,
          '',
        );
        editor.setPosition({ lineNumber: sel.startLineNumber, column: sel.startColumn });
        setMode(key === 'c' ? 'INSERT' : 'NORMAL');
        return;
      }
    }

    // Clear countBuffer after consuming single-key command
    countBuffer = '';

    // Motions
    const motionMap: Record<string, VimMotionKey> = {
      h: 'h',
      ArrowLeft: 'h',
      j: 'j',
      ArrowDown: 'j',
      k: 'k',
      ArrowUp: 'k',
      l: 'l',
      ArrowRight: 'l',
      w: 'w',
      b: 'b',
      e: 'e',
      '0': '0',
      '^': '^',
      $: '$',
      G: 'G',
      '{': '{',
      '}': '}',
    };
    if (key in motionMap) {
      moveTo(computeVimMotion(lines, pos, motionMap[key], count));
      syncUi();
      return;
    }

    switch (key) {
      case 'g':
        pendingOp = 'g';
        syncUi();
        return;
      case 'd':
        pendingOp = 'd';
        syncUi();
        return;
      case 'c':
        pendingOp = 'c';
        syncUi();
        return;
      case 'y':
        pendingOp = 'y';
        syncUi();
        return;
      case '>':
        pendingOp = '>';
        syncUi();
        return;
      case '<':
        pendingOp = '<';
        syncUi();
        return;
      case 'v':
        if (mode === 'VISUAL') {
          editor.setPosition(pos);
          setMode('NORMAL');
        } else {
          visualAnchor = pos;
          setMode('VISUAL');
          editor.setSelection(
            new monacoInstance.Selection(
              pos.lineNumber,
              pos.column,
              pos.lineNumber,
              Math.min(pos.column + 1, (lines[pos.lineNumber - 1]?.length ?? 0) + 1),
            ),
          );
        }
        return;
      case 'V':
        if (mode === 'VISUAL_LINE') {
          editor.setPosition(pos);
          setMode('NORMAL');
        } else {
          visualAnchor = { lineNumber: pos.lineNumber, column: 1 };
          setMode('VISUAL_LINE');
          applyVisualLineSelection(pos.lineNumber, pos.lineNumber);
        }
        return;
      case 'i':
        setMode('INSERT');
        return;
      case 'a': {
        const lineLen = lines[pos.lineNumber - 1]?.length ?? 0;
        editor.setPosition({
          lineNumber: pos.lineNumber,
          column: Math.min(lineLen + 1, pos.column + 1),
        });
        setMode('INSERT');
        return;
      }
      case 'I': {
        const firstNonWs = (lines[pos.lineNumber - 1] ?? '').search(/\S/);
        editor.setPosition({
          lineNumber: pos.lineNumber,
          column: firstNonWs >= 0 ? firstNonWs + 1 : 1,
        });
        setMode('INSERT');
        return;
      }
      case 'A': {
        const lineLen = lines[pos.lineNumber - 1]?.length ?? 0;
        editor.setPosition({ lineNumber: pos.lineNumber, column: lineLen + 1 });
        setMode('INSERT');
        return;
      }
      case 'o': {
        const curLine = lines[pos.lineNumber - 1] ?? '';
        const indent = curLine.match(/^(\s*)/)?.[1] ?? '';
        executeRangeEdit(pos.lineNumber, curLine.length + 1, pos.lineNumber, curLine.length + 1, `\n${indent}`);
        editor.setPosition({ lineNumber: pos.lineNumber + 1, column: indent.length + 1 });
        setMode('INSERT');
        return;
      }
      case 'O': {
        const curLine = lines[pos.lineNumber - 1] ?? '';
        const indent = curLine.match(/^(\s*)/)?.[1] ?? '';
        executeRangeEdit(pos.lineNumber, 1, pos.lineNumber, 1, `${indent}\n`);
        editor.setPosition({ lineNumber: pos.lineNumber, column: indent.length + 1 });
        setMode('INSERT');
        return;
      }
      case 'x': {
        const lineText = lines[pos.lineNumber - 1] ?? '';
        if (lineText.length > 0 && pos.column <= lineText.length) {
          const endCol = Math.min(lineText.length + 1, pos.column + count);
          if (model) {
            yankRegister = model.getValueInRange(
              new monacoInstance.Range(pos.lineNumber, pos.column, pos.lineNumber, endCol),
            );
            yankLinewise = false;
          }
          lastEdit = { kind: 'x', count };
          executeRangeEdit(pos.lineNumber, pos.column, pos.lineNumber, endCol, '');
        }
        syncUi();
        return;
      }
      case 'X': {
        if (pos.column > 1) {
          const startCol = Math.max(1, pos.column - count);
          lastEdit = { kind: 'X', count };
          executeRangeEdit(pos.lineNumber, startCol, pos.lineNumber, pos.column, '');
          editor.setPosition({ lineNumber: pos.lineNumber, column: startCol });
        }
        syncUi();
        return;
      }
      case 'D': {
        const lineText = lines[pos.lineNumber - 1] ?? '';
        if (pos.column <= lineText.length) {
          if (model) {
            yankRegister = model.getValueInRange(
              new monacoInstance.Range(pos.lineNumber, pos.column, pos.lineNumber, lineText.length + 1),
            );
            yankLinewise = false;
          }
          lastEdit = { kind: 'D' };
          executeRangeEdit(pos.lineNumber, pos.column, pos.lineNumber, lineText.length + 1, '');
        }
        syncUi();
        return;
      }
      case 'C': {
        const lineText = lines[pos.lineNumber - 1] ?? '';
        executeRangeEdit(pos.lineNumber, pos.column, pos.lineNumber, lineText.length + 1, '');
        setMode('INSERT');
        return;
      }
      case 's': {
        const lineText = lines[pos.lineNumber - 1] ?? '';
        if (pos.column <= lineText.length) {
          executeRangeEdit(pos.lineNumber, pos.column, pos.lineNumber, pos.column + 1, '');
        }
        setMode('INSERT');
        return;
      }
      case 'S':
        lastEdit = { kind: 'S' };
        deleteLines(pos.lineNumber, 1, true);
        return;
      case 'Y':
        yankLines(pos.lineNumber, count);
        return;
      case 'p': {
        if (!yankRegister) return;
        lastEdit = { kind: 'p' };
        if (yankLinewise) {
          const lineText = lines[pos.lineNumber - 1] ?? '';
          executeRangeEdit(
            pos.lineNumber,
            lineText.length + 1,
            pos.lineNumber,
            lineText.length + 1,
            `\n${yankRegister}`,
          );
          editor.setPosition({ lineNumber: pos.lineNumber + 1, column: 1 });
        } else {
          const lineText = lines[pos.lineNumber - 1] ?? '';
          const insertCol = Math.min(lineText.length + 1, pos.column + 1);
          executeRangeEdit(pos.lineNumber, insertCol, pos.lineNumber, insertCol, yankRegister);
        }
        syncUi();
        return;
      }
      case 'P': {
        if (!yankRegister) return;
        lastEdit = { kind: 'P' };
        if (yankLinewise) {
          executeRangeEdit(pos.lineNumber, 1, pos.lineNumber, 1, `${yankRegister}\n`);
          editor.setPosition({ lineNumber: pos.lineNumber, column: 1 });
        } else {
          executeRangeEdit(pos.lineNumber, pos.column, pos.lineNumber, pos.column, yankRegister);
        }
        syncUi();
        return;
      }
      case 'J': {
        if (pos.lineNumber < lines.length && model) {
          lastEdit = { kind: 'J' };
          const curText = model.getLineContent(pos.lineNumber);
          const nextText = model.getLineContent(pos.lineNumber + 1).trimStart();
          executeRangeEdit(
            pos.lineNumber,
            curText.length + 1,
            pos.lineNumber + 1,
            model.getLineMaxColumn(pos.lineNumber + 1),
            nextText ? ` ${nextText}` : '',
          );
        }
        syncUi();
        return;
      }
      case '.': {
        if (!lastEdit) {
          statusNote = 'Nothing to repeat';
          syncUi();
          return;
        }
        if (lastEdit.kind === 'dd') {
          deleteLines(pos.lineNumber, lastEdit.count, false);
        } else if (lastEdit.kind === 'cc') {
          deleteLines(pos.lineNumber, lastEdit.count, true);
        } else if (lastEdit.kind === 'S') {
          deleteLines(pos.lineNumber, 1, true);
        } else if (lastEdit.kind === 'indent') {
          editor.trigger('vim', 'editor.action.indentLines', null);
        } else if (lastEdit.kind === 'outdent') {
          editor.trigger('vim', 'editor.action.outdentLines', null);
        } else if (lastEdit.kind === 'x') {
          const lineText = lines[pos.lineNumber - 1] ?? '';
          if (lineText.length > 0 && pos.column <= lineText.length) {
            const endCol = Math.min(lineText.length + 1, pos.column + lastEdit.count);
            executeRangeEdit(pos.lineNumber, pos.column, pos.lineNumber, endCol, '');
          }
        } else if (lastEdit.kind === 'X') {
          if (pos.column > 1) {
            const startCol = Math.max(1, pos.column - lastEdit.count);
            executeRangeEdit(pos.lineNumber, startCol, pos.lineNumber, pos.column, '');
            editor.setPosition({ lineNumber: pos.lineNumber, column: startCol });
          }
        } else if (lastEdit.kind === 'D') {
          const lineText = lines[pos.lineNumber - 1] ?? '';
          if (pos.column <= lineText.length) {
            executeRangeEdit(pos.lineNumber, pos.column, pos.lineNumber, lineText.length + 1, '');
          }
        } else if (lastEdit.kind === 'J' && pos.lineNumber < lines.length && model) {
          const curText = model.getLineContent(pos.lineNumber);
          const nextText = model.getLineContent(pos.lineNumber + 1).trimStart();
          executeRangeEdit(
            pos.lineNumber,
            curText.length + 1,
            pos.lineNumber + 1,
            model.getLineMaxColumn(pos.lineNumber + 1),
            nextText ? ` ${nextText}` : '',
          );
        } else if (lastEdit.kind === 'op_motion' && model) {
          const dest = computeVimMotion(lines, pos, lastEdit.motion, lastEdit.count);
          const startIsBefore =
            pos.lineNumber < dest.lineNumber ||
            (pos.lineNumber === dest.lineNumber && pos.column <= dest.column);
          const s = startIsBefore ? pos : dest;
          const t = startIsBefore ? dest : pos;
          const endCol = lastEdit.motion === '$' || lastEdit.motion === 'e' ? t.column + 1 : t.column;
          executeRangeEdit(s.lineNumber, s.column, t.lineNumber, endCol, '');
          editor.setPosition(s);
          if (lastEdit.op === 'c') setMode('INSERT');
        } else if (lastEdit.kind === 'p' && yankRegister) {
          if (yankLinewise) {
            const lineText = lines[pos.lineNumber - 1] ?? '';
            executeRangeEdit(pos.lineNumber, lineText.length + 1, pos.lineNumber, lineText.length + 1, `\n${yankRegister}`);
            editor.setPosition({ lineNumber: pos.lineNumber + 1, column: 1 });
          } else {
            const lineText = lines[pos.lineNumber - 1] ?? '';
            const insertCol = Math.min(lineText.length + 1, pos.column + 1);
            executeRangeEdit(pos.lineNumber, insertCol, pos.lineNumber, insertCol, yankRegister);
          }
        } else if (lastEdit.kind === 'P' && yankRegister) {
          if (yankLinewise) {
            executeRangeEdit(pos.lineNumber, 1, pos.lineNumber, 1, `${yankRegister}\n`);
            editor.setPosition({ lineNumber: pos.lineNumber, column: 1 });
          } else {
            executeRangeEdit(pos.lineNumber, pos.column, pos.lineNumber, pos.column, yankRegister);
          }
        }
        statusNote = 'Repeated last edit';
        syncUi();
        return;
      }
      case 'u':
        editor.trigger('vim', 'undo', null);
        syncUi();
        return;
      case ':':
      case '/':
        commandBuffer = key;
        setMode('COMMAND');
        return;
      case 'n':
        if (lastSearch) findAndJump(lastSearch, false);
        return;
      case 'N':
        if (lastSearch) findAndJump(lastSearch, true);
        return;
    }
  });

  return () => {
    disposable.dispose();
    editor.updateOptions({ cursorStyle: 'line' });
  };
}
