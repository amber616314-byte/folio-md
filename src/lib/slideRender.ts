import { fromBase64, renderMarkdown } from './markdown';
import { renderMermaidSafe } from './mermaidRuntime';
import { slideText } from './slideText';
import type { Slide, SlideLayout, SlideTheme } from './slides';
import type { Language } from '../types';
import '../styles/slidePage.css';

export type SlideIssue = 'overflow' | 'image' | 'remote' | 'diagram' | 'error';
export interface MeasuredSlide {
  content: string;
  title?: string;
  layout: SlideLayout;
  issue?: SlideIssue;
}

function element(tag: string, className: string) {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function makeColumn(source: string, dir: string | null, language: Language, references: Slide['references']) {
  // Build in an inert template. Only local images will be attached to the document.
  const template = document.createElement('template');
  template.innerHTML = renderMarkdown(source, dir, language, references).html;
  const root = template.content;
  root.querySelectorAll(
    'button, .code-block-header, .mermaid-card-header, .table-actions, style, link, video, audio, source, object, iframe, form'
  ).forEach(node => node.remove());
  root.querySelectorAll('[style]').forEach(node => {
    if (node.closest('.katex')) return;
    const align = node.matches('th,td') ? (node as HTMLElement).style.textAlign : '';
    node.removeAttribute('style');
    if (align) (node as HTMLElement).style.textAlign = align;
  });
  root.querySelectorAll('img').forEach(img => {
    img.removeAttribute('srcset');
    img.removeAttribute('loading');
    const src = img.getAttribute('src') || '';
    if (!/^(?:data:image\/|file:\/\/\/|folio-file:\/\/local\/?\?|http:\/\/folio-file\.localhost\/local\?)/i.test(src)) {
      img.removeAttribute('src');
      img.dataset.failure = /^https?:/i.test(src) ? 'remote' : 'image';
    }
  });
  const column = element('div', 'slide-col');
  column.append(root);
  return column;
}

function splitColumn(left: HTMLElement, right: HTMLElement) {
  const list = left.firstElementChild;
  if (left.childElementCount === 1 && list?.matches('ul,ol') && list.childElementCount > 1) {
    const half = Math.ceil(list.childElementCount / 2);
    const rest = list.cloneNode(false) as HTMLElement;
    if (rest.tagName === 'OL') rest.setAttribute('start', String(Number(list.getAttribute('start') || 1) + half));
    rest.append(...Array.from(list.children).slice(half));
    right.append(rest);
    return;
  }
  const blocks = Array.from(left.children);
  const secondHeading = blocks.findIndex((node, i) => i > 0 && node.matches('h2,h3,h4'));
  right.append(...blocks.slice(secondHeading > 0 ? secondHeading : Math.ceil(blocks.length / 2)));
}

export type RenderedSlide = Omit<MeasuredSlide, 'content'> & { html: string };

// The footer is outside the measured area. Number slides only after every
// section has been paginated, including any automatic continuation pages.
export function numberSlide(measured: MeasuredSlide, theme: SlideTheme, index: number, total: number): RenderedSlide {
  const { content, ...meta } = measured;
  const count = String(index + 1).padStart(2, '0') + '  /  ' + String(total).padStart(2, '0');
  const footer = meta.layout === 'cover' ? '' : '<div class="slide-folio">' + count + '</div>';
  const html = `<section class="folio-slide" data-theme-slide="${theme}" data-layout="${meta.layout}">${content}${footer}</section>`;
  return { ...meta, html };
}

function compose(page: Slide, dir: string | null, language: Language, first: boolean, theme: SlideTheme, listStart?: number) {
  const sheet = element('section', 'folio-slide');
  const content = element('div', 'slide-content');
  const body = element('div', 'slide-body');
  const left = makeColumn(page.source, dir, language, page.references);
  const right = page.right !== undefined
    ? makeColumn(page.right, dir, language, page.references) : element('div', 'slide-col');
  if (listStart !== undefined && left.firstElementChild?.matches('ol')) {
    left.firstElementChild.setAttribute('start', String(listStart));
  }
  const title = left.firstElementChild;
  const images = left.querySelectorAll(':scope > p > img, :scope > img, :scope > p > a > img:only-child');
  const image = images[0];
  let layout = page.layout;
  if (layout === 'auto') {
    if (page.right !== undefined) layout = 'columns';
    else if (images.length === 1 && left.textContent?.trim()) layout = 'image';
    else if (first && title?.matches('h1') && left.childElementCount <= 3 &&
      !left.querySelector('ul,ol,pre,table,.mermaid-card,img,.katex-block')) layout = 'cover';
    else layout = 'body';
  }
  if (layout === 'image' && image && !right.querySelector('img')) {
    const figure = image.parentElement?.matches('a') ? image.parentElement : image;
    const parent = figure.parentElement;
    right.append(figure);
    if (parent?.matches('p') && !parent.textContent?.trim() && !parent.querySelector('img')) parent.remove();
  }
  if (layout === 'image' && !right.querySelector('img')) layout = 'body';
  // A title and a picture alone form a two-part composition. Keep the title
  // beside the image instead of leaving the entire left column empty.
  if (layout !== 'cover' && title?.matches('h1,h2') && (layout !== 'image' || left.childElementCount > 1)) {
    content.append(title);
  }
  if (layout === 'columns' && page.right === undefined) splitColumn(left, right);
  if (layout === 'columns' || layout === 'image') {
    body.append(left, right);
  } else {
    left.append(...Array.from(right.childNodes));
    body.append(left);
  }
  sheet.dataset.themeSlide = theme;
  sheet.dataset.layout = layout;
  content.append(body);
  sheet.append(content);
  return { sheet, content, layout };
}

let diagramId = 0;

async function loadMedia(sheet: HTMLElement, theme: SlideTheme, language: Language) {
  let issue: SlideIssue | undefined;
  const fail = (node: Element, reason: SlideIssue) => {
    issue ??= reason;
    const fallback = element('span', 'slide-failed');
    fallback.textContent = slideText[language][reason];
    node.replaceWith(fallback);
  };
  const images = Array.from(sheet.querySelectorAll('img'), async img => {
    if (img.dataset.failure) {
      fail(img, img.dataset.failure === 'remote' ? 'remote' : 'image');
      return;
    }
    let timer: number | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => { timer = window.setTimeout(reject, 10000); });
      await Promise.race([img.decode(), timeout]);
      if (!img.naturalWidth) fail(img, 'image');
    } catch {
      fail(img, 'image');
    } finally {
      clearTimeout(timer);
    }
  });
  for (const node of sheet.querySelectorAll<HTMLElement>('.mermaid-canvas[data-mermaid-b64]')) {
    try {
      const code = fromBase64(node.dataset.mermaidB64!);
      node.innerHTML = await renderMermaidSafe('folio-slide-mmd-' + ++diagramId, code, theme === 'dark' ? 'claude-dark' : 'claude-light', true);
      node.removeAttribute('data-mermaid-b64');
    } catch {
      fail(node, 'diagram');
    }
  }
  await Promise.all(images);
  return issue;
}

function fitContent(content: HTMLElement) {
  const fits = (size: number) => {
    content.style.fontSize = size + 'px';
    return content.scrollHeight <= content.clientHeight + 1 && content.scrollWidth <= content.clientWidth + 1 &&
      Array.from(content.querySelectorAll<HTMLElement>('.slide-col')).every(col => col.scrollWidth <= col.clientWidth + 1);
  };
  if (fits(32)) return true;
  // Keep text legible. Below 22px flag the page rather than silently shrinking or cropping it.
  let low = 22;
  let high = 31;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return fits(low);
}

export async function measureSlide(
  page: Slide, first: boolean, theme: SlideTheme, dir: string | null, language: Language, listStart?: number
): Promise<MeasuredSlide> {
  const { sheet, content, layout } = compose(page, dir, language, first, theme, listStart);
  const issue = await loadMedia(sheet, theme, language);
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none;contain:layout style paint';
  holder.append(sheet);
  document.body.append(holder);
  try {
    if (sheet.querySelector('.katex')) {
      // Trigger font loading before waiting on the FontFaceSet.
      void content.offsetHeight;
      await document.fonts.ready;
    }
    const fits = fitContent(content);
    const title = content.querySelector('h1,h2,h3')?.textContent?.trim();
    return { content: content.outerHTML, layout, title, issue: issue ?? (fits ? undefined : 'overflow') };
  } finally {
    holder.remove();
  }
}
