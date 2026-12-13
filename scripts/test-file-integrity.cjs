const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { mock } = require('node:test');
const { readInitialFolderTree, readFolderLevel } = require('../electron/folderTree.cjs');
const { searchFolderContent } = require('../electron/folderSearch.cjs');

function loadDocumentHandlers(atomicWriteFile) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn) };
  const code = [
    src.slice(src.indexOf('const MD_EXTENSIONS'), src.indexOf('const IGNORED_DIRS')),
    src.slice(src.indexOf('const UTF8_FATAL_DECODER'), src.indexOf('async function atomicWriteFile')),
    src.slice(src.indexOf('async function readDiskSnapshot'), src.indexOf("ipcMain.handle('file:save-as-dialog'")),
    src.slice(src.indexOf("ipcMain.handle('file:create-in-folder'"), src.indexOf("ipcMain.handle('file:reveal-in-explorer'")),
  ].join('\n');
  new Function('fs', 'path', 'crypto', 'ipcMain', 'atomicWriteFile', 'selfWriteGuard', 'getMainStrings', code)(
    fs, path, require('node:crypto'), ipcMain, atomicWriteFile, new Map(), () => ({})
  );
  return handlers;
}

module.exports = async function testFileIntegrity({ atomicWriteFile, tmpDir }) {
  const folder = await fs.promises.mkdtemp(path.join(tmpDir, 'save-integrity-'));
  const target = path.join(folder, 'document.md');
  await fs.promises.writeFile(target, 'original');

  const open = fs.promises.open.bind(fs.promises);
  const syncError = Object.assign(new Error('Disk flush failed'), { code: 'EIO' });
  const openMock = mock.method(fs.promises, 'open', async (...args) => {
    const handle = await open(...args);
    handle.sync = async () => { throw syncError; };
    return handle;
  });
  try {
    await assert.rejects(atomicWriteFile(target, 'edited'), syncError);
  } finally {
    openMock.mock.restore();
  }

  assert.equal(await fs.promises.readFile(target, 'utf8'), 'original');
  assert.deepEqual(await fs.promises.readdir(folder), ['document.md']);

  const handlers = loadDocumentHandlers(atomicWriteFile);
  const write = (options) => handlers.get('file:write')(null, {
    filePath: target, content: 'draft', expectedSavedContent: 'original', ...options,
  });
  await fs.promises.unlink(target);
  assert.deepEqual(await write({ expectedExists: true }), { ok: false, missingOnDisk: true });
  const link = fs.promises.link.bind(fs.promises);
  const race = mock.method(fs.promises, 'link', async (tmp, dest) => {
    await fs.promises.writeFile(dest, '\ufeffrecovered\r\nfile', { flag: 'wx' });
    await link(tmp, dest);
  });
  try {
    const res = await write({ expectedExists: false });
    assert.equal(res.conflict, true);
    assert.equal(res.diskContent, 'recovered\nfile');
    assert.equal(res.diskEncoding, 'utf-8');
    assert.equal(res.diskLineEnding, '\r\n');
    assert.equal(res.diskHasBom, true);
    assert.equal(typeof res.diskMtimeMs, 'number');
  } finally {
    race.mock.restore();
  }
  assert.equal(await fs.promises.readFile(target, 'utf8'), '\ufeffrecovered\r\nfile');
  assert.deepEqual(await fs.promises.readdir(folder), ['document.md']);
  assert.equal((await write({ expectedExists: false })).conflict, true);
  const overwrite = { expectedExists: true, force: true, confirmedDiskContent: 'recovered\nfile' };
  await fs.promises.writeFile(target, 'another change');
  assert.equal((await write(overwrite)).conflict, true);
  assert.equal((await write({ ...overwrite, confirmedDiskContent: 'another change' })).ok, true);
  await fs.promises.unlink(target);
  assert.equal((await write({ expectedExists: false })).ok, true);
  assert.equal(await fs.promises.readFile(target, 'utf8'), 'draft');
  assert.equal((await write({ filePath: path.join(folder, 'app.exe') })).ok, false);
  const create = (fileName) => handlers.get('file:create-in-folder')(null, { folderPath: folder, fileName });
  assert.equal((await create('document')).ok, false);
  assert.equal((await create('../outside')).ok, false);
  assert.equal((await create('notes')).ok, true);
  assert.equal(await fs.promises.readFile(target, 'utf8'), 'draft');

  const custom = path.join(folder, 'notes.adoc');
  const read = (filePath) => handlers.get('file:read')(null, filePath);
  assert.equal((await write({ filePath: custom })).ok, true);
  assert.equal((await read(custom)).content, 'draft');
  const binary = path.join(folder, 'data.bin');
  const bytes = Buffer.from([2, 0, 1]);
  await fs.promises.writeFile(binary, bytes);
  assert.equal((await read(binary)).ok, false);
  assert.equal((await write({ filePath: binary, expectedSavedContent: undefined })).ok, false);
  assert.deepEqual(await fs.promises.readFile(binary), bytes);

  const unsupported = mock.method(fs.promises, 'link', async () => {
    throw Object.assign(new Error('Hard links unavailable'), { code: 'ENOTSUP' });
  });
  try {
    const removable = path.join(folder, 'removable.md');
    const options = { filePath: removable, expectedExists: false };
    assert.equal((await write(options)).ok, true);
    const conflict = await write({ ...options, content: 'replacement' });
    assert.equal(conflict.conflict, true);
    assert.equal(conflict.diskContent, 'draft');
    assert.equal(await fs.promises.readFile(removable, 'utf8'), 'draft');

    const partial = path.join(folder, 'partial.md');
    const diskFull = mock.method(fs.promises, 'open', async (p, flags) => {
      const handle = await open(p, flags);
      if (p === partial) {
        handle.writeFile = async () => {
          await handle.write('part');
          throw Object.assign(new Error('Disk full'), { code: 'ENOSPC' });
        };
      }
      return handle;
    });
    try {
      const result = await write({ filePath: partial, expectedExists: false });
      assert.equal(result.ok, false);
      assert.match(result.error, /Disk full/);
      assert.equal((await fs.promises.readdir(folder)).some((name) => name.includes('.folio-tmp-')), false);
    } finally {
      diskFull.mock.restore();
    }
  } finally {
    unsupported.mock.restore();
  }

  const root = path.join(folder, 'deep');
  const nested = path.join(root, ...Array(13).fill('x'));
  await fs.promises.mkdir(nested, { recursive: true });
  await fs.promises.writeFile(path.join(nested, 'doc.md'), 'findme');
  const mdExtensions = new Set(['.md']);
  const scan = await readInitialFolderTree(root, { mdExtensions });
  assert.equal(scan.isLargeWorkspace, true);
  let nodes = scan.tree;
  for (let level = 0; level < 13; level++) {
    assert.equal(nodes[0].loaded, false);
    nodes = await readFolderLevel(nodes[0].path, { mdExtensions });
  }
  assert.equal(nodes[0].name, 'doc.md');
  assert.equal((await searchFolderContent(root, 'findme', { mdExtensions })).totalMatches, 1);

  const library = path.join(folder, 'library');
  await fs.promises.mkdir(library);
  for (let i = 1; i <= 300; i++) fs.writeFileSync(path.join(library, i + '.md'), 'plain text');
  const last = path.join(library, '301.md');
  await fs.promises.writeFile(last, 'a\tkeyword\n'.repeat(8));
  const search = (limits = {}) => searchFolderContent(library, 'keyword', { mdExtensions, ...limits });
  const result = await search();
  assert.equal(result.totalMatches, 8);
  assert.equal(result.truncated, false);
  const { snippet, matchStart, matchLength } = result.files[0].matches[0];
  assert.equal(snippet.slice(matchStart, matchStart + matchLength), 'keyword');
  await fs.promises.appendFile(last, 'keyword');
  assert.equal((await search()).truncated, true);
  assert.equal((await search({ maxFileBytes: 16 })).truncated, true);
  assert.equal((await search({ maxFiles: 1 })).truncated, true);
};
