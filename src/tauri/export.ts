import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { toFolioFileUrl } from '../lib/mediaUrl';

async function dataUrl(src: string) {
  const response = await fetch(src);
  if (!response.ok) throw new Error('Missing resource');
  const blob = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function embedResources(html: string) {
  // Parse inertly. Never request remote images while preparing a print or PNG.
  const head = document.createElement('template');
  const body = document.createElement('template');
  const headStart = html.indexOf('<head>') + '<head>'.length;
  head.innerHTML = html.slice(headStart, html.indexOf('</head>'));
  body.innerHTML = html.slice(html.indexOf('<body>') + '<body>'.length, html.lastIndexOf('</body>'));
  const cache = new Map<string, Promise<string>>();
  const embed = (src: string) => {
    if (!cache.has(src)) cache.set(src, dataUrl(src).catch(() => src));
    return cache.get(src)!;
  };
  const localMedia = (src: string) => {
    if (src.startsWith('file:///')) {
      const path = decodeURIComponent(new URL(src).pathname).replace(/^\/([a-z]:\/)/i, '$1');
      return toFolioFileUrl(path);
    }
    if (src.startsWith('folio-file://') || src.startsWith('http://folio-file.localhost/')) return src;
  };
  await Promise.all(Array.from(body.content.querySelectorAll('img[src]'), async img => {
    const src = img.getAttribute('src')!;
    const local = localMedia(src);
    if (local) img.setAttribute('src', await embed(local));
  }));
  await Promise.all(Array.from(head.content.querySelectorAll('style'), async style => {
    const css = style.textContent || '';
    const pattern = /url\(\s*["']?([^"')]+)["']?\s*\)/g;
    const replacements = new Map<string, string>();
    await Promise.all(Array.from(css.matchAll(pattern), async ([token, src]) => {
      const url = localMedia(src) ?? (/KaTeX_[\w.-]+\.(woff2?|ttf)$/i.test(src) ? new URL(src, location.href).href : '');
      if (url && (url.startsWith(location.origin + '/') || localMedia(url))) {
        replacements.set(token, 'url("' + await embed(url) + '")');
      }
    }));
    style.textContent = css.replace(pattern, token => replacements.get(token) ?? token);
  }));
  return html.slice(0, headStart) + head.innerHTML + '</head><body>' + body.innerHTML + '</body></html>';
}

export async function exportFile(format: 'pdf' | 'html' | 'png', source: string, name: string, slides = false) {
  const filePath = await save({
    defaultPath: name + '.' + format,
    filters: [{ name: format.toUpperCase(), extensions: [format] }],
  });
  if (!filePath) return { ok: false, canceled: true };
  const html = await embedResources(source);
  const truncated = await invoke<boolean>('export_document', { filePath, html, format, slides });
  return { ok: true, filePath, truncated };
}
