'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { searchFolderContent, startFolderSearch, cancelFolderSearch } = require('../electron/folderSearch.cjs');

const options = {
  ignoredDirs: new Set(['node_modules']),
  mdExtensions: new Set(['.md']),
};

async function workspace(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'folio-search-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const sub of ['A', 'B', '.hidden', 'node_modules']) {
    await fs.mkdir(path.join(root, sub));
    await fs.writeFile(path.join(root, sub, '便签.MD'), 'target');
  }
  await fs.writeFile(path.join(root, 'content.md'), '便签');
  await fs.writeFile(path.join(root, '便签.bmp'), 'untouched');
  return root;
}

test('filename search reaches both branches without reading file bodies or metadata', async (t) => {
  const root = await workspace(t);
  const content = await searchFolderContent(root, '便签', options);
  assert.deepEqual(content.files.map(file => file.relPath), ['content.md']);
  const stat = t.mock.method(fs, 'stat');
  const read = t.mock.method(fs, 'readFile');
  const result = await searchFolderContent(root, ' 便签.md ', { ...options, mode: 'filename' });
  assert.equal(result.truncated, false);
  assert.equal(result.totalMatches, 2);
  assert.deepEqual(result.files, ['A', 'B'].map(dir => ({
    fileName: '便签.MD', filePath: path.join(root, dir, '便签.MD'),
    relPath: dir + '/便签.MD', matches: [],
  })));
  assert.equal(stat.mock.callCount(), 0);
  assert.equal(read.mock.callCount(), 0);
});

test('filename search reports partial counts on caps and unreadable branches', async (t) => {
  const root = await workspace(t);
  const search = (limits) => searchFolderContent(root, '便签', { ...options, mode: 'filename', ...limits });
  const limited = await search({ maxTotalMatches: 1 });
  assert.equal(limited.totalMatches, 1);
  assert.equal(limited.truncated, true);
  assert.equal((await search({ maxVisitedDirs: 1 })).truncated, true);
  assert.equal((await search({ maxElapsedMs: -1 })).truncated, true);
  const readdir = fs.readdir;
  t.mock.method(fs, 'readdir', async (dir, opts) => {
    if (dir !== root) throw Object.assign(new Error('Access denied'), { code: 'EACCES' });
    return readdir(dir, opts);
  });
  const partial = await search();
  assert.equal(partial.totalMatches, 0);
  assert.equal(partial.truncated, true);
});

for (const stage of ['readdir', 'stat', 'readFile']) {
  test('cancelling during ' + stage + ' stops new body reads', async (t) => {
    const root = await workspace(t);
    const controller = new AbortController();
    const read = t.mock.method(fs, 'readFile');
    const operation = fs[stage];
    t.mock.method(fs, stage, async (...args) => {
      controller.abort();
      return operation(...args);
    });
    const result = await searchFolderContent(root, 'target', { ...options, signal: controller.signal });
    assert.equal(result.cancelled, true);
    assert.deepEqual(result.files, []);
    assert.equal(result.totalMatches, 0);
    assert.equal(read.mock.callCount(), stage === 'readFile' ? 1 : 0);
  });
}

test('only the latest request per window survives, late cancellations and completions are isolated',
  { timeout: 10000 }, async (t) => {
    const root = await workspace(t);
    const first = new EventEmitter();
    const second = new EventEmitter();
    const start = (sender, requestId) =>
      startFolderSearch(sender, { folderPath: root, query: 'target', requestId }, options);
    async function pause(sender, id) {
      // Interleave searches at a known in-flight read, not by wall-clock sleeps.
      const readFile = fs.readFile;
      let entered;
      const stalled = new Promise(resolve => { entered = resolve; });
      const mock = t.mock.method(fs, 'readFile', async (...args) => {
        await new Promise(resume => entered(resume));
        return readFile(...args);
      });
      const pending = start(sender, id);
      const resume = await Promise.race([
        stalled,
        pending.then(() => assert.fail('Search completed before reading the fixture')),
      ]);
      mock.mock.restore();
      return { pending, resume };
    }
    const a = await pause(first, '1');
    const b = await pause(first, '2');
    const c = await pause(first, '3');
    const other = await pause(second, '3');
    a.resume();
    b.resume();
    assert.equal((await a.pending).cancelled, true);
    assert.equal((await b.pending).cancelled, true);
    cancelFolderSearch(first, '1');
    cancelFolderSearch(second, '3');
    c.resume();
    other.resume();
    assert.equal((await c.pending).totalMatches, 2);
    assert.equal((await other.pending).cancelled, true);
    const old = await pause(first, '4');
    const latest = await pause(first, '5');
    old.resume();
    assert.equal((await old.pending).cancelled, true);
    cancelFolderSearch(first, '5');
    latest.resume();
    assert.equal((await latest.pending).cancelled, true);

    const closing = await pause(second, '6');
    second.emit('destroyed');
    closing.resume();
    assert.equal((await closing.pending).cancelled, true);
    assert.equal(first.listenerCount('destroyed'), 0);
    assert.equal(second.listenerCount('destroyed'), 0);
  });

test('a missing root cannot be presented as a successful partial search', async (t) => {
  const root = await workspace(t);
  const result = await searchFolderContent(path.join(root, 'gone'), 'query', { ...options, mode: 'filename' });
  assert.equal(result.ok, false);
  assert.match(result.error, /ENOENT/);
});
