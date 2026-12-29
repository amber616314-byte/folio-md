const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, Menu, screen, globalShortcut, session } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { checkForUpdate, downloadUpdateAsset } = require('./updates.cjs');
const { createDocumentWindow } = require('./documentWindow.cjs');
const { startFolderSearch, cancelFolderSearch } = require('./folderSearch.cjs');
const { readFolderLevel, readInitialFolderTree } = require('./folderTree.cjs');
const { isAllowedExportUrl, hardenExportHtmlForWindow } = require('./exportSecurity.cjs');
const { saveImageAsset } = require('./imageStore.cjs');
const {
  listInstalledThemes,
  installThemeFromFile,
  removeInstalledTheme,
  seedStarterThemes,
} = require('./themeStore.cjs');
const {
  PIN_COLLAPSED_HEIGHT,
  createDefaultPinState,
  clampPinBounds,
  loadPinStateSync,
  addExcerptToState,
  removeExcerptFromState,
  clearPinState,
} = require('./pinStore.cjs');

const isDev = !app.isPackaged && (process.env.FOLIO_DEV || '').trim() === '1';
const isMac = process.platform === 'darwin';
const MD_EXTENSIONS = new Set(['.md', '.markdown', '.mdown', '.mkd', '.mdx', '.txt']);
function isTextDocument(filePath) {
  if (typeof filePath !== 'string' || !filePath) return false;
  const name = path.basename(filePath).replace(/[ .]+$/, '');
  return !name.includes(':') && !/\.(exe|com|dll|msi|scr|sys)$/i.test(name);
}
const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  '.vscode',
  '.idea',
  'dist',
  'build',
  'out',
  '__pycache__',
  '.next',
  '.nuxt',
  'release',
]);

let mainWindow = null;
let pinWindow = null;
let pinState = null;
let pinAppearance = {
  theme: 'claude-light',
  fontStyle: 'editorial',
  customFontFamily: '',
  fontSize: 15,
  language: 'en',
};
let isAppQuitting = false;
let isQuittingConfirmed = false;
let fileWatcher = null;
let watchedFilePath = null;
let folderWatcher = null;
let watchedFolderPath = null;
let watchedFolderIsLarge = false;
const selfWriteGuard = new Map(); // filePath -> most recent unobserved save
let pendingInitialPath = extractPathFromArgv(process.argv);
let currentLanguage = 'en';
let downloadedUpdate = null; // { version, installerPath }
let activeUpdateDownload = null;

const IMAGE_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const MAIN_STRINGS = {
  'zh-CN': {
    openFileTitle: '打开 Markdown 文件',
    markdownFilter: 'Markdown 文档',
    textFilter: '文本文件',
    allFilesFilter: '所有文件',
    readFailed: '读取文件失败',
    writeFailed: '保存文件失败',
    invalidDocument: '请选择受支持的文本文档',
    invalidFileName: '请输入有效的文件名',
    saveAsTitle: '另存为 Markdown 文件',
    fileExists: '该文件名已存在',
    createFailed: '创建文件失败',
    openFolderTitle: '打开文档文件夹',
    folderNotFound: '文件夹不存在',
    folderAccessDenied: '没有权限读取此文件夹',
    folderReadFailed: '读取文件夹失败',
    exportHtmlTitle: '导出为独立 HTML',
    htmlFilter: 'HTML 网页',
    exportHtmlFailed: '导出 HTML 失败',
    exportPdfTitle: '导出为 PDF 文档',
    pdfFilter: 'PDF 文档',
    exportPdfFailed: '导出 PDF 失败',
    exportPngTitle: '导出为 PNG 长图',
    pngFilter: 'PNG 图片',
    exportPngFailed: '导出 PNG 长图失败',
    unsavedCloseTitle: '未保存的更改',
    unsavedCloseMessage: (count) =>
      count === 1 ? '当前有 1 篇文档尚未保存，退出前是否保存？' : `当前有 ${count} 篇文档尚未保存，退出前是否保存？`,
    btnSaveAndClose: '保存并退出',
    btnDiscardAndClose: '不保存退出',
    btnCancel: '取消',
    conflictOverwriteTitle: '外部修改冲突',
    conflictOverwriteMessage: (name) => `「${name}」在磁盘上已被外部程序修改。`,
    conflictOverwriteDetail: '继续保存将覆盖磁盘上的外部版本。你可以选择取消，然后在顶部横幅点击「重新加载」查看最新内容。',
    btnOverwrite: '覆盖磁盘文件',
    encodingSaveTitle: '转换文件编码确认',
    encodingSaveMessage: (name, enc) => `「${name}」原文件不是 UTF-8 编码（检测到 ${enc}）。`,
    encodingSaveDetail: '直接保存将会把原文件转为 UTF-8 编码写回磁盘。你可以选择「另存为 UTF-8」以保留原始旧编码文件。',
    btnSaveAsUtf8: '另存为 UTF-8',
    btnConvertAndSave: '转为 UTF-8 保存',
    missingFileTitle: '原文件已移动或删除',
    missingFileMessage: (name) => `「${name}」在磁盘上的原位置已不存在（可能被外部程序重命名或删除）。`,
    missingFileDetail: '是否要在原路径重新创建该文件？选择「取消」可改为另存为新路径。',
    btnRecreate: '重新创建并保存',
    saveBeforeImageTitle: '请先保存文档',
    saveBeforeImageMessage: '插入本地图片前，需要先保存当前文档。',
    saveBeforeImageDetail: '保存后，Folio 会将粘贴或拖入的图片自动存入文档同级的 assets 目录，并插入相对路径链接。',
    btnSaveNow: '保存文档',
    pickImageTitle: '选择要插入的图片',
    imageFilter: '图片文件',
  },
  en: {
    openFileTitle: 'Open Markdown File',
    markdownFilter: 'Markdown Documents',
    textFilter: 'Text Files',
    allFilesFilter: 'All Files',
    readFailed: 'Failed to read file',
    writeFailed: 'Failed to save file',
    invalidDocument: 'Choose a supported text document',
    invalidFileName: 'Enter a valid file name',
    saveAsTitle: 'Save As Markdown File',
    fileExists: 'A file with this name already exists',
    createFailed: 'Failed to create file',
    openFolderTitle: 'Open Workspace Folder',
    folderNotFound: 'Folder does not exist',
    folderAccessDenied: 'Permission denied when reading this folder',
    folderReadFailed: 'Failed to read folder',
    exportHtmlTitle: 'Export Standalone HTML',
    htmlFilter: 'HTML Document',
    exportHtmlFailed: 'Failed to export HTML',
    exportPdfTitle: 'Export as PDF',
    pdfFilter: 'PDF Document',
    exportPdfFailed: 'Failed to export PDF',
    exportPngTitle: 'Export as PNG Image',
    pngFilter: 'PNG Image',
    exportPngFailed: 'Failed to export PNG image',
    unsavedCloseTitle: 'Unsaved Changes',
    unsavedCloseMessage: (count) =>
      count === 1
        ? 'You have 1 unsaved document. Save changes before closing?'
        : `You have ${count} unsaved documents. Save changes before closing?`,
    btnSaveAndClose: 'Save & Close',
    btnDiscardAndClose: "Don't Save",
    btnCancel: 'Cancel',
    conflictOverwriteTitle: 'External File Conflict',
    conflictOverwriteMessage: (name) => `"${name}" was modified externally on disk.`,
    conflictOverwriteDetail:
      'Saving now will overwrite the newer version on disk. You can cancel and click Reload in the banner to inspect the external changes.',
    btnOverwrite: 'Overwrite Disk File',
    encodingSaveTitle: 'Convert File Encoding',
    encodingSaveMessage: (name, enc) => `"${name}" is not UTF-8 encoded (detected ${enc}).`,
    encodingSaveDetail:
      'Saving directly will overwrite the original file as UTF-8. Choose "Save As UTF-8" to preserve the original legacy-encoded file.',
    btnSaveAsUtf8: 'Save As UTF-8',
    btnConvertAndSave: 'Save as UTF-8',
    missingFileTitle: 'Original File Moved or Deleted',
    missingFileMessage: (name) => `"${name}" no longer exists at its original disk path (it may have been renamed or deleted externally).`,
    missingFileDetail: 'Recreate the file at the original path? Choose Cancel if you prefer to Save As elsewhere.',
    btnRecreate: 'Recreate & Save',
    saveBeforeImageTitle: 'Save Document First',
    saveBeforeImageMessage: 'Please save this document before inserting local images.',
    saveBeforeImageDetail: 'Once saved, Folio automatically stores pasted or dropped images in an assets folder next to the document and inserts a relative link.',
    btnSaveNow: 'Save Document',
    pickImageTitle: 'Insert Image',
    imageFilter: 'Image Files',
  },
};

function getMainStrings() {
  return MAIN_STRINGS[currentLanguage] || MAIN_STRINGS.en;
}

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });
const UTF16LE_DECODER = new TextDecoder('utf-16le', { fatal: false });
const UTF16BE_DECODER = new TextDecoder('utf-16be', { fatal: false });
let GB18030_FATAL_DECODER = null;
let GB18030_LOOSE_DECODER = null;
try {
  GB18030_FATAL_DECODER = new TextDecoder('gb18030', { fatal: true });
  GB18030_LOOSE_DECODER = new TextDecoder('gb18030', { fatal: false });
} catch {
  // Fallback if ICU lacks gb18030
}

function finalizeDecodedText(rawText, encoding, hasBom) {
  const lineEnding = rawText.includes('\r\n') ? '\r\n' : '\n';
  const content = rawText.replace(/\r\n/g, '\n');
  return { content, encoding, lineEnding, hasBom };
}

/**
 * Decodes a raw file buffer with BOM detection (UTF-16 LE/BE, UTF-8), strict UTF-8 validation,
 * and GB18030/GBK fallback for legacy Chinese text files. Normalizes internal line endings to LF
 * while preserving original `lineEnding` and `hasBom` metadata for lossless save.
 */
function decodeFileBuffer(buf) {
  // Check UTF-16 LE BOM (FF FE) and UTF-16 BE BOM (FE FF)
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    let text = UTF16LE_DECODER.decode(buf.subarray(2));
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return finalizeDecodedText(text, 'utf-16le', true);
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let text = UTF16BE_DECODER.decode(buf.subarray(2));
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return finalizeDecodedText(text, 'utf-16be', true);
  }

  const hasUtf8Bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  try {
    let text = UTF8_FATAL_DECODER.decode(buf);
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }
    return finalizeDecodedText(text, 'utf-8', hasUtf8Bom);
  } catch {
    if (GB18030_FATAL_DECODER) {
      try {
        return finalizeDecodedText(GB18030_FATAL_DECODER.decode(buf), 'gb18030', false);
      } catch {
        // Fall through to loose decoder
      }
    }
    const fallback = GB18030_LOOSE_DECODER
      ? GB18030_LOOSE_DECODER.decode(buf)
      : buf.toString('utf-8');
    return finalizeDecodedText(fallback, 'unknown', false);
  }
}

function encodeUtf8Buffer(content, lineEnding = '\n', hasBom = false) {
  const normalized = String(content ?? '').replace(/\r\n/g, '\n');
  const withEol = lineEnding === '\r\n' ? normalized.replace(/\n/g, '\r\n') : normalized;
  const bodyBuf = Buffer.from(withEol, 'utf-8');
  return hasBom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bodyBuf]) : bodyBuf;
}

function hashBuffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

const LINK_UNAVAILABLE = new Set(['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM', 'EACCES', 'EXDEV', 'EINVAL', 'EMLINK']);

async function replaceDocument(tmpPath, filePath, expected) {
  // Keep the original inode reachable through the last check and rename.
  // In-place writes in that narrow interval can then be returned to the user.
  const recovery = path.join(path.dirname(filePath), 'Folio-Recovered-' + crypto.randomUUID() + path.extname(filePath));
  let linked = false;
  try {
    await fs.promises.link(filePath, recovery);
    linked = true;
  } catch (err) {
    if (!LINK_UNAVAILABLE.has(err.code)) throw err;
  }

  try {
    const unchanged = (await fs.promises.readFile(filePath)).equals(expected.bytes);
    const stat = await fs.promises.stat(filePath);
    if (!unchanged || stat.dev !== expected.stat.dev || stat.ino !== expected.stat.ino ||
        stat.size !== expected.size || stat.mtimeMs !== expected.mtimeMs) {
      throw Object.assign(new Error('Document changed during save'), { code: 'ESTALE' });
    }
    await fs.promises.rename(tmpPath, filePath);
  } catch (err) {
    if (linked) await fs.promises.unlink(recovery);
    throw err;
  }

  if (linked) {
    try {
      if (!(await fs.promises.readFile(recovery)).equals(expected.bytes)) return recovery;
      await fs.promises.unlink(recovery);
    } catch (err) {
      // The new file is already committed. Retain any unverified copy.
      if (err.code !== 'ENOENT') return recovery;
    }
  }
}

/**
 * Atomic same-directory write (temp file -> fsync -> rename) so a mid-write crash or I/O error
 * can never truncate or corrupt an existing document on disk.
 */
async function atomicWriteFile(filePath, data, { createOnly = false, expected } = {}) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf-8');
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tmpPath = path.join(
    dir,
    `.${base}.folio-tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );
  let handle = await fs.promises.open(tmpPath, 'wx');
  try {
    await handle.writeFile(buf);
    await handle.sync();
    await handle.close();
    handle = null;
    if (createOnly) {
      try {
        await fs.promises.link(tmpPath, filePath);
      } catch (err) {
        if (!LINK_UNAVAILABLE.has(err.code)) throw err;
        // Some removable drives lack hard links. Only the temporary path is safe to unlink on failure.
        handle = await fs.promises.open(filePath, 'wx');
        await handle.writeFile(buf);
        await handle.sync();
        await handle.close();
        handle = null;
      }
      await fs.promises.unlink(tmpPath).catch(() => {});
    } else if (expected) {
      return await replaceDocument(tmpPath, filePath, expected);
    } else {
      await fs.promises.rename(tmpPath, filePath);
    }
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    await fs.promises.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

/**
 * Resolves a KaTeX font filename (e.g. KaTeX_Main-Regular-xxxx.woff2 or KaTeX_Main-Regular.woff2)
 * from the bundled dist/assets directory or node_modules/katex/dist/fonts.
 */
function findLocalFontFile(rawFontUrl) {
  const clean = rawFontUrl.split(/[?#]/)[0].replace(/^file:\/\/\/?/i, '').replace(/^https?:\/\/[^/]+/i, '');
  const baseName = path.basename(decodeURIComponent(clean));
  const candidates = [
    path.join(__dirname, '..', 'dist', clean.replace(/^\/+/, '')),
    path.join(__dirname, '..', 'dist', 'assets', baseName),
    path.join(__dirname, '..', 'node_modules', 'katex', 'dist', 'fonts', baseName),
  ];
  const unhashed = baseName.replace(/-[A-Za-z0-9_-]{6,12}(\.(?:woff2?|ttf))$/i, '$1');
  if (unhashed !== baseName) {
    candidates.push(path.join(__dirname, '..', 'node_modules', 'katex', 'dist', 'fonts', unhashed));
  }
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

/**
 * Inlines bundled math fonts (preferring .woff2, falling back to .woff / .ttf) as Base64 data URIs
 * inside exported standalone HTML so ZERO local or host font paths remain.
 */
async function inlineExportFontsInHtml(html) {
  const fontFaceRegex = /@font-face\s*\{[^}]*\}/gi;
  const matches = Array.from(html.matchAll(fontFaceRegex));
  if (matches.length === 0) return html;

  const fontCache = new Map();
  const formatOrder = [
    { ext: 'woff2', mime: 'font/woff2', fmt: 'woff2' },
    { ext: 'woff', mime: 'font/woff', fmt: 'woff' },
    { ext: 'ttf', mime: 'font/ttf', fmt: 'truetype' },
  ];

  let result = html;
  for (const m of matches) {
    const block = m[0];
    if (!/url\(/i.test(block)) continue;

    // 1. If Vite already inlined the woff2 as a data URI, keep just that woff2 data URI and drop trailing .woff/.ttf URLs
    const existingDataWoff2 = block.match(/url\(\s*["']?(data:font\/woff2;base64,[A-Za-z0-9+/=]+)["']?\s*\)/i);
    if (existingDataWoff2) {
      const updatedBlock = block.replace(
        /src\s*:(?:[^;}(]|\([^)]*\))+;?/gi,
        `src:url(${existingDataWoff2[1]}) format("woff2");`
      );
      result = result.replace(block, updatedBlock);
      continue;
    }

    // 2. Otherwise pick highest-priority local font URL (woff2 -> woff -> ttf) and inline as Base64
    let chosen = null;
    for (const spec of formatOrder) {
      const re = new RegExp(`url\\(\\s*["']?([^)"']+\\.${spec.ext}(?:\\?[^)"']*)?)["']?\\s*\\)`, 'i');
      const fm = block.match(re);
      if (fm && !fm[1].startsWith('data:')) {
        chosen = { rawUrl: fm[1], ...spec };
        break;
      }
    }
    if (!chosen) continue;

    const cacheKey = `${chosen.ext}:${chosen.rawUrl}`;
    let dataUri = fontCache.get(cacheKey);
    if (dataUri === undefined) {
      const localFontPath = findLocalFontFile(chosen.rawUrl);
      if (localFontPath) {
        try {
          const buf = await fs.promises.readFile(localFontPath);
          dataUri = `data:${chosen.mime};base64,${buf.toString('base64')}`;
        } catch {
          dataUri = null;
        }
      } else {
        dataUri = null;
      }
      fontCache.set(cacheKey, dataUri);
    }

    if (dataUri) {
      const updatedBlock = block.replace(
        /src\s*:(?:[^;}(]|\([^)]*\))+;?/gi,
        `src:url(${dataUri}) format("${chosen.fmt}");`
      );
      result = result.replace(block, updatedBlock);
    }
  }

  return result;
}

/**
 * Convert local folio-file:// and file:/// <img src="..."> URLs in exported HTML
 * into self-contained Base64 data URIs so the standalone .html file renders images
 * cleanly on any computer without broken local paths.
 */
async function inlineLocalImagesInHtml(html) {
  const imgSrcRegex = /(<img\b[^>]*?\bsrc=["'])((?:folio-file:\/\/local\?path=|file:\/\/\/?)[^"']+)(["'])/gi;
  const matches = Array.from(html.matchAll(imgSrcRegex));
  if (matches.length === 0) return html;

  const replacementCache = new Map();

  for (const m of matches) {
    const rawUrl = m[2];
    if (replacementCache.has(rawUrl)) continue;

    let localPath = null;
    try {
      if (rawUrl.startsWith('folio-file://local?path=')) {
        const decodedParam = rawUrl.slice('folio-file://local?path='.length).replace(/&amp;/g, '&');
        localPath = path.normalize(decodeURIComponent(decodedParam));
      } else if (/^file:\/\//i.test(rawUrl)) {
        let p = decodeURIComponent(rawUrl.replace(/^file:\/\//i, ''));
        if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
        localPath = path.normalize(p);
      }
    } catch {
      localPath = null;
    }

    if (!localPath) continue;
    const ext = path.extname(localPath).toLowerCase();
    const mime = IMAGE_MIME_TYPES[ext];
    if (!mime) continue;

    try {
      const buf = await fs.promises.readFile(localPath);
      replacementCache.set(rawUrl, `data:${mime};base64,${buf.toString('base64')}`);
    } catch {
      // If file is missing or unreadable, leave src unchanged
    }
  }

  if (replacementCache.size === 0) return html;
  return html.replace(imgSrcRegex, (full, prefix, rawUrl, suffix) => {
    const dataUri = replacementCache.get(rawUrl);
    return dataUri ? `${prefix}${dataUri}${suffix}` : full;
  });
}

const ALLOWED_MEDIA_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.ico',
  '.avif',
  '.mp4',
  '.webm',
  '.mp3',
  '.wav',
  '.ogg',
]);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'folio-file',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
    },
  },
]);

function extractPathFromArgv(argv) {
  const args = app.isPackaged ? argv.slice(1) : argv.slice(2);
  for (const arg of args) {
    if (!arg || arg.startsWith('-')) continue;
    try {
      const resolved = path.resolve(arg);
      if (fs.existsSync(resolved)) {
        const stat = fs.statSync(resolved);
        if (stat.isDirectory()) return resolved;
        if (stat.isFile() && MD_EXTENSIONS.has(path.extname(resolved).toLowerCase())) {
          return resolved;
        }
      }
    } catch {
      // ignore invalid paths
    }
  }
  return null;
}

function folderReadError(err) {
  const t = getMainStrings();
  if (err.code === 'ENOENT') return t.folderNotFound;
  if (err.code === 'EACCES' || err.code === 'EPERM') return t.folderAccessDenied;
  return err.message || t.folderReadFailed;
}

async function readFolderTreeWithMeta(dirPath) {
  return readInitialFolderTree(dirPath, {
    ignoredDirs: IGNORED_DIRS,
    mdExtensions: MD_EXTENSIONS,
  });
}

function stopFileWatcher() {
  if (fileWatcher) {
    try {
      fileWatcher.close();
    } catch {}
    fileWatcher = null;
    watchedFilePath = null;
  }
}

function stopFolderWatcher() {
  if (folderWatcher) {
    try {
      folderWatcher.close();
    } catch {}
    folderWatcher = null;
    watchedFolderPath = null;
  }
}

function buildMacApplicationMenu() {
  return Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ]);
}

function createWindow() {
  if (isMac) {
    Menu.setApplicationMenu(buildMacApplicationMenu());
  } else {
    Menu.setApplicationMenu(null);
  }
  isQuittingConfirmed = false;

  const iconPath = path.join(__dirname, '..', 'build', isMac ? 'icon-mac.png' : 'icon.png');

  const windowOptions = {
    width: 1320,
    height: 860,
    minWidth: 780,
    minHeight: 540,
    backgroundColor: '#FAF9F5',
    title: 'Folio',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 15 } }
      : {
          titleBarOverlay: {
            color: '#FAF9F5',
            symbolColor: '#3D3929',
            height: 44,
          },
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  };

  mainWindow = createDocumentWindow(windowOptions);

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (isQuittingConfirmed || !mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.webContents.isCrashed()) return;
    event.preventDefault();
    mainWindow.webContents.send('app:request-close');
  });

  mainWindow.on('closed', () => {
    isQuittingConfirmed = false;
    stopFileWatcher();
    stopFolderWatcher();
    destroyPinWindow();
    mainWindow = null;
  });
}

function getPinStorePath() {
  return path.join(app.getPath('userData'), 'folio-pins.json');
}

function getPinState() {
  if (!pinState) {
    pinState = loadPinStateSync(getPinStorePath());
  }
  return pinState;
}

function getPinStateWithVisibility() {
  const state = getPinState();
  const visible = Boolean(pinWindow && !pinWindow.isDestroyed() && pinWindow.isVisible());
  return { ...state, visible };
}

let pinPersistTimer = null;
function persistPinState(immediate = false) {
  const writeNow = () => {
    pinPersistTimer = null;
    try {
      const data = JSON.stringify(getPinState(), null, 2);
      atomicWriteFile(getPinStorePath(), Buffer.from(data, 'utf-8')).catch(() => {});
    } catch {
      // ignore persistence errors
    }
  };
  if (pinPersistTimer) clearTimeout(pinPersistTimer);
  if (immediate) {
    writeNow();
  } else {
    pinPersistTimer = setTimeout(writeNow, 180);
  }
}

function broadcastPinState() {
  const payload = getPinStateWithVisibility();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pin:state-changed', payload);
  }
  if (pinWindow && !pinWindow.isDestroyed()) {
    pinWindow.webContents.send('pin:state-changed', payload);
  }
}

function getThemeBgColor(theme, customTheme = null) {
  if (customTheme && customTheme.colors && typeof customTheme.colors.bgCanvas === 'string') {
    return customTheme.colors.bgCanvas;
  }
  switch (theme) {
    case 'claude-dark':
      return '#242422';
    case 'sepia':
      return '#F5EFE1';
    case 'midnight':
      return '#161615';
    default:
      return '#FAF9F5';
  }
}

function getClampedPinBounds(rawBounds) {
  try {
    return clampPinBounds(rawBounds, screen.getAllDisplays(), screen.getPrimaryDisplay());
  } catch {
    return clampPinBounds(rawBounds, [], null);
  }
}

function ensurePinWindow() {
  if (pinWindow && !pinWindow.isDestroyed()) {
    return pinWindow;
  }

  const state = getPinState();
  const safeBounds = getClampedPinBounds(state.bounds);
  state.bounds = safeBounds;

  const iconPath = path.join(__dirname, '..', 'build', isMac ? 'icon-mac.png' : 'icon.png');
  pinWindow = new BrowserWindow({
    x: safeBounds.x,
    y: safeBounds.y,
    width: safeBounds.width,
    height: safeBounds.collapsed ? PIN_COLLAPSED_HEIGHT : safeBounds.expandedHeight,
    minWidth: 280,
    minHeight: safeBounds.collapsed ? PIN_COLLAPSED_HEIGHT : 220,
    frame: false,
    show: false,
    alwaysOnTop: safeBounds.alwaysOnTop !== false,
    resizable: !safeBounds.collapsed,
    maximizable: false,
    minimizable: true,
    backgroundColor: getThemeBgColor(pinAppearance.theme),
    title: 'Folio — Desktop Reference',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });

  if (isMac) {
    pinWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  if (isDev) {
    pinWindow.loadURL('http://localhost:5173/?window=pin');
  } else {
    pinWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
      query: { window: 'pin' },
    });
  }

  pinWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  pinWindow.webContents.on('did-finish-load', () => {
    if (!pinWindow || pinWindow.isDestroyed()) return;
    pinWindow.webContents.send('pin:appearance-changed', pinAppearance);
    pinWindow.webContents.send('pin:state-changed', getPinStateWithVisibility());
  });

  const syncBoundsFromWindow = () => {
    if (!pinWindow || pinWindow.isDestroyed()) return;
    const b = pinWindow.getBounds();
    const s = getPinState();
    s.bounds = {
      ...s.bounds,
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      ...(s.bounds.collapsed ? {} : { expandedHeight: Math.max(220, b.height) }),
    };
    persistPinState();
  };

  pinWindow.on('move', syncBoundsFromWindow);
  pinWindow.on('resize', syncBoundsFromWindow);
  pinWindow.on('show', () => broadcastPinState());
  pinWindow.on('hide', () => broadcastPinState());

  pinWindow.on('close', (event) => {
    if (isAppQuitting || !mainWindow || mainWindow.isDestroyed()) return;
    event.preventDefault();
    pinWindow.hide();
  });

  pinWindow.on('closed', () => {
    pinWindow = null;
    broadcastPinState();
  });

  return pinWindow;
}

function showPinWindowInactive() {
  const win = ensurePinWindow();
  const state = getPinState();
  const safe = getClampedPinBounds(state.bounds);
  state.bounds = safe;

  win.setMinimumSize(280, safe.collapsed ? PIN_COLLAPSED_HEIGHT : 220);
  win.setResizable(!safe.collapsed);
  win.setBounds({
    x: safe.x,
    y: safe.y,
    width: safe.width,
    height: safe.collapsed ? PIN_COLLAPSED_HEIGHT : safe.expandedHeight,
  });
  win.setAlwaysOnTop(safe.alwaysOnTop !== false, 'floating');
  if (typeof win.setOpacity === 'function') {
    win.setOpacity(typeof safe.opacity === 'number' ? safe.opacity : 1);
  }

  if (!win.isVisible()) {
    win.showInactive();
  }
  broadcastPinState();
}

function togglePinWindowVisibility() {
  if (pinWindow && !pinWindow.isDestroyed() && pinWindow.isVisible()) {
    hidePinWindow();
  } else {
    showPinWindowInactive();
  }
}

function hidePinWindow() {
  if (pinWindow && !pinWindow.isDestroyed() && pinWindow.isVisible()) {
    pinWindow.hide();
  }
  broadcastPinState();
}

function destroyPinWindow() {
  isAppQuitting = true;
  persistPinState(true);
  if (pinWindow && !pinWindow.isDestroyed()) {
    pinWindow.destroy();
  }
  pinWindow = null;
}

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  // Handle Finder double-click / "Open With" / Dock drag on macOS
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (!filePath) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      mainWindow.webContents.send('app:open-path', filePath);
    } else {
      pendingInitialPath = filePath;
    }
  });

  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      const target = extractPathFromArgv(argv);
      if (target) {
        mainWindow.webContents.send('app:open-path', target);
      }
    }
  });

  app.whenReady().then(() => {
    currentLanguage = (app.getLocale() || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';

    protocol.handle('folio-file', (request) => {
      try {
        const parsed = new URL(request.url);
        const filePath = parsed.searchParams.get('path');
        if (!filePath) return new Response('Missing path', { status: 400 });
        const normalized = path.normalize(filePath);
        const ext = path.extname(normalized).toLowerCase();
        if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
          return new Response('Forbidden file type', { status: 403 });
        }
        if (!fs.existsSync(normalized)) {
          return new Response('Not found', { status: 404 });
        }
        return net.fetch(pathToFileURL(normalized).href);
      } catch (err) {
        return new Response('Bad request', { status: 400 });
      }
    });

    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ================= IPC HANDLERS =================

ipcMain.handle('app:get-initial-path', () => {
  const p = pendingInitialPath;
  pendingInitialPath = null;
  return p;
});

ipcMain.handle('app:check-for-update', () => checkForUpdate(net.fetch, app.getVersion()));

ipcMain.handle('app:download-update', async (_event, updateInfo) => {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'In-app installer is only supported on Windows' };
  }
  if (activeUpdateDownload) {
    return activeUpdateDownload;
  }
  activeUpdateDownload = downloadUpdateAsset(net.fetch, updateInfo, {
    onProgress: (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app:update-progress', progress);
      }
    },
  }).then((result) => {
    if (result.ok && result.installerPath) {
      downloadedUpdate = { version: result.version, installerPath: result.installerPath };
    }
    return result;
  }).finally(() => {
    activeUpdateDownload = null;
  });
  return activeUpdateDownload;
});

ipcMain.handle('app:install-update', async () => {
  if (process.platform !== 'win32' || !downloadedUpdate?.installerPath) {
    return { ok: false, error: 'No downloaded update ready' };
  }
  const installerPath = downloadedUpdate.installerPath;
  if (!fs.existsSync(installerPath)) {
    downloadedUpdate = null;
    return { ok: false, error: 'Downloaded installer no longer exists' };
  }
  try {
    const child = spawn(installerPath, ['--updated', '--force-run', '/S'], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    isQuittingConfirmed = true;
    setTimeout(() => {
      app.quit();
    }, 150);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || 'Failed to launch installer' };
  }
});

ipcMain.handle('window:set-theme-overlay', (_event, { color, symbolColor, overlayColor }) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (color) mainWindow.setBackgroundColor(color);
    if (!isMac && typeof mainWindow.setTitleBarOverlay === 'function') {
      mainWindow.setTitleBarOverlay({
        color: overlayColor || color,
        symbolColor,
        height: 44,
      });
    }
  } catch {
    try {
      if (!isMac && typeof mainWindow.setTitleBarOverlay === 'function' && color) {
        mainWindow.setTitleBarOverlay({ color, symbolColor, height: 44 });
      }
    } catch {}
  }
});

ipcMain.handle('shell:open-external', async (_event, url) => {
  if (typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:'))) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('shell:open-path', async (_event, targetPath) => {
  if (typeof targetPath !== 'string' || !targetPath) return false;
  try {
    const normalized = path.normalize(targetPath);
    if (!fs.existsSync(normalized) || !fs.statSync(normalized).isFile()) return false;
    const err = await shell.openPath(normalized);
    return err === '';
  } catch {
    return false;
  }
});

ipcMain.handle('app:set-language', (_event, language) => {
  if (language === 'zh-CN' || language === 'en') {
    currentLanguage = language;
  }
});

ipcMain.handle('app:confirm-close', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  isQuittingConfirmed = true;
  mainWindow.close();
});

ipcMain.handle('dialog:confirm-unsaved-close', async (_event, titles) => {
  if (!mainWindow || mainWindow.isDestroyed()) return 'cancel';
  const t = getMainStrings();
  const list = Array.isArray(titles) ? titles : [];
  const detail =
    list.length > 0
      ? list.slice(0, 8).map((name) => `• ${name}`).join('\n') + (list.length > 8 ? '\n…' : '')
      : '';
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: t.unsavedCloseTitle,
    message: t.unsavedCloseMessage(list.length || 1),
    detail,
    buttons: [t.btnSaveAndClose, t.btnDiscardAndClose, t.btnCancel],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (response === 0) return 'save';
  if (response === 1) return 'discard';
  return 'cancel';
});

ipcMain.handle('dialog:confirm-overwrite-conflict', async (_event, title) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const t = getMainStrings();
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: t.conflictOverwriteTitle,
    message: t.conflictOverwriteMessage(String(title || 'document')),
    detail: t.conflictOverwriteDetail,
    buttons: [t.btnCancel, t.btnOverwrite],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return response === 1;
});

ipcMain.handle('dialog:confirm-encoding-save', async (_event, { title, encoding }) => {
  if (!mainWindow || mainWindow.isDestroyed()) return 'cancel';
  const t = getMainStrings();
  const label =
    encoding === 'gb18030'
      ? 'GBK / GB18030'
      : encoding === 'utf-16le'
        ? 'UTF-16 LE'
        : encoding === 'utf-16be'
          ? 'UTF-16 BE'
          : String(encoding || 'non-UTF-8');
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: t.encodingSaveTitle,
    message: t.encodingSaveMessage(String(title || 'document'), label),
    detail: t.encodingSaveDetail,
    buttons: [t.btnSaveAsUtf8, t.btnConvertAndSave, t.btnCancel],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (response === 0) return 'save-as';
  if (response === 1) return 'utf8';
  return 'cancel';
});

ipcMain.handle('dialog:confirm-missing-file', async (_event, title) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const t = getMainStrings();
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: t.missingFileTitle,
    message: t.missingFileMessage(String(title || 'document')),
    detail: t.missingFileDetail,
    buttons: [t.btnCancel, t.btnRecreate],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return response === 1;
});

ipcMain.handle('dialog:confirm-save-before-image', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const t = getMainStrings();
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: t.saveBeforeImageTitle,
    message: t.saveBeforeImageMessage,
    detail: t.saveBeforeImageDetail,
    buttons: [t.btnSaveNow, t.btnCancel],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
});

ipcMain.handle('image:save-asset', async (_event, payload) => {
  return saveImageAsset(payload);
});

ipcMain.handle('image:pick-dialog', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const t = getMainStrings();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: t.pickImageTitle,
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: t.imageFilter,
        extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg'],
      },
    ],
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths;
});

ipcMain.handle('file:open-dialog', async () => {
  if (!mainWindow) return null;
  const t = getMainStrings();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: t.openFileTitle,
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: t.markdownFilter, extensions: ['md', 'markdown', 'mdown', 'mkd', 'mdx'] },
      { name: t.textFilter, extensions: ['txt'] },
      { name: t.allFilesFilter, extensions: ['*'] },
    ],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths;
});

async function readDiskSnapshot(filePath, includeRaw = false) {
  const file = await fs.promises.open(filePath, 'r');
  try {
    const bytes = await file.readFile();
    const decoded = decodeFileBuffer(bytes);
    if (decoded.content.includes('\0')) throw new Error(getMainStrings().invalidDocument);
    const stat = await file.stat();
    return { ...decoded, mtimeMs: stat.mtimeMs, size: stat.size, ...(includeRaw && { bytes, stat }) };
  } finally {
    await file.close();
  }
}

ipcMain.handle('file:read', async (_event, filePath) => {
  if (!isTextDocument(filePath)) return { ok: false, error: getMainStrings().invalidDocument };
  try {
    return {
      ok: true,
      filePath,
      name: path.basename(filePath),
      dir: path.dirname(filePath),
      ...await readDiskSnapshot(filePath),
    };
  } catch (err) {
    return { ok: false, error: err.message || getMainStrings().readFailed };
  }
});

function diskConflict(disk, encodingChanged = false) {
  return {
    ok: false,
    ...(encodingChanged ? { encodingChanged: true } : { conflict: true }),
    diskContent: disk.content,
    diskEncoding: disk.encoding,
    diskLineEnding: disk.lineEnding,
    diskHasBom: disk.hasBom,
    diskMtimeMs: disk.mtimeMs,
  };
}

ipcMain.handle('file:write', async (_event, {
  filePath, content, lineEnding, hasBom, expectedMtimeMs, expectedSavedContent, expectedEncoding,
  expectedExists, expectedLineEnding, expectedHasBom,
  confirmedDiskContent, confirmedDiskEncoding, confirmedDiskLineEnding, confirmedDiskHasBom, force,
}) => {
  if (!isTextDocument(filePath)) return { ok: false, error: getMainStrings().invalidDocument };
  try {
    const normalizedContent = String(content ?? '').replace(/\r\n/g, '\n');
    if (normalizedContent.includes('\0')) return { ok: false, error: getMainStrings().invalidDocument };
    let diskDecoded;
    if (expectedExists !== false) {
      try {
        diskDecoded = await readDiskSnapshot(filePath, true);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        if (expectedExists) return { ok: false, missingOnDisk: true };
      }
    }
    if (diskDecoded) {
      const confirmed = force && typeof confirmedDiskContent === 'string';
      const eol = confirmed ? confirmedDiskLineEnding : expectedLineEnding;
      const bom = confirmed ? confirmedDiskHasBom : expectedHasBom;
      const formatChanged = (eol && diskDecoded.content.includes('\n') && diskDecoded.lineEnding !== eol) ||
        (typeof bom === 'boolean' && diskDecoded.hasBom !== bom);
      if (confirmed) {
        const encMismatch = confirmedDiskEncoding && diskDecoded.encoding !== confirmedDiskEncoding;
        if (diskDecoded.content !== confirmedDiskContent.replace(/\r\n/g, '\n') || encMismatch || formatChanged) {
          return diskConflict(diskDecoded);
        }
      } else {
        if (expectedEncoding && diskDecoded.encoding !== expectedEncoding && diskDecoded.encoding !== 'utf-8') {
          return diskConflict(diskDecoded, true);
        }
        const normalizedExpected = expectedSavedContent?.replace(/\r\n/g, '\n');
        const changed = typeof normalizedExpected === 'string'
          ? diskDecoded.content !== normalizedExpected
          : typeof expectedMtimeMs === 'number' && diskDecoded.mtimeMs !== expectedMtimeMs;
        if (formatChanged || (changed && diskDecoded.content !== normalizedContent)) return diskConflict(diskDecoded);
      }
    }

    const outBuf = encodeUtf8Buffer(normalizedContent, lineEnding, hasBom);
    let recoveryPath;
    try {
      recoveryPath = await atomicWriteFile(filePath, outBuf, { createOnly: !diskDecoded, expected: diskDecoded });
    } catch (err) {
      if (err.code === 'ESTALE' || (!diskDecoded && err.code === 'EEXIST')) {
        const latest = await readDiskSnapshot(filePath);
        return diskConflict(latest, !force && expectedEncoding && latest.encoding !== expectedEncoding && latest.encoding !== 'utf-8');
      }
      throw err;
    }
    selfWriteGuard.set(filePath, { ts: Date.now(), hash: hashBuffer(outBuf) });
    const stat = await fs.promises.stat(filePath);
    return { ok: true, filePath, mtimeMs: stat.mtimeMs, ...(recoveryPath && { recoveryPath }) };
  } catch (err) {
    if (err.code === 'ENOENT' && expectedExists) return { ok: false, missingOnDisk: true };
    return { ok: false, error: err.message || getMainStrings().writeFailed };
  }
});

ipcMain.handle('file:save-as-dialog', async (_event, defaultName) => {
  if (!mainWindow) return { ok: false, canceled: true };
  const t = getMainStrings();
  const result = await dialog.showSaveDialog(mainWindow, {
    title: t.saveAsTitle,
    defaultPath: defaultName || 'untitled.md',
    filters: [
      { name: t.markdownFilter, extensions: ['md'] },
      { name: t.allFilesFilter, extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePath) {
    return { ok: false, canceled: true };
  }
  return {
    ok: true,
    filePath: result.filePath,
    name: path.basename(result.filePath),
    dir: path.dirname(result.filePath),
  };
});

ipcMain.handle('file:create-in-folder', async (_event, { folderPath, fileName, initialContent }) => {
  const t = getMainStrings();
  try {
    const name = fileName.trim();
    if (!name || name === '.' || name === '..' || /[\\/:]/.test(name)) {
      return { ok: false, error: t.invalidFileName };
    }
    const cleanName = name.toLowerCase().endsWith('.md') ? name : `${name}.md`;
    const targetPath = path.join(folderPath, cleanName);
    const content = initialContent ?? `# ${path.basename(cleanName, path.extname(cleanName))}\n\n`;
    await atomicWriteFile(targetPath, content, { createOnly: true });
    return {
      ok: true,
      filePath: targetPath,
      name: cleanName,
      content,
    };
  } catch (err) {
    return { ok: false, error: err.code === 'EEXIST' ? t.fileExists : err.message || t.createFailed };
  }
});

ipcMain.handle('file:reveal-in-explorer', async (_event, targetPath) => {
  if (targetPath && fs.existsSync(targetPath)) {
    shell.showItemInFolder(targetPath);
    return true;
  }
  return false;
});

ipcMain.handle('folder:open-dialog', async () => {
  if (!mainWindow) return null;
  const t = getMainStrings();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: t.openFolderTitle,
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const folderPath = result.filePaths[0];
  try {
    const { tree, isLargeWorkspace } = await readFolderTreeWithMeta(folderPath);
    return { folderPath, name: path.basename(folderPath), tree, isLargeWorkspace };
  } catch (err) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      await dialog.showMessageBox(mainWindow, {
        type: 'error',
        title: t.openFolderTitle,
        message: t.folderReadFailed,
        detail: folderReadError(err),
      });
    }
    return null;
  }
});

ipcMain.handle('folder:read-tree', async (_event, folderPath) => {
  try {
    if (!folderPath) return { ok: false, error: getMainStrings().folderNotFound };
    const { tree, isLargeWorkspace } = await readFolderTreeWithMeta(folderPath);
    return {
      ok: true,
      folderPath,
      name: path.basename(folderPath),
      tree,
      isLargeWorkspace,
    };
  } catch (err) {
    return { ok: false, error: folderReadError(err) };
  }
});

ipcMain.handle('folder:read-children', async (_event, dirPath) => {
  try {
    if (!dirPath) return { ok: false, error: getMainStrings().folderNotFound };
    const children = await readFolderLevel(dirPath, {
      ignoredDirs: IGNORED_DIRS,
      mdExtensions: MD_EXTENSIONS,
    });
    return { ok: true, dirPath, children };
  } catch (err) {
    return { ok: false, error: folderReadError(err) };
  }
});

ipcMain.handle('path:stat', async (_event, targetPath) => {
  try {
    const stat = await fs.promises.stat(targetPath);
    return {
      ok: true,
      isDirectory: stat.isDirectory(),
      isFile: stat.isFile(),
      ext: path.extname(targetPath).toLowerCase(),
    };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle('watch:file', async (_event, filePath) => {
  if (watchedFilePath === filePath && fileWatcher) return true;
  stopFileWatcher();
  if (!isTextDocument(filePath) || !fs.existsSync(filePath)) return false;

  let timer = null;
  try {
    // File watchers on Unix can remain attached to the previous inode after a save.
    const key = name => process.platform === 'linux' ? name : name.normalize().toLowerCase();
    const target = key(path.basename(filePath));
    const watcher = fs.watch(path.dirname(filePath), (_event, name) => {
      if (fileWatcher !== watcher || (name && key(name) !== target)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const decoded = await readDiskSnapshot(filePath, true);
          if (fileWatcher !== watcher) return;
          const lastSelf = selfWriteGuard.get(filePath);
          // Once a different write has been observed, even a quick revert to
          // our last bytes is a new version that can resolve a live conflict.
          selfWriteGuard.delete(filePath);
          if (lastSelf && Date.now() - lastSelf.ts < 1500 && hashBuffer(decoded.bytes) === lastSelf.hash) {
            return;
          }
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('file:external-change', {
              filePath,
              content: decoded.content,
              encoding: decoded.encoding,
              lineEnding: decoded.lineEnding,
              hasBom: decoded.hasBom,
              mtimeMs: decoded.mtimeMs,
            });
          }
        } catch {
          // file may have been deleted or locked momentarily
        }
      }, 220);
    });
    watcher.once('close', () => clearTimeout(timer));
    watcher.once('error', () => {
      if (fileWatcher === watcher) stopFileWatcher();
    });
    fileWatcher = watcher;
    watchedFilePath = filePath;
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('watch:folder', async (_event, folderPath, options) => {
  const isLarge = Boolean(options && options.isLargeWorkspace);
  if (watchedFolderPath === folderPath && watchedFolderIsLarge === isLarge && folderWatcher) return true;
  stopFolderWatcher();
  if (!folderPath || !fs.existsSync(folderPath)) return false;

  watchedFolderPath = folderPath;
  watchedFolderIsLarge = isLarge;
  let timer = null;
  let refreshing = false;
  let pendingRefresh = false;
  let watcher;
  const notify = (payload) => {
    if (folderWatcher === watcher && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('folder:changed', { folderPath, ...payload });
    }
  };

  const runRefresh = async () => {
    if (folderWatcher !== watcher) return;
    if (refreshing) {
      pendingRefresh = true;
      return;
    }
    refreshing = true;
    try {
      const payload = isLarge
        ? {
            tree: await readFolderLevel(folderPath, {
              ignoredDirs: IGNORED_DIRS,
              mdExtensions: MD_EXTENSIONS,
            }),
            isLargeWorkspace: true,
          }
        : await readFolderTreeWithMeta(folderPath);
      notify({
        tree: payload.tree,
        isLargeWorkspace: Boolean(payload.isLargeWorkspace),
        shallow: Boolean(payload.isLargeWorkspace),
      });
    } catch (err) {
      notify({ error: folderReadError(err) });
      // Rewatch the new inode if a deleted workspace is later recreated.
      if (err.code === 'ENOENT' && folderWatcher === watcher) stopFolderWatcher();
    } finally {
      refreshing = false;
      if (pendingRefresh && folderWatcher === watcher) {
        pendingRefresh = false;
        timer = setTimeout(runRefresh, isLarge ? 1200 : 450);
      }
    }
  };

  try {
    watcher = fs.watch(folderPath, { recursive: !isLarge }, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(runRefresh, isLarge ? 1200 : 450);
    });
    folderWatcher = watcher;
    watcher.once('close', () => {
      clearTimeout(timer);
      if (folderWatcher === watcher) {
        folderWatcher = null;
        watchedFolderPath = null;
      }
    });
    watcher.on('error', (err) => {
      if (folderWatcher !== watcher) return;
      notify({ error: folderReadError(err) });
      stopFolderWatcher();
    });
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('export:html', async (_event, { html, defaultName }) => {
  if (!mainWindow) return { ok: false, canceled: true };
  const t = getMainStrings();
  const result = await dialog.showSaveDialog(mainWindow, {
    title: t.exportHtmlTitle,
    defaultPath: (defaultName || 'document') + '.html',
    filters: [{ name: t.htmlFilter, extensions: ['html'] }],
  });
  if (result.canceled || !result.filePath) {
    return { ok: false, canceled: true };
  }
  try {
    const withImages = await inlineLocalImagesInHtml(html);
    const standaloneHtml = await inlineExportFontsInHtml(withImages);
    await atomicWriteFile(result.filePath, Buffer.from(standaloneHtml, 'utf-8'));
    return { ok: true, filePath: result.filePath };
  } catch (err) {
    return { ok: false, error: err.message || t.exportHtmlFailed };
  }
});

let exportSessionConfigured = false;

function getExportSession() {
  const exportSes = session.fromPartition('folio-export');
  if (!exportSessionConfigured) {
    exportSessionConfigured = true;
    exportSes.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !isAllowedExportUrl(details.url) });
    });
  }
  return exportSes;
}

function createHardenedExportWindow({ width, height, useContentSize = false }) {
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize,
    webPreferences: {
      session: getExportSession(),
      backgroundThrottling: false,
      offscreen: useContentSize,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return win;
}

ipcMain.handle('export:pdf', async (_event, { html, defaultName, slides = false }) => {
  if (!mainWindow) return { ok: false, canceled: true };
  const t = getMainStrings();
  const saveResult = await dialog.showSaveDialog(mainWindow, {
    title: t.exportPdfTitle,
    defaultPath: (defaultName || 'document') + '.pdf',
    filters: [{ name: t.pdfFilter, extensions: ['pdf'] }],
  });
  if (saveResult.canceled || !saveResult.filePath) {
    return { ok: false, canceled: true };
  }

  const tmpPath = path.join(os.tmpdir(), `folio-export-${Date.now()}.html`);
  const tmpFileUrl = pathToFileURL(tmpPath).href;
  const hardenedHtml = hardenExportHtmlForWindow(html);
  const useLandscape = /data-pdf-landscape="true"/i.test(hardenedHtml);
  let printWin = null;
  try {
    await fs.promises.writeFile(tmpPath, hardenedHtml, 'utf-8');
    printWin = createHardenedExportWindow({
      width: slides ? 1280 : useLandscape ? 1123 : 960,
      height: slides ? 720 : useLandscape ? 794 : 1200,
    });
    printWin.webContents.on('will-navigate', (event, targetUrl) => {
      if (targetUrl !== tmpFileUrl) event.preventDefault();
    });
    await printWin.loadFile(tmpPath);
    await printWin.webContents.executeJavaScript('document.fonts ? document.fonts.ready : Promise.resolve()');
    await new Promise((r) => setTimeout(r, 250));

    if (slides) {
      const missing = await printWin.webContents.executeJavaScript(
        'Array.from(document.images).some(image => !image.complete || !image.naturalWidth)'
      );
      if (missing) throw new Error(t.exportPdfFailed);
    }
    const pdfBuffer = await printWin.webContents.printToPDF(slides ? {
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    } : {
      printBackground: true,
      pageSize: 'A4',
      landscape: useLandscape,
      margins: {
        top: 0.4,
        bottom: 0.4,
        left: 0.4,
        right: 0.4,
      },
    });

    await atomicWriteFile(saveResult.filePath, pdfBuffer);
    return { ok: true, filePath: saveResult.filePath };
  } catch (err) {
    return { ok: false, error: err.message || t.exportPdfFailed };
  } finally {
    if (printWin && !printWin.isDestroyed()) {
      printWin.close();
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
});

app.on('before-quit', () => {
  destroyPinWindow();
});

app.on('will-quit', () => {
  try {
    globalShortcut.unregisterAll();
  } catch {
    // ignore
  }
});

app.whenReady().then(() => {
  try {
    globalShortcut.register('Alt+Shift+P', () => {
      togglePinWindowVisibility();
    });
  } catch {
    // ignore if global shortcut cannot be registered on system
  }
});

let starterThemesSeeded = false;

function getThemesRootDir() {
  const dir = path.join(app.getPath('userData'), 'themes');
  if (!starterThemesSeeded) {
    starterThemesSeeded = true;
    seedStarterThemes(path.join(__dirname, 'starter-themes'), dir);
  }
  return dir;
}

ipcMain.handle('theme:list', () => listInstalledThemes(getThemesRootDir()));

ipcMain.handle('theme:import-dialog', async () => {
  if (!mainWindow) return { ok: false, canceled: true };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: currentLanguage === 'zh-CN' ? '导入 Folio 主题包' : 'Import Folio Theme Package',
    properties: ['openFile'],
    filters: [
      {
        name: currentLanguage === 'zh-CN' ? 'Folio 主题包' : 'Folio Theme Package',
        extensions: ['folio-theme', 'json', 'zip', 'ftheme'],
      },
    ],
  });
  if (result.canceled || !result.filePaths?.length) {
    return { ok: false, canceled: true };
  }
  return installThemeFromFile(result.filePaths[0], getThemesRootDir());
});

ipcMain.handle('theme:install-path', (_event, filePath) => {
  return installThemeFromFile(filePath, getThemesRootDir());
});

ipcMain.handle('theme:remove', (_event, id) => {
  return removeInstalledTheme(id, getThemesRootDir());
});

ipcMain.handle('folder:cancel-search', (event, requestId) => cancelFolderSearch(event.sender, requestId));

ipcMain.handle('folder:search-content', (event, request) => {
  return startFolderSearch(event.sender, request, {
    decodeFileBuffer,
    ignoredDirs: IGNORED_DIRS,
    mdExtensions: MD_EXTENSIONS,
  });
});

ipcMain.handle('pin:get-state', () => getPinStateWithVisibility());

ipcMain.handle('pin:add-excerpt', (_event, excerpt) => {
  if (!excerpt || typeof excerpt.html !== 'string') {
    return getPinStateWithVisibility();
  }
  pinState = addExcerptToState(getPinState(), excerpt);
  persistPinState(true);
  showPinWindowInactive();
  return getPinStateWithVisibility();
});

ipcMain.handle('pin:remove-excerpt', (_event, id) => {
  pinState = removeExcerptFromState(getPinState(), id);
  persistPinState(true);
  if (pinState.items.length === 0) {
    hidePinWindow();
  } else {
    broadcastPinState();
  }
  return getPinStateWithVisibility();
});

ipcMain.handle('pin:clear-excerpts', () => {
  pinState = clearPinState(getPinState());
  persistPinState(true);
  hidePinWindow();
  return getPinStateWithVisibility();
});

ipcMain.handle('pin:select-excerpt', (_event, id) => {
  const s = getPinState();
  if (s.items.some((item) => item.id === id)) {
    s.activeId = id;
    if (s.bounds.collapsed) {
      s.bounds = {
        ...s.bounds,
        collapsed: false,
        height: s.bounds.expandedHeight || 430,
      };
      showPinWindowInactive();
    } else {
      broadcastPinState();
    }
    persistPinState();
  }
  return getPinStateWithVisibility();
});

ipcMain.handle('pin:set-always-on-top', (_event, flag) => {
  const s = getPinState();
  const nextTop = Boolean(flag);
  s.bounds = { ...s.bounds, alwaysOnTop: nextTop };
  if (pinWindow && !pinWindow.isDestroyed()) {
    pinWindow.setAlwaysOnTop(nextTop, 'floating');
  }
  persistPinState();
  broadcastPinState();
  return getPinStateWithVisibility();
});

ipcMain.handle('pin:set-opacity', (_event, rawOpacity) => {
  const s = getPinState();
  const nextOpacity =
    typeof rawOpacity === 'number' && Number.isFinite(rawOpacity)
      ? Math.round(Math.max(0.45, Math.min(1, rawOpacity)) * 100) / 100
      : 1;
  s.bounds = { ...s.bounds, opacity: nextOpacity };
  if (pinWindow && !pinWindow.isDestroyed() && typeof pinWindow.setOpacity === 'function') {
    pinWindow.setOpacity(nextOpacity);
  }
  persistPinState();
  broadcastPinState();
  return getPinStateWithVisibility();
});

ipcMain.handle('pin:set-hovering', (_event, hovering) => {
  if (!pinWindow || pinWindow.isDestroyed() || typeof pinWindow.setOpacity !== 'function') return;
  const s = getPinState();
  const baseOpacity = typeof s.bounds?.opacity === 'number' ? s.bounds.opacity : 1;
  if (baseOpacity >= 0.99) return;
  pinWindow.setOpacity(hovering ? 1 : baseOpacity);
});

ipcMain.handle('pin:toggle-collapse', () => {
  const s = getPinState();
  const nextCollapsed = !s.bounds.collapsed;
  const currentBounds = pinWindow && !pinWindow.isDestroyed() ? pinWindow.getBounds() : s.bounds;
  const expandedHeight = nextCollapsed
    ? Math.max(220, currentBounds.height || s.bounds.expandedHeight || 430)
    : Math.max(220, s.bounds.expandedHeight || 430);
  s.bounds = getClampedPinBounds({
    ...s.bounds,
    x: currentBounds.x,
    y: currentBounds.y,
    width: currentBounds.width,
    expandedHeight,
    collapsed: nextCollapsed,
    height: nextCollapsed ? PIN_COLLAPSED_HEIGHT : expandedHeight,
  });
  if (pinWindow && !pinWindow.isDestroyed()) {
    pinWindow.setMinimumSize(280, nextCollapsed ? PIN_COLLAPSED_HEIGHT : 220);
    pinWindow.setResizable(!nextCollapsed);
    pinWindow.setBounds({
      x: s.bounds.x,
      y: s.bounds.y,
      width: s.bounds.width,
      height: nextCollapsed ? PIN_COLLAPSED_HEIGHT : s.bounds.expandedHeight,
    });
  }
  persistPinState();
  broadcastPinState();
  return getPinStateWithVisibility();
});

ipcMain.handle('pin:show', () => {
  showPinWindowInactive();
  return getPinStateWithVisibility();
});

ipcMain.handle('pin:hide', () => {
  hidePinWindow();
  return getPinStateWithVisibility();
});

ipcMain.handle('pin:sync-appearance', (_event, appearance) => {
  if (!appearance || typeof appearance !== 'object') return;
  pinAppearance = { ...pinAppearance, ...appearance };
  if (pinWindow && !pinWindow.isDestroyed()) {
    pinWindow.setBackgroundColor(getThemeBgColor(pinAppearance.theme, pinAppearance.customTheme));
    pinWindow.webContents.send('pin:appearance-changed', pinAppearance);
  }
});

ipcMain.handle('pin:jump-to-source', (_event, target) => {
  if (!target || !mainWindow || mainWindow.isDestroyed()) return false;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('app:jump-to-source', target);
  return true;
});

ipcMain.handle('export:png', async (_event, { html, defaultName }) => {
  if (!mainWindow) return { ok: false, canceled: true };
  const t = getMainStrings();
  const saveResult = await dialog.showSaveDialog(mainWindow, {
    title: t.exportPngTitle,
    defaultPath: (defaultName || 'document') + '.png',
    filters: [{ name: t.pngFilter, extensions: ['png'] }],
  });
  if (saveResult.canceled || !saveResult.filePath) {
    return { ok: false, canceled: true };
  }

  const tmpPath = path.join(os.tmpdir(), `folio-export-png-${Date.now()}.html`);
  const tmpFileUrl = pathToFileURL(tmpPath).href;
  const hardenedHtml = hardenExportHtmlForWindow(html);
  const MAX_PNG_CSS_HEIGHT = 16000;
  let captureWin = null;
  let attached = false;
  try {
    await fs.promises.writeFile(tmpPath, hardenedHtml, 'utf-8');
    captureWin = createHardenedExportWindow({
      width: 760,
      height: 900,
      useContentSize: true,
    });
    captureWin.webContents.on('will-navigate', (event, targetUrl) => {
      if (targetUrl !== tmpFileUrl) event.preventDefault();
    });
    await captureWin.loadFile(tmpPath);
    await captureWin.webContents.executeJavaScript(`
      (async () => {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
        const imgs = Array.from(document.images);
        await Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise((resolve) => {
                  img.addEventListener('load', resolve, { once: true });
                  img.addEventListener('error', resolve, { once: true });
                })
          )
        );
      })()
    `);
    await new Promise((r) => setTimeout(r, 200));

    const contentHeight = await captureWin.webContents.executeJavaScript(
      'Math.max(200, Math.ceil(Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)))'
    );
    const truncated = contentHeight > MAX_PNG_CSS_HEIGHT;
    const targetHeight = Math.min(contentHeight, MAX_PNG_CSS_HEIGHT);
    const scale = targetHeight <= 8000 ? 2 : targetHeight <= 14000 ? 1.5 : 1;

    captureWin.webContents.debugger.attach('1.3');
    attached = true;
    await captureWin.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 760,
      height: targetHeight,
      deviceScaleFactor: scale,
      mobile: false,
    });
    const { data } = await captureWin.webContents.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 760, height: targetHeight, scale: 1 },
    });

    const pngBuffer = Buffer.from(data, 'base64');
    await atomicWriteFile(saveResult.filePath, pngBuffer);
    return { ok: true, filePath: saveResult.filePath, truncated };
  } catch (err) {
    return { ok: false, error: err.message || t.exportPngFailed };
  } finally {
    if (attached && captureWin && !captureWin.isDestroyed()) {
      try {
        captureWin.webContents.debugger.detach();
      } catch {}
    }
    if (captureWin && !captureWin.isDestroyed()) {
      captureWin.close();
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
});
