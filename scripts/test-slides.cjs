const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow } = require('electron');
const { createDocumentWindow } = require('../electron/documentWindow.cjs');
const { hardenExportHtmlForWindow } = require('../electron/exportSecurity.cjs');

function install(filePath) {
  const path = require('node:path');
  const fs = require('node:fs/promises');
  const dir = path.dirname(filePath);
  const item = { filePath, dir, name: path.basename(filePath), ok: true };
  window.decks = { writes: 0, exports: 0 };
  window.confirm = () => true;
  window.folioAPI = {
    getInitialPath: async () => null,
    openFileDialog: async () => [filePath],
    readFile: async () => ({ ...item, content: await fs.readFile(filePath, 'utf8'), encoding: 'utf-8' }),
    writeFile: async (target, text) => {
      await fs.writeFile(target, text);
      window.decks.writes++;
      return item;
    },
    exportPdf: async (html, name, slides) => {
      window.decks.pdf = { html, name, slides };
      window.decks.exports++;
      return { ok: true };
    },
    watchFile: async () => true,
    onFileExternalChange: () => () => {},
    onFolderChanged: () => () => {},
    onOpenPathFromOS: () => () => {},
    checkForUpdate: async () => null,
    setThemeOverlay: async () => {},
    confirmUnsavedClose: async () => 'discard',
  };
}

const fixture = [
  '---', 'title: Demo', '---', '', '# Paper', 'Intro', '',
  '---', '', '## Source', '',
  '```js', 'const value = "two  spaces";', '---', '```', '',
  '~~~md', '---', '~~~', '', '    ---', '', '> ---', '',
  '<!--', '---', '-->', '', '$$', 'a', '---', 'b', '$$', '',
  '---', '', '## Results', '', '| x | y |', '|---|---|', '| 1 | 2 |', '',
  '$x^2$ and $y$', '',
  '---', '', '## Diagram', '', '```mermaid', 'flowchart LR', ' A[Input] --> B[Output]', '```', '',
  '---', '', '## Figure', '', 'A local illustration.', '',
  '![tiny](data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==)', '',
].join('\n');

module.exports = async function testSlides(url, tmpDir) {
  const dir = fs.mkdtempSync(path.join(tmpDir, 'presentation-'));
  const file = path.join(dir, 'Slides.md');
  fs.writeFileSync(file, fixture);
  const preload = path.join(dir, 'preload.cjs');
  fs.writeFileSync(preload, '(' + install.toString() + ')(' + JSON.stringify(file) + ')');
  const win = createDocumentWindow({
    width: 1280, height: 800, show: false,
    webPreferences: { preload, partition: 'slide-tests', contextIsolation: false, sandbox: false, backgroundThrottling: false },
  });
  const js = code => win.webContents.executeJavaScript(code, true);
  const until = async (condition) => {
    for (let i = 0; i < 240; i++) {
      if (await js(condition)) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error('Timeout waiting for ' + condition + ' in ' + await js('document.body.innerText.slice(-360)'));
  };
  const click = selector => js('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const key = (key, mods = {}) => js("window.dispatchEvent(new KeyboardEvent('keydown'," +
    JSON.stringify({ key, bubbles: true, cancelable: true, ...mods }) + '))');
  const ctrl = letter => key(letter, { ctrlKey: true });
  const mode = name => click('[data-view-mode=' + name + ']');
  const action = name => click('[data-slide-action=' + name + ']');
  const thumb = number => click('.slide-thumb:nth-child(' + number + ')');
  const select = (name, value) => js(`(() => {
    const el = document.querySelector('[data-slide-action=${name}]');
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const source = "document.querySelector('.slide-source textarea')";
  const input = (text, all = true) => js(`(() => {
    const t = ${source};
    t.focus();
    if (${all}) t.select();
    document.execCommand('insertText', false, ${JSON.stringify(text)});
  })()`);
  const active = (number) => until(`document.querySelector('.slide-thumb:nth-child(${number})')?.ariaCurrent === 'page'`);
  const pageCount = n => until(`document.querySelectorAll('.slide-thumb').length === ${n}`);
  const preview = (sel) => until(`Boolean(document.querySelector('.slide-preview ${sel}'))`);
  const cursor = (offset) => js(`(() => {
    const el = ${source};
    el.focus(); el.setSelectionRange(${offset}, ${offset});
    el.dispatchEvent(new Event('select', { bubbles: true }));
  })()`);

  try {
    await win.loadURL(url + '/?lang=en');
    await until("document.querySelector('.md-body')?.textContent.length > 150");
    const welcome = await js("document.querySelector('.md-body h1').textContent");
    await mode('slides');
    await pageCount(4);
    await preview('[data-layout=cover]');
    assert.equal(await js("document.title.includes('●')"), false);
    await mode('read');
    await until("!!document.querySelector('.md-body h1')");
    assert.equal(await js("document.querySelector('.md-body h1').textContent"), welcome);
    await ctrl('o');
    await until("document.title.includes('Slides.md')");
    await mode('slides');
    await pageCount(5);
    await until("document.querySelectorAll('.slide-thumb .folio-slide').length === 5");
    assert.equal(await js(source + '.value'), fixture);
    assert.equal(await js("document.title.includes('●')"), false);
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.slide-thumb .folio-slide')).map(s => s.dataset.layout)"),
      ['cover', 'body', 'body', 'body', 'image']);
    assert.equal(await js("document.querySelectorAll('.slide-issue-icon').length"), 0);
    await thumb(2);
    await active(2);
    assert.equal(await js(source + '.selectionStart'), fixture.indexOf('## Source'));
    await preview('pre .hljs-keyword');
    assert.match(await js("document.querySelector('.slide-preview pre').textContent"), /---/);
    await cursor(fixture.indexOf('## Results') + 5);
    await active(3);
    await preview('.katex');
    await preview('table');
    console.log('PASS Slide boundaries respect YAML, nested blocks, math and code. Thumbnails and caret stay in sync');

    await select('theme', 'dark');
    await select('layout', 'columns');
    await preview('[data-theme-slide=dark][data-layout=columns]');
    const themed = await js(source + '.value');
    assert.match(themed, /^---\ntitle: Demo\n---\n\n<!-- folio:theme dark -->\n# Paper/);
    assert.match(themed, /<!-- folio:layout columns -->\n\n## Results/);
    await select('layout', 'auto');
    await select('theme', 'light');
    assert.equal(await js(source + '.value'), fixture);
    await active(3);
    await action('add');
    await pageCount(6);
    await active(4);
    await input('Inserted page', false);
    await until("document.querySelector('.slide-preview h2')?.textContent === 'Inserted page'");
    assert.match(await js(source + '.value'), /## Inserted page\n\n---\n\n## Diagram/);
    await js(`${source}.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
    await until(`${source}.value.includes('## New slide')`);
    await js(`${source}.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
    await pageCount(5);
    assert.equal(await js(source + '.value'), fixture);
    console.log('PASS Slide themes, layouts, insertion and undo preserve authored Markdown');

    await thumb(4);
    await preview('.mermaid-canvas svg');
    // Exercise a real, on-screen NSWindow for the macOS fullscreen transitions.
    if (process.platform === 'darwin') win.show();
    await key('F5', { shiftKey: true });
    await until("document.fullscreenElement?.classList.contains('slide-show') || !!document.querySelector('.slide-show-warning')");
    if (process.platform === 'darwin') {
      assert.equal(win.isSimpleFullScreen(), true, 'The show must cover the current desktop');
      assert.equal(await js("document.fullscreenElement === document.querySelector('.slide-show')"), true);
    }
    await until("document.querySelector('.slide-show h2')?.textContent === 'Diagram'");
    await key('ArrowRight');
    await until("document.querySelector('.slide-show h2')?.textContent === 'Figure'");
    await key('Home');
    await until("document.querySelector('.slide-show h1')?.textContent === 'Paper'");
    await key('Escape');
    await until("document.querySelector('.slide-show').hidden && !document.fullscreenElement");
    await active(1);
    if (process.platform === 'darwin') assert.equal(win.isSimpleFullScreen(), false);
    // Exit immediately, without waiting for Chromium's fullscreen transition.
    await key('F5');
    await until("!document.querySelector('.slide-show').hidden");
    await key('Escape');
    await until("document.querySelector('.slide-show').hidden && !document.fullscreenElement");
    await action('source');
    assert.equal(await js("document.querySelector('.slide-source').hidden"), true);
    await action('source');
    // Chromium can finish leaving HTML fullscreen a frame before the native window.
    for (let i = 0; i < 120 && win.isFullScreen(); i++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(win.isFullScreen(), false);
    if (process.platform === 'darwin') assert.equal(win.isSimpleFullScreen(), false);
    win.setContentSize(780, 540);
    await until("window.innerWidth <= 782"); // Fractional desktop scaling may round by a pixel.
    await until(`(() => {
      const el = document.querySelector('.slide-preview .folio-slide').getBoundingClientRect();
      const frame = document.querySelector('.slide-preview .slide-frame').getBoundingClientRect();
      const tools = document.querySelector('.slide-tools');
      return frame.width > 200 && Math.abs(frame.width / frame.height - 16 / 9) < .01 &&
        Math.abs(el.width - frame.width) < 1 && tools.scrollWidth <= tools.clientWidth + 1;
    })()`);
    console.log('PASS Current-slide playback, keyboard controls and narrow-window 16:9 canvas');

    await select('theme', 'academic');
    await preview('[data-theme-slide=academic]');
    await ctrl('s');
    await until("decks.writes === 1 && !document.title.includes('●')");
    const saved = fs.readFileSync(file, 'utf8');
    assert.equal(saved, await js(source + '.value'));
    await ctrl('n');
    await pageCount(1);
    await until(`${source}.value.includes('Presentation title')`);
    await ctrl('w');
    await until("document.title.includes('Slides.md')");
    await pageCount(5);
    await ctrl('w');
    await until("!!document.querySelector('.md-body h1')");
    await ctrl('o');
    await until("document.title.includes('Slides.md')");
    await mode('slides');
    await preview('[data-theme-slide=academic]');
    assert.equal(await js(source + '.value'), saved);
    await thumb(3);
    await active(3);
    win.reload();
    await until("document.title.includes('Slides.md')");
    await active(3);
    await preview('table');
    assert.equal(await js(source + '.value'), saved);
    console.log('PASS Slide documents survive save, tab switch, close, reopen and session restore');

    await action('pdf');
    await until('decks.exports === 1');
    const { html, name, slides } = await js('decks.pdf');
    assert.equal(name, 'Slides');
    assert.equal(slides, true);
    assert.match(html, /@page\s*\{[^}]*1280px 720px/);
    assert.match(html, /data-theme-slide="academic"/);
    assert.match(html, /<svg[\s\S]*Input[\s\S]*Output[\s\S]*<\/svg>/);
    assert.match(html, /class="katex"/);
    assert.match(html, /hljs-keyword/);
    assert.doesNotMatch(html, /<script|<button|<iframe|https?:\/\/[^\s"]+\.png/);
    const print = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    try {
      const printFile = path.join(dir, 'print.html');
      fs.writeFileSync(printFile, hardenExportHtmlForWindow(html));
      await print.loadFile(printFile);
      await print.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
      const bytes = await print.webContents.printToPDF({
        printBackground: true, preferCSSPageSize: true, margins: { top: 0, right: 0, bottom: 0, left: 0 },
      });
      const pdf = bytes.toString('latin1');
      assert.equal(pdf.match(/\/Type\s*\/Page\b/g)?.length, 5);
      assert.match(pdf, /\/MediaBox\s*\[0 0 960 540\]/);
    } finally {
      print.destroy();
    }
    console.log('PASS PDF prints one 16:9 page per slide with diagram labels, math and syntax highlighting');

    const writesBeforePaging = await js('decks.writes');
    const checklist = Array.from({ length: 40 }, (_, i) =>
      '- [' + (i % 3 ? ' ' : 'x') + '] Check ' + (i + 1)).join('\n');
    const article = [
      '---', 'title: Notes', '---', '# Field notes', '', 'Welcome', '',
      '## Walkthrough', '', checklist, '', '## Next steps', '', 'All done.',
    ].join('\n');
    const visiblePages = () => js("document.querySelectorAll('.slide-thumb .folio-slide').length");
    const allTasks = () => js("Array.from(document.querySelectorAll('.slide-thumb li'), t => [t.textContent.trim(),t.querySelector('input')?.checked])");
    await input(article);
    await until("document.querySelectorAll('.slide-thumb input[type=checkbox]').length === 40");
    const count = await visiblePages();
    assert.ok(count > 3);
    assert.equal(await js(source + '.value'), article);
    assert.deepEqual(await allTasks(), Array.from({ length: 40 }, (_, i) => ['Check ' + (i + 1), !(i % 3)]));
    assert.equal(await js("document.querySelectorAll('.slide-issue-icon').length"), 0);
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.slide-thumb :is(h1,h2)'), n => n.textContent)"),
      ['Field notes', 'Walkthrough', 'Next steps']);
    await thumb(3);
    await active(3);
    const offset = await js(source + '.selectionStart');
    assert.ok(offset > article.indexOf('Check 1') && offset < article.indexOf('## Next steps'));
    assert.ok(article.slice(offset).startsWith('- ['));
    await cursor(article.indexOf('Check 40'));
    await active(count - 1);
    await key('F5', { shiftKey: true });
    await until("document.querySelector('.slide-show .slide-content')?.textContent.includes('Check 40')");
    await key('ArrowRight');
    await until("document.querySelector('.slide-show h2')?.textContent === 'Next steps'");
    await key('Escape');
    await until("document.querySelector('.slide-show').hidden && !document.fullscreenElement");
    await action('pdf');
    await until('decks.exports === 2');
    const previewAndPrint = await js(`(() => {
      const doc = new DOMParser().parseFromString(decks.pdf.html, 'text/html');
      const contents = list => Array.from(list, s => [s.textContent, s.style.fontSize]);
      return [contents(document.querySelectorAll('.slide-thumb .slide-content')), contents(doc.querySelectorAll('main > .folio-slide > .slide-content'))];
    })()`);
    assert.deepEqual(previewAndPrint[0], previewAndPrint[1]);
    assert.equal(await js(source + '.value'), article);
    assert.equal(await js('decks.writes'), writesBeforePaging);
    assert.equal(fs.readFileSync(file, 'utf8'), saved);
    console.log('PASS Smart pagination preserves tasks, offsets, presentation, PDF and original Markdown');

    const manual = '# Intro\n\n## Subtitle\n\nTogether.\n\n---\n\n## Checklist\n\n' + checklist + '\n\n---\n\n## End\n\nFinal page.';
    await input(manual);
    await until("document.querySelector('.slide-thumb:first-child h2')?.textContent === 'Subtitle' && document.querySelectorAll('.slide-thumb li').length === 40");
    assert.ok(await visiblePages() > 3);
    assert.equal(await js("document.querySelector('.slide-thumb:first-child h1').textContent"), 'Intro');
    assert.equal(await js("document.querySelector('.slide-thumb:last-child h2').textContent"), 'End');
    assert.equal(await js("document.querySelectorAll('.slide-thumb:first-child li, .slide-thumb:last-child li, .slide-issue-icon').length"), 0);
    assert.equal(await js(source + '.value'), manual);
    const longList = Array.from({ length: 45 }, (_, n) => '1. Ordered item ' + (n + 1)).join('\n');
    await input('## Numbers\n\n' + longList);
    await until("document.querySelectorAll('.slide-thumb ol li').length === 45");
    const numbers = await js("Array.from(document.querySelectorAll('.slide-thumb ol')).flatMap(l => Array.from(l.children, (_,i)=>l.start + i))");
    assert.deepEqual(numbers, Array.from({ length: 45 }, (_, n) => n + 1));
    const prose = '中文连续段落中保留完整句子。'.repeat(180);
    await input('## Unbroken\n\n' + prose);
    await until("document.querySelector('.slide-thumb h2')?.textContent === 'Unbroken' && document.querySelectorAll('.slide-thumb p').length > 1");
    assert.equal(await js("Array.from(document.querySelectorAll('.slide-thumb p'),p=>p.textContent).join('')"), prose);
    assert.equal(await js("document.querySelectorAll('.slide-issue-icon').length"), 0);
    console.log('PASS Manual boundaries take priority, long sections continue, ordered lists and Chinese paragraphs remain intact');

    const outline = '# Opening\n\nIntro\n\n## Center\n\nFirst\n\nSecond\n\n## Closing\n\nEnd.';
    await input(outline);
    await pageCount(3);
    await thumb(2);
    await select('layout', 'columns');
    await preview('[data-layout=columns]');
    assert.equal(await visiblePages(), 3);
    await select('layout', 'auto');
    await preview('[data-layout=body]');
    assert.equal(await js(source + '.value'), outline);
    await ctrl('Enter');
    await pageCount(4);
    await active(3);
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.slide-thumb :is(h1,h2)'), el=>el.textContent)"),
      ['Opening', 'Center', 'New slide', 'Closing']);
    await js(`${source}.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
    await pageCount(3);
    assert.equal(await js(source + '.value'), outline);
    const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    const reference = '# Intro\n\n![Label][pin]\n\n## Next\n\nStill here\n\n[pin]: ';
    await input(reference + gif);
    await until("document.querySelector('.slide-thumb:first-child img')?.naturalWidth === 1");
    await input(reference + 'missing.png');
    await until("!!document.querySelector('.slide-thumb:first-child .slide-issue-icon')");
    await input(reference + gif);
    await until("document.querySelector('.slide-thumb:first-child img')?.naturalWidth === 1");
    assert.equal(await js("document.querySelectorAll('.slide-issue-icon').length"), 0);
    console.log('PASS Layout and insertion stay local, cross-page image references follow edits');

    // A long code fence cannot be divided without altering its contents.
    await input('# One\n\n---\n\n## Oversize\n\n```text\n' + 'Very long content\n'.repeat(40) + '```');
    await pageCount(2);
    await until("document.querySelector('.slide-issue')?.textContent.includes('exceeds')");
    await action('pdf');
    await until("Array.from(document.querySelectorAll('.toast')).some(t => t.textContent.includes('Slide 2'))");
    assert.equal(await js('decks.exports'), 2);
    await input('# Fit to page\n\n' + '- Another item\n'.repeat(10));
    await pageCount(1);
    await until("document.querySelector('.slide-preview h1')?.textContent === 'Fit to page'");
    const fitted = await js("parseFloat(document.querySelector('.slide-preview .slide-content').style.fontSize)");
    assert.ok(fitted >= 22 && fitted < 32, 'Font size adapts within the readable range');
    assert.equal(await js("document.querySelectorAll('.slide-issue').length"), 0);
    await input('# Broken\n\n```mermaid\nnot a real diagram\n```');
    await until("document.querySelector('.slide-issue')?.textContent.includes('Mermaid')");
    await input('# Missing\n\n![Missing](missing.png)');
    await until("document.querySelector('.slide-issue')?.textContent.includes('unavailable')");
    await input('# Remote\n\n![Remote](https://example.invalid/private.png)');
    await until("document.querySelector('.slide-issue')?.textContent.includes('online')");
    await input('# New\n\nText\n---\n## Second\n\n<script>alert(1)</script>\n\nDone.');
    await pageCount(2);
    await until("!document.querySelector('.slide-issue-icon')");
    await action('pdf');
    await until('decks.exports === 3');
    const latest = await js('decks.pdf.html');
    assert.match(latest, /Second/);
    assert.doesNotMatch(latest, /<script|alert\(1\)|private\.png/);
    assert.equal(fs.readFileSync(file, 'utf8'), saved);
    console.log('PASS Overflow and failed media are reported, exports recover and never change the saved source');

    await mode('split');
    await until("!!document.querySelector('.panes.split textarea')");
    const fits = await js(`(() => {
      const bar = document.querySelector('.topbar');
      const modes = bar.querySelector('.mode-pill').getBoundingClientRect();
      const actions = bar.querySelector('.topbar-right-actions').getBoundingClientRect();
      const rightLimit = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight);
      return modes.right <= actions.left + 1 && actions.right <= rightLimit + 1;
    })()`);
    assert.equal(fits, true, 'Modes and Save must fit outside native titlebar controls at minimum width');
  } finally {
    win.destroy();
  }
};
