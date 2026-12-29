import MarkdownIt from 'markdown-it';
import taskLists from 'markdown-it-task-lists';
import DOMPurify from 'dompurify';
import TurndownService from 'turndown';
import { DOMSerializer, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { formatMarkdownImage, toFolioFileUrl } from './editorImages';
import { SAFE_URI_REGEXP, mathPlugin, resolveLocalPath } from './markdown';

interface EditorParseEnv {
  [key: string]: unknown;
  [key: symbol]: unknown;
  dirPath: string | null;
}

function createEditorMarkdownParser(): InstanceType<typeof MarkdownIt> {
  // Keep typographer=false so quotes/dashes stay untouched during WYSIWYG round-trips
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: false,
    breaks: false,
  });

  md.use(taskLists, { enabled: true, label: false });
  md.use(mathPlugin);

  const sourceBlock = (source: string) =>
    '<pre data-markdown-source="block">' + md.utils.escapeHtml(source) + '</pre>\n';
  const sourceInline = (source: string) =>
    '<code data-markdown-source="inline">' + md.utils.escapeHtml(source) + '</code>';

  md.renderer.rules.math_inline = (tokens, idx) => sourceInline(tokens[idx].markup);
  md.renderer.rules.math_block = (tokens, idx) => sourceBlock(tokens[idx].markup);
  md.renderer.rules.html_block = (tokens, idx) => sourceBlock(tokens[idx].content.replace(/\n$/, ''));
  const renderFence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, idx, options, env, renderer) => {
    const token = tokens[idx];
    const opening = md.utils.escapeHtml(token.markup + token.info);
    return renderFence(tokens, idx, options, env, renderer)
      .replace('<pre>', () => `<pre data-markdown-fence="${opening}">`);
  };
  md.renderer.rules.softbreak = () => '<br data-markdown-break="soft">';
  md.renderer.rules.ordered_list_open = (tokens, idx, options, _env, renderer) => {
    tokens[idx].attrSet('data-delimiter', tokens[idx].markup);
    return renderer.renderToken(tokens, idx, options);
  };

  // A footnote definition occupies its original position, including indented paragraphs.
  md.block.ruler.before('reference', 'editor_footnote_definition', (state, start, end, silent) => {
    const line = state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]);
    if (!/^\[\^[^\]\s]+\]:/.test(line)) return false;
    if (silent) return true;
    const paragraphTerminators = md.block.ruler.getRules('paragraph');
    let next = start + 1;
    while (next < end) {
      const continuation = state.skipEmptyLines(next);
      if (continuation >= end || state.sCount[continuation] < state.blkIndent) break;
      if (state.sCount[continuation] < state.blkIndent + 4 &&
          (continuation > next || paragraphTerminators.some((rule) => rule(state, next, end, true)))) break;
      next = continuation + 1;
    }
    const token = state.push('editor_footnote_definition', '', 0);
    token.content = state.getLines(start, next, state.blkIndent, false);
    state.line = next;
    return true;
  }, { alt: ['paragraph', 'reference'] });
  md.renderer.rules.editor_footnote_definition = (tokens, idx) => sourceBlock(tokens[idx].content);

  // Keep adjacent definitions together at their original position, including unused labels.
  md.core.ruler.before('strip_references', 'editor_definitions', (state) => {
    if (!state.env.references) return;
    const lines = state.src.split('\n');
    let previous: typeof state.tokens[number] | undefined;
    for (const token of state.tokens) {
      if (token.type !== 'reference_definition' || !token.map) {
        previous = undefined;
        continue;
      }
      const [start, end] = token.map;
      const block = lines.slice(start, end);
      if (token.level > 0) {
        const indent = block[0].indexOf('[');
        block[0] = block[0].slice(indent);
        for (let i = 1; i < block.length; i++) {
          block[i] = block[i].replace(/^[> \t]+/, (prefix) => prefix.slice(indent));
        }
      }
      if (previous?.map?.[1] === start && previous.level === token.level) {
        previous.content += '\n' + block.join('\n');
        previous.map[1] = end;
      } else {
        token.type = 'editor_definition';
        token.hidden = false;
        token.content = block.join('\n');
        previous = token;
      }
    }
  });
  md.renderer.rules.editor_definition = (tokens, idx) => sourceBlock(tokens[idx].content);

  md.inline.ruler.before('link', 'editor_named_reference', (state, silent) => {
    if (!state.env.references) return false;
    const start = state.pos;
    const image = state.src[start] === '!';
    const open = image ? start + 1 : start;
    if (state.src[open] !== '[') return false;
    const close = md.helpers.parseLinkLabel(state, open, !image);
    if (close < 0 || state.src[close + 1] === '(') return false;
    const suffix = state.src[close + 1] === '[' ? md.helpers.parseLinkLabel(state, close + 1) : -1;
    const text = state.src.slice(open + 1, close);
    const label = suffix > close + 2 ? state.src.slice(close + 2, suffix) : text;
    const ref = state.env.references[md.utils.normalizeReference(label)];
    if (!ref) return false;
    const end = (suffix < 0 ? close : suffix) + 1;
    if (!silent) {
      const token = image ? state.push('image', 'img', 0) : state.push('link_open', 'a', 1);
      token.attrSet('data-markdown-reference', state.src.slice(start, end));
      token.attrSet(image ? 'src' : 'href', ref.href);
      if (ref.title) token.attrSet('title', ref.title);
      if (image) {
        token.attrSet('alt', '');
        token.children = [];
        md.inline.parse(text, md, state.env, token.children);
      } else {
        token.attrSet('data-reference-label', label);
        const max = state.posMax;
        state.pos = open + 1;
        state.posMax = close;
        state.linkLevel++;
        md.inline.tokenize(state);
        state.linkLevel--;
        state.posMax = max;
        state.push('link_close', 'a', -1);
      }
    }
    state.pos = end;
    return true;
  });

  md.inline.ruler.before('link', 'editor_reference', (state, silent) => {
    const start = state.pos;
    const next = state.src.charAt(start + 1);
    const isInlineNote = state.src[start] === '^' && next === '[';
    const isLabel = state.src[start] === '[' && (next === '^' || next === '!');
    if (!isInlineNote && !isLabel) return false;
    const end = md.helpers.parseLinkLabel(state, start + (isInlineNote ? 1 : 0));
    if (end < 0) return false;
    const raw = state.src.slice(start, end + 1);
    if (isLabel && next === '!' && !/^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i.test(raw)) return false;
    if (!silent) state.push('editor_reference', '', 0).content = raw;
    state.pos = end + 1;
    return true;
  });
  md.renderer.rules.editor_reference = (tokens, idx) => sourceInline(tokens[idx].content);

  // Let markdown-it find the closing run, but keep the optional padding it normally discards.
  md.inline.ruler.before('backticks', 'editor_code_span', (state, silent) => {
    const start = state.pos;
    if (silent || state.src[start] !== '`' || !/[` ]/.test(state.src[start + 1])) return false;
    md.inline.skipToken(state);
    const raw = state.src.slice(start, state.pos);
    const marker = raw.match(/^`+/)![0];
    if (state.pos > state.posMax || raw.length <= marker.length * 2 || !raw.endsWith(marker)) {
      state.pos = start;
      return false;
    }
    const body = raw.slice(marker.length, -marker.length).replace(/\n/g, ' ');
    const padded = body.startsWith(' ') && body.endsWith(' ') && /[^ ]/.test(body);
    const token = state.push('code_inline', 'code', 0);
    token.markup = marker;
    token.content = padded ? body.slice(1, -1) : body;
    token.attrSet('data-markdown-delimiter', marker);
    if (padded) token.attrSet('data-markdown-padded', 'true');
    return true;
  });

  // Capture authored inline HTML before task lists generate their checkbox markup.
  md.core.ruler.before('github-task-lists', 'editor_inline_source', (state) => {
    for (const block of state.tokens) {
      // ProseMirror needs a text container even for a tight list item containing only spaces in code.
      if (block.type === 'paragraph_open' || block.type === 'paragraph_close') block.hidden = false;
      for (const child of block.children || []) {
        if (child.type === 'html_inline') {
          child.type = 'editor_inline_source';
        } else if (child.type === 'text_special' && child.info === 'entity') {
          child.type = 'editor_entity';
        } else if (child.type === 'text_special' && child.info === 'escape') {
          child.type = 'editor_inline_source';
          child.content = child.markup;
        }
      }
    }
  });
  md.renderer.rules.editor_inline_source = (tokens, idx) => sourceInline(tokens[idx].content);
  md.renderer.rules.editor_entity = (tokens, idx) => {
    const { markup, content } = tokens[idx];
    if (/[\r\n]/.test(content)) return sourceInline(markup);
    return `<span data-markdown-entity="${md.utils.escapeHtml(markup)}">${md.utils.escapeHtml(content)}</span>`;
  };

  const defaultImage =
    md.renderer.rules.image ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const parseEnv = env as EditorParseEnv | undefined;
    const token = tokens[idx];
    const rawSrc = token.attrGet('src');
    const src = rawSrc != null ? String(rawSrc) : null;
    if (
      src &&
      parseEnv?.dirPath &&
      !/^(https?:|data:|blob:|folio-file:|file:)/i.test(src)
    ) {
      token.attrSet('data-orig-src', src);
      const abs = resolveLocalPath(parseEnv.dirPath, src);
      token.attrSet('src', toFolioFileUrl(abs));
    }
    return defaultImage(tokens, idx, options, env, self);
  };

  return md;
}

const editorMdParser = createEditorMarkdownParser();

function normalizeEditorHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  // TipTap strips standalone newline text nodes when loading its initial HTML.
  doc.querySelectorAll('pre > code').forEach((code) => {
    if (code.textContent?.startsWith('\n') && !code.textContent.trim()) {
      code.innerHTML = code.innerHTML.replace(/\n/g, '<br>');
    }
  });

  // Convert markdown-it checkboxes to TipTap task nodes, including mixed lists.
  doc.querySelectorAll('ul.contains-task-list').forEach((list) => {
    if (Array.from(list.children).every((li) => li.classList.contains('task-list-item'))) {
      list.setAttribute('data-type', 'taskList');
    }
  });

  doc.querySelectorAll('li.task-list-item').forEach((li) => {
    const cb = li.querySelector<HTMLInputElement>(':scope > input.task-list-item-checkbox, :scope > p > input.task-list-item-checkbox');
    const checked = Boolean(cb && (cb.checked || cb.hasAttribute('checked')));
    cb?.remove();

    // Trim leading whitespace left after removing the checkbox input
    const firstChild = li.firstChild;
    if (firstChild && firstChild.nodeType === Node.TEXT_NODE && firstChild.nodeValue) {
      firstChild.nodeValue = firstChild.nodeValue.replace(/^\s+/, '');
    } else if (
      firstChild &&
      firstChild.nodeType === Node.ELEMENT_NODE &&
      (firstChild as HTMLElement).tagName === 'P'
    ) {
      const pFirst = firstChild.firstChild;
      if (pFirst && pFirst.nodeType === Node.TEXT_NODE && pFirst.nodeValue) {
        pFirst.nodeValue = pFirst.nodeValue.replace(/^\s+/, '');
      }
    }

    li.setAttribute('data-type', 'taskItem');
    li.setAttribute('data-checked', checked ? 'true' : 'false');
    li.removeAttribute('class');
  });

  if (doc.body.lastElementChild && doc.body.lastElementChild.tagName !== 'P') {
    doc.body.appendChild(doc.createElement('p'));
  }
  return doc.body.innerHTML;
}

/**
 * Parses Markdown into clean, sanitized HTML ready for TipTap WYSIWYG editing.
 */
export function markdownToEditorHtml(source: string, dirPath: string | null = null): string {
  if (!source) return '';
  const rawHtml = editorMdParser.render(source, { dirPath });
  const normalized = normalizeEditorHtml(rawHtml);

  return DOMPurify.sanitize(normalized, {
    ADD_ATTR: ['data-type', 'data-checked', 'data-orig-src', 'colspan', 'rowspan', 'style'],
    ALLOWED_URI_REGEXP: SAFE_URI_REGEXP,
  });
}

function listItemPrefix(item: Element): string {
  const list = item.parentElement;
  if (!list || list.tagName !== 'OL') return '- ';
  const start = Number(list.getAttribute('start') || 1);
  const index = Array.from(list.children).indexOf(item);
  const delimiter = list.getAttribute('data-delimiter') === ')' ? ')' : '.';
  return String(start + index) + delimiter + ' ';
}

function createMarkdownSerializer(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
    preformattedCode: true,
  });

  td.addRule('markdownSource', {
    filter: (node) => node.hasAttribute('data-markdown-source'),
    replacement: (_content, node) => {
      const text = node.textContent || '';
      return (node as Element).getAttribute('data-markdown-source') === 'block'
        ? '\n\n' + text + '\n\n'
        : text;
    },
  });

  td.addRule('codeSpan', {
    filter: (node) => node.nodeName === 'CODE' && node.hasAttribute('data-markdown-delimiter'),
    replacement: (content, node) => {
      let delimiter = node.getAttribute('data-markdown-delimiter') || '';
      if (!/^`+$/.test(delimiter)) delimiter = '`';
      const runs = new Set(content.match(/`+/g));
      while (runs.has(delimiter)) delimiter += '`';
      const padded = node.hasAttribute('data-markdown-padded') || (content.startsWith(' ') && content.endsWith(' '));
      const space = (padded && /[^ ]/.test(content)) || /^`|`$/.test(content) ? ' ' : '';
      return delimiter + space + content + space + delimiter;
    },
  });

  td.addRule('softBreak', {
    filter: (node) => node.nodeName === 'BR' && node.getAttribute('data-markdown-break') === 'soft',
    replacement: () => '\n',
  });

  // Strikethrough
  td.addRule('strikethrough', {
    filter: ['del', 's', 'strike' as keyof HTMLElementTagNameMap],
    replacement: (content) => (content ? `~~${content}~~` : ''),
  });

  // Preserve <kbd> inline tags as-is
  td.addRule('kbd', {
    filter: 'kbd',
    replacement: (content) => `<kbd>${content}</kbd>`,
  });

  td.addRule('referenceLink', {
    filter: (node) => node.nodeName === 'A' && node.hasAttribute('data-reference-label'),
    replacement: (content, node) => {
      const label = node.getAttribute('data-reference-label');
      const raw = node.getAttribute('data-markdown-reference');
      if (raw === `[${content}]` || raw === `[${content}][]`) return raw;
      return `[${content}][${label}]`;
    },
  });

  // Restore original relative image paths (data-orig-src) instead of internal URLs
  td.addRule('folioImage', {
    filter: 'img',
    replacement: (_content, node) => {
      const el = node as HTMLImageElement;
      const reference = el.getAttribute('data-markdown-reference');
      if (reference) return reference;
      const src = el.getAttribute('data-orig-src') || el.getAttribute('src') || '';
      return src ? formatMarkdownImage(src, el.alt, el.title) : '';
    },
  });

  // Fenced code blocks preserving language class (including mermaid)
  td.addRule('fencedCodeBlock', {
    filter: (node) =>
      node.nodeName === 'PRE' &&
      node.firstChild !== null &&
      node.firstChild.nodeName === 'CODE',
    replacement: (_content, node) => {
      const codeEl = node.firstChild as HTMLElement;
      const className = codeEl.getAttribute('class') || '';
      const langMatch = className.match(/(?:^|\s)language-([^\s]+)/);
      const opening = node.getAttribute('data-markdown-fence')?.match(/^(`{3,}|~{3,})([^\r\n]*)$/);
      const info = opening?.[2] ?? langMatch?.[1] ?? '';
      const rawCode = codeEl.textContent || '';
      const marker = opening?.[1][0] ?? '`';
      let length = opening?.[1].length ?? 3;
      for (const run of rawCode.match(marker === '~' ? /~+/g : /`+/g) || []) {
        length = Math.max(length, run.length + 1);
      }
      const fence = marker.repeat(length);
      const body = rawCode && !rawCode.endsWith('\n') ? rawCode + '\n' : rawCode;
      return `\n\n${fence}${info}\n${body}${fence}\n\n`;
    },
  });

  // TipTap TaskList container
  td.addRule('taskList', {
    filter: (node) =>
      node.nodeName === 'UL' &&
      (node as HTMLElement).getAttribute('data-type') === 'taskList',
    replacement: (content) => `\n\n${content.replace(/^\n+|\n+$/g, '')}\n\n`,
  });

  // TipTap TaskItem -> `- [x] ...` / `- [ ] ...`
  td.addRule('taskItem', {
    filter: (node) =>
      node.nodeName === 'LI' &&
      ((node as HTMLElement).getAttribute('data-type') === 'taskItem' ||
        (node as HTMLElement).hasAttribute('data-checked')),
    replacement: (content, node) => {
      const el = node as HTMLElement;
      const checked = el.getAttribute('data-checked') === 'true';
      const prefix = listItemPrefix(el);
      const cleaned = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '')
        .replace(/\n/g, '\n' + ' '.repeat(prefix.length));
      return `${prefix}[${checked ? 'x' : ' '}] ${cleaned}\n`;
    },
  });

  // Crisp tight list items (`- item` / `1. item` instead of Turndown's default 3-space padding)
  td.addRule('tightListItem', {
    filter: (node) =>
      node.nodeName === 'LI' &&
      (node as HTMLElement).getAttribute('data-type') !== 'taskItem' &&
      !(node as HTMLElement).hasAttribute('data-checked'),
    replacement: (content, node) => {
      const prefix = listItemPrefix(node as Element);
      const cleaned = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '')
        .replace(/\n/g, '\n' + ' '.repeat(prefix.length));
      return `${prefix}${cleaned}${node.nextSibling && !/\n$/.test(cleaned) ? '\n' : ''}`;
    },
  });

  // GFM Table serializer (handles TipTap's <p> inside <th>/<td> and preserves alignment)
  td.addRule('gfmTable', {
    filter: 'table',
    replacement: (_content, node) => {
      const table = node as HTMLTableElement;
      const rows = Array.from(table.querySelectorAll('tr'));
      if (rows.length === 0) return '';

      const serializeCell = (cell: Element): string => {
        // Convert cell innerHTML via turndown, collapsing block breaks inside a cell to <br>
        const inner = td
          .turndown(cell.innerHTML)
          .trim()
          .replace(/\n{2,}/g, '<br>')
          .replace(/\n/g, '<br>')
          .replace(/\|/g, '\\|');
        return inner;
      };

      const getAlignMarker = (cell: Element): string => {
        const align =
          (cell as HTMLElement).style?.textAlign || cell.getAttribute('align') || '';
        if (align === 'center') return ':---:';
        if (align === 'right') return '---:';
        if (align === 'left') return ':---';
        return '---';
      };

      const matrix: string[][] = [];
      const aligns: string[] = [];
      let colCount = 0;

      rows.forEach((tr, rowIdx) => {
        const cells = Array.from(tr.children).filter(
          (c) => c.nodeName === 'TH' || c.nodeName === 'TD'
        );
        if (cells.length === 0) return;
        colCount = Math.max(colCount, cells.length);
        const rowValues = cells.map(serializeCell);
        if (rowIdx === 0) {
          cells.forEach((cell) => aligns.push(getAlignMarker(cell)));
        }
        matrix.push(rowValues);
      });

      if (matrix.length === 0 || colCount === 0) return '';

      const padRow = (row: string[]) => {
        const padded = row.slice();
        while (padded.length < colCount) padded.push('');
        return `| ${padded.join(' | ')} |`;
      };

      while (aligns.length < colCount) aligns.push('---');
      const headerLine = padRow(matrix[0]);
      const sepLine = `| ${aligns.slice(0, colCount).join(' | ')} |`;
      const bodyLines = matrix.slice(1).map(padRow);

      return `\n\n${[headerLine, sepLine, ...bodyLines].join('\n')}\n\n`;
    },
  });

  // Ignore table sub-elements since gfmTable serializes the full table
  td.addRule('gfmTableParts', {
    filter: ['thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col'],
    replacement: (content) => content,
  });

  return td;
}

const markdownSerializer = createMarkdownSerializer();

export function editorDocToMarkdown(doc: ProseMirrorNode): string {
  const fragment = DOMSerializer.fromSchema(doc.type.schema).serializeFragment(doc.content);
  // Adjacent equal marks can merge. Restore only the characters that still match the authored entity.
  fragment.querySelectorAll('span[data-markdown-entity]').forEach((span) => {
    const raw = span.getAttribute('data-markdown-entity') || '';
    if (!/^&(?:[a-z][a-z0-9]*|#(?:\d+|x[\da-f]+));$/i.test(raw)) return;
    const decoded = editorMdParser.utils.unescapeAll(raw);
    if (decoded && decoded !== raw) span.replaceWith((span.textContent || '').replaceAll(decoded, () => raw));
  });
  // Turndown drops blank nodes and their blank ancestors before matching custom rules.
  // A void element keeps those nodes meaningful without altering code text or the editor DOM.
  fragment.querySelectorAll('code').forEach((code) => {
    if (!code.textContent?.trim()) code.append(document.createElement('wbr'));
    const gap = code.nextSibling;
    if (gap?.nodeType !== Node.TEXT_NODE || gap.nextSibling?.nodeName !== 'CODE') return;
    // Keep spacing between consecutive code spans without treating the intervening prose as code.
    const parts = (gap.textContent || '').split(/([ \t]{2,}|\t)/);
    if (parts.length === 1) return;
    gap.replaceWith(...parts.map((part, index) => {
      if (index % 2 === 0) return part;
      const spaces = document.createElement('code');
      spaces.setAttribute('data-markdown-source', 'inline');
      spaces.append(part, document.createElement('wbr'));
      return spaces;
    }));
  });
  const md = markdownSerializer.turndown(fragment);
  const normalized = md.trimEnd();
  return normalized ? `${normalized}\n` : '';
}
