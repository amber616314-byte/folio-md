const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow } = require('electron');

function installFileFixture(dir) {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const fixture = window.saveFixture = { closePrompts: 0, closed: 0, holdWrite: false, writes: 0 };
  const fileInfo = (filePath) => ({ ok: true, filePath, dir, name: path.basename(filePath) });
  const captureExport = (format) => async (html, name) => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    fixture.exported = { format, name, heading: doc.querySelector('article h1')?.textContent };
    return { ok: true };
  };
  window.confirm = () => { fixture.closePrompts++; return false; };
  window.folioAPI = {
    getInitialPath: async () => {
      const filePath = path.join(dir, 'A.md');
      if (!new URLSearchParams(location.search).has('restore')) return filePath;
      localStorage.setItem('folio-md-session-v1', JSON.stringify({ tabs: [{ filePath }], activeFilePath: filePath }));
      fixture.holdRead = filePath;
      return null;
    },
    exportHtml: captureExport('html'),
    exportPdf: captureExport('pdf'),
    exportPng: captureExport('png'),
    statPath: async () => ({ ok: true, isFile: true }),
    readFile: async (p) => {
      const raw = await fs.readFile(p, 'utf8');
      const content = raw.replace(/^\ufeff/, '').replace(/\r\n/g, '\n');
      if (fixture.holdRead === p) {
        fixture.holdRead = null;
        await new Promise((resolve) => { fixture.finishRead = resolve; });
        fixture.finishRead = null;
      }
      return {
        ...fileInfo(p), content, encoding: 'utf-8',
        hasBom: raw.startsWith('\ufeff'), lineEnding: raw.includes('\r\n') ? '\r\n' : '\n',
      };
    },
    writeFile: async (p, content, options) => {
      if (fixture.recoveryAttempts) {
        fixture.recoveryAttempts.push({ expectedExists: options.expectedExists, force: options.force });
        try {
          const diskContent = await fs.readFile(p, 'utf8');
          if (options.expectedExists === false) {
            return { ok: false, conflict: true, diskContent, diskEncoding: 'utf-8' };
          }
        } catch (error) {
          if (error.code === 'ENOENT') return { ok: false, missingOnDisk: true };
          throw error;
        }
      }
      if (fixture.holdWrite) {
        await new Promise((resolve) => { fixture.finishWrite = resolve; });
        fixture.holdWrite = false;
        fixture.finishWrite = null;
      }
      const bytes = (options.hasBom ? '\ufeff' : '') + content.replace(/\n/g, options.lineEnding || '\n');
      await fs.writeFile(p + '.tmp', bytes, 'utf8');
      await fs.rename(p + '.tmp', p);
      fixture.writes++;
      if (fixture.holdAck) {
        fixture.holdAck = false;
        await new Promise((resolve) => { fixture.acknowledgeWrite = resolve; });
        fixture.acknowledgeWrite = null;
      }
      return fileInfo(p);
    },
    saveAsDialog: async (defaultName) => {
      fixture.suggestedName = defaultName;
      return fileInfo(path.join(dir, fixture.saveDraft ? defaultName : 'B.md'));
    },
    openFileDialog: async () => [path.join(dir, 'B.md')],
    onRequestClose: (cb) => { fixture.close = cb; return () => {}; },
    confirmMissingFile: () => new Promise((resolve) => { fixture.confirmRecreate = resolve; }),
    confirmUnsavedClose: async () => 'save',
    confirmClose: async () => { fixture.closed++; },
    onFileExternalChange: (cb) => { fixture.fileChanged = cb; return () => {}; },
    onFolderChanged: () => () => {},
    onOpenPathFromOS: () => () => {},
    checkForUpdate: async () => null,
    watchFile: async () => {},
    setThemeOverlay: async () => {},
  };
}

module.exports = async function testDocumentSaves(url, tmpDir) {
  const dir = fs.mkdtempSync(path.join(tmpDir, 'save-'));
  const a = path.join(dir, 'A.md');
  const b = path.join(dir, 'B.md');
  fs.writeFileSync(a, '# Original A\n');
  fs.writeFileSync(b, '# Original B\n');
  const preload = path.join(dir, 'preload.cjs');
  fs.writeFileSync(preload, '(' + installFileFixture.toString() + ')(' + JSON.stringify(dir) + ')');
  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload, partition: 'document-saves', contextIsolation: false, sandbox: false, backgroundThrottling: false },
  });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const until = async (condition) => {
    for (let i = 0; i < 150; i++) {
      if (await js(condition)) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('Timed out waiting for ' + condition + ' in ' + await js('document.title'));
  };
  const key = (letter, shift = false) =>
    `window.dispatchEvent(new KeyboardEvent('keydown', {key:${JSON.stringify(letter)}, ctrlKey:true, shiftKey:${shift}, bubbles:true}));`;
  const editHeading = (value, afterEdit = '') => js(`(async () => {
    const heading = document.querySelector('.ProseMirror h1');
    heading.parentElement.focus();
    const range = document.createRange();
    range.selectNodeContents(heading);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('insertText', false, ${JSON.stringify(value)});
    await Promise.resolve();
    ${afterEdit}
  })()`);
  const headingIs = (v) => until("document.querySelector('.ProseMirror h1')?.textContent === " + JSON.stringify(v));
  const selectTab = (name) => `Array.from(document.querySelectorAll('.doc-tab')).find(el => el.textContent.trim() === '${name}').click();`;
  try {
    await win.loadURL(url + '/?lang=en');
    await until("document.title.includes('A.md')");
    await js(key('o'));
    await until("document.title.includes('B.md')");
    await js("document.querySelector('[data-view-mode=edit]').click()");
    await headingIs('Original B');
    await editHeading('Draft B');
    await js(selectTab('A'));
    await headingIs('Original A');
    await editHeading('Draft A');
    await js(key('w'));
    await until("saveFixture.closePrompts === 1 && document.querySelectorAll('.doc-tab').length === 2");
    await js(selectTab('B'));
    await headingIs('Draft B');

    await js('saveFixture.close()');
    assert.equal(await js('saveFixture.closed'), 1);
    assert.equal(fs.readFileSync(a, 'utf8').trim(), '# Draft A');
    assert.equal(fs.readFileSync(b, 'utf8').trim(), '# Draft B');

    await editHeading('Private B draft');
    await js(selectTab('A'));
    await headingIs('Draft A');
    await js(key('s', true));
    await until("Array.from(document.querySelectorAll('.toast')).some(el => el.textContent.includes('another tab'))");
    assert.equal(fs.readFileSync(b, 'utf8').trim(), '# Draft B');
    await js(selectTab('B'));
    await headingIs('Private B draft');

    const writesBeforeQueuedSaves = await js('saveFixture.writes');
    await js("saveFixture.holdWrite = true;" + key('s'));
    await until("typeof saveFixture.finishWrite === 'function'");
    await editHeading('B typed during save');
    await js('saveFixture.finishWrite()');
    await until("!saveFixture.holdWrite && document.title.includes('●')");
    await headingIs('B typed during save');
    // The first acknowledgement may briefly clear the title before the
    // pending rich edit is flushed. Verify both renames before reading disk.
    await js(key('s'));
    await until(`saveFixture.writes === ${writesBeforeQueuedSaves + 2} && !document.title.includes('●')`);
    assert.equal(fs.readFileSync(b, 'utf8').trim(), '# B typed during save');

    await js(selectTab('A'));
    await headingIs('Draft A');
    await js("saveFixture.holdWrite = true;" + key('s', true));
    await until("typeof saveFixture.finishWrite === 'function'");
    await js('saveFixture.holdRead = ' + JSON.stringify(b));
    await js(selectTab('B'));
    await headingIs('B typed during save');
    await until("typeof saveFixture.finishRead === 'function'");
    await editHeading('New draft at destination');
    const writesBeforeRelease = await js('saveFixture.writes');
    await js('saveFixture.finishWrite()');
    await until(`saveFixture.writes === ${writesBeforeRelease + 1} && document.title.includes('● B.md')`);
    await js('saveFixture.finishRead()');
    await until("saveFixture.finishRead === null");
    await headingIs('New draft at destination');
    assert.equal(await js("Boolean(document.querySelector('.conflict-banner'))"), false);
    await js(key('s'));
    await until(`saveFixture.writes === ${writesBeforeRelease + 2} && !document.title.includes('●')`);
    assert.equal(fs.readFileSync(b, 'utf8').trim(), '# New draft at destination');

    for (const external of [false, true]) {
      await js(selectTab('A'));
      await headingIs('Draft A');
      await js("saveFixture.holdAck = true;" + key('s', true));
      await until("typeof saveFixture.acknowledgeWrite === 'function'");
      if (external) {
        fs.writeFileSync(b + '.external', '# Separate external write\n');
        fs.renameSync(b + '.external', b);
      }
      await js('saveFixture.holdRead = ' + JSON.stringify(b));
      await js(selectTab('B'));
      await until("typeof saveFixture.finishRead === 'function'");
      await headingIs(external ? 'Draft after own write' : 'New draft at destination');
      const draft = external ? 'Draft after external write' : 'Draft after own write';
      await editHeading(draft, 'saveFixture.finishRead()');
      await until("Boolean(document.querySelector('.conflict-banner'))");
      const prompts = await js('saveFixture.closePrompts');
      await js('saveFixture.acknowledgeWrite();' + key('s'));
      if (external) {
        await until(`saveFixture.closePrompts === ${prompts + 1}`);
        await headingIs(draft);
        assert.equal(fs.readFileSync(b, 'utf8').trim(), '# Separate external write');
        await js("document.querySelector('.conflict-actions button').click()");
        await headingIs('Separate external write');
      } else {
        await until("!document.title.includes('●') && !document.querySelector('.conflict-banner')");
        assert.equal(fs.readFileSync(b, 'utf8').trim(), '# ' + draft);
      }
    }
    await js(selectTab('A'));
    await headingIs('Draft A');
    await js(key('s', true));
    await until("document.title.includes('B.md') && !document.querySelector('.doc-tab')");
    assert.equal(fs.readFileSync(b, 'utf8').trim(), '# Draft A');
    console.log('PASS Saving, closing and switching tabs preserves each document on disk and edits in flight');

    await js(`window.folioAPI.openFileDialog = async () => [${JSON.stringify(a)}]; ${key('o')}`);
    await until("document.title.includes('A.md')");
    fs.writeFileSync(b + '.external', '# External B\n');
    fs.renameSync(b + '.external', b);
    await js('saveFixture.holdRead = ' + JSON.stringify(b));
    await js(selectTab('B'));
    await until("typeof saveFixture.finishRead === 'function'");
    await headingIs('Draft A');
    await editHeading('Typed during the disk check', 'saveFixture.finishRead()');
    await until("Boolean(document.querySelector('.conflict-banner'))");
    await headingIs('Typed during the disk check');
    assert.match(await js('document.title'), /● B\.md/);

    await js("document.querySelector('.conflict-actions button').click()");
    await headingIs('External B');
    fs.writeFileSync(b + '.external', '# Watcher update\n');
    fs.renameSync(b + '.external', b);
    const change = { filePath: b, content: '# Watcher update\n', encoding: 'utf-8' };
    await editHeading('Typed during the watcher update', `saveFixture.fileChanged(${JSON.stringify(change)})`);
    await until("Boolean(document.querySelector('.conflict-banner'))");
    await headingIs('Typed during the watcher update');
    assert.match(await js('document.title'), /● B\.md/);
    console.log('PASS Disk checks and file watcher updates preserve pending rich text and flag external conflicts');

    await js("document.querySelector('.conflict-actions button').click()");
    await headingIs('Watcher update');

    const notifyDisk = async (text, bom = false, eol = '\n') => {
      fs.writeFileSync(b, (bom ? '\ufeff' : '') + text.replace(/\n/g, eol));
      await js('saveFixture.fileChanged(' + JSON.stringify({
        filePath: b, content: text, encoding: 'utf-8', lineEnding: eol, hasBom: bom,
        mtimeMs: fs.statSync(b).mtimeMs,
      }) + ')');
    };
    const expectConflict = () => until("Boolean(document.querySelector('.conflict-actions'))");
    const expectClean = () => until("!document.title.includes('●') && !document.querySelector('.conflict-actions')");
    const reload = () => js("document.querySelector('.conflict-actions button').click()");
    await editHeading('Matches new disk');
    await notifyDisk('# Older change\n');
    await expectConflict();
    await notifyDisk('# Matches new disk\n');
    await expectClean();
    await headingIs('Matches new disk');
    console.log('PASS A disk update matching the live draft resolves any earlier conflict');

    await editHeading('Local with external change');
    await notifyDisk('# Stale snapshot\n');
    await expectConflict();
    // A later replacement need not have been delivered by the watcher yet.
    fs.writeFileSync(b, '\ufeff# Newer snapshot\r\n');
    await reload();
    await headingIs('Newer snapshot');
    await expectClean();
    const savesBeforeReload = await js('saveFixture.writes');
    await editHeading('Kept disk format', key('s'));
    await until(`saveFixture.writes === ${savesBeforeReload + 1}`);
    await expectClean();
    assert.equal(fs.readFileSync(b, 'utf8'), '\ufeff# Kept disk format\r\n');

    await editHeading('Pending during format change');
    await notifyDisk('# Kept disk format\n');
    await headingIs('Pending during format change');
    await js(key('s'));
    await until(`saveFixture.writes === ${savesBeforeReload + 2}`);
    await expectClean();
    assert.equal(fs.readFileSync(b, 'utf8'), '# Pending during format change\n');
    console.log('PASS Reload reads the latest disk bytes and carries BOM and line endings through subsequent saves');

    await editHeading('Pending while reloading');
    await notifyDisk('# Delayed reload\n');
    await expectConflict();
    await js('saveFixture.holdRead = ' + JSON.stringify(b));
    await reload();
    await until("typeof saveFixture.finishRead === 'function'");
    await editHeading('Typed after reload click', 'saveFixture.finishRead()');
    await until('saveFixture.finishRead === null');
    await expectConflict();
    await headingIs('Typed after reload click');
    fs.unlinkSync(b);
    await reload();
    await until("Array.from(document.querySelectorAll('.toast')).some(el => el.textContent.includes('ENOENT'))");
    await headingIs('Typed after reload click');
    await expectConflict();
    await notifyDisk('# Watcher update\n');
    await reload();
    await headingIs('Watcher update');
    await expectClean();
    console.log('PASS Reload retains edits made while reading and keeps the draft if the file disappeared');
    for (const format of ['html', 'pdf', 'png']) {
      const text = 'Immediate export ' + format;
      await js("saveFixture.exported = null; document.querySelector('[data-action=export-menu]').click()");
      await until("Boolean(document.querySelector('.menu-item-hint'))");
      await editHeading(text, `
        Array.from(document.querySelectorAll('.menu-item-hint'))
          .find(el => el.textContent === '.${format}').closest('button').click();
      `);
      await until("saveFixture.exported && !document.querySelector('[data-action=export-menu]').disabled");
      assert.deepEqual(await js('saveFixture.exported'), { format, name: 'B', heading: text });
    }
    assert.equal(fs.readFileSync(b, 'utf8'), '# Watcher update\n');
    console.log('PASS Immediate HTML, PDF and PNG exports capture pending edits before the editor debounce');

    fs.unlinkSync(b);
    const promptsBeforeRecreate = await js('saveFixture.closePrompts');
    await editHeading('Local copy of B', 'saveFixture.recoveryAttempts = [];' + key('s'));
    await until("typeof saveFixture.confirmRecreate === 'function'");
    fs.writeFileSync(b, '# Restored B\n', { flag: 'wx' });
    await js('saveFixture.confirmRecreate(true)');
    await until(`saveFixture.closePrompts === ${promptsBeforeRecreate + 1} && Boolean(document.querySelector('.conflict-banner'))`);
    assert.deepEqual(await js('saveFixture.recoveryAttempts'), [
      { expectedExists: true, force: false },
      { expectedExists: false, force: false },
    ]);
    assert.equal(fs.readFileSync(b, 'utf8'), '# Restored B\n');
    await headingIs('Local copy of B');
    assert.match(await js('document.title'), /● B\.md/);
    console.log('PASS A declined overwrite preserves both the recovered file and the unsaved draft');

    await js("saveFixture.recoveryAttempts = null; document.querySelector('[data-action=save-draft]').click()");
    await until("Array.from(document.querySelectorAll('.toast')).some(el => el.textContent.includes('different name'))");
    assert.equal(fs.readFileSync(b, 'utf8'), '# Restored B\n');
    await expectConflict();
    await js("saveFixture.saveDraft = true; document.querySelector('[data-action=save-draft]').click()");
    await until("document.title.includes('B.draft.md') && !document.title.includes('●')");
    assert.equal(await js('saveFixture.suggestedName'), 'B.draft.md');
    assert.equal(fs.readFileSync(b, 'utf8'), '# Restored B\n');
    assert.equal(fs.readFileSync(path.join(dir, 'B.draft.md'), 'utf8'), '# Local copy of B\n');
    console.log('PASS Save Draft As keeps the external original and creates a separate editable Markdown file');

    await win.loadURL(url + '/?lang=en&restore=1');
    await until("typeof saveFixture.finishRead === 'function'");
    await js(key('n'));
    await headingIs('Untitled');
    const pending = 'Draft typed during session restore';
    await editHeading(pending, 'saveFixture.finishRead()');
    await until("Array.from(document.querySelectorAll('.doc-tab')).some(el => el.textContent.trim() === 'A')");
    assert.match(await js('document.title'), /● Untitled\.md/);
    await headingIs(pending);
    await js(selectTab('A'));
    await headingIs('Draft A');
    await js(selectTab('Untitled'));
    await headingIs(pending);
    console.log('PASS Delayed session restore leaves a new draft active and intact across tab switches');
  } finally {
    win.destroy();
  }
};
