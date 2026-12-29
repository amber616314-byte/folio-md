import type { Language } from '../types';
import pageCss from '../styles/slidePage.css?inline';
import katexCss from 'katex/dist/katex.min.css?inline';
import { EXPORT_OFFLINE_CSP, escapeHtml, localPathToFileUrl, sanitizeExportBodyHtml } from './exportHtml';
import { parseSlides } from './slides';
import { assembleSlides, paginateSection } from './slidePagination';
import { slideText } from './slideText';

const printCss = `
@page { size: 1280px 720px; margin: 0; }
html, body, main { margin: 0; padding: 0; width: 1280px; }
main > .folio-slide { break-after: page; break-inside: avoid; }
main > .folio-slide:last-child { break-after: auto; }
`;

// Rebuild from a single Markdown snapshot, even if the user exports in the
// same keystroke as an edit or navigates to another document during rendering.
export async function buildSlidePdf(text: string, dir: string | null, language: Language, title: string) {
  const deck = parseSlides(text);
  const msg = slideText[language];
  const root = document.createElement('main');
  const parts = [];
  for (const [index, page] of deck.pages.entries()) {
    parts.push(await paginateSection(page, index === 0, deck.theme, dir, language));
  }
  const { results } = assembleSlides(deck, parts);
  for (const [index, rendered] of results.entries()) {
    if (!rendered) throw new Error(msg.page(index + 1) + ' · ' + msg.error);
    if (rendered.issue) throw new Error(msg.page(index + 1) + ' · ' + msg[rendered.issue]);
    root.insertAdjacentHTML('beforeend', rendered.html);
  }
  for (const image of root.querySelectorAll('img[src]')) {
    const src = image.getAttribute('src')!;
    if (src.startsWith('folio-file:') || src.startsWith('http://folio-file.localhost/')) {
      const path = new URL(src).searchParams.get('path');
      if (!path) throw new Error(msg.image);
      image.setAttribute('src', localPathToFileUrl(path));
    }
  }
  const hasMath = root.querySelector('.katex');
  const body = sanitizeExportBodyHtml(root);
  return `<!doctype html><html lang="${language}"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${EXPORT_OFFLINE_CSP}">
<title>${escapeHtml(title)}</title>
${hasMath ? `<style>${katexCss}</style>` : ''}
<style>${pageCss}\n${printCss}</style>
</head><body><main>${body}</main></body></html>`;
}
