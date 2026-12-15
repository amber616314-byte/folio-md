'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { readFolderLevel, readInitialFolderTree } = require('../electron/folderTree.cjs');

const options = {
  ignoredDirs: new Set(['node_modules']),
  mdExtensions: new Set(['.md']),
  maxDurationMs: Infinity,
};

async function workspace(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'folio-tree-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('empty, inaccessible and removed folders have distinct results', async (t) => {
  const root = await workspace(t);
  assert.deepEqual(await readFolderLevel(root), []);
  assert.deepEqual(await readInitialFolderTree(root), { tree: [], isLargeWorkspace: false });

  const denied = t.mock.method(fs, 'readdir', async () => {
    throw Object.assign(new Error('Access denied'), { code: 'EACCES' });
  });
  for (const read of [readFolderLevel, readInitialFolderTree]) {
    await assert.rejects(read(root), { code: 'EACCES' });
  }
  denied.mock.restore();
  await fs.rmdir(root);
  for (const read of [readFolderLevel, readInitialFolderTree]) {
    await assert.rejects(read(root), { code: 'ENOENT' });
  }
});

test('failed child enumeration leaves a retryable node and preserves siblings', async (t) => {
  const root = await workspace(t);
  const blocked = path.join(root, 'blocked');
  const removed = path.join(root, 'removed');
  await fs.mkdir(blocked);
  await fs.mkdir(removed);
  await fs.writeFile(path.join(blocked, 'retry.md'), '');
  await fs.writeFile(path.join(root, 'visible.md'), '');

  const readdir = fs.readdir;
  const fault = t.mock.method(fs, 'readdir', async (dir, opts) => {
    if (dir === blocked) throw Object.assign(new Error('Access denied'), { code: 'EACCES' });
    if (dir === removed) await fs.rmdir(dir);
    return readdir(dir, opts);
  });
  const { tree } = await readInitialFolderTree(root, options);
  assert.deepEqual(tree.map(node => node.name), ['blocked', 'removed', 'visible.md']);
  for (const node of tree.slice(0, 2)) {
    assert.equal(node.loaded, false);
    assert.equal(node.children, undefined);
    assert.ok(node.error);
  }
  fault.mock.restore();
  assert.equal((await readFolderLevel(blocked, options))[0].name, 'retry.md');
  const refreshed = await readInitialFolderTree(root, options);
  assert.equal(refreshed.tree[0].loaded, true);
  assert.equal(refreshed.tree[0].error, undefined);
  assert.equal(refreshed.tree.length, 2);
});

for (const limit of ['entries', 'time']) {
  test('lazy fallback reuses one root listing per scan on ' + limit + ' limit', async (t) => {
    const root = await workspace(t);
    for (const name of ['.git', 'node_modules', 'notes', 'empty']) {
      await fs.mkdir(path.join(root, name));
    }
    for (const name of ['notes/doc.md', 'binary.png', 'doc2.MD', 'doc10.md']) {
      await fs.writeFile(path.join(root, name), '');
    }
    const expected = await readFolderLevel(root, options);
    assert.deepEqual(expected.map(node => node.name), ['empty', 'notes', 'doc2.MD', 'doc10.md']);
    const small = await readInitialFolderTree(root, options);
    assert.equal(small.isLargeWorkspace, false);
    assert.equal(small.tree[0].children[0].name, 'doc.md');

    let rootReads = 0;
    let clock = 0;
    t.mock.method(Date, 'now', () => clock);
    const readdir = fs.readdir;
    t.mock.method(fs, 'readdir', async (dir, opts) => {
      if (dir === root) rootReads++;
      else clock += 100;
      return readdir(dir, opts);
    });
    const limits = limit === 'entries' ? { maxScanEntries: 1 } : { maxDurationMs: 90 };
    const scan = () => readInitialFolderTree(root, { ...options, ...limits });
    assert.deepEqual(await scan(), { tree: expected, isLargeWorkspace: true });
    assert.equal(rootReads, 1);
    await fs.writeFile(path.join(root, 'new.md'), '');
    assert.ok((await scan()).tree.some(node => node.name === 'new.md'));
    assert.equal(rootReads, 2);
  });
}
