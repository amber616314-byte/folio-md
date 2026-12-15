const fs = require('fs');
const path = require('path');
const { setImmediate: yieldToIPC } = require('node:timers/promises');
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function buildSnippet(lineText, matchIdx, queryLen) {
  const raw = lineText.replace(/\t/g, '  ');
  const trimmedLeading = raw.length - raw.trimStart().length;
  const clean = raw.trim();
  const adjustedIdx = Math.max(0, lineText.slice(0, matchIdx).replace(/\t/g, '  ').length - trimmedLeading);
  const hitLength = lineText.slice(matchIdx, matchIdx + queryLen).replace(/\t/g, '  ').length;
  const maxLen = 96;

  if (clean.length <= maxLen) {
    return {
      snippet: clean,
      matchStart: Math.min(adjustedIdx, clean.length),
      matchLength: Math.min(hitLength, Math.max(0, clean.length - adjustedIdx)),
    };
  }

  const contextBefore = 28;
  let start = Math.max(0, adjustedIdx - contextBefore);
  let end = Math.min(clean.length, start + maxLen);
  if (end - start < maxLen) {
    start = Math.max(0, end - maxLen);
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  const slice = clean.slice(start, end);
  return {
    snippet: `${prefix}${slice}${suffix}`,
    matchStart: prefix.length + Math.max(0, adjustedIdx - start),
    matchLength: Math.min(hitLength, Math.max(0, slice.length - Math.max(0, adjustedIdx - start))),
  };
}

/**
 * Recursively searches Markdown/text documents in a workspace folder,
 * honoring ignored directories, file size caps, and legacy encodings via decodeFileBuffer.
 */
async function searchFolderContent(
  folderPath,
  query,
  {
    mode = 'content',
    signal,
    decodeFileBuffer,
    ignoredDirs,
    mdExtensions,
    maxFiles = Infinity,
    maxMatchesPerFile = 8,
    maxTotalMatches = 120,
    maxFileBytes = 2 * 1024 * 1024,
    maxVisitedDirs = 1500,
    maxElapsedMs = 3000,
  } = {}
) {
  const trimmed = String(query || '').trim();
  if (!folderPath || !trimmed) {
    return { ok: true, query: trimmed, files: [], totalMatches: 0, truncated: false };
  }

  const startedAt = Date.now();
  const lowerQuery = trimmed.toLowerCase();
  const files = [];
  let totalMatches = 0;
  let scannedFiles = 0;
  let visitedDirs = 0;
  let truncated = false;
  let rootError;

  const limitReached = () =>
    totalMatches >= maxTotalMatches || scannedFiles >= maxFiles || Date.now() - startedAt > maxElapsedMs;

  function addFile(filePath, fileName, matches) {
    files.push({
      filePath,
      fileName,
      relPath: path.relative(folderPath, filePath).replace(/\\/g, '/'),
      matches,
    });
  }

  async function walk(dirPath) {
    if (signal?.aborted) return;
    if (visitedDirs >= maxVisitedDirs || limitReached()) {
      truncated = true;
      return;
    }
    visitedDirs += 1;

    let entries;
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch (err) {
      if (dirPath === folderPath) rootError = err;
      else truncated = true;
      return;
    }

    if (signal?.aborted) return;
    entries.sort((a, b) => collator.compare(a.name, b.name));

    let examined = 0;
    for (const entry of entries) {
      // Filename scans in very wide folders may otherwise perform no awaits.
      if (signal && ++examined % 512 === 0) await yieldToIPC();
      if (signal?.aborted) return;
      if (limitReached()) {
        truncated = true;
        break;
      }
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || ignoredDirs?.has(entry.name)) continue;
        await walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (mdExtensions && !mdExtensions.has(ext)) continue;

        scannedFiles += 1;
        if (mode === 'filename') {
          if (entry.name.toLowerCase().includes(lowerQuery)) {
            addFile(fullPath, entry.name, []);
            totalMatches += 1;
          }
          continue;
        }

        let content;
        try {
          const stat = await fs.promises.stat(fullPath);
          if (signal?.aborted) return;
          if (stat.size > maxFileBytes) {
            truncated = true;
            continue;
          }
          const buf = await fs.promises.readFile(fullPath);
          if (signal?.aborted) return;
          content = typeof decodeFileBuffer === 'function'
            ? decodeFileBuffer(buf).content
            : buf.toString('utf-8');
        } catch {
          truncated = true;
          continue;
        }

        const lowerContent = content.toLowerCase();
        if (!lowerContent.includes(lowerQuery)) continue;

        const lines = content.split(/\r?\n/);
        const matches = [];
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
          if (signal && lineIdx && lineIdx % 4096 === 0) {
            await yieldToIPC();
            if (signal.aborted) return;
          }
          const line = lines[lineIdx];
          const hitIdx = line.toLowerCase().indexOf(lowerQuery);
          if (hitIdx === -1) continue;
          if (matches.length >= maxMatchesPerFile || totalMatches >= maxTotalMatches) {
            truncated = true;
            break;
          }
          const { snippet, matchStart, matchLength } = buildSnippet(line, hitIdx, trimmed.length);
          matches.push({
            line: lineIdx,
            snippet,
            matchStart,
            matchLength,
          });
          totalMatches += 1;
        }

        if (matches.length) addFile(fullPath, entry.name, matches);
      }
    }
  }

  await walk(folderPath);
  if (signal?.aborted) {
    return { ok: true, cancelled: true, query: trimmed, files: [], totalMatches: 0 };
  }
  if (rootError) {
    return { ok: false, query: trimmed, files: [], totalMatches: 0, error: rootError.message };
  }
  return { ok: true, query: trimmed, files, totalMatches, truncated };
}

// Scope cancellation to the requesting WebContents. Late cleanup from a
// superseded search must never clear its successor's cancellation handle.
const activeSearches = new WeakMap();

async function startFolderSearch(sender, { folderPath, query, mode, requestId }, options) {
  activeSearches.get(sender)?.abort();
  const controller = new AbortController();
  const abort = () => {
    sender.removeListener('destroyed', abort);
    controller.abort();
  };
  const active = { requestId, abort };
  activeSearches.set(sender, active);
  sender.once('destroyed', abort);
  try {
    return await searchFolderContent(folderPath, query, {
      ...options, mode, signal: controller.signal,
    });
  } finally {
    sender.removeListener('destroyed', abort);
    if (activeSearches.get(sender) === active) activeSearches.delete(sender);
  }
}

function cancelFolderSearch(sender, requestId) {
  const active = activeSearches.get(sender);
  if (active && active.requestId === requestId) active.abort();
}

module.exports = {
  searchFolderContent,
  startFolderSearch,
  cancelFolderSearch,
};
