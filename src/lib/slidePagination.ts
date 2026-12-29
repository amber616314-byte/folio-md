import type { Language } from '../types';
import { parseMarkdownBlocks } from './markdown';
import { measureSlide, numberSlide, type MeasuredSlide } from './slideRender';
import type { Deck, Slide, SlideTheme } from './slides';

// Offsets are relative to the authored section, so an edit earlier in the file
// does not invalidate cached layout or move a continuation to the wrong line.
interface Cut {
  at: number;
  heading?: boolean;
  listStart?: number;
}

export interface SlidePart {
  from: number;
  to: number;
  measured: MeasuredSlide;
}

function blockCuts(text: string) {
  const lines = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lines.push(i + 1);
  const cuts: Cut[] = [];
  let hasBody = false;
  let ordinal: number | undefined;
  for (const token of parseMarkdownBlocks(text)) {
    if (!token.map || token.nesting === -1) continue;
    const item = token.type === 'list_item_open' && token.level === 1;
    if (token.level !== 0 && !item) continue;
    if (token.type === 'html_block' && token.content.trim().startsWith('<!--')) continue;
    if (token.type === 'ordered_list_open' || token.type === 'bullet_list_open') {
      ordinal = token.type === 'ordered_list_open' ? Number(token.attrGet('start') ?? 1) : undefined;
      continue;
    }
    const heading = token.type === 'heading_open';
    // Keep headings with their first block and nested list content with its
    // parent. Tables, fences, math, quotes and raw HTML are indivisible here.
    if (hasBody) cuts.push({ at: lines[token.map[0]], heading, listStart: item ? ordinal : undefined });
    if (item && ordinal !== undefined) ordinal++;
    hasBody = !heading;
  }
  return cuts;
}

// A single oversized paragraph has no block boundary. Only cut plain prose,
// never split a link, an inline formula or an emphasis/code delimiter.
function proseCut(source: string): number | undefined {
  const tokens = parseMarkdownBlocks(source);
  const p = tokens.findIndex(t => t.type === 'paragraph_open' && t.level === 0);
  if (p < 0 || tokens.some(t => t.level === 0 && !['paragraph_open', 'paragraph_close',
    'heading_open', 'heading_close'].includes(t.type))) return;
  const inline = tokens[p + 1];
  if (!inline?.map || inline.children?.some(t => !['text', 'softbreak', 'hardbreak'].includes(t.type))) return;
  const start = source.split('\n', inline.map[0]).reduce((n, line) => n + line.length + 1, 0);
  const text = source.slice(start).trimEnd();
  if (text.length < 2) return;
  const middle = text.length / 2;
  let best: number | undefined;
  // Prefer a nearby sentence end, then whitespace, then a grapheme boundary
  // (CJK or a single unbroken word). Never split a surrogate pair or emoji.
  for (const boundary of [/[。！？；.!?;]\s*/gu, /\s+/gu]) {
    for (const m of text.matchAll(boundary)) {
      const at = m.index + m[0].length;
      if (Math.abs(at - middle) <= middle * .45 && (best === undefined || Math.abs(at - middle) < Math.abs(best - middle))) best = at;
    }
    if (best !== undefined) return start + best;
  }
  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text);
  const at = segments.containing(Math.floor(middle))?.index;
  if (at) return start + at;
}

function fragment(page: Slide, from: number, to: number): Slide {
  if (!from && to === page.source.length) return page;
  const source = page.source.slice(from, to);
  const start = page.start + from;
  return {
    start, end: page.start + to, source,
    focus: from ? start + (source.match(/^\s*/)?.[0].length ?? 0) : page.focus,
    layout: from ? 'auto' : page.layout,
    layoutMarker: from ? undefined : page.layoutMarker,
    continuation: from > 0, references: page.references,
  };
}

export async function paginateSection(
  page: Slide, first: boolean, theme: SlideTheme, dir: string | null, language: Language,
  cancelled: () => boolean = () => false
): Promise<SlidePart[]> {
  const output: SlidePart[] = [];
  let cuts: Cut[] | undefined;
  let lastYield = performance.now();
  const visit = async (begin: Cut, end: number): Promise<void> => {
    if (cancelled()) return;
    // Give editing and tab switches a chance to cancel a long layout.
    if (performance.now() - lastYield > 32) {
      await new Promise(resolve => setTimeout(resolve, 0));
      if (cancelled()) return;
      lastYield = performance.now();
    }
    const part = fragment(page, begin.at, end);
    const head = first && !begin.at;
    let measured = await measureSlide(part, head, theme, dir, language, begin.listStart);
    if (cancelled()) return;
    if (measured.issue === 'overflow' && measured.layout === 'cover' && part.layout === 'auto') {
      // An inferred cover has a narrower text area than a regular page.
      measured = await measureSlide({ ...part, layout: 'body' }, head, theme, dir, language, begin.listStart);
    }
    // A manual column divider pairs two specific blocks. Keep its composition
    // intact and surface a real overflow if it can't fit safely.
    if (measured.issue === 'overflow' && page.right === undefined) {
      cuts ??= blockCuts(page.source);
      const within = cuts.filter(c => c.at > begin.at && c.at < end);
      const headings = within.filter(c => c.heading);
      const options = headings.length ? headings : within;
      const prose = options.length ? undefined : proseCut(part.source);
      const split = prose ? { at: begin.at + prose } : options[Math.floor((options.length - 1) / 2)];
      if (split && begin.at < split.at && split.at < end) {
        await visit(begin, split.at);
        await visit(split, end);
        return;
      }
    }
    output.push({ from: begin.at, to: end, measured });
  };
  await visit({ at: 0 }, page.source.length);
  return output;
}

// The editor and exporter both use these exact source ranges and measurements.
export function assembleSlides(sections: Deck, parts: (SlidePart[] | undefined)[]) {
  const pages: Slide[] = [];
  const bodies: (MeasuredSlide | undefined)[] = [];
  sections.pages.forEach((page, index) => {
    const resolved = parts[index];
    if (!resolved?.length) {
      pages.push(page);
      bodies.push(undefined);
      return;
    }
    for (const { from, to, measured } of resolved) {
      pages.push(fragment(page, from, to));
      bodies.push(measured);
    }
  });
  const results = bodies.map((body, i) => body && numberSlide(body, sections.theme, i, pages.length));
  return { deck: { ...sections, pages }, results };
}
