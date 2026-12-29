import MarkdownIt from 'markdown-it';
import taskLists from 'markdown-it-task-lists';
import footnote from 'markdown-it-footnote';
import hljs from 'highlight.js/lib/common';
import powershell from 'highlight.js/lib/languages/powershell';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import katex from 'katex';
import DOMPurify from 'dompurify';
import { getMessages } from './i18n';
import { toFolioFileUrl } from './mediaUrl';
import type { Language, TocItem } from '../types';

hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('dockerfile', dockerfile);

function toBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function fromBase64(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Allows safe absolute URLs (http, https, mailto, tel, data:image/*, blob, folio-file, file),
 * hash anchors (#...), and relative paths (e.g. beta.md, ./docs/ch2.md) while blocking
 * executable schemes such as javascript:, vbscript:, and data:text/html.
 */
export const SAFE_URI_REGEXP =
  /^(?:(?:https?|mailto|tel|blob|folio-file|file):|data:image\/|#|(?![\s\u0000-\u0020]*[a-zA-Z][a-zA-Z0-9+.-]*:))/i;

export function resolveLocalPath(baseDir: string, relPath: string): string {
  // Strip optional query string (?...) only, preserving literal '#' in local filenames like "figure #1.png"
  // (Document link callers split "#heading" anchors explicitly before calling resolveLocalPath.)
  let cleanPath = relPath.split('?')[0];
  try {
    cleanPath = decodeURIComponent(cleanPath);
  } catch {
    // Keep raw path if percent-encoding is malformed (e.g. literal % in filename)
  }
  const cleanRel = cleanPath.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(cleanRel) || cleanRel.startsWith('/')) {
    return cleanRel;
  }
  const baseParts = baseDir.replace(/\\/g, '/').replace(/\/+$/, '').split('/');
  const relParts = cleanRel.split('/');
  for (const part of relParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (baseParts.length > 1) baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

function resolveDocumentImages(root: ParentNode, dirPath: string): void {
  for (const image of root.querySelectorAll('img[src]')) {
    const src = image.getAttribute('src')!.trim();
    if (!src) continue;
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(src);
    const hasDrive = /^[a-z]:(?:[/\\]|%5c)/i.test(src);
    if (hasScheme && !hasDrive) continue;

    image.setAttribute('src', toFolioFileUrl(resolveLocalPath(dirPath, src)));
  }
}

/**
 * Custom KaTeX math plugin for markdown-it:
 * Supports $$...$$, \[...\], $...$, and \(...\)
 */
export function mathPlugin(md: InstanceType<typeof MarkdownIt>) {
  // Inline math: $...$ and \(...\)
  md.inline.ruler.before('escape', 'math_inline', (state, silent) => {
    const start = state.pos;
    const src = state.src;
    const max = state.posMax;

    // \( ... \)
    if (src.charCodeAt(start) === 0x5c && src.charCodeAt(start + 1) === 0x28) {
      const end = src.indexOf('\\)', start + 2);
      if (end > start + 2 && end + 2 <= max) {
        if (!silent) {
          const token = state.push('math_inline', 'math', 0);
          token.content = src.slice(start + 2, end).trim();
          token.markup = src.slice(start, end + 2);
        }
        state.pos = end + 2;
        return true;
      }
    }

    // $ ... $ (not $$)
    if (src.charCodeAt(start) !== 0x24) return false;
    if (start + 1 < max && src.charCodeAt(start + 1) === 0x24) return false;

    const afterOpen = src.charCodeAt(start + 1);
    if (afterOpen === 0x20 || afterOpen === 0x09 || afterOpen === 0x0a) return false;

    let pos = start + 1;
    let found = -1;
    while (pos < max) {
      if (src.charCodeAt(pos) === 0x5c) {
        pos += 2;
        continue;
      }
      if (src.charCodeAt(pos) === 0x24) {
        const beforeClose = src.charCodeAt(pos - 1);
        const afterClose = pos + 1 < max ? src.charCodeAt(pos + 1) : 0;
        // Avoid matching currency like "$5 and $10"
        if (
          beforeClose !== 0x20 &&
          beforeClose !== 0x09 &&
          beforeClose !== 0x0a &&
          !(afterClose >= 0x30 && afterClose <= 0x39)
        ) {
          found = pos;
          break;
        }
      }
      pos++;
    }

    if (found === -1 || found === start + 1) return false;

    if (!silent) {
      const token = state.push('math_inline', 'math', 0);
      token.content = src.slice(start + 1, found);
      token.markup = src.slice(start, found + 1);
    }
    state.pos = found + 1;
    return true;
  });

  // Block math: $$...$$ or \[...\]
  md.block.ruler.after('blockquote', 'math_block', (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine];
    const maxPos = state.eMarks[startLine];
    const firstLine = state.src.slice(startPos, maxPos).trim();

    let openDelim = '';
    let closeDelim = '';
    if (firstLine.startsWith('$$')) {
      openDelim = '$$';
      closeDelim = '$$';
    } else if (firstLine.startsWith('\\[')) {
      openDelim = '\\[';
      closeDelim = '\\]';
    } else {
      return false;
    }

    if (silent) return true;

    // Single-line display math: $$ ... $$
    if (
      firstLine.length > openDelim.length + closeDelim.length &&
      firstLine.endsWith(closeDelim)
    ) {
      const content = firstLine.slice(openDelim.length, -closeDelim.length).trim();
      const token = state.push('math_block', 'math', 0);
      token.block = true;
      token.content = content;
      token.markup = state.getLines(startLine, startLine + 1, state.blkIndent, false);
      token.map = [startLine, startLine + 1];
      state.line = startLine + 1;
      return true;
    }

    let nextLine = startLine;
    let foundClose = false;
    const lines: string[] = [];
    const remainderFirst = firstLine.slice(openDelim.length).trim();
    if (remainderFirst) lines.push(remainderFirst);

    while (++nextLine < endLine) {
      const lineStart = state.bMarks[nextLine] + state.tShift[nextLine];
      const lineMax = state.eMarks[nextLine];
      const lineText = state.src.slice(lineStart, lineMax);
      const trimmed = lineText.trim();
      if (trimmed.endsWith(closeDelim)) {
        const before = trimmed.slice(0, -closeDelim.length).trim();
        if (before) lines.push(before);
        foundClose = true;
        break;
      }
      lines.push(lineText);
    }

    if (!foundClose) return false;

    const token = state.push('math_block', 'math', 0);
    token.block = true;
    token.content = lines.join('\n').trim();
    token.markup = state.getLines(startLine, nextLine + 1, state.blkIndent, false);
    token.map = [startLine, nextLine + 1];
    state.line = nextLine + 1;
    return true;
  });

  md.renderer.rules.math_inline = (tokens, idx) => {
    const expr = tokens[idx].content;
    try {
      return katex.renderToString(expr, {
        displayMode: false,
        throwOnError: false,
        strict: 'ignore',
      });
    } catch {
      return `<span class="katex-error-pill">${escapeHtml(expr)}</span>`;
    }
  };

  md.renderer.rules.math_block = (tokens, idx, _options, env) => {
    const renderEnv = env as RenderEnv | undefined;
    const msg = getMessages(renderEnv?.language || 'zh-CN');
    const token = tokens[idx];
    const lineAttr = Array.isArray(token.map) ? ` data-source-line="${token.map[0]}"` : '';
    const pinBtn = `<button type="button" class="excerpt-pin-btn excerpt-pin-float" data-pin-kind="math" title="${escapeHtml(msg.preview.pinToDesktopTitle)}">${escapeHtml(msg.preview.pinToDesktop)}</button>`;
    const expr = token.content;
    try {
      const rendered = katex.renderToString(expr, {
        displayMode: true,
        throwOnError: false,
        strict: 'ignore',
      });
      return `<div class="katex-block"${lineAttr}>${pinBtn}${rendered}</div>\n`;
    } catch {
      return `<div class="katex-block"${lineAttr}>${pinBtn}<span class="katex-error-pill">${escapeHtml(expr)}</span></div>\n`;
    }
  };
}

/**
 * GitHub-style Callout Alerts (> [!NOTE], > [!TIP], > [!IMPORTANT], > [!WARNING], > [!CAUTION])
 */
function transformAlerts(html: string, language: Language): string {
  const msg = getMessages(language);
  const alerts = msg.preview.alerts;
  const pinBtn = `<button type="button" class="excerpt-pin-btn excerpt-pin-float" data-pin-kind="alert" title="${escapeHtml(msg.preview.pinToDesktopTitle)}">${escapeHtml(msg.preview.pinToDesktop)}</button>`;
  return html.replace(
    /<blockquote([^>]*)>\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*<br\s*\/?>|\s*\n|\s*)([\s\S]*?)<\/blockquote>/gi,
    (_match, bqAttrs: string, rawType: string, rest: string) => {
      const type = rawType.toLowerCase() as keyof typeof alerts;
      const label = alerts[type] || alerts.note;
      const lineMatch = bqAttrs.match(/\sdata-source-line="(\d+)"/i);
      const lineAttr = lineMatch ? ` data-source-line="${lineMatch[1]}"` : '';
      const body = rest.trim().startsWith('</p>') ? rest.replace(/^<\/p>/, '') : `<p>${rest}`;
      return `<div class="folio-alert folio-alert-${type}"${lineAttr}>${pinBtn}<div class="folio-alert-title"><span>${label}</span></div>${body}</div>`;
    }
  );
}

function slugifyHeading(text: string): string {
  const clean = text
    .toLowerCase()
    .trim()
    .replace(/[\s]+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '');
  return clean || 'section';
}

export interface RenderedMarkdown {
  html: string;
  toc: TocItem[];
  wordCount: number;
  charCount: number;
  readingMinutes: number;
}

interface RenderEnv {
  [key: string]: unknown;
  [key: symbol]: unknown;
  toc: TocItem[];
  slugCounter: Map<string, number>;
  language: Language;
}

function createMarkdownEngine(): InstanceType<typeof MarkdownIt> {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: true,
    breaks: false,
  });

  md.use(mathPlugin);
  md.use(taskLists, { enabled: true, label: false });
  md.use(footnote);

  md.core.ruler.after('github-task-lists', 'task_source_line', (state) => {
    for (let i = 2; i < state.tokens.length; i++) {
      const inline = state.tokens[i];
      const item = state.tokens[i - 2];
      if (inline.type !== 'inline' || !inline.map || item.type !== 'list_item_open') continue;
      if (!String(item.attrGet('class') || '').split(' ').includes('task-list-item')) continue;
      const checkbox = inline.children![0];
      checkbox.content = checkbox.content.replace('<input ', `<input data-task-line="${inline.map[0]}" `);
    }
  });

  // Inject data-source-line on top-level block elements for precise "Back to Source" jumps
  const BLOCK_LINE_TYPES = new Set([
    'paragraph_open',
    'bullet_list_open',
    'ordered_list_open',
    'blockquote_open',
    'heading_open',
  ]);
  md.core.ruler.push('block_source_lines', (state) => {
    for (const token of state.tokens) {
      if (token.level === 0 && Array.isArray(token.map) && BLOCK_LINE_TYPES.has(token.type)) {
        token.attrSet('data-source-line', String(token.map[0]));
      }
    }
  });

  // Heading IDs + TOC extraction
  const defaultHeadingOpen =
    md.renderer.rules.heading_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const renderEnv = env as RenderEnv;
    const token = tokens[idx];
    const level = Number(token.tag.slice(1));
    const inlineToken = tokens[idx + 1];
    const rawText = inlineToken ? inlineToken.content.replace(/[*_`~[\]()]/g, '').trim() : '';

    const baseSlug = slugifyHeading(rawText);
    const slugs = renderEnv.slugCounter;
    let suffix = slugs.get(baseSlug) || 0;
    let id = baseSlug;
    while (slugs.has(id)) {
      id = `${baseSlug}-${++suffix}`;
    }
    slugs.set(baseSlug, Math.max(1, suffix));
    slugs.set(id, 1);

    token.attrSet('id', id);
    const line =
      Array.isArray(token.map) && typeof token.map[0] === 'number' ? token.map[0] : undefined;
    if (level >= 1 && level <= 4 && rawText) {
      renderEnv.toc.push({ id, text: rawText, level, line });
    }
    return defaultHeadingOpen(tokens, idx, options, env, self);
  };

  // Code fence: Mermaid cards + Claude-style Highlighted Code Cards
  md.renderer.rules.fence = (tokens, idx, _options, env) => {
    const renderEnv = env as RenderEnv | undefined;
    const msg = getMessages(renderEnv?.language || 'zh-CN');
    const token = tokens[idx];
    const info = token.info ? token.info.trim() : '';
    const lang = info.split(/\s+/)[0].toLowerCase();
    const code = token.content;

    const lineAttr = Array.isArray(token.map) ? ` data-source-line="${token.map[0]}"` : '';

    if (lang === 'mermaid') {
      const b64 = toBase64(code.trim());
      return `<div class="mermaid-card"${lineAttr}>
        <div class="mermaid-card-header">
          <span class="code-block-lang">mermaid</span>
          <div class="card-header-actions">
            <button type="button" class="code-copy-btn excerpt-pin-btn" data-pin-kind="mermaid" title="${escapeHtml(msg.preview.pinToDesktopTitle)}">${escapeHtml(msg.preview.pinToDesktop)}</button>
            <button type="button" class="code-copy-btn mermaid-zoom-btn" title="${escapeHtml(msg.preview.zoomDiagramTitle)}">${escapeHtml(msg.common.zoom)}</button>
            <button type="button" class="code-copy-btn" data-copy-b64="${b64}" title="${escapeHtml(msg.preview.copySourceTitle)}">${escapeHtml(msg.common.copy)}</button>
          </div>
        </div>
        <div class="mermaid-canvas" data-mermaid-b64="${b64}">
          <span style="color:var(--text-muted);font-size:12px;">${escapeHtml(msg.preview.mermaidRendering)}</span>
        </div>
      </div>\n`;
    }

    let highlighted = '';
    const displayLang = lang || 'text';
    if (lang && hljs.getLanguage(lang)) {
      try {
        highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      } catch {
        highlighted = escapeHtml(code);
      }
    } else {
      highlighted = escapeHtml(code);
    }

    const b64 = toBase64(code);
    return `<div class="code-block-card"${lineAttr}>
      <div class="code-block-header">
        <span class="code-block-lang">${escapeHtml(displayLang)}</span>
        <div class="card-header-actions">
          <button type="button" class="code-copy-btn excerpt-pin-btn" data-pin-kind="code" title="${escapeHtml(msg.preview.pinToDesktopTitle)}">${escapeHtml(msg.preview.pinToDesktop)}</button>
          <button type="button" class="code-copy-btn" data-copy-b64="${b64}" title="${escapeHtml(msg.preview.copyCodeTitle)}">${escapeHtml(msg.common.copy)}</button>
        </div>
      </div>
      <pre><code class="hljs language-${escapeHtml(displayLang)}">${highlighted}</code></pre>
    </div>\n`;
  };

  // Wrap tables for clean horizontal scrolling
  md.renderer.rules.table_open = (tokens, idx, _options, env) => {
    const renderEnv = env as RenderEnv | undefined;
    const msg = getMessages(renderEnv?.language || 'zh-CN');
    const token = tokens[idx];
    const lineAttr = Array.isArray(token.map) ? ` data-source-line="${token.map[0]}"` : '';
    const pinBtn = `<button type="button" class="excerpt-pin-btn excerpt-pin-float" data-pin-kind="table" title="${escapeHtml(msg.preview.pinToDesktopTitle)}">${escapeHtml(msg.preview.pinToDesktop)}</button>`;
    return `<div class="table-scroll"${lineAttr}><div class="table-actions">${pinBtn}</div><table>`;
  };
  md.renderer.rules.table_close = () => '</table></div>';

  return md;
}

const mdEngine = createMarkdownEngine();

// Source maps retain block boundaries without running highlighting, KaTeX or HTML rendering.
export type MarkdownReferences = Record<string, { href: string; title: string }>;

export function parseMarkdownBlocks(source: string, env: { references?: MarkdownReferences } = {}) {
  return mdEngine.parse(source, env);
}

export function renderMarkdown(
  source: string,
  dirPath: string | null = null,
  language: Language = 'zh-CN',
  references?: MarkdownReferences
): RenderedMarkdown {
  const env: RenderEnv = {
    toc: [],
    slugCounter: new Map<string, number>(),
    language,
    // An image or link can be defined on a different presentation page.
    references: references && Object.assign(Object.create(null), references),
  };

  const rawRendered = mdEngine.render(source, env);
  const toc = env.toc;
  const withAlerts = transformAlerts(rawRendered, language);
  let content: string | DocumentFragment = withAlerts;
  if (dirPath && /<img\b/i.test(withAlerts)) {
    const template = document.createElement('template');
    template.innerHTML = withAlerts;
    resolveDocumentImages(template.content, dirPath);
    content = template.content;
  }

  const sanitized = DOMPurify.sanitize(content, {
    ADD_TAGS: [
      'math',
      'semantics',
      'mrow',
      'mi',
      'mo',
      'mn',
      'msup',
      'msub',
      'msubsup',
      'mfrac',
      'msqrt',
      'mroot',
      'mtable',
      'mtr',
      'mtd',
      'mtext',
      'mspace',
      'annotation',
      'input',
    ],
    ADD_ATTR: [
      'target',
      'data-copy-b64',
      'data-mermaid-b64',
      'data-task-line',
      'data-source-line',
      'data-pin-kind',
      'checked',
      'type',
      'disabled',
      'aria-hidden',
      'xmlns',
      'encoding',
      'style',
      'id',
    ],
    ALLOWED_URI_REGEXP: SAFE_URI_REGEXP,
  });

  return { html: sanitized, toc, ...markdownStats(source) };
}

export function markdownStats(source: string) {
  // Compute word / char count (CJK + Latin words)
  const plainText = source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/[#>*_~\-[\]()]/g, ' ');
  const cjkChars = (plainText.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = (
    plainText
      .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
      .match(/[a-zA-Z0-9]+/g) || []
  ).length;
  const wordCount = cjkChars + latinWords;
  const charCount = source.length;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 320));

  return {
    wordCount,
    charCount,
    readingMinutes,
  };
}
