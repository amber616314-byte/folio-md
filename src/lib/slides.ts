import { splitYamlFrontmatter } from './frontmatter';
import { parseMarkdownBlocks, type MarkdownReferences } from './markdown';

export const slideThemes = ['light', 'dark', 'business', 'academic'] as const;
export const slideLayouts = ['auto', 'cover', 'body', 'columns', 'image'] as const;
export type SlideTheme = typeof slideThemes[number];
export type SlideLayout = typeof slideLayouts[number];

interface Span {
  start: number;
  end: number;
}

export interface Slide extends Span {
  focus: number;
  layout: SlideLayout;
  layoutMarker?: Span;
  source: string;
  right?: string;
  continuation?: boolean;
  references?: MarkdownReferences;
}

export interface Deck {
  pages: Slide[];
  manual: boolean;
  theme: SlideTheme;
  themeMarker?: Span;
  bodyStart: number;
}

export interface SlideEdit {
  text: string;
  start: number;
  end: number;
}

// Use the document parser's top-level blocks. A separator inside a fence, quote,
// indented block, math expression or HTML comment is part of that block.
export function parseSlides(text: string): Deck {
  const { frontmatter, body } = splitYamlFrontmatter(text);
  const bodyStart = frontmatter.length;
  const lines = body.split('\n');
  const offsets: number[] = [];
  let offset = bodyStart;
  for (const line of lines) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  offsets.push(text.length);
  const env: { references?: MarkdownReferences } = {};
  const blocks = parseMarkdownBlocks(body, env);
  // In a hand-authored deck, subtitles belong to their slide. An ordinary
  // document starts a new section at top-level H1/H2 headings instead.
  const separators = new Set<number>();
  for (const block of blocks) {
    if (block.level !== 0 || !block.map) continue;
    if (block.type === 'hr' || (block.type === 'heading_open' && block.markup === '-')) {
      const line = block.map[1] - 1;
      if (lines[line]?.trim() === '---') separators.add(line);
    }
  }
  const deck: Deck = { pages: [], theme: 'light', bodyStart, manual: separators.size > 0 };
  let start = bodyStart;
  let layout: SlideLayout = 'auto';
  let layoutMarker: Span | undefined;
  let column: Span | undefined;

  const finish = (end: number, last = false) => {
    const focusStart = layoutMarker?.end ?? start;
    const visible = text.slice(focusStart, end);
    if (visible.trim() || layoutMarker || (last && deck.pages.length === 0)) {
      deck.pages.push({
        start, end, layout, layoutMarker, references: env.references,
        focus: focusStart + (visible.match(/^\s*/)?.[0].length ?? 0),
        source: text.slice(start, column?.start ?? end),
        right: column && text.slice(column.end, end),
      });
    }
    layout = 'auto';
    column = layoutMarker = undefined;
  };

  for (const block of blocks) {
    if (block.level !== 0 || !block.map) continue;
    const [first, after] = block.map;
    // Also accept Setext underlines made of exactly three hyphens.
    if ((block.type === 'hr' || block.type === 'heading_open') && separators.has(after - 1)) {
      finish(offsets[after - 1]);
      start = offsets[after];
      continue;
    }
    if (!deck.manual && block.type === 'heading_open' && (block.tag === 'h1' || block.tag === 'h2')) {
      const at = offsets[first];
      if (text.slice(column?.end ?? layoutMarker?.end ?? start, at).trim()) {
        finish(at);
        start = at;
      }
      continue;
    }
    if (block.type !== 'html_block' || after !== first + 1) continue;
    const marker = lines[first].trim().match(/^<!--\s*folio:(theme|layout|column)(?:\s+([a-z]+))?\s*-->$/);
    if (!marker) continue;
    const [, key, value] = marker;
    const range = { start: offsets[first], end: offsets[after] };
    if (key === 'theme' && !text.slice(bodyStart, range.start).trim() && slideThemes.includes(value as SlideTheme)) {
      deck.theme = value as SlideTheme;
      deck.themeMarker = range;
      start = range.end;
    } else if (key === 'layout' && slideLayouts.includes(value as SlideLayout)) {
      // A layout chosen on a virtual page must remain local to that page.
      if (text.slice(start, range.start).trim()) {
        finish(range.start);
        start = range.start;
      }
      layout = value as SlideLayout;
      layoutMarker = range;
    } else if (key === 'column' && !value && !column) {
      column = range;
    }
  }
  finish(text.length, true);
  return deck;
}

export function slideAt(pages: Slide[], cursor: number) {
  const index = pages.findIndex(page => cursor < page.end);
  return index === -1 ? pages.length - 1 : index;
}

export function insertSlide(text: string, deck: Deck, index: number, heading: string): SlideEdit {
  const page = deck.pages[index];
  const before = text.slice(0, page.end);
  const after = text.slice(page.end);
  const spacing = before.endsWith('\n\n') || !before ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  // Introducing the first hard separator into an outline would merge other
  // chapters. Insert a heading there and keep a continuation on its own page.
  const outline = !deck.manual && deck.pages.length > 1;
  const prefix = before + spacing + (!page.source.trim() && !page.right?.trim() ? '# ' : outline ? '## ' : '---\n\n## ');
  const resume = deck.pages[index + 1]?.continuation
    ? (outline ? '<!-- folio:layout auto -->\n' : '---\n\n') : '';
  return {
    text: prefix + heading + '\n\n' + resume + after,
    start: prefix.length,
    end: prefix.length + heading.length,
  };
}

function setMarker(text: string, cursor: number, range: Span, marker: string): SlideEdit {
  const before = text.slice(0, range.start);
  const prefix = before + (marker && before && !before.endsWith('\n') ? '\n' : '') + marker;
  const pos = cursor < range.start ? cursor : prefix.length + Math.max(0, cursor - range.end);
  return { text: prefix + text.slice(range.end), start: pos, end: pos };
}

export function setSlideTheme(text: string, deck: Deck, cursor: number, theme: SlideTheme) {
  const at = deck.themeMarker ?? { start: deck.bodyStart, end: deck.bodyStart };
  return setMarker(text, cursor, at, theme === 'light' ? '' : '<!-- folio:theme ' + theme + ' -->\n');
}

export function setSlideLayout(text: string, page: Slide, cursor: number, layout: SlideLayout) {
  const at = page.layoutMarker ?? { start: page.start, end: page.start };
  return setMarker(text, cursor, at, layout === 'auto' ? '' : '<!-- folio:layout ' + layout + ' -->\n');
}
