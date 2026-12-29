const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { mock } = require('node:test');
const { readInitialFolderTree, readFolderLevel } = require('../electron/folderTree.cjs');
const { searchFolderContent } = require('../electron/folderSearch.cjs');

function loadDocumentHandlers(atomicWriteFile, changes) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn) };
  const mainWindow = { isDestroyed: () => false, webContents: { send: changes.emit.bind(changes) } };
  const code = [
    'let fileWatcher, watchedFilePath;',
    src.slice(src.indexOf('const MD_EXTENSIONS'), src.indexOf('const IGNORED_DIRS')),
    src.slice(src.indexOf('const UTF8_FATAL_DECODER'), src.indexOf('async function atomicWriteFile')),
    src.slice(src.indexOf('function stopFileWatcher'), src.indexOf('function stopFolderWatcher')),
    src.slice(src.indexOf("ipcMain.handle('watch:file'"), src.indexOf("ipcMain.handle('watch:folder'")),
    src.slice(src.indexOf('async function readDiskSnapshot'), src.indexOf("ipcMain.handle('file:save-as-dialog'")),
    src.slice(src.indexOf("ipcMain.handle('file:create-in-folder'"), src.indexOf("ipcMain.handle('file:reveal-in-explorer'")),
  ].join('\n');
  new Function('fs', 'path', 'crypto', 'ipcMain', 'atomicWriteFile', 'selfWriteGuard', 'getMainStrings', 'mainWindow', code)(
    fs, path, require('node:crypto'), ipcMain, atomicWriteFile, new Map(), () => ({}), mainWindow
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

  const changes = new EventEmitter();
  const handlers = loadDocumentHandlers(atomicWriteFile, changes);
  const write = (options) => handlers.get('file:write')(null, {
    filePath: target, content: 'draft', expectedSavedContent: 'original', ...options,
  });

  // Interleave a real external change after the preflight check and temporary
  // file flush. Neither a confirmed overwrite nor Save As owns this new version.
  async function duringFlush(options, change) {
    let changed = false;
    const staging = mock.method(fs.promises, 'open', async (name, flags) => {
      const file = await open(name, flags);
      if (flags === 'wx' && name.includes('.folio-tmp-')) {
        const sync = file.sync.bind(file);
        file.sync = async () => {
          await sync();
          await change();
          changed = true;
        };
      }
      return file;
    });
    try {
      const result = await write(options);
      assert.equal(changed, true, 'Save must reach the temporary file flush');
      return result;
    } finally {
      staging.mock.restore();
    }
  }

  for (const options of [
    { expectedExists: true },
    { expectedExists: true, force: true, confirmedDiskContent: 'original' },
    { expectedSavedContent: undefined },
  ]) {
    await fs.promises.writeFile(target, 'original');
    const result = await duringFlush(options, () => fs.promises.writeFile(target, 'external'));
    assert.equal(result.conflict, true, 'An external write during save must prevent replacement');
    assert.equal(result.diskContent, 'external');
    assert.equal(await fs.promises.readFile(target, 'utf8'), 'external');
    assert.deepEqual(await fs.promises.readdir(folder), ['document.md']);
  }

  await fs.promises.writeFile(target, 'original\n');
  const format = await duringFlush({ expectedSavedContent: 'original\n' }, async () => {
    await fs.promises.writeFile(target + '.swap', '\ufefforiginal\r\n');
    await fs.promises.rename(target + '.swap', target);
  });
  assert.equal(format.conflict, true);
  assert.equal(format.diskHasBom, true);
  assert.equal(format.diskLineEnding, '\r\n');
  assert.equal(await fs.promises.readFile(target, 'utf8'), '\ufefforiginal\r\n');
  assert.equal((await write({ expectedSavedContent: 'original\n', expectedHasBom: false })).conflict, true);
  assert.equal((await write({
    force: true, confirmedDiskContent: 'original\n', confirmedDiskLineEnding: '\n',
  })).conflict, true);
  assert.equal((await write({
    force: true, confirmedDiskContent: 'original\n', confirmedDiskHasBom: false,
  })).conflict, true);

  await fs.promises.writeFile(target, 'original');
  const deleted = await duringFlush({ expectedExists: true }, () => fs.promises.unlink(target));
  assert.equal(deleted.missingOnDisk, true);
  assert.deepEqual(await fs.promises.readdir(folder), []);
  const appeared = await duringFlush({ expectedSavedContent: undefined }, () =>
    fs.promises.writeFile(target, 'appeared', { flag: 'wx' })
  );
  assert.equal(appeared.conflict, true);
  assert.equal(await fs.promises.readFile(target, 'utf8'), 'appeared');

  // A write through the old inode at the very last rename remains recoverable.
  await fs.promises.writeFile(target, 'original');
  const rename = fs.promises.rename.bind(fs.promises);
  const late = mock.method(fs.promises, 'rename', async (from, to) => {
    if (to === target) await fs.promises.writeFile(target, '\ufefflate edit\r\n');
    await rename(from, to);
  });
  try {
    const result = await write({ expectedExists: true });
    assert.equal(result.ok, true);
    assert.equal(await fs.promises.readFile(target, 'utf8'), 'draft');
    assert.equal(path.dirname(result.recoveryPath), folder);
    assert.equal(await fs.promises.readFile(result.recoveryPath, 'utf8'), '\ufefflate edit\r\n');
    await fs.promises.unlink(result.recoveryPath);
  } finally {
    late.mock.restore();
  }

  const denied = mock.method(fs.promises, 'rename', async () => {
    throw Object.assign(new Error('Rename denied'), { code: 'EACCES' });
  });
  try {
    const result = await write({ expectedSavedContent: 'draft', content: 'unsaved' });
    assert.equal(result.ok, false);
    assert.match(result.error, /Rename denied/);
    assert.equal(await fs.promises.readFile(target, 'utf8'), 'draft');
    assert.deepEqual(await fs.promises.readdir(folder), ['document.md']);
  } finally {
    denied.mock.restore();
  }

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
    const update = { filePath: removable, expectedExists: true, expectedSavedContent: 'draft', content: 'updated' };
    assert.equal((await write(update)).ok, true);
    const changed = await duringFlush({ ...update, expectedSavedContent: 'updated' }, () =>
      fs.promises.writeFile(removable, 'new on disk')
    );
    assert.equal(changed.conflict, true);
    assert.equal(await fs.promises.readFile(removable, 'utf8'), 'new on disk');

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

  const watch = (filePath) => handlers.get('watch:file')(null, filePath);
  const observed = [];
  changes.on('file:external-change', event => observed.push(event.filePath));
  async function externalEdit(filePath, text) {
    const next = once(changes, 'file:external-change', { signal: AbortSignal.timeout(10000) });
    await atomicWriteFile(filePath, '\ufeff' + text + '\r\n');
    const [event] = await next;
    assert.equal(event.filePath, filePath);
    assert.equal(event.content, text + '\n');
    assert.equal(event.hasBom, true);
    assert.equal(event.lineEnding, '\r\n');
  }
  try {
    assert.equal(await watch(target), true);
    assert.equal((await write({ expectedSavedContent: 'draft', content: 'saved\n', lineEnding: '\r\n', hasBom: true })).ok, true);
    await externalEdit(target, 'first');
    // The latest external version may revert to Folio's last bytes within its debounce period.
    await externalEdit(target, 'saved');
    await externalEdit(target, 'second');
    await fs.promises.unlink(target);
    await externalEdit(target, 'recreated');
    const copy = path.join(folder, '另存.md');
    assert.equal((await write({ filePath: copy, expectedSavedContent: undefined })).ok, true);
    assert.equal(await watch(copy), true);
    await fs.promises.writeFile(target, 'other file');
    await externalEdit(copy, 'after save as');
    await fs.promises.writeFile(target, 'still unrelated');
    await new Promise(resolve => setTimeout(resolve, 450));
    assert.deepEqual(observed, [target, target, target, target, copy]);
  } finally {
    await watch(null);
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
