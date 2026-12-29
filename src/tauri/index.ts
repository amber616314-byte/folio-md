import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ask, message, open, save } from '@tauri-apps/plugin-dialog';
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import { getMessages } from '../lib/i18n';
import type { FolioAPI } from '../types';
import { assetApi } from './assets';
import { subscribe } from './events';
import { exportFile } from './export';

const current = getCurrentWindow();
let enteredFullscreen = false;
const chinese = () => document.documentElement.lang === 'zh-CN';
const messages = () => getMessages(chinese() ? 'zh-CN' : 'en');
const filters = [
  { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mdx'] },
  { name: 'Text', extensions: ['txt', 'json', 'yaml', 'yml', 'toml', 'xml', 'csv', 'log', 'ini', 'conf'] },
];

function request<T>(operation: string, args: object): Promise<T> {
  return invoke<T>('document', { request: { operation, ...args } });
}

async function choice(prompt: string, yes: string, no: string) {
  const result = await message(prompt, {
    title: 'Folio', kind: 'warning',
    buttons: { yes, no, cancel: messages().common.cancel },
  });
  return result === yes || result === 'Yes' ? 'yes' : result === no || result === 'No' ? 'no' : 'cancel';
}

async function checkForUpdate() {
  const repository = 'amber616314-byte/folio-md';
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return undefined;
  const release = await response.json();
  const version = /^v?(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
  if (!version || release.prerelease || version.localeCompare(__APP_VERSION__, 'en', { numeric: true }) <= 0) return null;
  if (!release.assets?.some((asset: { name: string }) => /tauri.*\.exe$/i.test(asset.name))) return null;
  return { version, releaseUrl: `https://github.com/${repository}/releases/tag/${release.tag_name}` };
}

const dropped = new WeakMap<File, string>();
if (current.label === 'main') {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a[target="_blank"]');
    if (!link) return;
    event.preventDefault();
    void folioApi.openExternal(link.href);
  });
  // Native file drops carry paths, while the editor needs a DOM drop at the cursor.
  void current.onDragDropEvent(({ payload }) => {
    if (payload.type !== 'drop') return;
    const dataTransfer = new DataTransfer();
    for (const path of payload.paths) {
      const file = new File([], path.split(/[\\/]/).pop() || path);
      dropped.set(file, path);
      dataTransfer.items.add(file);
    }
    const clientX = payload.position.x / window.devicePixelRatio;
    const clientY = payload.position.y / window.devicePixelRatio;
    const target = document.elementFromPoint(clientX, clientY) ?? document.querySelector('.app-shell');
    target?.dispatchEvent(new DragEvent('drop', { dataTransfer, clientX, clientY, bubbles: true, cancelable: true }));
  });
  const title = document.querySelector('title');
  if (title) new MutationObserver(() => void current.setTitle(document.title)).observe(title, { childList: true });
}

export const folioApi: FolioAPI = {
  ...assetApi,
  platform: navigator.platform.startsWith('Win') ? 'win32' : /Mac/.test(navigator.platform) ? 'darwin' : 'linux',
  getInitialPath: () => invoke('initial_path'),
  getPathForFile: (file) => dropped.get(file) || '',
  openFileDialog: () => open({ multiple: true, filters }),
  readFile: (filePath) => request('read', { filePath }),
  writeFile: (filePath, content, options = {}) => request('write', { filePath, content, options }),
  async saveAsDialog(defaultPath) {
    const filePath = await save({ defaultPath, filters });
    if (!filePath) return { ok: false, canceled: true };
    const name = filePath.split(/[\\/]/).pop()!;
    return { ok: true, filePath, name, dir: filePath.slice(0, -name.length) };
  },
  createFileInFolder: (folderPath, fileName, initialContent) =>
    request('create', { folderPath, fileName, initialContent }),
  statPath: (targetPath) => request('stat', { targetPath }),
  async openFolderDialog() {
    const path = await open({ directory: true });
    if (!path) return null;
    const result = await folioApi.readFolderTree(path);
    if (!result.ok || !result.folderPath || !result.tree) {
      await message(result.error || messages().toasts.cannotOpenFile, { title: 'Folio', kind: 'error' });
      return null;
    }
    return { folderPath: result.folderPath, name: result.name || path, tree: result.tree, isLargeWorkspace: result.isLargeWorkspace };
  },
  readFolderTree: (folderPath) => request('tree', { folderPath }),
  readFolderChildren: (dirPath) => request('children', { dirPath }),
  searchFolderContent: (folderPath, query, options) => request('search', { folderPath, query, ...options }),
  async cancelFolderSearch(requestId) {
    await request<boolean>('cancelSearch', { requestId });
  },
  watchFile: (path) => invoke('watch', { path, folder: false, large: false }),
  watchFolder: (path, options) =>
    invoke<boolean>('watch', { path, folder: true, large: Boolean(options?.isLargeWorkspace) }).catch(() => false),
  onFileExternalChange: (callback) => subscribe('file-changed', callback),
  onFolderChanged: (callback) => subscribe('folder-changed', callback),
  onOpenPathFromOS: (callback) => subscribe('open-path', callback),
  onRequestClose: (callback) => {
    const listener = current.onCloseRequested((event) => {
      event.preventDefault();
      callback();
    });
    return () => { void listener.then((dispose) => dispose()); };
  },
  confirmClose: () => current.destroy(),
  async confirmUnsavedClose(titles) {
    const result = await choice(
      [chinese() ? '是否保存以下文档的更改？' : 'Save changes to these documents?', ...titles].join('\n'),
      messages().common.save, chinese() ? '不保存' : 'Discard',
    );
    return result === 'yes' ? 'save' : result === 'no' ? 'discard' : 'cancel';
  },
  confirmOverwriteConflict: (title) => ask(messages().conflict.confirmOverwrite(title), 'Folio'),
  confirmMissingFile: (title) => ask(chinese()
    ? `「${title}」已被移动或删除。要在原位置重新创建吗？`
    : `“${title}” was moved or deleted. Recreate it at the original location?`, 'Folio'),
  async confirmEncodingSave(title, encoding) {
    const result = await choice(messages().encoding.confirmConvert(title, encoding),
      messages().common.save, messages().encoding.saveAsUtf8);
    return result === 'yes' ? 'utf8' : result === 'no' ? 'save-as' : 'cancel';
  },
  openExternal: (url) => openUrl(url).then(() => true, () => false),
  openLocalPath: (path) => invoke('open_attachment', { path }),
  revealInExplorer: (path) => revealItemInDir(path).then(() => true, () => false),
  setThemeOverlay: (color) => current.setTheme(parseInt(color.slice(1, 3), 16) < 128 ? 'dark' : 'light'),
  checkForUpdate,
  exportHtml: (html, name) => exportFile('html', html, name),
  async setPresentationFullscreen(active) {
    if (active) {
      enteredFullscreen = !await current.isFullscreen();
      if (enteredFullscreen) await current.setFullscreen(true);
    } else if (enteredFullscreen) {
      await current.setFullscreen(false);
      enteredFullscreen = false;
    }
  },
  exportPdf: (html, name, slides) => exportFile('pdf', html, name, slides),
  exportPng: (html, name) => exportFile('png', html, name),
};
