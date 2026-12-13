'use strict';

/**
 * Pure Node.js folder tree loader with automatic bounded fast-path + lazy on-demand fallback.
 *
 * - Normal doc folders (within entry/dir/time budget): eagerly builds & prunes empty non-Markdown
 *   subfolders in a few milliseconds (`isLargeWorkspace: false`).
 * - Huge folders (e.g. 240 GB / 1.5M+ files / 30k+ Markdown): aborts recursive scan immediately
 *   once budget is reached (< ~80 ms) and returns shallow root nodes with `loaded: false`
 *   (`isLargeWorkspace: true`), loading child folders lazily on demand via `readFolderLevel`.
 */

const fs = require('fs');
const path = require('path');

const ZH_COLLATOR = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

/**
 * Reads a single directory level (immediate subfolders + immediate Markdown/text files).
 * Subfolders are returned with `loaded: false` so huge directories open in < 10 ms.
 */
async function readFolderLevel(dirPath, { ignoredDirs, mdExtensions } = {}) {
  let entries;
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const folders = [];
  const files = [];

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.')) continue;
      if (ignoredDirs && ignoredDirs.has(entry.name)) continue;
      folders.push({
        name: entry.name,
        path: path.join(dirPath, entry.name),
        type: 'folder',
        loaded: false,
      });
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!mdExtensions || mdExtensions.has(ext)) {
        files.push({
          name: entry.name,
          path: path.join(dirPath, entry.name),
          type: 'file',
          ext,
        });
      }
    }
  }

  folders.sort((a, b) => ZH_COLLATOR.compare(a.name, b.name));
  files.sort((a, b) => ZH_COLLATOR.compare(a.name, b.name));
  return [...folders, ...files];
}

/**
 * Attempts a fast bounded recursive scan. If the workspace exceeds the entry/directory/time
 * budget, immediately stops scanning and falls back to shallow lazy root loading.
 */
async function readInitialFolderTree(
  rootPath,
  {
    ignoredDirs,
    mdExtensions,
    maxDepth = 12,
    maxScanEntries = 2000,
    maxScanDirs = 180,
    maxDurationMs = 90,
  } = {}
) {
  const startedAt = Date.now();
  let scannedEntries = 0;
  let scannedDirs = 0;
  let exceededBudget = false;

  const isOverBudget = () => {
    if (exceededBudget) return true;
    if (
      scannedEntries > maxScanEntries ||
      scannedDirs > maxScanDirs ||
      Date.now() - startedAt > maxDurationMs
    ) {
      exceededBudget = true;
      return true;
    }
    return false;
  };

  async function walk(dirPath, depth) {
    if (depth > maxDepth) exceededBudget = true;
    if (isOverBudget()) return [];
    scannedDirs += 1;

    let entries;
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch {
      return [];
    }

    scannedEntries += entries.length;
    if (isOverBudget()) return [];

    const folderEntries = [];
    const files = [];

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue;
        if (ignoredDirs && ignoredDirs.has(entry.name)) continue;
        folderEntries.push({ name: entry.name, fullPath: path.join(dirPath, entry.name) });
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!mdExtensions || mdExtensions.has(ext)) {
          files.push({
            name: entry.name,
            path: path.join(dirPath, entry.name),
            type: 'file',
            ext,
          });
        }
      }
    }

    const folders = [];
    // Sequential-batched traversal (concurrency 8) keeps FD usage bounded & checks budget promptly
    const BATCH = 8;
    for (let i = 0; i < folderEntries.length; i += BATCH) {
      if (isOverBudget()) return [];
      const slice = folderEntries.slice(i, i + BATCH);
      const childrenList = await Promise.all(
        slice.map(({ fullPath }) => walk(fullPath, depth + 1))
      );
      if (isOverBudget()) return [];
      for (let j = 0; j < slice.length; j++) {
        const children = childrenList[j];
        if (children.length > 0) {
          folders.push({
            name: slice[j].name,
            path: slice[j].fullPath,
            type: 'folder',
            loaded: true,
            children,
          });
        }
      }
    }

    folders.sort((a, b) => ZH_COLLATOR.compare(a.name, b.name));
    files.sort((a, b) => ZH_COLLATOR.compare(a.name, b.name));
    return [...folders, ...files];
  }

  const fullTree = await walk(rootPath, 0);
  if (!exceededBudget) {
    return { tree: fullTree, isLargeWorkspace: false };
  }

  // Budget exceeded -> instant shallow lazy root
  const shallowRoot = await readFolderLevel(rootPath, { ignoredDirs, mdExtensions });
  return { tree: shallowRoot, isLargeWorkspace: true };
}

module.exports = {
  readFolderLevel,
  readInitialFolderTree,
};
