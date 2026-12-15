'use strict';

/**
 * Pure Node.js folder tree loader with automatic bounded fast-path + lazy on-demand fallback.
 *
 * - Normal doc folders (within entry/dir/time budget): eagerly builds & prunes empty non-Markdown
 *   subfolders in a few milliseconds (`isLargeWorkspace: false`).
 * - Huge folders (e.g. 240 GB / 1.5M+ files / 30k+ Markdown): checks budgets between reads and
 *   returns shallow root nodes with `loaded: false`
 *   (`isLargeWorkspace: true`), loading child folders lazily on demand via `readFolderLevel`.
 */

const fs = require('fs');
const path = require('path');

const ZH_COLLATOR = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function splitLevel(dirPath, entries, { ignoredDirs, mdExtensions }) {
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
  return { folders, files };
}

// A failed read must remain distinguishable from a genuinely empty directory.
async function readFolderLevel(dirPath, options = {}) {
  const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  const { folders, files } = splitLevel(dirPath, entries, options);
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
  const options = { ignoredDirs, mdExtensions };
  const rootEntries = await fs.promises.readdir(rootPath, { withFileTypes: true });
  const root = splitLevel(rootPath, rootEntries, options);
  let scannedEntries = rootEntries.length;
  let scannedDirs = 1;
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

  async function expand(folder, depth) {
    if (depth > maxDepth) exceededBudget = true;
    scannedDirs += 1;
    if (isOverBudget()) return null;
    let entries;
    try {
      entries = await fs.promises.readdir(folder.path, { withFileTypes: true });
    } catch (err) {
      // Keep the branch retryable without discarding readable siblings.
      return { ...folder, error: err.message };
    }
    scannedEntries += entries.length;
    if (isOverBudget()) return null;
    const children = await walk(splitLevel(folder.path, entries, options), depth);
    return children.length ? { ...folder, loaded: true, children } : null;
  }

  async function walk({ folders, files }, depth) {
    if (isOverBudget()) return [];
    const expanded = [];
    const BATCH = 8;
    for (let i = 0; i < folders.length; i += BATCH) {
      const batch = folders.slice(i, i + BATCH);
      const nodes = await Promise.all(batch.map(folder => expand(folder, depth + 1)));
      if (isOverBudget()) return [];
      expanded.push(...nodes.filter(Boolean));
    }
    return [...expanded, ...files];
  }

  // Only the current scan owns this snapshot. Expanded nodes are copies, so
  // crossing a budget at any depth can reuse the untouched shallow root.
  const tree = await walk(root, 0);
  return exceededBudget
    ? { tree: [...root.folders, ...root.files], isLargeWorkspace: true }
    : { tree, isLargeWorkspace: false };
}

module.exports = {
  readFolderLevel,
  readInitialFolderTree,
};
