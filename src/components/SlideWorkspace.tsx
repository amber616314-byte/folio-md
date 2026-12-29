import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ChevronLeft, ChevronRight, Download, FilePlus2, LayoutTemplate,
  PanelLeftClose, PanelLeftOpen, Play, Plus, RefreshCw, X,
} from 'lucide-react';
import { EditorPane, type EditorPaneProps } from './EditorPane';
import { extractImageFilesFromDataTransfer, formatMarkdownImage } from '../lib/editorImages';
import {
  insertSlide, parseSlides, setSlideLayout, setSlideTheme, slideAt, slideLayouts, slideThemes,
  type Deck, type SlideEdit, type SlideLayout, type SlideTheme,
} from '../lib/slides';
import type { RenderedSlide } from '../lib/slideRender';
import { assembleSlides, paginateSection, type SlidePart } from '../lib/slidePagination';
import { slideText } from '../lib/slideText';
import type { Language } from '../types';
import '../styles/slideWorkspace.css';

interface Props extends Omit<EditorPaneProps, 'solo'> {
  dirPath: string | null;
  initialCursor: number;
  rememberCursor: (offset: number) => void;
  onNewDeck: () => void;
  onExport: () => void;
  exporting: boolean;
}

function useRenderedSlides(deck: Deck, dir: string | null, language: Language, retry: number) {
  const keys = useMemo(() => {
    const references = JSON.stringify(deck.pages[0]?.references ?? {});
    return deck.pages.map((p, i) => references + JSON.stringify(
      [i === 0, deck.theme, p.layout, p.source, p.right, dir, language, retry]
    ));
  }, [deck, dir, language, retry]);
  const [ready, setReady] = useState(() => new Map<string, SlidePart[]>());
  useEffect(() => {
    let stale = false;
    const next = new Map<string, SlidePart[]>();
    const pending = new Set<string>();
    for (const [i, key] of keys.entries()) {
      const previous = ready.get(key);
      if (previous) {
        next.set(key, previous);
        continue;
      }
      if (pending.has(key)) continue;
      pending.add(key);
      const page = deck.pages[i];
      paginateSection(page, i === 0, deck.theme, dir, language, () => stale)
        .catch((): SlidePart[] => [{
          from: 0, to: page.source.length, measured: { content: '', layout: page.layout, issue: 'error' },
        }])
        .then(parts => {
          if (stale) return;
          next.set(key, parts);
          setReady(new Map(next));
        });
    }
    if (!pending.size && ready.size !== next.size) setReady(next);
    return () => { stale = true; };
  }, [keys]);

  return useMemo(() => assembleSlides(deck, keys.map(k => ready.get(k))), [deck, keys, ready]);
}

const SlideFrame = memo(function SlideFrame({ result }: { result?: RenderedSlide }) {
  return (
    <div className="slide-frame" aria-busy={!result}>
      {result?.html && (
        <div className="slide-scale" inert dangerouslySetInnerHTML={{ __html: result.html }} />
      )}
    </div>
  );
});

export default function SlideWorkspace({
  dirPath, initialCursor, rememberCursor, onNewDeck, onExport, exporting, ...editor
}: Props) {
  const { value, language, onChange } = editor;
  const msg = slideText[language];
  const sections = useMemo(() => parseSlides(value), [value]);
  const [cursor, setCursor] = useState(() => Math.min(initialCursor, value.length));
  const [selection, setSelection] = useState<EditorPaneProps['selectionRequest']>({ start: cursor, end: cursor });
  const [retry, setRetry] = useState(0);
  const { deck, results } = useRenderedSlides(sections, dirPath, language, retry);
  const [sourceVisible, setSourceVisible] = useState(true);
  const [showCursor, setShowCursor] = useState<number | null>(null);
  const [windowed, setWindowed] = useState(false);
  const [controls, setControls] = useState(true);
  const hideTimer = useRef<number | undefined>(undefined);
  const show = useRef<HTMLDivElement>(null);
  const playing = useRef(false);
  const nav = useRef<HTMLDivElement>(null);
  const total = deck.pages.length;
  const active = slideAt(deck.pages, cursor);
  const page = deck.pages[active];
  const result = results[active];
  const presenting = showCursor !== null;
  const current = showCursor === null ? active : slideAt(deck.pages, showCursor);
  const setShowIndex = (index: number) => setShowCursor(deck.pages[index].focus);
  const bound = (i: number) => Math.min(total - 1, Math.max(0, i));

  const moveCursor = (position: number) => {
    setCursor(position);
    rememberCursor(position);
  };
  const jump = (index: number, focus = true) => {
    const start = deck.pages[bound(index)].focus;
    moveCursor(start);
    setSelection({ start, end: start, focus: focus && sourceVisible });
  };
  const change = ({ text, start, end }: SlideEdit) => {
    onChange(text);
    moveCursor(start);
    setSelection({ start, end, focus: sourceVisible });
  };
  const addPage = () => change(insertSlide(value, deck, active, msg.pageTitle));

  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, total]);
  useEffect(() => {
    if (editor.findQuery) setSourceVisible(true);
  }, [editor.findQuery]);
  useEffect(() => {
    if (cursor > value.length) moveCursor(value.length);
  }, [value.length, cursor]);

  const dropImages = async (event: React.DragEvent) => {
    if (!editor.onSaveImages) return;
    const images = extractImageFilesFromDataTransfer(event.dataTransfer);
    if (!images.length || images.length !== event.dataTransfer.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    editor.onClearDragOverlay?.();
    const saved = await editor.onSaveImages(images.map(file => ({ file })));
    if (!saved.length || editor.getTabContent(editor.tabId) !== value) return;
    const markdown = saved.map(image => formatMarkdownImage(image.relativePath, image.alt)).join('\n\n');
    const prefix = value.slice(0, page.end) + '\n\n' + markdown;
    change({ text: prefix + '\n\n' + value.slice(page.end), start: prefix.length, end: prefix.length });
  };

  const revealControls = () => {
    setControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControls(false), 2200);
  };

  const leaveFullscreen = async (element: HTMLDivElement) => {
    const native = window.folioAPI?.setPresentationFullscreen;
    if (native) await native(false);
    else if (document.fullscreenElement === element) await document.exitFullscreen();
  };

  const startShow = async (fromCursor: boolean) => {
    const element = show.current;
    if (!element || playing.current) return;
    playing.current = true;
    setWindowed(false);
    setShowCursor(fromCursor ? cursor : deck.pages[0].focus);
    revealControls();
    try {
      const native = window.folioAPI?.setPresentationFullscreen;
      if (native) await native(true);
      else await element.requestFullscreen();
      // Esc can arrive before the OS acknowledges the fullscreen request.
      if (!playing.current) await leaveFullscreen(element);
      else element.focus({ preventScroll: true });
    } catch {
      if (playing.current) setWindowed(true);
    }
  };

  const stopShow = () => {
    if (!playing.current) return;
    playing.current = false;
    setShowCursor(null);
    clearTimeout(hideTimer.current);
    if (show.current) void leaveFullscreen(show.current);
    jump(current);
  };

  useEffect(() => {
    if (!presenting) return;
    const end = () => { if (!document.fullscreenElement) stopShow(); };
    document.addEventListener('fullscreenchange', end);
    return () => document.removeEventListener('fullscreenchange', end);
  });
  useEffect(() => {
    const element = show.current;
    return () => {
      clearTimeout(hideTimer.current);
      if (element && playing.current) {
        playing.current = false;
        void leaveFullscreen(element);
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return;
      const key = event.key;
      if (!presenting) {
        if (event.target instanceof Element && event.target.closest('.palette-backdrop, .popover-menu, .find-bar')) return;
        if (key === 'F5' && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          void startShow(event.shiftKey);
        } else if (event.ctrlKey || event.metaKey) {
          if (key === 'Enter') {
            event.preventDefault();
            addPage();
          } else if (key === '\\') {
            event.preventDefault();
            event.stopPropagation();
            setSourceVisible(v => !v);
          }
        }
        return;
      }
      event.stopPropagation();
      if (key === 'Tab' || (event.target instanceof HTMLButtonElement && (key === 'Enter' || key === ' '))) {
        revealControls();
        return;
      }
      event.preventDefault();
      if (key === 'Escape') stopShow();
      else if (key === 'Home') setShowIndex(0);
      else if (key === 'End') setShowIndex(total - 1);
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(key) || (key === ' ' && event.shiftKey)) setShowIndex(bound(current - 1));
      else if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(key)) setShowIndex(bound(current + 1));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const pageControls = (index: number, go: (next: number) => void) => (
    <>
      <button type="button" title={msg.prev} disabled={index === 0} onClick={() => go(index - 1)}>
        <ChevronLeft size={16} />
      </button>
      <span className="slide-count" title={deck.manual ? msg.manualPages : msg.smartPages}>{index + 1} / {total}</span>
      <button type="button" title={msg.next} disabled={index === total - 1} onClick={() => go(index + 1)}>
        <ChevronRight size={16} />
      </button>
    </>
  );

  const layoutHint = page.layout === 'columns' ? msg.columnsHint : page.layout === 'image' && result?.layout !== 'image'
    ? msg.addImage : msg.layout;

  return (
    <section className="slide-workspace" aria-label={msg.deck} onDrop={dropImages}>
      <aside className="slide-sidebar" aria-label={msg.pages}>
        <div className="slide-add-row">
          <button type="button" className="icon-btn" data-slide-action="add" title={msg.newPageHint + ' (Ctrl+Enter)'} onClick={addPage}>
            <Plus size={15} /> {msg.newPage}
          </button>
          <button type="button" className="icon-btn" data-slide-action="new" title={msg.newDeck + ' (Ctrl+N)'} onClick={onNewDeck}>
            <FilePlus2 size={15} />
          </button>
        </div>
        <div className="slide-list" ref={nav}>
          {deck.pages.map((_, i) => {
            const issue = results[i]?.issue;
            const label = [msg.page(i + 1), results[i]?.title, issue && msg[issue]].filter(Boolean).join(' · ');
            return (
              <button
                key={i} type="button" className="slide-thumb" aria-current={i === active ? 'page' : undefined}
                aria-label={label} title={label} onClick={() => jump(i)}
              >
                <span className="slide-number">{i + 1}</span>
                <SlideFrame result={results[i]} />
                {issue && <AlertTriangle className="slide-issue-icon" size={14} />}
              </button>
            );
          })}
        </div>
      </aside>
      <div className="slide-studio">
        <div className="slide-tools">
          <button type="button" className="icon-btn" title={sourceVisible ? msg.hideSource : msg.showSource}
            data-slide-action="source" aria-pressed={sourceVisible} onClick={() => setSourceVisible(v => !v)}>
            {sourceVisible ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </button>
          <span className="toolbar-sep" />
          <label className="slide-choice" title={msg.theme}>
            <span className="slide-swatch" data-swatch={deck.theme} />
            <span className="slide-label">{msg.theme}</span>
            <select aria-label={msg.theme} data-slide-action="theme" value={deck.theme}
              onChange={e => change(setSlideTheme(value, deck, cursor, e.target.value as SlideTheme))}>
              {slideThemes.map(t => <option key={t} value={t}>{msg.themes[t]}</option>)}
            </select>
          </label>
          <label className="slide-choice" title={layoutHint}>
            <LayoutTemplate size={15} />
            <span className="slide-label">{msg.layout}</span>
            <select aria-label={msg.layout} data-slide-action="layout" value={page.layout}
              onChange={e => change(setSlideLayout(value, page, cursor, e.target.value as SlideLayout))}>
              {slideLayouts.map(layout => <option key={layout} value={layout}>{msg.layouts[layout]}</option>)}
            </select>
          </label>
          <div className="slide-actions">
            <button type="button" className="icon-btn" data-slide-action="pdf" title={msg.pdfHint} onClick={onExport} disabled={exporting}>
              <Download size={15} /> {exporting ? msg.exporting : msg.pdf}
            </button>
            <button type="button" className="icon-btn primary" data-slide-action="present" title={msg.play} onClick={() => void startShow(true)}>
              <Play size={14} /> {msg.present}
            </button>
          </div>
        </div>
        <div className="slide-workarea">
          <div className="slide-source" hidden={!sourceVisible}>
            <EditorPane {...editor} solo onCursorChange={moveCursor} selectionRequest={selection} />
          </div>
          <div className="slide-preview" aria-label={msg.preview}>
            <div className="slide-preview-top">
              <span>16∶9</span>
              <div className="slide-controls">{pageControls(active, jump)}</div>
              <span>{result && msg.layouts[result.layout]}</span>
            </div>
            <div className="slide-mat">
              <SlideFrame result={result} />
            </div>
            <div className="slide-hint" role="status">
              {result?.issue ? (
                <div className="slide-issue">
                  <AlertTriangle size={15} />
                  <span>{msg.page(active + 1)} · {msg[result.issue]}</span>
                  {result.issue !== 'overflow' && (
                    <button type="button" className="icon-btn" title={msg.retry} onClick={() => setRetry(v => v + 1)}>
                      <RefreshCw size={14} />
                    </button>
                  )}
                </div>
              ) : !result ? msg.loading : page.continuation ? msg.continuation : null}
            </div>
          </div>
        </div>
      </div>
      <div
        ref={show} className="slide-show" hidden={!presenting} role="dialog" aria-label={msg.present}
        tabIndex={-1} aria-modal="true" onPointerMove={revealControls} data-controls={controls}
      >
        {presenting && <>
          <div className="slide-mat" onClick={() => setShowIndex(bound(current + 1))}
            onContextMenu={e => { e.preventDefault(); setShowIndex(bound(current - 1)); }}>
            {results[current] ? <SlideFrame result={results[current]} /> : <span>{msg.loading}</span>}
          </div>
          {results[current]?.issue && <div className="slide-show-warning">{msg[results[current].issue!]}</div>}
          {windowed && controls && <div className="slide-show-warning">{msg.fallback}</div>}
          <div className="slide-controls" onFocus={revealControls}>
            {pageControls(current, setShowIndex)}
            <button type="button" title={msg.exit} data-slide-action="exit" onClick={stopShow}><X size={17} /></button>
          </div>
        </>}
      </div>
    </section>
  );
}
