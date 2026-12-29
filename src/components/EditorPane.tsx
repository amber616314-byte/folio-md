import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  Bold,
  CheckSquare,
  Code,
  FileCode,
  GitBranch,
  Heading1,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  Quote,
  Sigma,
  Table,
} from 'lucide-react';
import {
  extractImageFilesFromDataTransfer,
  formatMarkdownImage,
  type EditorImageInput,
  type SavedEditorImage,
} from '../lib/editorImages';
import { getMessages } from '../lib/i18n';
import type { EditorMode, Language } from '../types';

interface SourceSnapshot {
  text: string;
  start: number;
  end: number;
}

interface SourceHistoryState {
  stack: SourceSnapshot[];
  index: number;
  lastPushAt: number;
}

const MAX_SOURCE_HISTORY = 120;
const sourceHistoryCache = new Map<string, SourceHistoryState>();

export function clearSourceEditorTabState(tabId: string): void {
  sourceHistoryCache.delete(tabId);
}

export interface EditorPaneProps {
  selectionRequest?: { start: number; end: number; focus?: boolean };
  onCursorChange?: (cursor: number) => void;
  language: Language;
  tabId: string;
  value: string;
  solo: boolean;
  editorMode?: EditorMode;
  findQuery?: string;
  findIndex?: number;
  scrollToLineRequest?: { line: number; token: number } | null;
  onFindMatchCount?: (count: number) => void;
  onChangeEditorMode?: (mode: EditorMode) => void;
  onChange: (next: string) => void;
  getTabContent: (tabId: string) => string | undefined;
  onScrollRatio?: (ratio: number) => void;
  onSaveImages?: (inputs: EditorImageInput[]) => Promise<SavedEditorImage[]>;
  onPickImages?: () => Promise<SavedEditorImage[]>;
  onClearDragOverlay?: () => void;
}

/**
 * Measures the exact pixel Y-offset of `charOffset` inside a word-wrapped <textarea>
 * by rendering the prefix text inside an off-screen mirror element with identical metrics.
 */
function measureTextareaOffsetTop(el: HTMLTextAreaElement, charOffset: number): number {
  const cs = window.getComputedStyle(el);
  const mirror = document.createElement('div');
  mirror.style.position = 'fixed';
  mirror.style.top = '-99999px';
  mirror.style.left = '-99999px';
  mirror.style.visibility = 'hidden';
  mirror.style.pointerEvents = 'none';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.wordWrap = 'break-word';
  mirror.style.overflowWrap = 'break-word';
  mirror.style.boxSizing = 'border-box';
  mirror.style.width = `${el.clientWidth}px`;
  mirror.style.fontFamily = cs.fontFamily;
  mirror.style.fontSize = cs.fontSize;
  mirror.style.fontWeight = cs.fontWeight;
  mirror.style.lineHeight = cs.lineHeight;
  mirror.style.letterSpacing = cs.letterSpacing;
  mirror.style.tabSize = cs.tabSize;
  mirror.style.paddingTop = cs.paddingTop;
  mirror.style.paddingRight = cs.paddingRight;
  mirror.style.paddingBottom = '0px';
  mirror.style.paddingLeft = cs.paddingLeft;

  const prefix = el.value.slice(0, charOffset);
  mirror.textContent = prefix;
  const marker = document.createElement('span');
  marker.textContent = '\u200b';
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  try {
    return Math.max(0, marker.offsetTop - (parseFloat(cs.paddingTop) || 0));
  } finally {
    mirror.remove();
  }
}

export const EditorPane: React.FC<EditorPaneProps> = ({
  language,
  tabId,
  value,
  solo,
  editorMode,
  findQuery = '',
  findIndex = 0,
  scrollToLineRequest = null,
  selectionRequest,
  onCursorChange,
  onFindMatchCount,
  onChangeEditorMode,
  onChange,
  getTabContent,
  onScrollRatio,
  onSaveImages,
  onPickImages,
  onClearDragOverlay,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingSelection = useRef<SourceSnapshot | null>(null);
  const suppressScrollSyncUntilRef = useRef<number>(0);
  const lastHandledScrollTokenRef = useRef<number>(0);
  const msg = getMessages(language);
  // Always work on LF-normalized text so textarea selectionStart/selectionEnd never drift on CRLF files
  const normalizedValue = useMemo(() => value.replace(/\r\n/g, '\n'), [value]);

  const getOrInitHistory = (currentText: string): SourceHistoryState => {
    let entry = sourceHistoryCache.get(tabId);
    if (!entry) {
      entry = {
        stack: [{ text: currentText, start: currentText.length, end: currentText.length }],
        index: 0,
        lastPushAt: 0,
      };
      sourceHistoryCache.set(tabId, entry);
    } else if (entry.stack[entry.index]?.text !== currentText) {
      // External reload or edit from WYSIWYG changed content — push new baseline
      const nextStack = entry.stack.slice(0, entry.index + 1);
      nextStack.push({ text: currentText, start: currentText.length, end: currentText.length });
      if (nextStack.length > MAX_SOURCE_HISTORY) nextStack.shift();
      entry.stack = nextStack;
      entry.index = nextStack.length - 1;
      entry.lastPushAt = 0;
    }
    return entry;
  };

  const commitChange = (nextText: string, selStart: number, selEnd: number, forceBoundary = false, baseline = normalizedValue) => {
    const entry = getOrInitHistory(baseline);
    const now = Date.now();
    const shouldCoalesce =
      !forceBoundary &&
      entry.index > 0 &&
      now - entry.lastPushAt < 500 &&
      Math.abs(nextText.length - entry.stack[entry.index].text.length) === 1;

    if (shouldCoalesce) {
      entry.stack[entry.index] = { text: nextText, start: selStart, end: selEnd };
    } else {
      const nextStack = entry.stack.slice(0, entry.index + 1);
      nextStack.push({ text: nextText, start: selStart, end: selEnd });
      if (nextStack.length > MAX_SOURCE_HISTORY) nextStack.shift();
      entry.stack = nextStack;
      entry.index = nextStack.length - 1;
    }
    entry.lastPushAt = now;
    pendingSelection.current = forceBoundary ? { text: nextText, start: selStart, end: selEnd } : null;
    onChange(nextText);
    onCursorChange?.(selStart);
  };

  const applyUndoRedo = (direction: -1 | 1): boolean => {
    const entry = getOrInitHistory(normalizedValue);
    const nextIdx = entry.index + direction;
    if (nextIdx < 0 || nextIdx >= entry.stack.length) return false;
    entry.index = nextIdx;
    entry.lastPushAt = 0;
    const snap = entry.stack[nextIdx];
    pendingSelection.current = snap;
    onChange(snap.text);
    onCursorChange?.(snap.start);
    return true;
  };

  // Restore the selection with the corresponding controlled value, before any
  // later outline or slide jump. A delayed animation frame can steal the caret.
  useLayoutEffect(() => {
    const snap = pendingSelection.current;
    if (!snap) return;
    pendingSelection.current = null;
    if (snap.text !== normalizedValue) return;
    textareaRef.current?.focus({ preventScroll: true });
    textareaRef.current?.setSelectionRange(snap.start, snap.end);
  });

  useEffect(() => {
    getOrInitHistory(normalizedValue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, normalizedValue]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || !onCursorChange) return;
    const track = () => {
      if (document.activeElement === el) onCursorChange(el.selectionStart);
    };
    el.addEventListener('selectionchange', track);
    return () => el.removeEventListener('selectionchange', track);
  }, [onCursorChange]);

  // In pure Source Edit mode (solo=true), provide full Ctrl+F match count & jump-to-selection
  const findMatches = useMemo(() => {
    if (!solo) return [] as Array<{ start: number; end: number }>;
    const q = findQuery.trim().toLowerCase();
    if (!q) return [] as Array<{ start: number; end: number }>;
    const lower = normalizedValue.toLowerCase();
    const hits: Array<{ start: number; end: number }> = [];
    let pos = lower.indexOf(q);
    while (pos !== -1) {
      hits.push({ start: pos, end: pos + q.length });
      pos = lower.indexOf(q, pos + q.length);
    }
    return hits;
  }, [solo, normalizedValue, findQuery]);

  useEffect(() => {
    if (!solo || !onFindMatchCount) return;
    onFindMatchCount(findMatches.length);
  }, [solo, findMatches.length, onFindMatchCount]);

  useEffect(() => {
    if (!solo || findMatches.length === 0) return;
    const el = textareaRef.current;
    if (!el) return;
    const idx = Math.max(0, Math.min(findIndex, findMatches.length - 1));
    const hit = findMatches[idx];
    el.setSelectionRange(hit.start, hit.end);
    onCursorChange?.(hit.start);

    // Scroll matched line roughly to vertical center without stealing focus from FindBar
    const lineNum = normalizedValue.slice(0, hit.start).split('\n').length - 1;
    const lineHeight = parseFloat(window.getComputedStyle(el).lineHeight) || 24;
    const targetTop = Math.max(0, lineNum * lineHeight - el.clientHeight * 0.4);
    el.scrollTop = targetTop;
  }, [solo, findMatches, findIndex, normalizedValue]);

  const wrapSelection = (before: string, after = '', placeholder = '') => {
    const el = textareaRef.current;
    if (!el) return;
    const current = el.value;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = current.slice(start, end) || placeholder;
    const next = current.slice(0, start) + before + selected + after + current.slice(end);
    const selStart = start + before.length;
    const selEnd = selStart + selected.length;
    commitChange(next, selStart, selEnd, true);
  };

  const prefixLine = (prefix: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const current = el.value;
    const start = el.selectionStart;
    const lineStart = current.lastIndexOf('\n', start - 1) + 1;
    const next = current.slice(0, lineStart) + prefix + current.slice(lineStart);
    const nextPos = start + prefix.length;
    commitChange(next, nextPos, nextPos, true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (e.key === 'Tab') {
      e.preventDefault();
      const current = el.value;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = current.slice(0, start) + '  ' + current.slice(end);
      commitChange(next, start + 2, start + 2, true);
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        applyUndoRedo(-1);
      } else if ((k === 'z' && e.shiftKey) || (k === 'y' && !e.shiftKey)) {
        e.preventDefault();
        applyUndoRedo(1);
      } else if (!e.shiftKey && k === 'b') {
        e.preventDefault();
        wrapSelection('**', '**', msg.editor.boldPlaceholder);
      } else if (!e.shiftKey && k === 'i') {
        e.preventDefault();
        wrapSelection('*', '*', msg.editor.italicPlaceholder);
      } else if (!e.shiftKey && k === 'k') {
        e.preventDefault();
        wrapSelection('[', '](https://)', msg.editor.linkPlaceholder);
      }
    }
  };

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || !selectionRequest) return;
    const { start, end, focus } = selectionRequest;
    if (focus) el.focus({ preventScroll: true });
    el.setSelectionRange(start, end);
    const y = measureTextareaOffsetTop(el, start);
    if (y < el.scrollTop + 12 || y > el.scrollTop + el.clientHeight - 48) {
      el.scrollTop = Math.max(0, y - 24);
    }
  }, [selectionRequest]);

  // Jump & scroll smoothly to an exact Markdown source line when clicking an outline heading
  useEffect(() => {
    if (!scrollToLineRequest) return;
    if (scrollToLineRequest.token === lastHandledScrollTokenRef.current) return;
    const el = textareaRef.current;
    if (!el) return;

    lastHandledScrollTokenRef.current = scrollToLineRequest.token;
    const targetLine = Math.max(0, scrollToLineRequest.line);
    const lines = normalizedValue.split('\n');
    let charOffset = 0;
    for (let i = 0; i < Math.min(targetLine, lines.length); i++) {
      charOffset += lines[i].length + 1;
    }
    charOffset = Math.min(charOffset, normalizedValue.length);

    const applyJump = () => {
      const ta = textareaRef.current;
      if (!ta) return;
      const offsetTop = measureTextareaOffsetTop(ta, charOffset);
      // Suppress reverse scroll-sync bounce so programmatic outline jump doesn't fight preview scrollIntoView
      suppressScrollSyncUntilRef.current = Date.now() + 320;
      ta.setSelectionRange(charOffset, charOffset);
      ta.scrollTop = Math.max(0, offsetTop - 20);
    };

    applyJump();
    const rafId = requestAnimationFrame(applyJump);
    return () => cancelAnimationFrame(rafId);
  }, [scrollToLineRequest, normalizedValue]);

  const insertMarkdownImages = (
    images: SavedEditorImage[],
    selStart?: number,
    selEnd?: number
  ) => {
    if (images.length === 0) return;
    const el = textareaRef.current;
    const current = getTabContent(tabId)?.replace(/\r\n/g, '\n');
    if (current === undefined || current !== (el?.value ?? normalizedValue)) return;
    const start = Math.max(
      0,
      Math.min(selStart ?? el?.selectionStart ?? current.length, current.length)
    );
    const end = Math.max(
      start,
      Math.min(selEnd ?? el?.selectionEnd ?? start, current.length)
    );
    const snippet = images.map((img) => formatMarkdownImage(img.relativePath, img.alt)).join('\n');
    const next = current.slice(0, start) + snippet + current.slice(end);
    const nextPos = start + snippet.length;
    commitChange(next, nextPos, nextPos, true, current);
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!onSaveImages) return;
    const imageFiles = extractImageFilesFromDataTransfer(e.clipboardData);
    if (imageFiles.length === 0) return;
    e.preventDefault();
    const start = e.currentTarget.selectionStart;
    const end = e.currentTarget.selectionEnd;
    const saved = await onSaveImages(imageFiles.map((file) => ({ file })));
    insertMarkdownImages(saved, start, end);
  };

  const handleEditorDrop = async (e: React.DragEvent<HTMLElement>) => {
    if (!onSaveImages) return;
    const totalFiles = e.dataTransfer?.files?.length || 0;
    if (totalFiles === 0) return;
    const imageFiles = extractImageFilesFromDataTransfer(e.dataTransfer);
    if (imageFiles.length === 0 || imageFiles.length !== totalFiles) return;
    e.preventDefault();
    e.stopPropagation();
    onClearDragOverlay?.();
    const ta = textareaRef.current;
    const start = ta?.selectionStart;
    const end = ta?.selectionEnd;
    const saved = await onSaveImages(imageFiles.map((file) => ({ file })));
    insertMarkdownImages(saved, start, end);
  };

  const handlePickImageClick = async () => {
    if (!onPickImages) return;
    const ta = textareaRef.current;
    const start = ta?.selectionStart;
    const end = ta?.selectionEnd;
    const saved = await onPickImages();
    insertMarkdownImages(saved, start, end);
  };

  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    if (!onScrollRatio) return;
    if (Date.now() < suppressScrollSyncUntilRef.current) return;
    const el = e.currentTarget;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll > 0) {
      onScrollRatio(el.scrollTop / maxScroll);
    }
  };

  return (
    <section
      className={`editor-pane ${solo ? 'solo' : ''}`}
      aria-label={msg.editor.sourceAria}
      onDrop={handleEditorDrop}
    >
      <div className="editor-toolbar">
        <div className="editor-toolbar-group">
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => prefixLine('# ')}
            title={msg.editor.h1}
          >
            <Heading1 size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => prefixLine('## ')}
            title={msg.editor.h2}
          >
            <Heading2 size={14} />
          </button>
          <div className="toolbar-sep" />
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => wrapSelection('**', '**', msg.editor.boldPlaceholder)}
            title={msg.editor.bold}
          >
            <Bold size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => wrapSelection('*', '*', msg.editor.italicPlaceholder)}
            title={msg.editor.italic}
          >
            <Italic size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => wrapSelection('`', '`', 'code')}
            title={msg.editor.inlineCode}
          >
            <Code size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => wrapSelection('[', '](https://)', msg.editor.linkPlaceholder)}
            title={msg.editor.insertLink}
          >
            <Link2 size={14} />
          </button>
          {onPickImages && (
            <button
              type="button"
              className="editor-tool-btn"
              data-action="insert-image"
              onClick={handlePickImageClick}
              title={msg.editor.insertImage}
            >
              <ImagePlus size={14} />
            </button>
          )}
          <div className="toolbar-sep" />
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => prefixLine('> ')}
            title={msg.editor.blockquote}
          >
            <Quote size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => prefixLine('- [ ] ')}
            title={msg.editor.taskList}
          >
            <CheckSquare size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => wrapSelection('\n```typescript\n', '\n```\n', msg.editor.codePlaceholder)}
            title={msg.editor.codeBlock}
          >
            <FileCode size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() =>
              wrapSelection(
                `\n| ${msg.editor.tableCol1} | ${msg.editor.tableCol2} | ${msg.editor.tableCol3} |\n| :--- | :--- | :--- |\n| `,
                ` | ${msg.editor.tableCell} | ${msg.editor.tableCell} |\n`,
                msg.editor.tableCell
              )
            }
            title={msg.editor.insertTable}
          >
            <Table size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => wrapSelection('\n$$\n', '\n$$\n', 'E = mc^2')}
            title={msg.editor.insertMath}
          >
            <Sigma size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() =>
              wrapSelection(
                `\n\`\`\`mermaid\nflowchart LR\n    A[${msg.editor.mermaidStart}] --> B[${msg.editor.mermaidProcess}] --> C[${msg.editor.mermaidDone}]\n\`\`\`\n`,
                ''
              )
            }
            title={msg.editor.insertMermaid}
          >
            <GitBranch size={14} />
          </button>
        </div>

        {solo && onChangeEditorMode && (
          <div className="editor-mode-switch" role="tablist" aria-label={msg.modes.editorModeAria}>
            <button
              type="button"
              data-editor-mode="wysiwyg"
              className={`editor-mode-btn ${editorMode === 'wysiwyg' ? 'active' : ''}`}
              onClick={() => onChangeEditorMode('wysiwyg')}
              title={msg.modes.visualTitle}
            >
              {msg.modes.visual}
            </button>
            <button
              type="button"
              data-editor-mode="source"
              className={`editor-mode-btn ${editorMode === 'source' ? 'active' : ''}`}
              onClick={() => onChangeEditorMode('source')}
              title={msg.modes.sourceTitle}
            >
              {msg.modes.source}
            </button>
          </div>
        )}
      </div>

      <textarea
        ref={textareaRef}
        className="editor-textarea"
        spellCheck={false}
        value={normalizedValue}
        onChange={(e) => commitChange(e.target.value, e.target.selectionStart, e.target.selectionEnd)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onScroll={handleScroll}
        placeholder={msg.editor.sourcePlaceholder}
      />
    </section>
  );
};
