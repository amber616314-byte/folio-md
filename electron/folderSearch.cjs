const fs = require('fs');
const path = require('path');

function buildSnippet(lineText, matchIdx, queryLen) {
  const raw = lineText.replace(/\t/g, '  ');
  const trimmedLeading = raw.length - raw.trimStart().length;
  const clean = raw.trim();
  const adjustedIdx = Math.max(0, matchIdx - trimmedLeading);
  const maxLen = 96;

  if (clean.length <= maxLen) {
    return {
      snippet: clean,
      matchStart: Math.min(adjustedIdx, clean.length),
      matchLength: Math.min(queryLen, Math.max(0, clean.length - adjustedIdx)),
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
    matchLength: Math.min(queryLen, Math.max(0, slice.length - Math.max(0, adjustedIdx - start))),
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
    decodeFileBuffer,
    ignoredDirs,
    mdExtensions,
    maxFiles = 300,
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

  async function walk(dirPath, depth) {
    if (
      depth > 8 ||
      totalMatches >= maxTotalMatches ||
      scannedFiles >= maxFiles ||
      visitedDirs >= maxVisitedDirs ||
      Date.now() - startedAt > maxElapsedMs
    ) {
      truncated = true;
      return;
    }
    visitedDirs += 1;

    let entries;
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    for (const entry of entries) {
      if (totalMatches >= maxTotalMatches || scannedFiles >= maxFiles) {
        truncated = true;
        break;
      }
      if (entry.name.startsWith('.')) continue;

      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (ignoredDirs && ignoredDirs.has(entry.name)) continue;
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (mdExtensions && !mdExtensions.has(ext)) continue;

        scannedFiles += 1;
        let stat;
        try {
          stat = await fs.promises.stat(fullPath);
        } catch {
          continue;
        }
        if (stat.size > maxFileBytes) continue;

        let content;
        try {
          const buf = await fs.promises.readFile(fullPath);
          content = typeof decodeFileBuffer === 'function'
            ? decodeFileBuffer(buf).content
            : buf.toString('utf-8');
        } catch {
          continue;
        }

        const lowerContent = content.toLowerCase();
        if (!lowerContent.includes(lowerQuery)) continue;

        const lines = content.split(/\r?\n/);
        const matches = [];
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
          const line = lines[lineIdx];
          const hitIdx = line.toLowerCase().indexOf(lowerQuery);
          if (hitIdx === -1) continue;
          const { snippet, matchStart, matchLength } = buildSnippet(line, hitIdx, trimmed.length);
          matches.push({
            line: lineIdx,
            snippet,
            matchStart,
            matchLength,
          });
          totalMatches += 1;
          if (matches.length >= maxMatchesPerFile || totalMatches >= maxTotalMatches) {
            if (totalMatches >= maxTotalMatches) truncated = true;
            break;
          }
        }

        if (matches.length > 0) {
          files.push({
            filePath: fullPath,
            fileName: entry.name,
            relPath: path.relative(folderPath, fullPath).replace(/\\/g, '/'),
            matches,
          });
        }
      }
    }
  }

  await walk(folderPath, 0);
  return { ok: true, query: trimmed, files, totalMatches, truncated };
}

module.exports = {
  searchFolderContent,
};
