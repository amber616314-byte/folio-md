const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('folioAPI', {
  platform: process.platform,

  // File operations
  openFileDialog: () => ipcRenderer.invoke('file:open-dialog'),
  readFile: (filePath) => ipcRenderer.invoke('file:read', filePath),
  writeFile: (filePath, content, options) =>
    ipcRenderer.invoke('file:write', { filePath, content, ...(options || {}) }),
  saveAsDialog: (defaultName) => ipcRenderer.invoke('file:save-as-dialog', defaultName),
  createFileInFolder: (folderPath, fileName, initialContent) =>
    ipcRenderer.invoke('file:create-in-folder', { folderPath, fileName, initialContent }),
  revealInExplorer: (targetPath) => ipcRenderer.invoke('file:reveal-in-explorer', targetPath),

  // Image assets
  saveImageAsset: (payload) => ipcRenderer.invoke('image:save-asset', payload),
  pickImageDialog: () => ipcRenderer.invoke('image:pick-dialog'),
  confirmSaveBeforeImage: () => ipcRenderer.invoke('dialog:confirm-save-before-image'),

  // Folder operations
  openFolderDialog: () => ipcRenderer.invoke('folder:open-dialog'),
  readFolderTree: (folderPath) => ipcRenderer.invoke('folder:read-tree', folderPath),
  readFolderChildren: (dirPath) => ipcRenderer.invoke('folder:read-children', dirPath),
  searchFolderContent: (folderPath, query, options) =>
    ipcRenderer.invoke('folder:search-content', {
      folderPath, query, mode: options?.mode, requestId: options?.requestId,
    }),
  cancelFolderSearch: (requestId) => ipcRenderer.invoke('folder:cancel-search', requestId),
  statPath: (targetPath) => ipcRenderer.invoke('path:stat', targetPath),

  // Watchers
  watchFile: (filePath) => ipcRenderer.invoke('watch:file', filePath),
  watchFolder: (folderPath, options) => ipcRenderer.invoke('watch:folder', folderPath, options),

  // Exports
  exportPdf: (html, defaultName, slides = false) => ipcRenderer.invoke('export:pdf', { html, defaultName, slides }),
  exportHtml: (html, defaultName) => ipcRenderer.invoke('export:html', { html, defaultName }),
  exportPng: (html, defaultName) => ipcRenderer.invoke('export:png', { html, defaultName }),

  // Custom Theme Packages
  listCustomThemes: () => ipcRenderer.invoke('theme:list'),
  importCustomThemeDialog: () => ipcRenderer.invoke('theme:import-dialog'),
  installCustomThemePath: (filePath) => ipcRenderer.invoke('theme:install-path', filePath),
  removeCustomTheme: (id) => ipcRenderer.invoke('theme:remove', id),

  // Desktop Excerpt (Pin Board)
  pinGetState: () => ipcRenderer.invoke('pin:get-state'),
  pinAddExcerpt: (excerpt) => ipcRenderer.invoke('pin:add-excerpt', excerpt),
  pinRemoveExcerpt: (id) => ipcRenderer.invoke('pin:remove-excerpt', id),
  pinClearExcerpts: () => ipcRenderer.invoke('pin:clear-excerpts'),
  pinSelectExcerpt: (id) => ipcRenderer.invoke('pin:select-excerpt', id),
  pinSetAlwaysOnTop: (flag) => ipcRenderer.invoke('pin:set-always-on-top', flag),
  pinSetOpacity: (opacity) => ipcRenderer.invoke('pin:set-opacity', opacity),
  pinSetHovering: (hovering) => ipcRenderer.invoke('pin:set-hovering', hovering),
  pinToggleCollapse: () => ipcRenderer.invoke('pin:toggle-collapse'),
  pinShow: () => ipcRenderer.invoke('pin:show'),
  pinHide: () => ipcRenderer.invoke('pin:hide'),
  pinSyncAppearance: (appearance) => ipcRenderer.invoke('pin:sync-appearance', appearance),
  pinJumpToSource: (target) => ipcRenderer.invoke('pin:jump-to-source', target),

  // Window & system
  checkForUpdate: () => ipcRenderer.invoke('app:check-for-update'),
  downloadUpdate: (updateInfo) => ipcRenderer.invoke('app:download-update', updateInfo),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  setThemeOverlay: (color, symbolColor, overlayColor) =>
    ipcRenderer.invoke('window:set-theme-overlay', { color, symbolColor, overlayColor }),
  setLanguage: (language) => ipcRenderer.invoke('app:set-language', language),
  confirmUnsavedClose: (titles) => ipcRenderer.invoke('dialog:confirm-unsaved-close', titles),
  confirmOverwriteConflict: (title) => ipcRenderer.invoke('dialog:confirm-overwrite-conflict', title),
  confirmEncodingSave: (title, encoding) =>
    ipcRenderer.invoke('dialog:confirm-encoding-save', { title, encoding }),
  confirmMissingFile: (title) => ipcRenderer.invoke('dialog:confirm-missing-file', title),
  confirmClose: () => ipcRenderer.invoke('app:confirm-close'),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  openLocalPath: (targetPath) => ipcRenderer.invoke('shell:open-path', targetPath),
  getInitialPath: () => ipcRenderer.invoke('app:get-initial-path'),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file?.path || '';
    }
  },

  // Events from main process
  onFileExternalChange: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('file:external-change', handler);
    return () => ipcRenderer.removeListener('file:external-change', handler);
  },
  onFolderChanged: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('folder:changed', handler);
    return () => ipcRenderer.removeListener('folder:changed', handler);
  },
  onOpenPathFromOS: (cb) => {
    const handler = (_event, targetPath) => cb(targetPath);
    ipcRenderer.on('app:open-path', handler);
    return () => ipcRenderer.removeListener('app:open-path', handler);
  },
  onRequestClose: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('app:request-close', handler);
    return () => ipcRenderer.removeListener('app:request-close', handler);
  },
  onUpdateProgress: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('app:update-progress', handler);
    return () => ipcRenderer.removeListener('app:update-progress', handler);
  },
  onPinStateChanged: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('pin:state-changed', handler);
    return () => ipcRenderer.removeListener('pin:state-changed', handler);
  },
  onPinAppearanceChanged: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('pin:appearance-changed', handler);
    return () => ipcRenderer.removeListener('pin:appearance-changed', handler);
  },
  onJumpToSource: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('app:jump-to-source', handler);
    return () => ipcRenderer.removeListener('app:jump-to-source', handler);
  },
});
