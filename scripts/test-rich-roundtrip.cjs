const assert = require('node:assert/strict');

module.exports = async function testRichRoundtrip(evalJS, sleep) {
  const source = [
    '# Original title',
    '',
    'Read this[^note] and *the next section*.',
    '',
    '[^note]: Footnote text',
    '',
    '    Second paragraph.',
    '',
    String.raw`Inline \(a+b\) and $x_1$. Literal \*draft\*.`,
    '',
    '$$',
    String.raw`\begin{aligned}`,
    String.raw`x &= 1 \\ `.trimEnd(),
    '',
    '',
    'y &= 2',
    String.raw`\end{aligned}`,
    '$$',
    '',
    'Before ![icon](icon.png) after.',
    '',
    String.raw`![photo \[1\]](photo.png "Title")`,
    '',
    '[Read][guide], [guide][] and [guide].',
    '',
    '![Reference picture][graphic]',
    '',
    '[guide]: ./guide.md "Reading list"',
    '[graphic]: <images/figure 1.png>',
    '    "Figure 1"',
    '[unused]: ./appendix.md',
    '',
    '```ts title="test.ts" {1,3}',
    'const count = 2;',
    '```',
    '',
    '~~~~ markdown title="`example`"',
    '```',
    '~~~~',
    '',
    '<!-- editorial note -->',
    '',
    'Press <kbd>Ctrl</kbd>.',
    '',
    '输入 `printf("a  b")` 与 &lt;kbd&gt;Ctrl&lt;/kbd&gt;',
    '',
    '`a   b` `  ` `a ` and ` b`, &#60;section&#x3E; &amp; &amp;lt;',
    '',
    '` a `   `` b   c ``  and  `` `literal` `` with `a\tb`.',
    '',
    '`  `',
    '',
    '- `  `',
    '',
    '> ```rb',
    '> ```',
    '',
    '```js',
    '```',
    '',
    '```sh',
    '',
    '```',
    '',
    '~~~python',
    '  ',
    '~~~',
    '',
    'Copy &copy; &amp;&amp; &#32;&nbsp; and *A &amp; B*. &#10; &Tab;',
    '',
    '> [!NOTE]',
    '> First line',
    '',
    '4) [x] Numbered and done',
    '5) Ordinary numbered item',
    '6) [ ] Numbered and pending',
    '',
    '- Plain bullet',
    '- [x] Done',
    '- [ ] Pending',
    '',
    '<div class="sample">Example</div>',
    '',
  ].join('\n');

  const waitFor = async (expression) => {
    for (let i = 0; i < 60; i++) {
      if (await evalJS(expression)) return;
      await sleep(50);
    }
    assert.fail('Editor did not reach expected state: ' + expression);
  };

  await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }))`);
  await evalJS(`document.querySelector('[data-view-mode="split"]').click()`);
  await waitFor(`Boolean(document.querySelector('.editor-textarea'))`);
  await evalJS(`(() => {
    const el = document.querySelector('.editor-textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(source)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await evalJS(`document.querySelector('[data-view-mode="edit"]').click()`);
  await evalJS(`document.querySelector('[data-editor-mode="wysiwyg"]')?.click()`);
  await waitFor(`document.querySelector('.rich-editor-prosemirror h1')?.textContent === 'Original title'`);
  assert.equal(await evalJS(`document.querySelector('.rich-editor-prosemirror img').parentElement.textContent`), 'Before  after.');
  assert.equal(await evalJS(`[...document.querySelectorAll('.rich-editor-prosemirror p')].find(p => p.textContent.includes('printf')).textContent`),
    '输入 printf("a  b") 与 <kbd>Ctrl</kbd>');
  assert.equal(await evalJS(`(() => {
    const image = document.querySelector('.rich-editor-prosemirror img[alt="Reference picture"]');
    return image.getAttribute('data-orig-src') || image.getAttribute('src');
  })()`), 'images/figure%201.png');
  assert.deepEqual(await evalJS(`Array.from(document.querySelectorAll('.rich-editor-prosemirror li input'), input => input.checked)`), [true, false, true, false]);
  await evalJS(`(() => {
    const heading = document.querySelector('.rich-editor-prosemirror h1');
    heading.textContent = 'Edited title';
    heading.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await evalJS(`document.querySelector('[data-editor-mode="source"]').click()`);
  await waitFor(`Boolean(document.querySelector('.editor-textarea'))`);
  const headingEdit = source.replace('# Original title', '# Edited title');
  assert.equal(await evalJS(`document.querySelector('.editor-textarea').value`), headingEdit);

  await evalJS(`document.querySelector('[data-editor-mode="wysiwyg"]').click()`);
  await waitFor(`Boolean(document.querySelector('.rich-editor-prosemirror [data-markdown-source="block"]'))`);
  await evalJS(`(() => {
    const math = [...document.querySelectorAll('.rich-editor-prosemirror pre')].find(el => el.textContent.startsWith('$$'));
    math.textContent = math.textContent.replace('y &= 2', 'y &= 3');
    math.dispatchEvent(new Event('input', { bubbles: true }));
    const code = document.querySelector('.rich-editor-prosemirror code.language-ts');
    code.textContent = code.textContent.replace('count = 2', 'count = 3');
    code.dispatchEvent(new Event('input', { bubbles: true }));
    const inline = [...document.querySelectorAll('.rich-editor-prosemirror p code')].find(el => el.textContent.includes('printf'));
    inline.textContent = 'printf("a   b")';
    inline.dispatchEvent(new Event('input', { bubbles: true }));
    const padded = [...document.querySelectorAll('.rich-editor-prosemirror p code')].find(el => el.textContent === 'b   c');
    padded.textContent = 'b\`\`  c';
    padded.dispatchEvent(new Event('input', { bubbles: true }));
    const entity = document.querySelector('.rich-editor-prosemirror [data-markdown-entity="&copy;"]');
    entity.textContent = '(c)';
    entity.dispatchEvent(new Event('input', { bubbles: true }));
    const empty = document.querySelector('.rich-editor-prosemirror code.language-js');
    empty.textContent = 'const s = "A  B";';
    empty.dispatchEvent(new Event('input', { bubbles: true }));
    const link = document.querySelector('.rich-editor-prosemirror a[href="./guide.md"]');
    link.textContent = 'Open';
    link.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await evalJS(`(() => {
    const checks = document.querySelectorAll('.rich-editor-prosemirror li input');
    checks[0].click();
    checks[3].click();
  })()`);
  await evalJS(`document.querySelector('[data-editor-mode="source"]').click()`);
  await waitFor(`Boolean(document.querySelector('.editor-textarea'))`);
  const finalSource = headingEdit
    .replace('y &= 2', 'y &= 3')
    .replace('count = 2', 'count = 3')
    .replace('printf("a  b")', 'printf("a   b")')
    .replace('`` b   c ``', '``` b``  c ```')
    .replace('Copy &copy;', 'Copy (c)')
    .replace('```js\n```', '```js\nconst s = "A  B";\n```')
    .replace('[Read][guide]', '[Open][guide]')
    .replace('4) [x] Numbered and done', '4) [ ] Numbered and done')
    .replace('- [ ] Pending', '- [x] Pending');
  assert.equal(await evalJS(`document.querySelector('.editor-textarea').value`), finalSource);
  console.log('PASS Visual editing preserves code whitespace, empty fences, entities, references, footnotes, formulas, escapes, HTML and images');

  await testDelayedImageInsertion(evalJS, waitFor);
};

async function testDelayedImageInsertion(evalJS, waitFor) {
  await evalJS(`(() => {
    const api = window.folioAPI;
    const { readFile, statPath, saveImageAsset, pickImageDialog } = api;
    const files = ['ImageOwner', 'OtherDocument'].map(name => ({
      ok: true, filePath: 'C:/drafts/' + name + '.md', dir: 'C:/drafts',
      name: name + '.md', content: name + '\\n', encoding: 'utf-8'
    }));
    api.statPath = async p => files.some(f => f.filePath === p) ? { ok: true, isFile: true } : statPath(p);
    api.readFile = async p => files.find(f => f.filePath === p) || readFile(p);
    api.pickImageDialog = async () => ['C:/photo [1].png'];
    api.saveImageAsset = payload => new Promise(resolve => {
      window.finishImage = () => {
        delete window.finishImage;
        const relativePath = './assets/ImageOwner/photo [1].png';
        resolve({ ok: true, relativePath, absolutePath: 'C:/drafts/' + relativePath,
          fileName: 'photo [1].png', alt: 'photo [1]' });
        return payload.documentPath;
      };
    });
    window.restoreImageApi = () => {
      Object.assign(api, { readFile, statPath, saveImageAsset, pickImageDialog });
      delete window.restoreImageApi;
    };
  })()`);

  const activate = async (name, source = false) => {
    await evalJS(`window.__E2E__.openPathCb('C:/drafts/${name}.md')`);
    await waitFor(source
      ? `document.querySelector('.editor-textarea')?.value.includes('${name}')`
      : `document.querySelector('.rich-editor-prosemirror')?.textContent.includes('${name}')`);
  };
  try {
    await evalJS(`document.querySelector('[data-editor-mode="wysiwyg"]').click()`);
    await activate('OtherDocument');
    for (const action of ['paste', 'drop', 'pick', 'source']) {
      const source = action === 'source';
      if (source) await evalJS(`document.querySelector('[data-editor-mode="source"]').click()`);
      await activate('ImageOwner', source);
      await evalJS(`(() => {
        const editor = document.querySelector('.rich-editor-prosemirror, .editor-textarea');
        editor.focus();
        const dt = new DataTransfer();
        dt.items.add(new File(['png'], 'photo [1].png', { type: 'image/png' }));
        if ('${action}' === 'pick') {
          document.querySelector('[data-action="insert-image"]').click();
        } else if ('${action}' === 'drop') {
          const box = editor.getBoundingClientRect();
          editor.dispatchEvent(new DragEvent('drop', {
            dataTransfer: dt, bubbles: true, cancelable: true, clientX: box.left + 8, clientY: box.top + 8,
          }));
        } else {
          editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        }
      })()`);
      await waitFor('typeof window.finishImage === "function"');
      await activate('OtherDocument', source);
      assert.equal(await evalJS('window.finishImage()'), 'C:/drafts/ImageOwner.md');
      await waitFor(`document.querySelector('.doc-tab[title="C:/drafts/ImageOwner.md"] .dirty-dot') !== null`);
      assert.equal(await evalJS(`Boolean(document.querySelector('.doc-tab.active .dirty-dot, .rich-editor-prosemirror img'))`), false);
      await activate('ImageOwner', source);
      if (source) {
        assert.ok((await evalJS(`document.querySelector('.editor-textarea').value`))
          .includes('![photo \\[1\\]](<./assets/ImageOwner/photo [1].png>)'));
        await evalJS(`document.querySelector('[data-view-mode="split"]').click()`);
        await waitFor(`Boolean(document.querySelector('.preview-pane img[alt="photo [1]"]'))`);
      } else {
        await waitFor(`Boolean(document.querySelector('.rich-editor-prosemirror img[alt="photo [1]"]'))`);
        await evalJS(`document.querySelector('.rich-editor-prosemirror').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', ${process.platform === 'darwin' ? 'metaKey' : 'ctrlKey'}: true, bubbles: true, cancelable: true }))`);
        await waitFor(`!document.querySelector('.rich-editor-prosemirror img, .doc-tab.active .dirty-dot')`);
      }
    }
    console.log('PASS Delayed paste, drop and picker insertions stay with the original tab and preserve undo');
  } finally {
    await evalJS('window.restoreImageApi()');
  }
}
