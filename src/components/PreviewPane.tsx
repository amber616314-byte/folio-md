import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Minus, Pin, Plus, X } from 'lucide-react';
import { getMessages } from '../lib/i18n';
import { fromBase64, resolveLocalPath } from '../lib/markdown';
import { renderMermaidSafe } from '../lib/mermaidRuntime';
import { clearManualTableOverrides, evaluateAllTables } from '../lib/tableLayout';
import type { ContentWidth, ExcerptKind, FontStyle, Language, ThemeId, TocItem } from '../types';

export interface PinExcerptPayload {
  title: string;
  kind: ExcerptKind;
  html: string;
  plainText: string;
  sourceHeading: string | null;
  sourceLine: number | null;
}

interface PreviewPaneProps {
  language: Language;
  html: string;
  dirPath: string | null;
  toc: TocItem[];
  theme: ThemeId;
  fontSize: number;
  fontStyle: FontStyle;
  customFontFamily: string;
  contentWidth: ContentWidth;
  layoutKey?: string;
  findQuery: string;
  findIndex: number;
  scrollToHeadingRequest?: { id: string; token: number; instant?: boolean } | null;
  sourceJumpRequest?: { line: number; token: number } | null;
  restoreScrollRequest?: { scrollTop: number; scrollRatio: number; token: number } | null;
  onFindMatchCount: (count: number) => void;
  onActiveHeadingChange: (id: string | null) => void;
  onScrolledChange?: (isScrolled: boolean) => void;
  onScrollPositionChange?: (scrollTop: number, scrollRatio: number) => void;
  onPinExcerpt?: (excerpt: PinExcerptPayload) => void;
  onToggleTask: (sourceLine: number) => void;
  onOpenRelativeLink?: (resolvedPath: string, hash?: string) => void;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  articleRef: React.RefObject<HTMLElement | null>;
}

let mermaidRenderCounter = 0;

function clearFindMarks(root: HTMLElement) {
  const marks = root.querySelectorAll('mark.folio-find-hit');
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (parent) {
      parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
      parent.normalize();
    }
  });
}

const FIND_BLOCK_SELECTOR =
  'p, h1, h2, h3, h4, h5, h6, li, td, th, pre, dt, dd, figcaption';

/**
 * Highlights all case-insensitive phrase matches including phrases spanning inline formatting
 * (e.g. `alpha **beta**` matching `"alpha beta"`). Returns one representative <mark> per logical hit.
 */
function applyFindMarks(root: HTMLElement, query: string): HTMLElement[] {
  clearFindMarks(root);
  const trimmed = query.trim();
  if (!trimmed) return [];

  const lowerQ = trimmed.toLowerCase();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (
        parent.closest(
          'svg, math, style, script, .code-block-header, .mermaid-card-header, .katex-mathml, .table-actions, .table-width-btn, .excerpt-pin-btn'
        )
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      if (!node.nodeValue) {
        return NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  // Group text nodes by nearest block container so phrases never bridge unrelated paragraphs/cells
  const groups = new Map<Element, Text[]>();
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const block = textNode.parentElement?.closest(FIND_BLOCK_SELECTOR) || root;
    const arr = groups.get(block);
    if (arr) arr.push(textNode);
    else groups.set(block, [textNode]);
    current = walker.nextNode();
  }

  const hits: HTMLElement[] = [];

  for (const nodes of groups.values()) {
    let combined = '';
    const segments: Array<{ node: Text; start: number; end: number }> = [];
    for (const node of nodes) {
      const val = node.nodeValue || '';
      const start = combined.length;
      combined += val;
      segments.push({ node, start, end: combined.length });
    }

    const lowerCombined = combined.toLowerCase();
    const matchRanges: Array<{ start: number; end: number; matchId: number }> = [];
    let idx = lowerCombined.indexOf(lowerQ);
    let localMatchId = 0;
    while (idx !== -1) {
      matchRanges.push({ start: idx, end: idx + trimmed.length, matchId: localMatchId++ });
      idx = lowerCombined.indexOf(lowerQ, idx + trimmed.length);
    }
    if (matchRanges.length === 0) continue;

    const firstMarkByMatch = new Map<number, HTMLElement>();

    // Slice and wrap each participating Text node in DOM order
    for (const seg of segments) {
      const overlapping = matchRanges.filter((m) => m.start < seg.end && m.end > seg.start);
      if (overlapping.length === 0) continue;

      const text = seg.node.nodeValue || '';
      const frag = document.createDocumentFragment();
      let cursor = 0;

      for (const m of overlapping) {
        const localStart = Math.max(0, m.start - seg.start);
        const localEnd = Math.min(text.length, m.end - seg.start);
        if (localStart > cursor) {
          frag.appendChild(document.createTextNode(text.slice(cursor, localStart)));
        }
        const mark = document.createElement('mark');
        mark.className = 'folio-find-hit';
        mark.dataset.matchGroup = String(hits.length + m.matchId);
        mark.textContent = text.slice(localStart, localEnd);
        frag.appendChild(mark);
        if (!firstMarkByMatch.has(m.matchId)) {
          firstMarkByMatch.set(m.matchId, mark);
        }
        cursor = localEnd;
      }

      if (cursor < text.length) {
        frag.appendChild(document.createTextNode(text.slice(cursor)));
      }
      seg.node.parentNode?.replaceChild(frag, seg.node);
    }

    for (let i = 0; i < localMatchId; i++) {
      const mark = firstMarkByMatch.get(i);
      if (mark) hits.push(mark);
    }
  }

  return hits;
}

interface ZoomedDiagram {
  svgHtml: string;
  naturalWidth: number;
  naturalHeight: number;
}

const MIN_LIGHTBOX_ZOOM = 0.25;
const MAX_LIGHTBOX_ZOOM = 5;
const ZOOM_STEP = 0.25;

function prepareSvgForLightbox(svgEl: SVGElement): ZoomedDiagram {
  const clone = svgEl.cloneNode(true) as SVGElement;
  const vb = svgEl.getAttribute('viewBox');
  let naturalWidth = 0;
  let naturalHeight = 0;

  if (vb) {
    const parts = vb.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      naturalWidth = parts[2];
      naturalHeight = parts[3];
    }
  }
  if (!naturalWidth || !naturalHeight) {
    const rect = svgEl.getBoundingClientRect();
    naturalWidth = Math.max(120, Math.round(rect.width) || 400);
    naturalHeight = Math.max(80, Math.round(rect.height) || 240);
  }

  // Strip Mermaid's inline `max-width: ...` constraint so vector scaling works cleanly at any zoom
  clone.style.removeProperty('max-width');
  clone.style.removeProperty('max-height');
  clone.setAttribute('width', String(Math.round(naturalWidth)));
  clone.setAttribute('height', String(Math.round(naturalHeight)));

  return {
    svgHtml: clone.outerHTML,
    naturalWidth,
    naturalHeight,
  };
}

function truncateLabel(text: string, maxLen = 22): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function findNearestHeadingBefore(article: HTMLElement, target: Element): string | null {
  const headings = Array.from(article.querySelectorAll<HTMLElement>('h1, h2, h3, h4'));
  let nearest: string | null = null;
  for (const h of headings) {
    const rel = h.compareDocumentPosition(target);
    if (rel & Node.DOCUMENT_POSITION_FOLLOWING) {
      nearest = h.textContent?.trim() || nearest;
    } else {
      break;
    }
  }
  return nearest;
}

function extractBlockExcerpt(
  blockEl: HTMLElement,
  kind: ExcerptKind,
  article: HTMLElement,
  language: Language
): PinExcerptPayload {
  const msg = getMessages(language);
  const clone = blockEl.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.excerpt-pin-btn, .mermaid-zoom-btn, .table-width-btn, .table-actions').forEach((el) => el.remove());

  const lineAttr = blockEl.getAttribute('data-source-line');
  const parsedLine = lineAttr !== null ? Number(lineAttr) : NaN;
  const sourceLine = Number.isFinite(parsedLine) ? parsedLine : null;
  const sourceHeading = findNearestHeadingBefore(article, blockEl);
  const plainText = (clone.textContent || '').replace(/\s+\n/g, '\n').trim();

  let title = '';
  if (kind === 'code') {
    const lang = blockEl.querySelector('.code-block-lang')?.textContent?.trim() || '';
    title = sourceHeading
      ? truncateLabel(sourceHeading)
      : lang
        ? truncateLabel(`${lang.toUpperCase()} ${msg.pin.kindLabels.code}`)
        : msg.pin.kindLabels.code;
  } else if (kind === 'table') {
    const ths = Array.from(clone.querySelectorAll('thead th'))
      .map((th) => th.textContent?.trim() || '')
      .filter(Boolean)
      .slice(0, 2);
    title = sourceHeading
      ? truncateLabel(sourceHeading)
      : ths.length > 0
        ? truncateLabel(ths.join(' / '))
        : msg.pin.kindLabels.table;
  } else if (kind === 'alert') {
    const alertTitle = clone.querySelector('.folio-alert-title')?.textContent?.trim() || '';
    title = sourceHeading
      ? truncateLabel(sourceHeading)
      : truncateLabel(alertTitle || msg.pin.kindLabels.alert);
  } else {
    title = sourceHeading ? truncateLabel(sourceHeading) : msg.pin.kindLabels[kind];
  }

  return {
    title: title || msg.pin.kindLabels[kind],
    kind,
    html: clone.outerHTML,
    plainText,
    sourceHeading,
    sourceLine,
  };
}

export const PreviewPane: React.FC<PreviewPaneProps> = ({
  language,
  html,
  dirPath,
  toc,
  theme,
  fontSize,
  fontStyle,
  customFontFamily,
  contentWidth,
  layoutKey,
  findQuery,
  findIndex,
  scrollToHeadingRequest = null,
  sourceJumpRequest = null,
  restoreScrollRequest = null,
  onFindMatchCount,
  onActiveHeadingChange,
  onScrolledChange,
  onScrollPositionChange,
  onPinExcerpt,
  onToggleTask,
  onOpenRelativeLink,
  scrollContainerRef,
  articleRef,
}) => {
  const msg = getMessages(language);
  const [zoomedDiagram, setZoomedDiagram] = useState<ZoomedDiagram | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState<number>(1);
  const [lightboxPan, setLightboxPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [selectionMenu, setSelectionMenu] = useState<{ x: number; y: number } | null>(null);
  const lightboxBodyRef = useRef<HTMLDivElement>(null);
  const panOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const hitsRef = useRef<HTMLElement[]>([]);
  const lastHandledHeadingTokenRef = useRef<number>(0);
  const lastHandledSourceTokenRef = useRef<number>(0);
  const lastHandledRestoreTokenRef = useRef<number>(0);
  const jumpHighlightTimerRef = useRef<number | null>(null);
  const contentWidthRef = useRef<ContentWidth>(contentWidth);
  contentWidthRef.current = contentWidth;
  const languageRef = useRef<Language>(language);
  languageRef.current = language;
  const findQueryRef = useRef(findQuery);
  findQueryRef.current = findQuery;
  const onScrollPositionChangeRef = useRef(onScrollPositionChange);
  onScrollPositionChangeRef.current = onScrollPositionChange;
  const didMountTypographyRef = useRef(false);

  // Inject HTML, sync checkboxes, evaluate table layout, and restore search marks whenever html changes
  useEffect(() => {
    const article = articleRef.current;
    if (!article) return;

    article.innerHTML = html;

    // Ensure task-list checkbox type and checked state are faithfully synced
    article.querySelectorAll<HTMLInputElement>('input.task-list-item-checkbox').forEach((cb) => {
      cb.type = 'checkbox';
      const shouldCheck = cb.getAttribute('data-checked') === 'true' || cb.hasAttribute('checked');
      cb.checked = shouldCheck;
      cb.classList.toggle('is-checked', shouldCheck);
      if (shouldCheck) cb.setAttribute('checked', 'checked');
      else cb.removeAttribute('checked');
    });

    // Smart wide-table layout (comfortable mode uses 3-line + overflow + doc consistency; other widths follow their own rules)
    evaluateAllTables(article, contentWidthRef.current, languageRef.current);

    // Re-evaluate tables if an inline image inside a table finishes loading asynchronously
    article.querySelectorAll<HTMLImageElement>('.table-scroll table img').forEach((img) => {
      if (img.complete) return;
      img.addEventListener(
        'load',
        () => {
          if (article.isConnected) {
            evaluateAllTables(article, contentWidthRef.current, languageRef.current);
          }
        },
        { once: true }
      );
    });

    // Re-apply find highlights if search is open
    const activeQuery = findQueryRef.current;
    if (activeQuery.trim()) {
      hitsRef.current = applyFindMarks(article, activeQuery);
      onFindMatchCount(hitsRef.current.length);
    } else {
      hitsRef.current = [];
      onFindMatchCount(0);
    }
  }, [html]);

  // Deterministic heading jump that runs right after PreviewPane mounts and injects `html`
  useEffect(() => {
    if (!scrollToHeadingRequest) return;
    if (scrollToHeadingRequest.token === lastHandledHeadingTokenRef.current) return;
    const article = articleRef.current;
    const container = scrollContainerRef.current;
    if (!article || !container) return;

    const target = article.querySelector<HTMLElement>(`[id="${CSS.escape(scrollToHeadingRequest.id)}"]`);
    if (!target) return;

    lastHandledHeadingTokenRef.current = scrollToHeadingRequest.token;
    const targetTop =
      target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 20;
    if (scrollToHeadingRequest.instant) {
      container.scrollTo({ top: Math.max(0, targetTop), behavior: 'instant' });
    } else {
      container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }
  }, [scrollToHeadingRequest, html, articleRef, scrollContainerRef]);

  // Lazy-load & render Mermaid diagrams only when the document actually contains Mermaid blocks
  // Separating this from DOM injection also makes theme switches instant on non-Mermaid documents.
  useEffect(() => {
    const article = articleRef.current;
    if (!article) return;

    const mermaidNodes = Array.from(
      article.querySelectorAll<HTMLElement>('.mermaid-canvas[data-mermaid-b64]')
    );
    if (mermaidNodes.length === 0) return;

    let cancelled = false;
    const runId = ++mermaidRenderCounter;

    (async () => {
      for (let i = 0; i < mermaidNodes.length; i++) {
        if (cancelled) return;
        const el = mermaidNodes[i];
        const b64 = el.getAttribute('data-mermaid-b64') || '';
        const code = fromBase64(b64);
        try {
          const svg = await renderMermaidSafe(`folio-mmd-${runId}-${i}`, code, theme);
          if (!cancelled) {
            el.innerHTML = svg;
          }
        } catch (err) {
          if (!cancelled) {
            const errMsg = err instanceof Error ? err.message : String(err);
            const prefix = getMessages(languageRef.current).preview.mermaidErrorPrefix;
            el.innerHTML = `<div class="mermaid-error">${prefix}\n${errMsg.replace(
              /</g,
              '&lt;'
            )}</div>`;
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [html, theme]);

  // Reset manual per-table width overrides when the user switches the global reading width mode
  useEffect(() => {
    const article = articleRef.current;
    if (!article) return;
    clearManualTableOverrides(article);
  }, [contentWidth]);

  // Re-evaluate table expansion when typography, reading width, or pane layout changes
  useEffect(() => {
    if (!didMountTypographyRef.current) {
      didMountTypographyRef.current = true;
      return;
    }
    const article = articleRef.current;
    if (!article) return;

    const timer = window.setTimeout(() => {
      if (article.isConnected) {
        evaluateAllTables(article, contentWidthRef.current, languageRef.current);
      }
    }, 0);

    return () => {
      window.clearTimeout(timer);
    };
  }, [fontSize, fontStyle, customFontFamily, contentWidth, language, layoutKey]);

  // Re-evaluate once after initial web fonts finish loading, and whenever container width changes
  useEffect(() => {
    const article = articleRef.current;
    if (!article) return;

    let fontCancelled = false;
    if (document.fonts && document.fonts.status !== 'loaded') {
      document.fonts.ready.then(() => {
        if (!fontCancelled && article.isConnected) {
          evaluateAllTables(article, contentWidthRef.current, languageRef.current);
        }
      });
    }

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        fontCancelled = true;
      };
    }

    const container = scrollContainerRef.current || article.parentElement || article;
    let lastWidth = container.clientWidth;
    let resizeTimer = 0;

    const triggerReevaluate = () => {
      const nextWidth = container.clientWidth;
      if (Math.abs(nextWidth - lastWidth) < 2) return;
      lastWidth = nextWidth;
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = 0;
        if (article.isConnected) {
          evaluateAllTables(article, contentWidthRef.current, languageRef.current);
        }
      }, 0);
    };

    const observer = new ResizeObserver(triggerReevaluate);
    observer.observe(container);
    if (article !== container) {
      observer.observe(article);
    }
    window.addEventListener('resize', triggerReevaluate);
    return () => {
      fontCancelled = true;
      if (resizeTimer) window.clearTimeout(resizeTimer);
      observer.disconnect();
      window.removeEventListener('resize', triggerReevaluate);
    };
  }, [scrollContainerRef]);

  // Apply find highlights when query changes
  useEffect(() => {
    const article = articleRef.current;
    if (!article) return;
    hitsRef.current = applyFindMarks(article, findQuery);
    onFindMatchCount(hitsRef.current.length);
  }, [findQuery]);

  // Scroll to current match hit (highlighting all <mark> spans sharing the same matchGroup)
  useEffect(() => {
    const article = articleRef.current;
    const hits = hitsRef.current;
    if (article) {
      article.querySelectorAll('mark.folio-find-hit.current').forEach((m) => m.classList.remove('current'));
    } else {
      hits.forEach((h) => h.classList.remove('current'));
    }
    if (hits.length > 0 && findIndex >= 0 && findIndex < hits.length) {
      const target = hits[findIndex];
      const group = target.dataset.matchGroup;
      if (article && group !== undefined) {
        article
          .querySelectorAll(`mark.folio-find-hit[data-match-group="${CSS.escape(group)}"]`)
          .forEach((m) => m.classList.add('current'));
      } else {
        target.classList.add('current');
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [findIndex, findQuery]);

  // Scroll-spy for TOC headings & topbar border (zero React re-renders unless active heading or scrolled state changes)
  useEffect(() => {
    const container = scrollContainerRef.current;
    const article = articleRef.current;
    if (!container || !article) {
      onActiveHeadingChange(null);
      return;
    }

    const headings =
      toc.length > 0
        ? Array.from(article.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id]'))
        : [];
    if (headings.length === 0) {
      onActiveHeadingChange(null);
    }

    let rafId = 0;
    let lastScrolled: boolean | null = null;
    let lastHeadingId: string | null = null;

    const updateActive = () => {
      const nextScrolled = container.scrollTop > 12;
      if (nextScrolled !== lastScrolled) {
        lastScrolled = nextScrolled;
        onScrolledChange?.(nextScrolled);
      }

      if (headings.length === 0) return;
      const containerTop = container.getBoundingClientRect().top;
      let currentId = headings[0].id;
      for (let i = 0; i < headings.length; i++) {
        if (headings[i].getBoundingClientRect().top - containerTop <= 88) {
          currentId = headings[i].id;
        } else {
          break;
        }
      }
      if (currentId !== lastHeadingId) {
        lastHeadingId = currentId;
        onActiveHeadingChange(currentId);
      }
    };

    const handleScroll = () => {
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      const ratio = maxScroll > 0 ? container.scrollTop / maxScroll : 0;
      onScrollPositionChangeRef.current?.(container.scrollTop, ratio);
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        updateActive();
      });
    };

    updateActive();
    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      container.removeEventListener('scroll', handleScroll);
    };
  }, [html, toc]);

  // Restore saved reading scroll position when reopening a session tab
  useEffect(() => {
    if (!restoreScrollRequest) return;
    if (restoreScrollRequest.token === lastHandledRestoreTokenRef.current) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    lastHandledRestoreTokenRef.current = restoreScrollRequest.token;
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    if (maxScroll <= 0) return;
    const targetTop =
      restoreScrollRequest.scrollRatio > 0
        ? Math.round(restoreScrollRequest.scrollRatio * maxScroll)
        : restoreScrollRequest.scrollTop;
    const clamped = Math.max(0, Math.min(maxScroll, targetTop));
    container.scrollTo({ top: clamped, behavior: 'instant' as ScrollBehavior });
  }, [restoreScrollRequest, html, scrollContainerRef]);

  // Precise "Back to Source" block jump + warm highlight pulse
  useEffect(() => {
    if (!sourceJumpRequest) return;
    if (sourceJumpRequest.token === lastHandledSourceTokenRef.current) return;
    const container = scrollContainerRef.current;
    const article = articleRef.current;
    if (!container || !article) return;

    lastHandledSourceTokenRef.current = sourceJumpRequest.token;
    const targetLine = sourceJumpRequest.line;
    const candidates = Array.from(article.querySelectorAll<HTMLElement>('[data-source-line]'));
    if (candidates.length === 0) return;

    let best: HTMLElement | null = null;
    let bestLine = -1;
    for (const el of candidates) {
      const l = Number(el.getAttribute('data-source-line'));
      if (!Number.isFinite(l)) continue;
      if (l === targetLine) {
        best = el;
        bestLine = l;
        break;
      }
      if (l < targetLine && l >= bestLine) {
        best = el;
        bestLine = l;
      }
    }
    if (!best) best = candidates[0];

    const containerRect = container.getBoundingClientRect();
    const targetRect = best.getBoundingClientRect();
    const offsetTop = Math.max(0, container.scrollTop + (targetRect.top - containerRect.top) - Math.min(120, container.clientHeight * 0.22));
    container.scrollTo({ top: offsetTop, behavior: 'instant' as ScrollBehavior });

    article.querySelectorAll('.excerpt-jump-highlight').forEach((el) => el.classList.remove('excerpt-jump-highlight'));
    best.classList.add('excerpt-jump-highlight');
    if (jumpHighlightTimerRef.current) window.clearTimeout(jumpHighlightTimerRef.current);
    const highlighted = best;
    jumpHighlightTimerRef.current = window.setTimeout(() => {
      highlighted.classList.remove('excerpt-jump-highlight');
    }, 1800);
  }, [sourceJumpRequest, html, scrollContainerRef, articleRef]);

  useEffect(() => {
    if (!selectionMenu) return;
    const dismiss = () => setSelectionMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('mousedown', dismiss);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', dismiss);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [selectionMenu]);

  const computeFitZoom = useCallback((diagram: ZoomedDiagram): number => {
    const body = lightboxBodyRef.current;
    const stageW = (body?.clientWidth || Math.min(window.innerWidth * 0.92, 1320)) - 72;
    const stageH = (body?.clientHeight || Math.min(window.innerHeight * 0.86, 880) - 52) - 72;
    if (stageW <= 0 || stageH <= 0) return 1;
    const fitW = stageW / diagram.naturalWidth;
    const fitH = stageH / diagram.naturalHeight;
    const rawFit = Math.min(fitW, fitH);
    // For compact diagrams, enlarge cleanly up to 2.25x so opening Zoom always feels genuinely larger
    const target = rawFit >= 1 ? Math.min(rawFit * 0.82, 2.25) : Math.max(rawFit, MIN_LIGHTBOX_ZOOM);
    return Math.round(Math.max(MIN_LIGHTBOX_ZOOM, Math.min(MAX_LIGHTBOX_ZOOM, target)) * 20) / 20;
  }, []);

  const handleFitLightbox = useCallback(() => {
    if (!zoomedDiagram) return;
    setLightboxZoom(computeFitZoom(zoomedDiagram));
    setLightboxPan({ x: 0, y: 0 });
  }, [zoomedDiagram, computeFitZoom]);

  const handleResetActualLightbox = useCallback(() => {
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
  }, []);

  const stepLightboxZoom = useCallback((delta: number) => {
    setLightboxZoom((prev) => {
      const next = Math.round((prev + delta) * 100) / 100;
      return Math.max(MIN_LIGHTBOX_ZOOM, Math.min(MAX_LIGHTBOX_ZOOM, next));
    });
  }, []);

  // Bind Esc / + / - / 0 keyboard shortcuts while lightbox is open
  useEffect(() => {
    if (!zoomedDiagram) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setZoomedDiagram(null);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        stepLightboxZoom(ZOOM_STEP);
      } else if (e.key === '-') {
        e.preventDefault();
        stepLightboxZoom(-ZOOM_STEP);
      } else if (e.key === '0') {
        e.preventDefault();
        handleFitLightbox();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [zoomedDiagram, stepLightboxZoom, handleFitLightbox]);

  const handleLightboxWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setLightboxZoom((prev) =>
      Math.max(MIN_LIGHTBOX_ZOOM, Math.min(MAX_LIGHTBOX_ZOOM, Math.round(prev * factor * 100) / 100))
    );
  };

  const handleLightboxPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsPanning(true);
    panOriginRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: lightboxPan.x,
      panY: lightboxPan.y,
    };
  };

  const handleLightboxPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panOriginRef.current) return;
    const dx = e.clientX - panOriginRef.current.x;
    const dy = e.clientY - panOriginRef.current.y;
    setLightboxPan({
      x: panOriginRef.current.panX + dx,
      y: panOriginRef.current.panY + dy,
    });
  };

  const handleLightboxPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panOriginRef.current) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if not captured
    }
    panOriginRef.current = null;
    setIsPanning(false);
  };

  // Delegated interactions: pin excerpt, table width, copy code, zoom mermaid, toggle task list, open links
  const handleArticleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;

    // 0. Pin to Desktop Excerpt button
    const pinBtn = target.closest<HTMLButtonElement>('.excerpt-pin-btn[data-pin-kind]');
    if (pinBtn) {
      e.preventDefault();
      e.stopPropagation();
      const article = articleRef.current;
      const kind = pinBtn.getAttribute('data-pin-kind') as ExcerptKind | null;
      const blockEl = pinBtn.closest<HTMLElement>(
        '.code-block-card, .mermaid-card, .table-scroll, .katex-block, .folio-alert'
      );
      if (article && kind && blockEl && onPinExcerpt) {
        onPinExcerpt(extractBlockExcerpt(blockEl, kind, article, languageRef.current));
      }
      return;
    }

    // 1. Table width breakout toggle
    const tableWidthBtn = target.closest<HTMLButtonElement>('.table-width-btn');
    if (tableWidthBtn) {
      const wrap = tableWidthBtn.closest<HTMLElement>('.table-scroll');
      const article = articleRef.current;
      if (wrap && article) {
        const currentlyWide = wrap.classList.contains('is-wide-table');
        wrap.dataset.userTableWidth = currentlyWide ? 'compact' : 'wide';
        evaluateAllTables(article, contentWidthRef.current, languageRef.current);
      }
      return;
    }

    // 2. Copy button
    const copyBtn = target.closest<HTMLButtonElement>('.code-copy-btn[data-copy-b64]');
    if (copyBtn) {
      const b64 = copyBtn.getAttribute('data-copy-b64') || '';
      const raw = fromBase64(b64);
      const currentMsg = getMessages(languageRef.current);
      navigator.clipboard?.writeText(raw).then(() => {
        const orig = copyBtn.textContent;
        copyBtn.textContent = currentMsg.common.copied;
        copyBtn.classList.add('copied');
        setTimeout(() => {
          copyBtn.textContent = orig || currentMsg.common.copy;
          copyBtn.classList.remove('copied');
        }, 1500);
      });
      return;
    }

    // 2. Mermaid zoom button
    const zoomBtn = target.closest<HTMLButtonElement>('.mermaid-zoom-btn');
    if (zoomBtn) {
      const card = zoomBtn.closest('.mermaid-card');
      const svgEl = card?.querySelector<SVGElement>('.mermaid-canvas svg');
      if (svgEl) {
        const prepared = prepareSvgForLightbox(svgEl);
        setLightboxZoom(computeFitZoom(prepared));
        setLightboxPan({ x: 0, y: 0 });
        setZoomedDiagram(prepared);
      }
      return;
    }

    // 3. Task list checkbox toggle
    const checkbox = target.closest<HTMLInputElement>('input.task-list-item-checkbox[data-task-line]');
    if (checkbox) {
      e.preventDefault();
      onToggleTask(Number(checkbox.dataset.taskLine));
      return;
    }

    // 4. Links
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    if (anchor) {
      const href = anchor.getAttribute('href') || '';
      if (href.startsWith('#')) {
        e.preventDefault();
        const targetId = decodeURIComponent(href.slice(1));
        const dest = articleRef.current?.querySelector(`[id="${CSS.escape(targetId)}"]`);
        dest?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (/^(https?:|mailto:)/i.test(href)) {
        e.preventDefault();
        if (window.folioAPI) {
          window.folioAPI.openExternal(href);
        } else {
          window.open(href, '_blank', 'noopener');
        }
      } else if (dirPath && onOpenRelativeLink && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
        e.preventDefault();
        const hashIdx = href.indexOf('#');
        const pathPart = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
        const hashPart = hashIdx >= 0 ? href.slice(hashIdx + 1) : undefined;
        if (pathPart) {
          const resolved = resolveLocalPath(dirPath, pathPart);
          onOpenRelativeLink(resolved, hashPart);
        }
      }
    }
  };

  const handleArticleContextMenu = (e: React.MouseEvent<HTMLElement>) => {
    if (!onPinExcerpt) return;
    const article = articleRef.current;
    const sel = window.getSelection();
    if (!article || !sel || sel.isCollapsed || !sel.toString().trim()) return;
    if (!article.contains(sel.anchorNode) || !article.contains(sel.focusNode)) return;
    e.preventDefault();
    const menuW = 196;
    const menuH = 40;
    const x = Math.min(e.clientX, window.innerWidth - menuW - 10);
    const y = Math.min(e.clientY, window.innerHeight - menuH - 10);
    setSelectionMenu({ x: Math.max(8, x), y: Math.max(8, y) });
  };

  const handlePinSelection = () => {
    setSelectionMenu(null);
    const article = articleRef.current;
    const sel = window.getSelection();
    if (!article || !sel || sel.isCollapsed || !onPinExcerpt) return;
    const plainText = sel.toString().trim();
    if (!plainText) return;

    const range = sel.getRangeAt(0);
    const containerEl =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement;
    const lineHost = containerEl?.closest<HTMLElement>('[data-source-line]') || null;
    const parsedLine = lineHost ? Number(lineHost.getAttribute('data-source-line')) : NaN;
    const sourceLine = Number.isFinite(parsedLine) ? parsedLine : null;
    const sourceHeading = lineHost ? findNearestHeadingBefore(article, lineHost) : null;

    const wrapper = document.createElement('div');
    wrapper.appendChild(range.cloneContents());
    wrapper.querySelectorAll('.excerpt-pin-btn, .mermaid-zoom-btn, .table-width-btn, .table-actions').forEach((el) => el.remove());

    const htmlOut = wrapper.innerHTML.trim() || `<p>${plainText}</p>`;
    const firstLine = plainText.split(/\r?\n/)[0] || plainText;
    onPinExcerpt({
      title: truncateLabel(firstLine, 20) || msg.pin.kindLabels.selection,
      kind: 'selection',
      html: htmlOut,
      plainText,
      sourceHeading,
      sourceLine,
    });
    sel.removeAllRanges();
  };

  return (
    <>
      <section
        className="preview-pane"
        ref={scrollContainerRef}
        aria-label={msg.preview.ariaLabel}
      >
        <div className="preview-container">
          <article
            ref={articleRef}
            className="md-body"
            style={{ fontSize: `${fontSize}px` }}
            onClick={handleArticleClick}
            onContextMenu={handleArticleContextMenu}
          />
        </div>
      </section>

      {selectionMenu && (
        <div
          className="selection-pin-menu"
          style={{ left: `${selectionMenu.x}px`, top: `${selectionMenu.y}px` }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="selection-pin-btn"
            data-action="pin-selection"
            onClick={handlePinSelection}
          >
            <Pin size={13} strokeWidth={1.75} />
            <span>{msg.preview.pinSelection}</span>
          </button>
        </div>
      )}

      {zoomedDiagram && (
        <div
          className="lightbox-backdrop"
          onClick={() => setZoomedDiagram(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="lightbox-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-header">
              <span>{msg.preview.mermaidLightboxTitle}</span>
              <div className="lightbox-controls">
                <button
                  type="button"
                  className="icon-btn"
                  data-lightbox-action="zoom-out"
                  onClick={() => stepLightboxZoom(-ZOOM_STEP)}
                  title={msg.preview.zoomOutTitle}
                  disabled={lightboxZoom <= MIN_LIGHTBOX_ZOOM}
                >
                  <Minus size={14} />
                </button>
                <button
                  type="button"
                  className="lightbox-zoom-pill"
                  data-lightbox-action="zoom-reset"
                  onClick={handleFitLightbox}
                  title={msg.preview.zoomFit}
                >
                  {Math.round(lightboxZoom * 100)}%
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  data-lightbox-action="zoom-in"
                  onClick={() => stepLightboxZoom(ZOOM_STEP)}
                  title={msg.preview.zoomInTitle}
                  disabled={lightboxZoom >= MAX_LIGHTBOX_ZOOM}
                >
                  <Plus size={14} />
                </button>
                <button
                  type="button"
                  className="lightbox-action-btn"
                  data-lightbox-action="zoom-fit"
                  onClick={handleFitLightbox}
                >
                  {msg.preview.zoomFit}
                </button>
                <button
                  type="button"
                  className="lightbox-action-btn"
                  data-lightbox-action="zoom-actual"
                  onClick={handleResetActualLightbox}
                >
                  {msg.preview.zoomActual}
                </button>
                <span className="lightbox-divider" aria-hidden="true" />
                <button
                  type="button"
                  className="icon-btn"
                  data-lightbox-action="close"
                  onClick={() => setZoomedDiagram(null)}
                  title={msg.common.close}
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            <div
              ref={lightboxBodyRef}
              className={`lightbox-body ${isPanning ? 'is-panning' : ''}`}
              onWheel={handleLightboxWheel}
              onPointerDown={handleLightboxPointerDown}
              onPointerMove={handleLightboxPointerMove}
              onPointerUp={handleLightboxPointerUp}
              onPointerCancel={handleLightboxPointerUp}
            >
              <div
                className="lightbox-stage"
                style={{
                  transform: `translate(${lightboxPan.x}px, ${lightboxPan.y}px) scale(${lightboxZoom})`,
                }}
                dangerouslySetInnerHTML={{ __html: zoomedDiagram.svgHtml }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};
