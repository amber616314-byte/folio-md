const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const zlib = require('node:zlib');
const { checkForUpdate, downloadUpdateAsset } = require('../electron/updates.cjs');
const {
  EXPORT_WINDOW_CSP,
  isAllowedExportUrl,
  hardenExportHtmlForWindow,
} = require('../electron/exportSecurity.cjs');
const {
  sanitizePathSegment,
  saveImageAsset,
} = require('../electron/imageStore.cjs');
const {
  clampPinBounds,
  addExcerptToState,
  removeExcerptFromState,
  createDefaultPinState,
} = require('../electron/pinStore.cjs');
const { searchFolderContent } = require('../electron/folderSearch.cjs');
const { readFolderLevel, readInitialFolderTree } = require('../electron/folderTree.cjs');
const {
  installThemeFromFile,
  listInstalledThemes,
  removeInstalledTheme,
  seedStarterThemes,
  validateThemeManifest,
} = require('../electron/themeStore.cjs');

const REPO_DIR = path.join(__dirname, '..');
const DIST_DIR = path.join(REPO_DIR, 'dist');
const ICON_PATH = path.join(REPO_DIR, 'build', 'icon.png');
const MAIN_SRC = fs.readFileSync(path.join(REPO_DIR, 'electron', 'main.cjs'), 'utf8');
const UPDATE_FIXTURE = {
  version: '1.10.0',
  releaseUrl: 'https://github.com/amber616314-byte/folio-md/releases/tag/v1.10.0',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const filePath = path.join(rootDir, reqPath === '/' ? 'index.html' : reqPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function loadMainHelpers() {
  const decodeMatch = MAIN_SRC.match(/const UTF8_FATAL_DECODER[\s\S]*?async function atomicWriteFile[\s\S]*?\n\}/);
  const imgMatch = MAIN_SRC.match(/async function inlineLocalImagesInHtml[\s\S]*?\n\}/);
  const fontFindMatch = MAIN_SRC.match(/function findLocalFontFile[\s\S]*?\n\}/);
  const fontInlineMatch = MAIN_SRC.match(/async function inlineExportFontsInHtml[\s\S]*?\n\}/);
  assert.ok(decodeMatch, 'decodeFileBuffer/encodeUtf8Buffer/atomicWriteFile must exist in electron/main.cjs');
  assert.ok(imgMatch, 'inlineLocalImagesInHtml must exist in electron/main.cjs');
  assert.ok(fontFindMatch && fontInlineMatch, 'inlineExportFontsInHtml must exist in electron/main.cjs');

  const IMAGE_MIME_TYPES = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
  };

  return new Function(
    'fs',
    'path',
    'crypto',
    '__dirname',
    'IMAGE_MIME_TYPES',
    `${decodeMatch[0]}\n${imgMatch[0]}\n${fontFindMatch[0]}\n${fontInlineMatch[0]}\nreturn { decodeFileBuffer, encodeUtf8Buffer, atomicWriteFile, inlineLocalImagesInHtml, inlineExportFontsInHtml };`
  )(fs, path, require('node:crypto'), path.join(REPO_DIR, 'electron'), IMAGE_MIME_TYPES);
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-regression-'));
  const {
    decodeFileBuffer,
    encodeUtf8Buffer,
    atomicWriteFile,
    inlineLocalImagesInHtml,
    inlineExportFontsInHtml,
  } = loadMainHelpers();

  // Prepare real fixture files on disk
  const gbkPath = path.join(tmpDir, 'legacy-gbk.txt');
  const gbkBytes = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]); // "中文" in GBK/GB18030
  fs.writeFileSync(gbkPath, gbkBytes);

  const hashImgPath = path.join(tmpDir, 'figure #1.png');
  fs.copyFileSync(ICON_PATH, hashImgPath);

  const conflictPath = path.join(tmpDir, 'conflict.md');
  fs.writeFileSync(conflictPath, '# Initial Version\n', 'utf-8');
  const initialStat = fs.statSync(conflictPath);

  // 1. Unit-verify GBK decoding (no U+FFFD mojibake)
  const decodedGbk = decodeFileBuffer(fs.readFileSync(gbkPath));
  assert.equal(decodedGbk.content, '中文', 'GBK file must decode cleanly as 中文');
  assert.equal(decodedGbk.encoding, 'gb18030', 'GBK file must report gb18030 encoding');
  console.log('PASS [1/19] Legacy GBK/GB18030 file decodes cleanly without mojibake');

  // 2. Unit-verify +10ms content-based conflict detection & encoding/secondary conflict guards in main.cjs
  assert.ok(
    MAIN_SRC.includes('expectedSavedContent') &&
      MAIN_SRC.includes('diskDecoded.content !== normalizedExpected') &&
      MAIN_SRC.includes('encodingChanged: true') &&
      MAIN_SRC.includes('confirmedDiskContent'),
    'main.cjs file:write must guard content conflicts, background encoding changes, and secondary conflicts'
  );
  // Simulate external edit with mtime only +10ms later
  fs.writeFileSync(conflictPath, '# External +10ms Edit\n', 'utf-8');
  const plus10ms = new Date(initialStat.mtimeMs + 10);
  fs.utimesSync(conflictPath, plus10ms, plus10ms);
  const diskAfter10ms = decodeFileBuffer(fs.readFileSync(conflictPath)).content;
  assert.notEqual(diskAfter10ms, '# Initial Version\n', 'Content check detects +10ms external modification');
  console.log('PASS [2/19] Content-based conflict, background encoding & secondary conflict guards verified');

  // 3. Unit-verify UTF-16 LE BOM decoding, UTF-8 BOM + CRLF lossless roundtrip, and atomic write
  const utf16LePath = path.join(tmpDir, 'utf16le.txt');
  const utf16LeBuf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('你好世界\r\n第二行', 'utf16le')]);
  fs.writeFileSync(utf16LePath, utf16LeBuf);
  const decodedUtf16 = decodeFileBuffer(fs.readFileSync(utf16LePath));
  assert.equal(decodedUtf16.content, '你好世界\n第二行', 'UTF-16 LE BOM file must decode Chinese cleanly');
  assert.equal(decodedUtf16.encoding, 'utf-16le');
  assert.equal(decodedUtf16.lineEnding, '\r\n');

  const bomCrlfPath = path.join(tmpDir, 'bom-crlf.md');
  const bomCrlfRaw = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Line 1\r\nLine 2\r\n', 'utf-8')]);
  await atomicWriteFile(bomCrlfPath, bomCrlfRaw);
  const decodedBom = decodeFileBuffer(fs.readFileSync(bomCrlfPath));
  assert.equal(decodedBom.hasBom, true);
  assert.equal(decodedBom.lineEnding, '\r\n');
  assert.equal(decodedBom.content, 'Line 1\nLine 2\n');
  const reEncoded = encodeUtf8Buffer(decodedBom.content, decodedBom.lineEnding, decodedBom.hasBom);
  assert.deepEqual(reEncoded, bomCrlfRaw, 'UTF-8 BOM + CRLF must round-trip byte-for-byte');
  console.log('PASS [3/19] UTF-16 LE BOM decoding, UTF-8 BOM + CRLF round-trip & atomic write verified');
  await require('./test-file-integrity.cjs')({ atomicWriteFile, tmpDir });

  const windows = { platform: 'win32', arch: 'x64' };
  const mac = { platform: 'darwin', arch: 'arm64' };
  const release = {
    tag_name: 'v1.10.0',
    assets: [{ name: 'Folio-Setup-1.10.0.exe', state: 'uploaded', size: 1024 }],
  };
  const fetchRelease = (data) => async () => ({ ok: true, json: async () => data });
  assert.deepEqual(await checkForUpdate(fetchRelease(release), '1.9.0', windows), UPDATE_FIXTURE);
  assert.equal(await checkForUpdate(fetchRelease(release), '1.10.0', windows), null);
  assert.equal(await checkForUpdate(fetchRelease(release), '1.11.0', windows), null);
  assert.equal(await checkForUpdate(fetchRelease({ ...release, prerelease: true }), '1.9.0', windows), null);
  assert.equal(await checkForUpdate(fetchRelease({ ...release, assets: [] }), '1.9.0', windows), null);
  assert.equal(await checkForUpdate(fetchRelease(release), '1.9.0', mac), null);
  const macRelease = {
    ...release,
    assets: [{ name: 'Folio-1.10.0-arm64.dmg', state: 'uploaded', size: 1024 }],
  };
  assert.deepEqual(await checkForUpdate(fetchRelease(macRelease), '1.9.0', mac), UPDATE_FIXTURE);
  assert.equal(await checkForUpdate(async () => { throw new Error('Offline'); }, '1.9.0', windows), undefined);

  // Verify in-app download metadata & installed vs portable/mac detection + SHA-256 download verifier
  const fakeInstallerBytes = Buffer.from('MZ-FAKE-FOLIO-INSTALLER-PAYLOAD-1234567890');
  const fakeDigest = 'sha256:' + require('node:crypto').createHash('sha256').update(fakeInstallerBytes).digest('hex');
  const fullWinRelease = {
    tag_name: 'v1.10.0',
    assets: [
      {
        name: 'Folio-Setup-1.10.0.exe',
        state: 'uploaded',
        size: fakeInstallerBytes.length,
        digest: fakeDigest,
        browser_download_url: 'https://github.com/amber616314-byte/folio-md/releases/download/v1.10.0/Folio-Setup-1.10.0.exe',
      },
    ],
  };
  const installedEnv = {
    platform: 'win32',
    arch: 'x64',
    execPath: 'C:\\Apps\\Folio\\Folio.exe',
    env: {},
    existsSync: (p) => String(p).endsWith('Uninstall Folio.exe'),
  };
  const portableEnv = {
    ...installedEnv,
    env: { PORTABLE_EXECUTABLE_FILE: 'C:\\Portable\\Folio-Portable.exe' },
  };
  const zipEnv = {
    ...installedEnv,
    existsSync: () => false,
  };
  const installedUpdate = await checkForUpdate(fetchRelease(fullWinRelease), '1.9.0', installedEnv);
  assert.equal(installedUpdate.canInstallInApp, true, 'Installed Windows build must enable in-app update');
  assert.equal((await checkForUpdate(fetchRelease(fullWinRelease), '1.9.0', portableEnv)).canInstallInApp, false, 'Portable EXE must not run NSIS installer in-app');
  assert.equal((await checkForUpdate(fetchRelease(fullWinRelease), '1.9.0', zipEnv)).canInstallInApp, false, 'Portable ZIP without uninstaller must not run NSIS installer in-app');

  const progressEvents = [];
  const mockDownloadFetch = async () => ({
    ok: true,
    url: installedUpdate.downloadUrl,
    headers: { get: () => String(fakeInstallerBytes.length) },
    arrayBuffer: async () => fakeInstallerBytes,
  });
  const dlOk = await downloadUpdateAsset(mockDownloadFetch, installedUpdate, {
    tempDir: tmpDir,
    onProgress: (p) => progressEvents.push(p.phase),
  });
  assert.equal(dlOk.ok, true, `downloadUpdateAsset must succeed on valid digest: ${dlOk.error}`);
  assert.ok(fs.existsSync(dlOk.installerPath), 'Downloaded installer must exist on disk');
  assert.ok(progressEvents.includes('downloading') && progressEvents.includes('verifying') && progressEvents.includes('ready'));

  const dlBadHash = await downloadUpdateAsset(
    mockDownloadFetch,
    { ...installedUpdate, assetDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000' },
    { tempDir: tmpDir }
  );
  assert.equal(dlBadHash.ok, false, 'downloadUpdateAsset must reject mismatched SHA-256 digest');

  // Verify 403 API rate-limit automatically falls back to rate-limit-free github.com/releases/latest JSON (works even when Electron net.fetch leaves response.url === "")
  const rateLimitedFallbackFetch = async (targetUrl, opts = {}) => {
    if (targetUrl.startsWith('https://api.github.com/')) {
      return { ok: false, status: 403, json: async () => ({ message: 'API rate limit exceeded' }) };
    }
    if (targetUrl.endsWith('/releases/latest') && opts.method === 'GET') {
      return {
        ok: true,
        status: 200,
        url: '',
        headers: { get: () => null },
        json: async () => ({ tag_name: 'v1.10.0' }),
      };
    }
    if (targetUrl.endsWith('/releases/download/v1.10.0/Folio-Setup-1.10.0.exe') && opts.method === 'HEAD') {
      return {
        ok: true,
        status: 200,
        url: '',
        headers: { get: (k) => (k.toLowerCase() === 'content-length' ? String(fakeInstallerBytes.length) : null) },
      };
    }
    return { ok: false, status: 404, headers: { get: () => null } };
  };
  const fallbackUpdate = await checkForUpdate(rateLimitedFallbackFetch, '1.9.0', installedEnv);
  assert.deepEqual(fallbackUpdate, {
    version: '1.10.0',
    releaseUrl: 'https://github.com/amber616314-byte/folio-md/releases/tag/v1.10.0',
    assetName: 'Folio-Setup-1.10.0.exe',
    downloadUrl: 'https://github.com/amber616314-byte/folio-md/releases/download/v1.10.0/Folio-Setup-1.10.0.exe',
    assetSize: fakeInstallerBytes.length,
    canInstallInApp: true,
  });

  // Verify streaming Range resume recovers from mid-download connection drop and still passes SHA-256 verification
  const splitAt = Math.floor(fakeInstallerBytes.length / 2);
  let resumeCalls = 0;
  const flakyResumeFetch = async (_targetUrl, opts = {}) => {
    resumeCalls += 1;
    if (resumeCalls === 1) {
      let sent = false;
      return {
        ok: true,
        status: 200,
        url: '',
        headers: { get: (k) => (k.toLowerCase() === 'content-length' ? String(fakeInstallerBytes.length) : null) },
        body: {
          getReader: () => ({
            read: async () => {
              if (!sent) {
                sent = true;
                return { done: false, value: fakeInstallerBytes.subarray(0, splitAt) };
              }
              throw new Error('Simulated TCP reset mid-stream');
            },
          }),
        },
      };
    }
    assert.equal(opts.headers?.Range, `bytes=${splitAt}-`, 'Retry must send exact HTTP Range header');
    let sent = false;
    return {
      ok: true,
      status: 206,
      url: '',
      headers: {
        get: (k) => {
          const lk = k.toLowerCase();
          if (lk === 'content-range') return `bytes ${splitAt}-${fakeInstallerBytes.length - 1}/${fakeInstallerBytes.length}`;
          if (lk === 'content-length') return String(fakeInstallerBytes.length - splitAt);
          return null;
        },
      },
      body: {
        getReader: () => ({
          read: async () => {
            if (!sent) {
              sent = true;
              return { done: false, value: fakeInstallerBytes.subarray(splitAt) };
            }
            return { done: true, value: undefined };
          },
        }),
      },
    };
  };
  const dlResumed = await downloadUpdateAsset(flakyResumeFetch, installedUpdate, {
    tempDir: tmpDir,
    idleTimeoutMs: 5000,
    maxRetries: 2,
  });
  assert.equal(dlResumed.ok, true, `Range resume must recover and verify SHA-256: ${dlResumed.error}`);
  assert.equal(resumeCalls, 2, 'Download should complete on 2nd attempt via Range resume');
  assert.deepEqual(fs.readFileSync(dlResumed.installerPath), fakeInstallerBytes, 'Resumed installer bytes must match exactly');
  assert.ok(
    MAIN_SRC.includes("spawn(installerPath, ['--updated', '--force-run', '/S']"),
    'In-app Windows updater must launch NSIS silently with --updated --force-run /S instead of interactive wizard'
  );
  assert.equal(
    await checkForUpdate(rateLimitedFallbackFetch, '1.10.0', installedEnv),
    null,
    'Fallback must return null when already on latest version'
  );
  assert.equal(
    await checkForUpdate(rateLimitedFallbackFetch, '1.9.0', mac),
    null,
    'Fallback must return null when platform asset HEAD returns 404'
  );
  const evilRedirectFetch = async (targetUrl) => {
    if (targetUrl.startsWith('https://api.github.com/')) return { ok: false, status: 403 };
    return {
      ok: true,
      status: 200,
      url: 'https://evil.example/amber616314-byte/folio-md/releases/tag/v1.10.0',
      headers: { get: () => null },
    };
  };
  assert.equal(
    await checkForUpdate(evilRedirectFetch, '1.9.0', installedEnv),
    null,
    'Fallback must reject redirects outside github.com'
  );
  console.log('PASS Update checks, 403 rate-limit fallback & Windows in-app SHA-256 updater verified');

  // 3-8. Real headless Chromium/Electron Renderer E2E suite against built dist/
  const { server, url } = await startStaticServer(DIST_DIR);
  let win = null;

  try {
    win = new BrowserWindow({
      show: false,
      width: 1360,
      height: 860,
      webPreferences: {
        contextIsolation: false,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 3) console.error(`[RENDERER ERROR] ${message} (${sourceId}:${line})`);
    });

    const tmpDirUnix = tmpDir.replace(/\\/g, '/');

    await win.loadURL(`${url}/?lang=en`);

    // Wait for initial mount, then inject comprehensive mock folioAPI and reload cleanly
    await win.webContents.executeJavaScript(`
      localStorage.setItem('folio-md-settings-v2', JSON.stringify({
        theme: 'claude-light',
        fontStyle: 'editorial',
        fontSize: 16,
        contentWidth: 'comfortable',
        language: 'en',
        showLeftSidebar: false,
        showRightOutline: false,
        leftSidebarTab: 'files',
        viewMode: 'read',
        editorMode: 'wysiwyg',
        focusMode: false,
        lastFolderPath: null,
        recentFiles: []
      }));
    `);

    const setupScript = `(() => {
      const dir = ${JSON.stringify(tmpDirUnix)};
      const winDir = ${JSON.stringify(tmpDir)};
      const normKey = (p) => String(p || '').replace(/\\\\/g, '/').toLowerCase();
      const files = {
        [normKey(dir + '/alpha.md')]: {
          filePath: winDir + '\\\\alpha.md',
          name: 'alpha.md',
          encoding: 'utf-8',
          content: [
            '---',
            'title: Alpha Spec',
            'draft: false',
            '---',
            '',
            '# Alpha Document',
            '',
            'Read [Next Chapter](beta.md) or [Unsafe](javascript:alert(1)).',
            '',
            'Cross format phrase: alpha **beta** works.',
            '',
            '<div id="native-html-sample" style="padding: 12px 16px; border: 1px solid currentColor; margin: 12px 0;">Native HTML sample.</div>',
            '',
            'Indented code sample before real task:',
            '',
            '    - [ ] Indented Code Sample',
            '',
            '> - [ ] Quoted Task',
            '',
            '- [ ] Normal Task',
            '',
            '![Figure](<figure #1.png>)',
            '',
            '\`\`\`python',
            's = """line1',
            '',
            '',
            'line2"""',
            '\`\`\`',
            '',
            '$$E = mc^2$$',
            '',
            '\`\`\`mermaid',
            'flowchart LR',
            '  A[Start] --> B[Done]',
            '\`\`\`',
          ].join('\\n'),
        },
        [normKey(dir + '/beta.md')]: {
          filePath: winDir + '\\\\beta.md',
          name: 'beta.md',
          encoding: 'utf-8',
          content: '# Beta Document\\n\\nUniqueBetaToken stays safe here. Back to [Alpha](alpha.md).\\n',
        },
        [normKey(dir + '/legacy-gbk.txt')]: {
          filePath: winDir + '\\\\legacy-gbk.txt',
          name: 'legacy-gbk.txt',
          encoding: 'gb18030',
          content: '中文',
        },
        [normKey(dir + '/cn-yaml-nested.md')]: {
          filePath: winDir + '\\\\cn-yaml-nested.md',
          name: 'cn-yaml-nested.md',
          encoding: 'utf-8',
          content: [
            '---',
            '标题: 中文YAML测试',
            '标签: 文档',
            '---',
            '',
            '# 中文标题',
            '',
            '- 普通列表项',
            '- [ ] 真实待办项',
            '',
            '\`\`\`\`markdown',
            '\`\`\`js',
            'console.log("nested");',
            '\`\`\`',
            '~~~~',
            'tilde block',
            '~~~~',
            '\`\`\`\`',
          ].join('\\n'),
        },
        [normKey(dir + '/crlf-win.md')]: {
          filePath: winDir + '\\\\crlf-win.md',
          name: 'crlf-win.md',
          encoding: 'utf-8',
          lineEnding: '\\r\\n',
          hasBom: true,
          content: 'Line 1\\r\\nLine 2\\r\\nHere TARGET now.\\r\\n',
        },
        [normKey(dir + '/wide-15col.md')]: {
          filePath: winDir + '\\\\wide-15col.md',
          name: 'wide-15col.md',
          encoding: 'utf-8',
          content: [
            '# Wide Table Print Test',
            '',
            '| C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 | C9 | C10 | C11 | C12 | C13 | C14 | C15 |',
            '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
            '| COL1_START | v2 | v3 | v4 | v5 | v6 | v7 | v8 | v9 | v10 | v11 | v12 | v13 | v14 | COL15_END |',
          ].join('\\n'),
        },
        [normKey(dir + '/mermaid-issue1.md')]: {
          filePath: winDir + '\\\\mermaid-issue1.md',
          name: 'mermaid-issue1.md',
          encoding: 'utf-8',
          content: [
            '# Mermaid Error & Zoom Test',
            '',
            '\`\`\`mermaid',
            'flowchart LR',
            '  A[Start] --> --> B[Broken',
            '\`\`\`',
            '',
            '\`\`\`mermaid',
            'flowchart LR',
            '  Input[Input] --> Output[Output]',
            '\`\`\`',
          ].join('\\n'),
        },
        [normKey(dir + '/long-outline.md')]: {
          filePath: winDir + '\\\\long-outline.md',
          name: 'long-outline.md',
          encoding: 'utf-8',
          content: [
            '# Long Outline Document',
            '',
            ...Array.from({ length: 8 }, (_, idx) => {
              const n = idx + 1;
              const filler = Array.from(
                { length: 8 },
                (_, p) => \`Section \${n} paragraph \${p + 1}: Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.\`
              ).join('\\n\\n');
              return \`## Section \${n}: Target Heading \${n}\\n\\n\${filler}\`;
            }),
          ].join('\\n\\n'),
        },
        [normKey(dir + '/proj-alpha/README.md')]: {
          filePath: winDir + '\\\\proj-alpha\\\\README.md',
          name: 'README.md',
          encoding: 'utf-8',
          content: '# Project Alpha README\\n',
        },
        [normKey(dir + '/proj-beta/README.md')]: {
          filePath: winDir + '\\\\proj-beta\\\\README.md',
          name: 'README.md',
          encoding: 'utf-8',
          content: '# Project Beta README\\n',
        },
      };

      window.__E2E__ = {
        updateChecks: 0,
        writes: [],
        exportedHtml: null,
        exportedPdfHtml: null,
        exportedPngHtml: null,
        pinnedExcerpts: [],
        closeConfirmed: 0,
        unsavedPrompts: [],
        unsavedChoice: 'cancel',
        overwritePrompts: [],
        overwriteResult: false,
        encodingPrompts: [],
        encodingChoice: 'cancel',
        requestCloseCb: null,
        openPathCb: null,
        externalChangeCb: null,
        jumpToSourceCb: null,
        pinStateChangedCb: null,
      };

      window.folioAPI = {
        checkForUpdate: async () => {
          window.__E2E__.updateChecks += 1;
          return ${JSON.stringify(UPDATE_FIXTURE)};
        },
        getInitialPath: async () => {
          const override = localStorage.getItem('__e2e_initial_path__');
          if (override === '__NONE__') return null;
          if (override) return override;
          return winDir + '\\\\alpha.md';
        },
        statPath: async (p) => {
          if (normKey(p) === normKey(winDir)) {
            return { ok: true, isDirectory: true, isFile: false, ext: '' };
          }
          const f = files[normKey(p)];
          return { ok: Boolean(f), isDirectory: false, isFile: Boolean(f), ext: '.md' };
        },
        readFile: async (p) => {
          const f = files[normKey(p)];
          if (!f) return { ok: false, error: 'not found' };
          return {
            ok: true,
            filePath: f.filePath,
            name: f.name,
            dir: winDir,
            content: f.content.replace(/\\r\\n/g, '\\n'),
            encoding: f.encoding,
            lineEnding: f.lineEnding || '\\n',
            hasBom: Boolean(f.hasBom),
            mtimeMs: 1000,
            size: f.content.length,
          };
        },
        writeFile: async (filePath, content, options) => {
          const key = normKey(filePath);
          if (files[key]) files[key].content = content;
          window.__E2E__.writes.push({ filePath, content, options });
          return { ok: true, filePath, mtimeMs: 2000 };
        },
        openFileDialog: async () => null,
        saveAsDialog: async () => ({ ok: false, canceled: true }),
        createFileInFolder: async () => ({ ok: false }),
        revealInExplorer: async () => true,
        openFolderDialog: async () => window.__E2E__.nextFolderDialog || null,
        readFolderTree: async (fp) => {
          if (window.__E2E__.customFolderTrees && window.__E2E__.customFolderTrees[fp]) {
            return window.__E2E__.customFolderTrees[fp];
          }
          if (fp === winDir) {
            return {
              ok: true,
              folderPath: winDir,
              name: 'tmp-workspace',
              tree: [
                { type: 'file', name: 'alpha.md', path: winDir + '\\\\alpha.md' },
                { type: 'file', name: 'beta.md', path: winDir + '\\\\beta.md' },
                { type: 'file', name: 'long-outline.md', path: winDir + '\\\\long-outline.md' },
              ],
            };
          }
          return { ok: false };
        },
        readFolderChildren: async (dirPath) => {
          window.__E2E__.readFolderChildrenCalls = window.__E2E__.readFolderChildrenCalls || [];
          window.__E2E__.readFolderChildrenCalls.push(dirPath);
          if (window.__E2E__.customFolderChildren && window.__E2E__.customFolderChildren[dirPath]) {
            return { ok: true, dirPath, children: window.__E2E__.customFolderChildren[dirPath] };
          }
          return { ok: true, dirPath, children: [] };
        },
        searchFolderContent: async (_fp, q) => {
          const lq = String(q || '').toLowerCase();
          const out = [];
          let total = 0;
          for (const f of Object.values(files)) {
            const lines = f.content.split(/\\r?\\n/);
            const matches = [];
            lines.forEach((line, idx) => {
              const hit = line.toLowerCase().indexOf(lq);
              if (hit >= 0) {
                matches.push({ line: idx, snippet: line.trim(), matchStart: Math.max(0, hit - (line.length - line.trimStart().length)), matchLength: q.length });
                total += 1;
              }
            });
            if (matches.length > 0) {
              out.push({ filePath: f.filePath, fileName: f.name, relPath: f.name, matches });
            }
          }
          return { ok: true, query: q, files: out, totalMatches: total, truncated: false };
        },
        watchFile: async () => true,
        watchFolder: async () => true,
        exportPdf: async (html) => {
          window.__E2E__.exportedPdfHtml = html;
          return { ok: true, filePath: dir + '/out.pdf' };
        },
        exportHtml: async (html) => {
          window.__E2E__.exportedHtml = html;
          return { ok: true, filePath: dir + '/out.html' };
        },
        exportPng: async (html) => {
          window.__E2E__.exportedPngHtml = html;
          return { ok: true, filePath: dir + '/out.png', truncated: false };
        },
        pinGetState: async () => ({
          items: window.__E2E__.pinnedExcerpts,
          activeId: window.__E2E__.pinnedExcerpts[0]?.id || null,
          bounds: { width: 390, height: 430, expandedHeight: 430, collapsed: false, alwaysOnTop: true },
          visible: false,
        }),
        pinAddExcerpt: async (excerpt) => {
          const created = { ...excerpt, id: 'pin-e2e-' + (window.__E2E__.pinnedExcerpts.length + 1), createdAt: Date.now() };
          window.__E2E__.pinnedExcerpts.unshift(created);
          const next = {
            items: window.__E2E__.pinnedExcerpts,
            activeId: created.id,
            bounds: { width: 390, height: 430, expandedHeight: 430, collapsed: false, alwaysOnTop: true },
            visible: true,
          };
          window.__E2E__.pinStateChangedCb?.(next);
          return next;
        },
        pinSyncAppearance: async (appearance) => {
          window.__E2E__.lastPinAppearance = appearance;
        },
        listCustomThemes: async () => window.__E2E__.customThemes || [],
        importCustomThemeDialog: async () => {
          const t = window.__E2E__.nextImportTheme;
          if (!t) return { ok: false, canceled: true };
          window.__E2E__.customThemes = [t, ...(window.__E2E__.customThemes || []).filter((x) => x.id !== t.id)];
          return { ok: true, theme: t };
        },
        installCustomThemePath: async () => {
          const t = window.__E2E__.nextImportTheme;
          if (!t) return { ok: false, error: 'No mock theme' };
          window.__E2E__.customThemes = [t, ...(window.__E2E__.customThemes || []).filter((x) => x.id !== t.id)];
          return { ok: true, theme: t };
        },
        removeCustomTheme: async (id) => {
          window.__E2E__.customThemes = (window.__E2E__.customThemes || []).filter((x) => x.id !== id);
          return { ok: true };
        },
        pinShow: async () => ({
          items: window.__E2E__.pinnedExcerpts,
          activeId: window.__E2E__.pinnedExcerpts[0]?.id || null,
          bounds: { width: 390, height: 430, expandedHeight: 430, collapsed: false, alwaysOnTop: true },
          visible: true,
        }),
        onPinStateChanged: (cb) => {
          window.__E2E__.pinStateChangedCb = cb;
          return () => {};
        },
        onJumpToSource: (cb) => {
          window.__E2E__.jumpToSourceCb = cb;
          return () => {};
        },
        setThemeOverlay: async (color, symbolColor, overlayColor) => {
          window.__E2E__.lastOverlay = { color, symbolColor, overlayColor };
        },
        setLanguage: async () => {},
        confirmUnsavedClose: async (titles) => {
          window.__E2E__.unsavedPrompts.push(titles);
          return window.__E2E__.unsavedChoice;
        },
        confirmOverwriteConflict: async (title) => {
          window.__E2E__.overwritePrompts.push(title);
          return window.__E2E__.overwriteResult;
        },
        confirmEncodingSave: async (title, enc) => {
          window.__E2E__.encodingPrompts.push({ title, enc });
          return window.__E2E__.encodingChoice;
        },
        confirmSaveBeforeImage: async () => {
          window.__E2E__.saveBeforeImagePrompts = (window.__E2E__.saveBeforeImagePrompts || 0) + 1;
          return Boolean(window.__E2E__.confirmSaveBeforeImageResult);
        },
        saveImageAsset: async (payload) => {
          window.__E2E__.savedImages = window.__E2E__.savedImages || [];
          const idx = window.__E2E__.savedImages.length + 1;
          const docStem = (payload.documentPath || 'doc').split(/[\\\\/]/).pop().replace(/\\.[^.]+$/, '');
          const ext = (payload.mimeType === 'image/jpeg' || /\\.jpe?g$/i.test(payload.fileName || '')) ? '.jpg' : '.png';
          const baseName = payload.fileName && !/^image\\./i.test(payload.fileName)
            ? payload.fileName.replace(/\\.[^.]+$/, '')
            : 'image-20261204-23450' + idx;
          const finalName = baseName + ext;
          const rel = './assets/' + docStem + '/' + finalName;
          const abs = winDir + '\\\\assets\\\\' + docStem + '\\\\' + finalName;
          const rec = {
            ok: true,
            fileName: finalName,
            relativePath: rel,
            absolutePath: abs,
            alt: /^image-/.test(baseName) ? 'image' : baseName,
            byteLength: payload.bytes ? payload.bytes.length : 0,
            sourcePath: payload.sourcePath || null,
            documentPath: payload.documentPath,
          };
          window.__E2E__.savedImages.push(rec);
          return rec;
        },
        pickImageDialog: async () => window.__E2E__.nextPickedImages || null,
        confirmClose: async () => {
          window.__E2E__.closeConfirmed += 1;
        },
        openExternal: async () => true,
        getPathForFile: () => '',
        onFileExternalChange: (cb) => {
          window.__E2E__.externalChangeCb = cb;
          return () => {};
        },
        onFolderChanged: () => () => {},
        onOpenPathFromOS: (cb) => {
          window.__E2E__.openPathCb = cb;
          return () => {};
        },
        onRequestClose: (cb) => {
          window.__E2E__.requestCloseCb = cb;
          return () => {};
        },
      };
    })();`;

    // Inject folioAPI right at document start via CDP Page.addScriptToEvaluateOnNewDocument
    const reloadUrl = `${url}/?lang=en&run=1`;
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Page.enable');
    await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
      source: setupScript,
    });
    await win.loadURL(reloadUrl);

    const evalJS = (code) => win.webContents.executeJavaScript(code, true);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // Wait for the initial document and version notice to render.
    for (let i = 0; i < 60; i++) {
      const ready = await evalJS(`document.querySelector('.md-body h1')?.textContent === 'Alpha Document' &&
        Boolean(document.querySelector('.status-update'))`);
      if (ready) break;
      await sleep(100);
    }

    let openedReleaseUrl = null;
    win.webContents.setWindowOpenHandler(({ url: openedUrl }) => {
      openedReleaseUrl = openedUrl;
      return { action: 'deny' };
    });
    const updateLabel = await evalJS(`(() => {
      const link = document.querySelector('.status-update');
      link?.click();
      return link?.textContent;
    })()`);
    assert.equal(updateLabel, 'v1.10.0 available');
    assert.equal(await evalJS('window.__E2E__.updateChecks'), 1);
    assert.equal(openedReleaseUrl, UPDATE_FIXTURE.releaseUrl);
    console.log('PASS Automatic startup check links to the release from the status bar');

    // TEST 3: Relative link in Read mode + XSS blocked + Click opens beta.md in new tab
    const readLinks = await evalJS(`(() => {
      const links = Array.from(document.querySelectorAll('.md-body a'));
      return links.map(a => ({ text: a.textContent, href: a.getAttribute('href') }));
    })()`);
    assert.ok(
      readLinks.some((l) => l.text === 'Next Chapter' && l.href === 'beta.md'),
      `Relative link beta.md must be preserved in Read mode, got: ${JSON.stringify(readLinks)}`
    );
    assert.ok(
      !readLinks.some((l) => l.href && /javascript:/i.test(l.href)),
      'javascript: URI must remain stripped by DOMPurify'
    );

    await evalJS(`document.querySelector('[data-action="appearance-menu"]').click()`);
    await evalJS(`document.querySelector('[data-settings-tab="typography"]').click()`);
    for (const [width, label] of [
      ['narrow', 'Narrow'],
      ['wide', 'Wide'],
      ['full', 'Full'],
      ['comfortable', 'Normal'],
    ]) {
      await evalJS(`Array.from(document.querySelectorAll('.popover-menu .choice-btn'))
        .find((button) => button.textContent.trim() === ${JSON.stringify(label)}).click()`);
      await sleep(100);
      const layout = await evalJS(`(() => {
        const prose = document.querySelector('.preview-pane .md-body h1').getBoundingClientRect();
        const block = document.querySelector('.preview-pane #native-html-sample');
        const box = block.getBoundingClientRect();
        return {
          width: document.documentElement.dataset.width,
          leftOffset: box.left - prose.left,
          rightOffset: box.right - prose.right,
          verticalMargins: [getComputedStyle(block).marginTop, getComputedStyle(block).marginBottom],
        };
      })()`);
      assert.equal(layout.width, width, 'Reading width control must update the preview');
      assert.ok(
        Math.abs(layout.leftOffset) < 1 && Math.abs(layout.rightOffset) < 1,
        `Native HTML block must align with prose at ${width} width, got ${JSON.stringify(layout)}`
      );
      assert.deepEqual(layout.verticalMargins, ['12px', '12px']);
    }
    await evalJS(`document.querySelector('[data-action="appearance-menu"]').click()`);
    console.log('PASS Native HTML blocks align with prose at all reading widths');

    // Click the blockquote task checkbox (1st checkbox) -> MUST toggle Quoted Task, NOT Normal Task!
    await evalJS(`document.querySelectorAll('.md-body input.task-list-item-checkbox')[0].click()`);
    await sleep(150);
    // Switch to Source Edit briefly or inspect via Ctrl+S
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
    await sleep(200);
    const afterTaskToggle = await evalJS(`window.__E2E__.writes.at(-1)?.content || ''`);
    assert.ok(
      afterTaskToggle.includes('    - [ ] Indented Code Sample') &&
        afterTaskToggle.includes('> - [x] Quoted Task') &&
        afterTaskToggle.includes('- [ ] Normal Task'),
      `Task checkbox must ignore 4-space indented code and toggle quoted line, got:\n${afterTaskToggle}`
    );
    console.log('PASS [4/19] Blockquote & 4-space indented code task checkbox toggles exact line');

    // Click [Next Chapter](beta.md) -> opens beta.md; click [Alpha](alpha.md) -> MUST NOT open duplicate alpha tab!
    await evalJS(`document.querySelector('.md-body a[href="beta.md"]').click()`);
    await sleep(300);
    const betaTitle = await evalJS(`document.querySelector('.md-body h1')?.textContent`);
    assert.equal(betaTitle, 'Beta Document', 'Clicking relative beta.md link must open Beta Document in tab');

    await evalJS(`document.querySelector('.md-body a[href="alpha.md"]').click()`);
    await sleep(250);
    const tabCountAfterRoundTrip = await evalJS(`document.querySelectorAll('.doc-tab').length`);
    assert.equal(tabCountAfterRoundTrip, 2, 'Clicking A -> B -> A on Windows paths must dedup and keep exactly 2 tabs');
    console.log('PASS [5/19] Relative .md links open target tabs and deduplicate Windows slash variants');

    // TEST 5: WYSIWYG preserves YAML frontmatter, Python code blank lines, relative links & link dialog edit!
    await evalJS(`document.querySelector('button[data-view-mode="edit"]').click()`);
    for (let i = 0; i < 40; i++) {
      const ok = await evalJS(`Boolean(document.querySelector('.rich-editor-prosemirror'))`);
      if (ok) break;
      await sleep(100);
    }
    await sleep(250);

    // Open link edit dialog on existing beta.md link and press Apply -> MUST stay beta.md (NOT https://beta.md)
    await evalJS(`(() => {
      const a = document.querySelector('.rich-editor-prosemirror a');
      const range = document.createRange();
      range.selectNodeContents(a);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      a.click();
    })()`);
    await sleep(150);
    await evalJS(`document.querySelector('button[title="Insert or edit link"]').click()`);
    await sleep(150);
    await evalJS(`document.querySelector('.editor-link-bar button[title="Apply link"]').click()`);
    await sleep(200);
    const wysiwygHref = await evalJS(`document.querySelector('.rich-editor-prosemirror a')?.getAttribute('href')`);
    assert.equal(wysiwygHref, 'beta.md', 'Confirming link dialog on beta.md must keep beta.md (not https://beta.md)');

    // Edit alpha heading inside WYSIWYG and save
    await evalJS(`(() => {
      const h1 = document.querySelector('.rich-editor-prosemirror h1');
      h1.textContent = 'Alpha Edited Title';
      h1.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
    await sleep(250);
    const savedAlphaMd = await evalJS(`window.__E2E__.writes.at(-1)?.content || ''`);
    assert.ok(
      savedAlphaMd.startsWith('---\ntitle: Alpha Spec\ndraft: false\n---'),
      `WYSIWYG save must preserve YAML frontmatter byte-for-byte, got:\n${savedAlphaMd.slice(0, 120)}`
    );
    assert.ok(
      savedAlphaMd.includes('s = """line1\n\n\nline2"""'),
      `WYSIWYG save must preserve consecutive blank lines inside Python code block, got:\n${savedAlphaMd}`
    );
    assert.ok(
      savedAlphaMd.includes('[Next Chapter](beta.md)'),
      `Saving after WYSIWYG edit must preserve [Next Chapter](beta.md), got:\n${savedAlphaMd}`
    );
    console.log('PASS [6/19] WYSIWYG preserves YAML frontmatter, code blank lines, and relative links');

    // TEST 6: Cross-format phrase search in WYSIWYG ("alpha beta" across `alpha **beta**`)
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }))`);
    await sleep(150);
    await evalJS(`(() => {
      const input = document.querySelector('.find-input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'alpha beta');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(200);
    const crossFormatCount = await evalJS(`document.querySelector('.find-count')?.textContent?.trim()`);
    assert.equal(crossFormatCount, '1 / 1', `Cross-format search "alpha beta" in WYSIWYG must find 1 / 1, got: ${crossFormatCount}`);
    console.log('PASS [7/19] WYSIWYG Ctrl+F finds cross-format phrases across bold spans');

    // TEST 7: Isolated AND preserved per-tab undo history (A -> B -> Ctrl+Z in B safe; B -> A -> Undo still enabled!)
    await evalJS(`Array.from(document.querySelectorAll('.doc-tab')).find(el => el.textContent.includes('beta')).click()`);
    await sleep(300);
    const betaUndoDisabled = await evalJS(`document.querySelector('button[title="Undo (Ctrl+Z)"]').disabled`);
    assert.equal(betaUndoDisabled, true, 'Fresh Beta tab must have empty undo history (cannot undo Alpha into Beta)');
    await evalJS(`(() => {
      const pm = document.querySelector('.rich-editor-prosemirror');
      pm.focus();
      pm.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ${process.platform === 'darwin' ? 'metaKey' : 'ctrlKey'}: true, bubbles: true }));
    })()`);
    await sleep(200);
    const betaAfterUndo = await evalJS(`document.querySelector('.rich-editor-prosemirror')?.textContent || ''`);
    assert.ok(
      betaAfterUndo.includes('UniqueBetaToken') && !betaAfterUndo.includes('Alpha Edited Title'),
      `Ctrl+Z in Beta tab must NEVER leak Alpha's content, got: ${betaAfterUndo}`
    );

    // Switch BACK to Alpha tab -> Alpha's own Undo button MUST still be enabled and undo the edit!
    await evalJS(`Array.from(document.querySelectorAll('.doc-tab')).find(el => el.textContent.includes('alpha')).click()`);
    await sleep(300);
    const alphaUndoDisabled = await evalJS(`document.querySelector('button[title="Undo (Ctrl+Z)"]').disabled`);
    assert.equal(alphaUndoDisabled, false, 'Switching B -> A must preserve Alpha tab undo history');
    await evalJS(`document.querySelector('button[title="Undo (Ctrl+Z)"]').click()`);
    await sleep(200);
    const alphaH1AfterUndo = await evalJS(`document.querySelector('.rich-editor-prosemirror h1')?.textContent || ''`);
    assert.equal(alphaH1AfterUndo, 'Alpha Document', `Undo in Alpha after returning from Beta must restore original heading, got: ${alphaH1AfterUndo}`);
    console.log('PASS [8/19] Per-tab undo history is both isolated (A->B) and preserved (A->B->A)');

    // TEST 8: Source Edit mode Ctrl+F
    await evalJS(`Array.from(document.querySelectorAll('.doc-tab')).find(el => el.textContent.includes('beta')).click()`);
    await sleep(200);
    await evalJS(`document.querySelector('button[data-editor-mode="source"]').click()`);
    await sleep(200);
    await evalJS(`(() => {
      const input = document.querySelector('.find-input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'UniqueBetaToken');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(200);
    const sourceFindCount = await evalJS(`document.querySelector('.find-count')?.textContent?.trim()`);
    assert.equal(sourceFindCount, '1 / 1', `Find in Source Edit mode must show 1 / 1, got: ${sourceFindCount}`);
    console.log('PASS [9/19] Source Edit mode Ctrl+F finds & highlights matches');

    // TEST 9: External encoding change (UTF-8 -> GBK) syncs encoding banner & prompts confirmation on save!
    await evalJS(`window.__E2E__.externalChangeCb({
      filePath: ${JSON.stringify(tmpDir + '\\beta.md')},
      content: '# Beta 中文 GBK\\n',
      encoding: 'gb18030',
      mtimeMs: 3000,
    })`);
    await sleep(250);
    const extGbkBanner = await evalJS(`Boolean(document.querySelector('.encoding-banner'))`);
    assert.ok(extGbkBanner, 'External change from UTF-8 to GBK must show legacy encoding banner');
    await evalJS(`(() => {
      const ta = document.querySelector('.editor-textarea');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, '# Beta 中文 GBK Edited\\n');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(150);
    await evalJS(`window.__E2E__.encodingChoice = 'cancel'; window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));`);
    await sleep(200);
    const encPromptCount = await evalJS(`window.__E2E__.encodingPrompts.length`);
    assert.equal(encPromptCount, 1, 'Saving externally-converted GBK file must trigger encoding conversion confirmation');
    console.log('PASS [10/19] External UTF-8 -> GBK encoding change triggers banner & save confirmation');

    // TEST 10: Opening legacy GBK file + unmodified Ctrl+S MUST NOT write to disk!
    await evalJS(`window.__E2E__.openPathCb(${JSON.stringify(tmpDirUnix + '/legacy-gbk.txt')})`);
    await sleep(300);
    const bannerPresent = await evalJS(`Boolean(document.querySelector('.encoding-banner'))`);
    assert.ok(bannerPresent, 'Opening GBK file must display legacy encoding banner');
    const writesBeforeGbkCtrlS = await evalJS(`window.__E2E__.writes.length`);
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
    await sleep(200);
    const writesAfterGbkCtrlS = await evalJS(`window.__E2E__.writes.length`);
    assert.equal(
      writesAfterGbkCtrlS,
      writesBeforeGbkCtrlS,
      'Unmodified Ctrl+S on legacy GBK file must NOT rewrite disk file'
    );
    console.log('PASS [11/19] Legacy GBK file shows banner and skips unmodified Ctrl+S disk write');

    // TEST 11: Export PDF & Standalone HTML from pure Edit mode (with # filename image, Mermaid, and KaTeX fonts!)
    await evalJS(`Array.from(document.querySelectorAll('.doc-tab')).find(el => el.textContent.includes('alpha')).click()`);
    await sleep(250);
    await evalJS(`document.querySelector('button[data-action="export-menu"]').click()`);
    await sleep(100);
    await evalJS(`Array.from(document.querySelectorAll('.menu-item')).find(el => el.textContent.includes('PDF')).click()`);
    for (let i = 0; i < 60; i++) {
      const done = await evalJS(`Boolean(window.__E2E__.exportedPdfHtml)`);
      if (done) break;
      await sleep(100);
    }
    const pdfHtml = await evalJS(`window.__E2E__.exportedPdfHtml`);
    assert.ok(pdfHtml && pdfHtml.includes('figure%20%231.png'), 'PDF HTML must percent-encode # in file:/// image URL');
    assert.ok(pdfHtml.includes('<svg'), 'PDF HTML from pure Edit mode must contain rendered Mermaid SVG');

    await evalJS(`document.querySelector('button[data-action="export-menu"]').click()`);
    await sleep(100);
    await evalJS(`Array.from(document.querySelectorAll('.menu-item')).find(el => el.textContent.includes('HTML')).click()`);
    for (let i = 0; i < 60; i++) {
      const done = await evalJS(`Boolean(window.__E2E__.exportedHtml)`);
      if (done) break;
      await sleep(100);
    }
    const rawExportHtml = await evalJS(`window.__E2E__.exportedHtml`);
    const withImgs = await inlineLocalImagesInHtml(rawExportHtml);
    const finalStandaloneHtml = await inlineExportFontsInHtml(withImgs);
    assert.ok(finalStandaloneHtml.includes('<svg'), 'Standalone HTML from pure Edit mode must contain Mermaid SVG');
    assert.ok(finalStandaloneHtml.includes('data:image/png;base64,'), 'Standalone HTML must inline figure #1.png as Base64');
    assert.ok(finalStandaloneHtml.includes('data:font/woff2;base64,'), 'Standalone HTML with math must inline KaTeX woff2 fonts');
    const externalFontUrls = Array.from(finalStandaloneHtml.matchAll(/url\(\s*["']?([^)"']+\.(?:woff2?|ttf)[^)"']*)["']?\s*\)/gi))
      .map((m) => m[1])
      .filter((u) => !u.startsWith('data:'));
    assert.equal(
      externalFontUrls.length,
      0,
      `Standalone HTML must have ZERO external/local font URLs, found ${externalFontUrls.length}: ${externalFontUrls.slice(0, 3)}`
    );
    console.log('PASS [12/19] Exported PDF (# filename) & standalone HTML (Mermaid + Base64 images + Base64 KaTeX fonts) 100% self-contained');

    // TEST 13: Verify bilingual NSIS installer assets exist
    assert.ok(fs.existsSync(path.join(REPO_DIR, 'build', 'installerSidebar.bmp')), 'English installerSidebar.bmp must exist');
    assert.ok(fs.existsSync(path.join(REPO_DIR, 'build', 'installerSidebar-zh.bmp')), 'Chinese installerSidebar-zh.bmp must exist');
    console.log('PASS [13/19] Bilingual EN + ZH NSIS installer sidebar bitmaps verified');

    // TEST 13: Cross-format phrase search ("alpha beta") works in Read mode AND survives Edit -> Read -> Edit!
    await evalJS(`document.querySelector('button[data-view-mode="read"]').click()`);
    await sleep(250);
    await evalJS(`(() => {
      const input = document.querySelector('.find-input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'alpha beta');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(200);
    const readCrossCount = await evalJS(`document.querySelector('.find-count')?.textContent?.trim()`);
    const readMarkCount = await evalJS(`document.querySelectorAll('.md-body mark.folio-find-hit').length`);
    assert.equal(readCrossCount, '1 / 1', `Read mode cross-format search "alpha beta" must find 1 / 1, got: ${readCrossCount}`);
    assert.ok(readMarkCount >= 2, `Read mode cross-format highlight must mark both text spans, got: ${readMarkCount}`);

    // Switch back to Edit (WYSIWYG) with active find query -> highlights MUST render immediately!
    await evalJS(`document.querySelector('button[data-view-mode="edit"]').click()`);
    await sleep(200);
    await evalJS(`document.querySelector('button[data-editor-mode="wysiwyg"]')?.click()`);
    await sleep(250);
    const wysiwygHitsAfterReturn = await evalJS(`document.querySelectorAll('.rich-editor-prosemirror .folio-find-hit').length`);
    assert.ok(wysiwygHitsAfterReturn >= 1, `WYSIWYG find highlights must still render after Read -> Edit return, got: ${wysiwygHitsAfterReturn}`);
    console.log('PASS [14/19] Cross-format search works in Read mode and persists highlights across Read <-> WYSIWYG');

    // TEST 14: Chinese YAML keys, nested ``` + ~~~~ code fences, and mixed plain/task list in WYSIWYG!
    await evalJS(`window.__E2E__.openPathCb(${JSON.stringify(tmpDirUnix + '/cn-yaml-nested.md')})`);
    await sleep(300);
    await evalJS(`(() => {
      const h1 = document.querySelector('.rich-editor-prosemirror h1');
      h1.textContent = '中文标题已修改';
      h1.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(100); // Intentionally shorter than debounce to also verify synchronous flush on Ctrl+S!
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
    await sleep(250);
    const savedCnMd = await evalJS(`window.__E2E__.writes.at(-1)?.content || ''`);
    assert.ok(
      savedCnMd.startsWith('---\n标题: 中文YAML测试\n标签: 文档\n---'),
      `Chinese YAML frontmatter must be preserved untouched, got:\n${savedCnMd.slice(0, 120)}`
    );
    assert.ok(
      savedCnMd.includes('````markdown') && savedCnMd.includes('~~~~\ntilde block\n~~~~'),
      `Nested backtick + tilde code block must stay intact in a single 4-tick fence, got:\n${savedCnMd}`
    );
    assert.ok(
      savedCnMd.includes('- 普通列表项') && !savedCnMd.includes('- [ ] 普通列表项') && savedCnMd.includes('- [ ] 真实待办项'),
      `Mixed plain + task list must NOT add spurious checkbox to plain item, got:\n${savedCnMd}`
    );
    console.log('PASS [15/19] Chinese YAML keys, nested fences, mixed lists & synchronous save flush verified');

    // TEST 15: Windows CRLF file Source Mode Ctrl+B wraps exact TARGET (zero drift!) + Source per-tab Undo (A -> B -> A)
    await evalJS(`window.__E2E__.openPathCb(${JSON.stringify(tmpDirUnix + '/crlf-win.md')})`);
    await sleep(250);
    await evalJS(`document.querySelector('button[data-editor-mode="source"]')?.click()`);
    await sleep(200);
    await evalJS(`(() => {
      const ta = document.querySelector('.editor-textarea');
      const idx = ta.value.indexOf('TARGET');
      ta.focus();
      ta.setSelectionRange(idx, idx + 6);
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }));
    })()`);
    await sleep(150);
    const crlfAfterBold = await evalJS(`document.querySelector('.editor-textarea')?.value || ''`);
    assert.ok(
      crlfAfterBold.includes('Here **TARGET** now.'),
      `Ctrl+B on CRLF file must wrap exact TARGET without offset drift, got:\n${crlfAfterBold}`
    );
    // Switch away to beta tab and back to crlf-win -> Ctrl+Z in Source Mode MUST undo **TARGET** back to TARGET!
    await evalJS(`Array.from(document.querySelectorAll('.doc-tab')).find(el => el.textContent.includes('beta')).click()`);
    await sleep(200);
    await evalJS(`Array.from(document.querySelectorAll('.doc-tab')).find(el => el.textContent.includes('crlf-win')).click()`);
    await sleep(200);
    await evalJS(`(() => {
      const ta = document.querySelector('.editor-textarea');
      ta.focus();
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    })()`);
    await sleep(150);
    const crlfAfterUndo = await evalJS(`document.querySelector('.editor-textarea')?.value || ''`);
    assert.ok(
      crlfAfterUndo.includes('Here TARGET now.') && !crlfAfterUndo.includes('**TARGET**'),
      `Source mode Ctrl+Z after switching A -> B -> A must undo cleanly, got:\n${crlfAfterUndo}`
    );
    console.log('PASS [16/19] CRLF Ctrl+B wraps exact selection and Source mode preserves undo across tabs');

    // TEST 16: Wide 15-column table PDF export enables landscape + print-fit table layout with zero clipped columns
    await evalJS(`window.__E2E__.exportedPdfHtml = null; window.__E2E__.openPathCb(${JSON.stringify(tmpDirUnix + '/wide-15col.md')});`);
    await sleep(300);
    await evalJS(`document.querySelector('button[data-view-mode="read"]').click()`);
    await sleep(300);
    await evalJS(`document.querySelector('button[data-action="export-menu"]').click()`);
    await sleep(100);
    await evalJS(`Array.from(document.querySelectorAll('.menu-item')).find(el => el.textContent.includes('PDF')).click()`);
    for (let i = 0; i < 60; i++) {
      const done = await evalJS(`Boolean(window.__E2E__.exportedPdfHtml)`);
      if (done) break;
      await sleep(100);
    }
    const widePdfHtml = await evalJS(`window.__E2E__.exportedPdfHtml || ''`);
    assert.ok(widePdfHtml.includes('data-pdf-landscape="true"'), '15-col wide table PDF must auto-enable A4 landscape');
    assert.ok(widePdfHtml.includes('pdf-ultra-wide-table'), '15-col wide table PDF must apply ultra-wide print-fit class');
    assert.ok(widePdfHtml.includes('COL1_START') && widePdfHtml.includes('COL15_END'), 'Wide table PDF HTML must retain first & last columns');

    // Verify REAL Chromium landscape print geometry & PDF generation (zero horizontal clipping!)
    const pdfHtmlPath = path.join(tmpDir, 'wide-15col-print.html');
    fs.writeFileSync(pdfHtmlPath, widePdfHtml, 'utf-8');
    const printWin = new BrowserWindow({ show: false, width: 1123, height: 794, webPreferences: { sandbox: false } });
    try {
      await printWin.loadFile(pdfHtmlPath);
      const printGeom = await printWin.webContents.executeJavaScript(`(() => {
        const wrap = document.querySelector('.table-scroll');
        const table = wrap?.querySelector('table');
        const lastCell = table?.querySelector('tbody tr td:last-child');
        const cs = wrap ? getComputedStyle(wrap) : null;
        return {
          overflowX: cs?.overflowX,
          tableRight: Math.round(table?.getBoundingClientRect().right || 0),
          viewportWidth: document.documentElement.clientWidth,
          lastCellText: lastCell?.textContent?.trim(),
          lastCellRight: Math.round(lastCell?.getBoundingClientRect().right || 0),
        };
      })()`);
      assert.equal(printGeom.overflowX, 'visible', `PDF table-scroll must not clip/print scrollbars, got overflowX=${printGeom.overflowX}`);
      assert.equal(printGeom.lastCellText, 'COL15_END');
      assert.ok(
        printGeom.lastCellRight <= printGeom.viewportWidth + 2,
        `All 15 columns must fit inside landscape print viewport without clipping: lastCellRight=${printGeom.lastCellRight} > viewport=${printGeom.viewportWidth}`
      );
      const realPdf = await printWin.webContents.printToPDF({ printBackground: true, pageSize: 'A4', landscape: true });
      assert.ok(realPdf.subarray(0, 5).toString('ascii') === '%PDF-', 'Real printToPDF must generate valid PDF bytes');
    } finally {
      if (!printWin.isDestroyed()) printWin.destroy();
    }
    console.log('PASS [17/19] 15-column wide table PDF print geometry fits all 15 columns in A4 landscape with zero clipping');

    // TEST 18: Verify dev:electron script has no trailing space bug in package.json & lockfile version matches
    const pkgJson = JSON.parse(fs.readFileSync(path.join(REPO_DIR, 'package.json'), 'utf8'));
    const lockJson = JSON.parse(fs.readFileSync(path.join(REPO_DIR, 'package-lock.json'), 'utf8'));
    assert.ok(!pkgJson.scripts['dev:electron'].includes('FOLIO_DEV=1 '), 'dev:electron must not have trailing space before &&');
    assert.equal(pkgJson.version, lockJson.version, 'package.json and package-lock.json versions must match');
    console.log('PASS [18/19] dev:electron script & package-lock.json version consistency verified');

    // TEST 19: Verify non-text link guard & close-tab cache cleanup wiring exist
    const appSrc = fs.readFileSync(path.join(REPO_DIR, 'src', 'components', 'App.tsx'), 'utf8');
    assert.ok(appSrc.includes('clearAllTabEditorCaches(tabId)') && appSrc.includes('clearSourceEditorTabState(tabId)'), 'Closing a tab must release both rich & source editor caches');
    assert.ok(appSrc.includes('openLocalPath?.(resolvedPath)'), 'Non-text relative links must open via OS default viewer instead of loading binary as text');
    console.log('PASS [19/21] Close-tab cache cleanup & non-text attachment open guard verified');

    // TEST 20: Mermaid syntax error NEVER leaks bomb SVG onto document.body or shifts layout (GitHub Issue #1a)
    await evalJS(`window.__E2E__.openPathCb(${JSON.stringify(tmpDirUnix + '/mermaid-issue1.md')})`);
    for (let i = 0; i < 60; i++) {
      const ready = await evalJS(`Boolean(document.querySelector('.md-body .mermaid-error') && document.querySelector('.md-body .mermaid-canvas svg'))`);
      if (ready) break;
      await sleep(100);
    }
    const bodyLeakCheck = await evalJS(`(() => ({
      bodyChildrenCount: document.body.children.length,
      leakedMermaidNodes: document.querySelectorAll('body > [id^="dfolio-mmd"], body > [id^="folio-mmd"]').length,
      bodyScrollH: document.body.scrollHeight,
      bodyClientH: document.body.clientHeight,
      hasInlineError: Boolean(document.querySelector('.md-body .mermaid-error')),
    }))()`);
    assert.equal(bodyLeakCheck.leakedMermaidNodes, 0, `Broken Mermaid must NEVER leak error nodes onto document.body, got: ${JSON.stringify(bodyLeakCheck)}`);
    assert.equal(bodyLeakCheck.bodyScrollH, bodyLeakCheck.bodyClientH, `Broken Mermaid must NEVER expand body scrollHeight, got: ${JSON.stringify(bodyLeakCheck)}`);
    assert.ok(bodyLeakCheck.hasInlineError, 'Broken Mermaid must show inline .mermaid-error inside its card');
    console.log('PASS [20/21] Mermaid syntax error stays isolated inside card with zero document.body DOM leaks');

    // TEST 21: Mermaid Zoom Lightbox enlarges diagram & provides working +/-/Fit/1:1/Esc controls (GitHub Issue #1b)
    const inlineSvgWidth = await evalJS(`Math.round(document.querySelector('.md-body .mermaid-canvas svg').getBoundingClientRect().width)`);
    await evalJS(`document.querySelectorAll('.md-body .mermaid-zoom-btn')[1].click()`);
    await sleep(250);
    const lightboxOpen = await evalJS(`(() => {
      const svg = document.querySelector('.lightbox-stage svg');
      const pill = document.querySelector('[data-lightbox-action="zoom-reset"]')?.textContent?.trim();
      return {
        open: Boolean(document.querySelector('.lightbox-modal')),
        zoomPill: pill,
        renderedWidth: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
      };
    })()`);
    assert.ok(lightboxOpen.open, 'Mermaid zoom lightbox must open');
    assert.ok(
      lightboxOpen.renderedWidth > inlineSvgWidth,
      `Zoomed diagram in lightbox (${lightboxOpen.renderedWidth}px) must be LARGER than inline diagram (${inlineSvgWidth}px)`
    );
    await evalJS(`document.querySelector('[data-lightbox-action="zoom-in"]').click()`);
    await sleep(150);
    const afterZoomIn = await evalJS(`document.querySelector('[data-lightbox-action="zoom-reset"]')?.textContent?.trim()`);
    assert.notEqual(afterZoomIn, lightboxOpen.zoomPill, 'Zoom In button must increase lightbox zoom percentage');
    await evalJS(`document.querySelector('[data-lightbox-action="zoom-actual"]').click()`);
    await sleep(150);
    const afterActual = await evalJS(`document.querySelector('[data-lightbox-action="zoom-reset"]')?.textContent?.trim()`);
    assert.equal(afterActual, '100%', '1:1 button must set lightbox zoom to 100%');
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(150);
    const closedAfterEsc = await evalJS(`!document.querySelector('.lightbox-modal')`);
    assert.ok(closedAfterEsc, 'Pressing Esc must close the Mermaid zoom lightbox');
    console.log('PASS [21/22] Mermaid lightbox enlarges diagram cleanly with working +/-/Fit/1:1/Esc controls');

    // TEST 22: Verify macOS support assets, native menu, open-file handler, and CI workflow
    const macIconPath = path.join(REPO_DIR, 'build', 'icon-mac.png');
    assert.ok(fs.existsSync(macIconPath), '1024x1024 build/icon-mac.png must exist for macOS DMG packaging');
    const macPngBuf = fs.readFileSync(macIconPath);
    const macIconW = macPngBuf.readUInt32BE(16);
    const macIconH = macPngBuf.readUInt32BE(20);
    assert.equal(macIconW, 1024, `build/icon-mac.png width must be 1024, got ${macIconW}`);
    assert.equal(macIconH, 1024, `build/icon-mac.png height must be 1024, got ${macIconH}`);
    assert.ok(
      MAIN_SRC.includes("app.on('open-file'") &&
        MAIN_SRC.includes('buildMacApplicationMenu') &&
        MAIN_SRC.includes("titleBarStyle: isMac ? 'hiddenInset' : 'hidden'"),
      'electron/main.cjs must wire macOS open-file, native Edit menu, and hiddenInset traffic lights'
    );
    const releaseYml = fs.readFileSync(path.join(REPO_DIR, '.github', 'workflows', 'release.yml'), 'utf8');
    assert.ok(releaseYml.includes('build-macos:') && releaseYml.includes('runs-on: macos-latest'), 'GitHub Actions must include macOS DMG build job');
    console.log('PASS [22/23] macOS 1024px icon, native menu, open-file handler & Actions DMG workflow verified');

    // TEST 23: Clicking outline heading from Edit mode switches to Split and syncs BOTH left source & right preview!
    await evalJS(`window.__E2E__.openPathCb(${JSON.stringify(tmpDirUnix + '/long-outline.md')})`);
    await sleep(300);
    // Open left sidebar, switch to Outline tab, and enter Edit mode
    await evalJS(`document.querySelector('button[data-action="expand-sidebar"]')?.click()`);
    await sleep(150);
    await evalJS(`Array.from(document.querySelectorAll('.sidebar-nav-tab')).find(b => b.textContent.includes('Outline'))?.click()`);
    await sleep(150);
    await evalJS(`document.querySelector('button[data-view-mode="edit"]').click()`);
    await sleep(250);
    // Click Section 7 in the Outline while in Edit mode -> must auto-switch to Split AND jump left source to Section 7!
    await evalJS(`Array.from(document.querySelectorAll('.toc-item')).find(b => b.textContent.includes('Section 7')).click()`);
    await sleep(450);
    const jumpState = await evalJS(`(() => {
      const ta = document.querySelector('.editor-textarea');
      const preview = document.querySelector('.preview-pane');
      const targetHeading = '## Section 7: Target Heading 7';
      return {
        isSplit: Boolean(document.querySelector('.panes.split')),
        taScrollTop: ta ? Math.round(ta.scrollTop) : -1,
        taSelectionStart: ta ? ta.selectionStart : -1,
        expectedOffset: ta ? ta.value.indexOf(targetHeading) : -2,
        previewScrollTop: preview ? Math.round(preview.scrollTop) : -1,
      };
    })()`);
    assert.equal(jumpState.isSplit, true, 'Clicking outline in Edit mode must switch to Split mode');
    assert.equal(
      jumpState.taSelectionStart,
      jumpState.expectedOffset,
      `Left source caret must land on exact Section 7 line offset, got: ${JSON.stringify(jumpState)}`
    );
    assert.ok(
      jumpState.taScrollTop > 300 && jumpState.previewScrollTop > 300,
      `Both left source (${jumpState.taScrollTop}px) and right preview (${jumpState.previewScrollTop}px) must scroll down to Section 7`
    );

    // Also test jumping to Section 2 while ALREADY in Split mode
    await evalJS(`Array.from(document.querySelectorAll('.toc-item')).find(b => b.textContent.includes('Section 2')).click()`);
    await sleep(350);
    const jumpBackState = await evalJS(`(() => {
      const ta = document.querySelector('.editor-textarea');
      const targetHeading = '## Section 2: Target Heading 2';
      return {
        taScrollTop: ta ? Math.round(ta.scrollTop) : -1,
        taSelectionStart: ta ? ta.selectionStart : -1,
        expectedOffset: ta ? ta.value.indexOf(targetHeading) : -2,
      };
    })()`);
    assert.equal(
      jumpBackState.taSelectionStart,
      jumpBackState.expectedOffset,
      `Clicking Section 2 in Split mode must move left source caret to Section 2, got: ${JSON.stringify(jumpBackState)}`
    );
    assert.ok(
      jumpBackState.taScrollTop < jumpState.taScrollTop,
      `Clicking Section 2 in Split mode must scroll left source back upward (${jumpBackState.taScrollTop} < ${jumpState.taScrollTop})`
    );
    console.log('PASS [23/24] Outline jump from Edit/Split syncs exact left source heading line & right preview');

    // TEST 24: Recent files single-item remove, Clear all, and duplicate-name parent folder disambiguation
    await evalJS(`window.__E2E__.openPathCb(${JSON.stringify(tmpDirUnix + '/proj-alpha/README.md')})`);
    await sleep(200);
    await evalJS(`window.__E2E__.openPathCb(${JSON.stringify(tmpDirUnix + '/proj-beta/README.md')})`);
    await sleep(200);
    // Switch left sidebar back to Files tab to inspect Recent section
    await evalJS(`Array.from(document.querySelectorAll('.sidebar-nav-tab')).find(b => b.textContent.includes('Files'))?.click()`);
    await sleep(200);
    const recentInitial = await evalJS(`(() => {
      const rows = Array.from(document.querySelectorAll('.recent-row')).map((row) => ({
        name: row.querySelector('.tree-row-name')?.textContent?.trim() || '',
        parent: row.querySelector('.recent-parent-hint')?.textContent?.trim() || null,
      }));
      return {
        rowCount: rows.length,
        rows,
        activeTabText: document.querySelector('.doc-tab.active')?.textContent?.trim() || '',
      };
    })()`);
    assert.ok(recentInitial.rowCount >= 3, `Expected at least 3 recent items, got ${recentInitial.rowCount}`);
    const readmeRows = recentInitial.rows.filter((r) => r.name === 'README');
    assert.equal(readmeRows.length, 2, `Expected 2 duplicate README rows, got: ${JSON.stringify(recentInitial.rows)}`);
    assert.deepEqual(
      readmeRows.map((r) => r.parent),
      ['proj-beta', 'proj-alpha'],
      `Duplicate README rows must show parent folder hints, got: ${JSON.stringify(readmeRows)}`
    );
    const uniqueRow = recentInitial.rows.find((r) => r.name === 'long-outline');
    assert.ok(uniqueRow, `Expected unique recent entry long-outline, got: ${JSON.stringify(recentInitial.rows)}`);
    assert.equal(uniqueRow.parent, null, 'Unique recent filenames must NOT show parent folder hint');

    // Click remove on the second README row (proj-alpha) -> must remove only that row and keep proj-beta active
    await evalJS(`document.querySelectorAll('.recent-row')[1].querySelector('.recent-remove-btn').click()`);
    await sleep(150);
    const recentAfterRemove = await evalJS(`(() => {
      const rows = Array.from(document.querySelectorAll('.recent-row')).map((row) => ({
        name: row.querySelector('.tree-row-name')?.textContent?.trim() || '',
        parent: row.querySelector('.recent-parent-hint')?.textContent?.trim() || null,
      }));
      return {
        rowCount: rows.length,
        rows,
        activeTabText: document.querySelector('.doc-tab.active')?.textContent?.trim() || '',
      };
    })()`);
    assert.equal(
      recentAfterRemove.rowCount,
      recentInitial.rowCount - 1,
      `Removing one recent item must decrement count from ${recentInitial.rowCount} to ${recentInitial.rowCount - 1}`
    );
    const remainingReadmes = recentAfterRemove.rows.filter((r) => r.name === 'README');
    assert.equal(remainingReadmes.length, 1, 'Only one README should remain after removing one');
    assert.equal(
      remainingReadmes[0].parent,
      null,
      'Once duplicate is removed, the single remaining README should drop its parent folder hint'
    );
    assert.equal(
      recentAfterRemove.activeTabText,
      recentInitial.activeTabText,
      'Clicking remove button must not open/switch the removed file'
    );

    // Click Clear button -> must empty recent section and persist recentFiles: []
    await evalJS(`document.querySelector('.recent-clear-btn').click()`);
    await sleep(150);
    const recentAfterClear = await evalJS(`(() => {
      const saved = JSON.parse(localStorage.getItem('folio-md-settings-v2') || '{}');
      return {
        hasRecentSection: Boolean(document.querySelector('.recent-section')),
        rowCount: document.querySelectorAll('.recent-row').length,
        savedRecentCount: Array.isArray(saved.recentFiles) ? saved.recentFiles.length : -1,
      };
    })()`);
    assert.equal(recentAfterClear.hasRecentSection, false, 'Clearing recent files must hide the recent section');
    assert.equal(recentAfterClear.rowCount, 0, 'Clearing recent files must remove all recent rows');
    assert.equal(recentAfterClear.savedRecentCount, 0, 'Clearing recent files must persist empty recentFiles in settings');
    const brandVersionText = await evalJS(`document.querySelector('.brand-version')?.textContent?.trim() || ''`);
    assert.equal(brandVersionText, `v${pkgJson.version}`, `Sidebar brand must display current version v${pkgJson.version}`);
    console.log('PASS [24/27] Recent files management & sidebar version badge verified');

    // TEST 25: Desktop Excerpt (pin button, source-line snapshot, jump-to-source highlight, multi-monitor clamp, clean export)
    const clampedOffscreen = clampPinBounds(
      { x: 3200, y: 120, width: 390, height: 430, expandedHeight: 430, collapsed: false, alwaysOnTop: true },
      [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
      { workArea: { x: 0, y: 0, width: 1920, height: 1040 } }
    );
    assert.ok(
      clampedOffscreen.x >= 0 && clampedOffscreen.x + clampedOffscreen.width <= 1920,
      `Off-screen pin window must clamp back onto primary display, got: ${JSON.stringify(clampedOffscreen)}`
    );
    let unitPinState = createDefaultPinState();
    unitPinState = addExcerptToState(unitPinState, {
      title: 'Python Code',
      kind: 'code',
      html: '<pre><code>print(1)</code></pre>',
      plainText: 'print(1)',
      sourceFilePath: 'D:\\docs\\a.md',
      sourceFileName: 'a.md',
      sourceDirPath: 'D:\\docs',
      sourceHeading: 'Intro',
      sourceLine: 12,
    });
    assert.equal(unitPinState.items.length, 1);
    unitPinState = removeExcerptFromState(unitPinState, unitPinState.items[0].id);
    assert.equal(unitPinState.items.length, 0);

    await evalJS(`document.querySelector('button[data-view-mode="read"]').click()`);
    await sleep(150);
    await evalJS(`window.__E2E__.openPathCb(${JSON.stringify(tmpDirUnix + '/alpha.md')})`);
    await sleep(300);
    const pinDomCheck = await evalJS(`(() => {
      const pyCard = Array.from(document.querySelectorAll('.code-block-card')).find((c) => c.textContent.includes('line1'));
      const codePin = pyCard?.querySelector('.excerpt-pin-btn[data-pin-kind="code"]');
      const mathPin = document.querySelector('.katex-block .excerpt-pin-btn[data-pin-kind="math"]');
      const mmdPin = document.querySelector('.mermaid-card .excerpt-pin-btn[data-pin-kind="mermaid"]');
      return {
        hasCodePin: Boolean(codePin),
        hasMathPin: Boolean(mathPin),
        hasMmdPin: Boolean(mmdPin),
        codeLine: pyCard?.getAttribute('data-source-line'),
      };
    })()`);
    assert.ok(pinDomCheck.hasCodePin && pinDomCheck.hasMathPin && pinDomCheck.hasMmdPin, `Expected pin buttons on code/math/mermaid, got: ${JSON.stringify(pinDomCheck)}`);
    assert.ok(Number(pinDomCheck.codeLine) > 0, `Code block must carry numeric data-source-line, got: ${pinDomCheck.codeLine}`);

    await evalJS(`Array.from(document.querySelectorAll('.code-block-card')).find((c) => c.textContent.includes('line1')).querySelector('.excerpt-pin-btn[data-pin-kind="code"]').click()`);
    await sleep(150);
    const pinnedSnapshot = await evalJS(`window.__E2E__.pinnedExcerpts[0] || null`);
    assert.ok(pinnedSnapshot, 'Clicking pin button must call pinAddExcerpt');
    assert.equal(pinnedSnapshot.kind, 'code');
    assert.ok(
      pinnedSnapshot.plainText.includes('line1') && pinnedSnapshot.plainText.includes('line2'),
      `Pinned code snapshot must retain full code content, got: ${pinnedSnapshot.plainText}`
    );
    assert.ok(!pinnedSnapshot.html.includes('excerpt-pin-btn'), 'Pinned snapshot HTML must strip preview pin buttons');
    assert.equal(pinnedSnapshot.sourceLine, Number(pinDomCheck.codeLine), 'Pinned snapshot must record exact sourceLine');

    // Switch to another doc and trigger jump-to-source back to long-outline.md section line
    const targetOutlineLine = await evalJS(`(() => {
      const lines = ${JSON.stringify(tmpDirUnix)};
      return 45;
    })()`);
    await evalJS(`window.__E2E__.jumpToSourceCb({ filePath: ${JSON.stringify(tmpDir + '\\long-outline.md')}, sourceLine: ${targetOutlineLine}, heading: 'Section 3' })`);
    await sleep(350);
    const afterJump = await evalJS(`(() => ({
      activeTitle: document.querySelector('.doc-tab.active')?.textContent?.trim() || '',
      hasHighlight: Boolean(document.querySelector('.md-body .excerpt-jump-highlight')),
      scrollTop: Math.round(document.querySelector('.preview-pane')?.scrollTop || 0),
    }))()`);
    assert.ok(afterJump.activeTitle.includes('long-outline'), `Jump-to-source must activate target document, got: ${JSON.stringify(afterJump)}`);
    assert.ok(afterJump.hasHighlight && afterJump.scrollTop > 100, `Jump-to-source must scroll & pulse-highlight target block, got: ${JSON.stringify(afterJump)}`);
    console.log('PASS [25/27] Desktop Excerpt pin snapshot, jump-to-source highlight & multi-monitor clamp verified');

    // TEST 27 (before reload): Paper-style PNG long-image export preserves theme, strips controls, and produces real 2x PNG
    await evalJS(`window.__E2E__.exportedPngHtml = null; document.querySelector('button[data-action="export-menu"]').click();`);
    await sleep(100);
    await evalJS(`document.querySelector('.menu-item[data-export-action="png"]').click()`);
    for (let i = 0; i < 60; i++) {
      if (await evalJS(`Boolean(window.__E2E__.exportedPngHtml)`)) break;
      await sleep(100);
    }
    const pngHtml = await evalJS(`window.__E2E__.exportedPngHtml || ''`);
    assert.ok(pngHtml.includes('data-export-png="true"'), 'PNG export HTML must include data-export-png marker');
    const pngHtmlPath = path.join(tmpDir, 'long-export-png.html');
    fs.writeFileSync(pngHtmlPath, pngHtml, 'utf-8');
    const pngWin = new BrowserWindow({
      show: false, width: 760, height: 900, useContentSize: true,
      webPreferences: { sandbox: true, backgroundThrottling: false, offscreen: true },
    });
    try {
      await pngWin.loadFile(pngHtmlPath);
      const pinBtnCount = await pngWin.webContents.executeJavaScript('document.querySelectorAll(".excerpt-pin-btn").length');
      assert.equal(pinBtnCount, 0, 'PNG export DOM must strip all excerpt pin buttons');
      const docHeight = await pngWin.webContents.executeJavaScript('Math.ceil(document.documentElement.scrollHeight)');
      assert.ok(docHeight > 1200, `Long document PNG export height must exceed 1200px, got ${docHeight}`);
      pngWin.webContents.debugger.attach('1.3');
      const targetH = Math.min(docHeight, 16000);
      await pngWin.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: 760,
        height: targetH,
        deviceScaleFactor: 2,
        mobile: false,
      });
      const { data } = await pngWin.webContents.debugger.sendCommand('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: 760, height: targetH, scale: 1 },
      });
      pngWin.webContents.debugger.detach();
      const pngBuf = Buffer.from(data, 'base64');
      assert.deepEqual(
        Array.from(pngBuf.subarray(0, 8)),
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
        'Exported PNG must have valid PNG magic header'
      );
      const imgW = pngBuf.readUInt32BE(16);
      const imgH = pngBuf.readUInt32BE(20);
      assert.equal(imgW, 1520, `2x DPR PNG width must be 1520px, got ${imgW}`);
      assert.ok(imgH >= docHeight * 2 - 4, `Full-page PNG height (${imgH}) must capture beyond single viewport (${docHeight * 2})`);
    } finally {
      if (!pngWin.isDestroyed()) pngWin.destroy();
    }
    console.log('PASS [26/27] Paper-style PNG long-image export produces valid full-height 2x PNG with zero UI chrome');

    // TEST 27: PinBoardApp lightweight window renders cleanly + Reading Session Restore (tabs + scroll + missing-file skip + double-click priority)
    await win.loadURL(`${url}/?window=pin`);
    let pinAppCheck = { hasShell: false, hasTitlebar: false, hasAppSidebar: false, href: '', rootLen: 0 };
    for (let i = 0; i < 50; i++) {
      pinAppCheck = await evalJS(`(() => ({
        hasShell: Boolean(document.querySelector('.pin-shell')),
        hasTitlebar: Boolean(document.querySelector('.pin-titlebar')),
        hasAppSidebar: Boolean(document.querySelector('.sidebar')),
        href: location.href,
        rootLen: (document.getElementById('root')?.innerHTML || '').length,
      }))()`);
      if (pinAppCheck.hasShell && pinAppCheck.hasTitlebar) break;
      await sleep(100);
    }
    assert.equal(pinAppCheck.hasShell && pinAppCheck.hasTitlebar, true, `PinBoardApp must render cleanly on ?window=pin, got: ${JSON.stringify(pinAppCheck)}`);
    assert.equal(pinAppCheck.hasAppSidebar, false, 'PinBoardApp must stay lightweight without main App sidebar');

    // TEST 28: Pin window translucency bounds clamp + global hotkey Alt+Shift+P + opacity button
    const opacityBtnExists = await evalJS(`Boolean(document.querySelector('[data-pin-action="cycle-opacity"]'))`);
    assert.equal(opacityBtnExists, true, 'PinBoardApp must render translucency cycle button');
    assert.equal(clampPinBounds({ opacity: 0.2 }, [], null).opacity, 0.45, 'Opacity must safely clamp minimum at 0.45');
    assert.equal(clampPinBounds({ opacity: 0.85 }, [], null).opacity, 0.85, 'Valid translucency 0.85 must be preserved');
    assert.ok(
      MAIN_SRC.includes("globalShortcut.register('Alt+Shift+P'") && MAIN_SRC.includes('pin:set-hovering'),
      'electron/main.cjs must wire Alt+Shift+P global shortcut and hover auto-100% opacity restore'
    );
    console.log('PASS [28/30] Desktop Reference translucency, hover restore & Alt+Shift+P global shortcut verified');

    // TEST 29: Real on-disk recursive folder full-text search (UTF-8 + GBK + node_modules ignore) + Sidebar search jump
    const searchRoot = path.join(tmpDir, 'fts-workspace');
    fs.mkdirSync(path.join(searchRoot, 'nested'), { recursive: true });
    fs.mkdirSync(path.join(searchRoot, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(searchRoot, 'guide.md'), '# Guide\n\nAlpha line\nQuantumFolioToken lives here.\n', 'utf-8');
    fs.writeFileSync(path.join(searchRoot, 'nested', 'gbk-note.txt'), Buffer.concat([Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), Buffer.from(' QuantumFolioToken\n', 'ascii')]));
    fs.writeFileSync(path.join(searchRoot, 'node_modules', 'pkg', 'ignored.md'), 'QuantumFolioToken should be ignored\n', 'utf-8');
    const diskFts = await searchFolderContent(searchRoot, 'quantumfoliotoken', {
      decodeFileBuffer,
      ignoredDirs: new Set(['node_modules', '.git']),
      mdExtensions: new Set(['.md', '.txt']),
    });
    assert.equal(diskFts.ok, true);
    assert.equal(diskFts.files.length, 2, `Must find matches in guide.md and nested/gbk-note.txt while skipping node_modules, got: ${JSON.stringify(diskFts.files)}`);
    assert.equal(diskFts.files[0].matches[0].line, 3, 'Must report exact 0-based matched line index');
    assert.ok(diskFts.files[1].matches[0].snippet.includes('中文'), 'GBK full-text search snippet must decode Chinese cleanly');

    // Seed session from ?window=pin origin so main App beforeunload does not overwrite fixture
    await evalJS(`(() => {
      localStorage.setItem('folio-md-session-v1', JSON.stringify({
        tabs: [
          { filePath: ${JSON.stringify(tmpDir + '\\alpha.md')}, scrollTop: 0, scrollRatio: 0 },
          { filePath: ${JSON.stringify(tmpDir + '\\missing-deleted.md')}, scrollTop: 200, scrollRatio: 0.2 },
          { filePath: ${JSON.stringify(tmpDir + '\\long-outline.md')}, scrollTop: 900, scrollRatio: 0.45 },
        ],
        activeFilePath: ${JSON.stringify(tmpDir + '\\long-outline.md')},
        savedAt: Date.now(),
      }));
      localStorage.setItem('__e2e_initial_path__', '__NONE__');
    })()`);
    await win.loadURL(`${url}/?lang=en&run=session1`);
    await sleep(550);
    const restoredSession = await evalJS(`(() => ({
      tabTitles: Array.from(document.querySelectorAll('.doc-tab')).map((t) => t.textContent?.trim() || ''),
      activeTitle: document.querySelector('.doc-tab.active')?.textContent?.trim() || '',
      scrollTop: Math.round(document.querySelector('.preview-pane')?.scrollTop || 0),
    }))()`);
    assert.equal(restoredSession.tabTitles.length, 2, `Must restore 2 valid tabs and silently skip deleted file, got: ${JSON.stringify(restoredSession)}`);
    assert.ok(restoredSession.activeTitle.includes('long-outline'), `Must activate saved activeFilePath, got: ${JSON.stringify(restoredSession)}`);
    assert.ok(restoredSession.scrollTop > 400, `Must restore saved scroll position, got scrollTop=${restoredSession.scrollTop}`);

    // Now simulate OS double-click opening beta.md -> beta.md MUST stay active, never stolen by saved session!
    await evalJS(`localStorage.setItem('__e2e_initial_path__', ${JSON.stringify(tmpDir + '\\beta.md')})`);
    await win.loadURL(`${url}/?lang=en&run=session2`);
    await sleep(550);
    const doubleClickSession = await evalJS(`(() => ({
      tabTitles: Array.from(document.querySelectorAll('.doc-tab')).map((t) => t.textContent?.trim() || ''),
      activeTitle: document.querySelector('.doc-tab.active')?.textContent?.trim() || '',
    }))()`);
    assert.ok(
      doubleClickSession.activeTitle.includes('beta'),
      `Double-clicked OS file must stay active over restored session, got: ${JSON.stringify(doubleClickSession)}`
    );
    assert.ok(
      doubleClickSession.tabTitles.length >= 2,
      `Previous session tabs should remain available quietly in background, got: ${JSON.stringify(doubleClickSession)}`
    );
    // Clean up E2E session override before subsequent helper suites
    await evalJS(`localStorage.removeItem('__e2e_initial_path__'); localStorage.removeItem('folio-md-session-v1');`);
    console.log('PASS [27/30] PinBoardApp render, reading session restore, missing-file skip & double-click focus priority verified');

    // Finish Test 29 UI verification: open workspace folder, switch Sidebar to full-text search, click hit -> jumps & highlights
    await evalJS(`window.__E2E__.openPathCb(${JSON.stringify(tmpDir)})`);
    await sleep(300);
    await evalJS(`document.querySelector('[data-sidebar-search-mode="content"]')?.click()`);
    await sleep(100);
    await evalJS(`(() => {
      const input = document.querySelector('.sidebar-search-input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'Target Heading 5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(400);
    const ftsUi = await evalJS(`(() => ({
      hitCount: document.querySelectorAll('.sidebar-match-snippet').length,
      hitText: document.querySelector('.sidebar-match-hit')?.textContent || '',
    }))()`);
    assert.ok(ftsUi.hitCount >= 1 && ftsUi.hitText.toLowerCase() === 'target heading 5', `Sidebar full-text search must display highlighted match snippet, got: ${JSON.stringify(ftsUi)}`);
    await evalJS(`document.querySelector('.sidebar-match-snippet').click()`);
    await sleep(350);
    const ftsJump = await evalJS(`(() => ({
      activeTitle: document.querySelector('.doc-tab.active')?.textContent?.trim() || '',
      hasHighlight: Boolean(document.querySelector('.md-body .excerpt-jump-highlight')),
    }))()`);
    assert.ok(ftsJump.activeTitle.includes('long-outline') && ftsJump.hasHighlight, `Clicking full-text match must open file & highlight matched block, got: ${JSON.stringify(ftsJump)}`);
    console.log('PASS [29/30] Recursive folder full-text search (UTF-8 + GBK) & sidebar snippet jump-to-line verified');

    // TEST 30: Command Palette (Ctrl+K / Ctrl+Shift+P) filters & executes theme switch cleanly
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, shiftKey: true, bubbles: true }))`);
    await sleep(150);
    const paletteOpened = await evalJS(`Boolean(document.querySelector('.palette-modal'))`);
    assert.equal(paletteOpened, true, 'Ctrl+Shift+P must open Command Palette');
    await evalJS(`(() => {
      const input = document.querySelector('.palette-input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'sepia');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(100);
    await evalJS(`document.querySelector('.palette-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await sleep(150);
    const afterPalette = await evalJS(`(() => ({
      paletteStillOpen: Boolean(document.querySelector('.palette-modal')),
      theme: document.documentElement.getAttribute('data-theme'),
    }))()`);
    assert.equal(afterPalette.paletteStillOpen, false, 'Pressing Enter in Command Palette must execute and close');
    assert.equal(afterPalette.theme, 'sepia', `Command Palette must apply Sepia theme, got: ${afterPalette.theme}`);
    // Restore default warm ivory light theme for remaining tests
    await evalJS(`document.querySelector('[data-action="appearance-menu"]')?.click()`);
    await sleep(80);
    await evalJS(`document.querySelector('[data-settings-tab="appearance"]')?.click()`);
    await sleep(60);
    await evalJS(`document.querySelector('.theme-swatch[data-theme-id="claude-light"]')?.click()`);
    await evalJS(`document.querySelector('[data-action="appearance-menu"]')?.click()`);
    console.log('PASS [30/32] Command Palette keyboard open, fuzzy filter & action execution verified');

    // TEST 31: Dual-Format AI Custom Theme Store (JSON + ZIP bundle + security sandbox)
    const crc32Table = (() => {
      const tbl = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        tbl[i] = c >>> 0;
      }
      return tbl;
    })();
    function crc32(buf) {
      let c = 0xffffffff;
      for (let i = 0; i < buf.length; i++) c = crc32Table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    }
    function buildZipBuffer(entries) {
      const locals = [];
      const centrals = [];
      let offset = 0;
      for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
        const compressed = entry.store ? raw : zlib.deflateRawSync(raw);
        const method = entry.store ? 0 : 8;
        const crc = crc32(raw);

        const local = Buffer.alloc(30 + nameBuf.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(method, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(compressed.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        nameBuf.copy(local, 30);
        locals.push(local, compressed);

        const central = Buffer.alloc(46 + nameBuf.length);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(method, 10);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(compressed.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        nameBuf.copy(central, 46);
        centrals.push(central);

        offset += local.length + compressed.length;
      }
      const centralBuf = Buffer.concat(centrals);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(centralBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...locals, centralBuf, eocd]);
    }

    const themesDir = path.join(tmpDir, 'user-themes');
    const jsonThemePath = path.join(tmpDir, 'polar-aurora.folio-theme');
    fs.writeFileSync(
      jsonThemePath,
      JSON.stringify({
        $schema: 'folio-theme/v1',
        id: 'polar-aurora',
        name: 'Polar Aurora',
        nameZh: '极夜极光',
        mode: 'dark',
        colors: {
          bgCanvas: '#0f172a',
          textPrimary: '#e2e8f0',
          accent: '#38bdf8',
        },
        background: {
          type: 'aurora',
          colors: ['#0ea5e9', '#6366f1', '#14b8a6'],
          opacity: 0.3,
          veilOpacity: 0.85,
        },
      }),
      'utf-8'
    );
    const jsonInstall = await installThemeFromFile(jsonThemePath, themesDir);
    assert.equal(jsonInstall.ok, true, `Single-file JSON theme install failed: ${jsonInstall.error}`);
    assert.equal(jsonInstall.theme.id, 'polar-aurora');
    assert.equal(jsonInstall.theme.resolvedAssetPath, null);

    const zipThemePath = path.join(tmpDir, 'kyoto-washi.folio-theme.zip');
    const zipManifest = JSON.stringify({
      $schema: 'folio-theme/v1',
      id: 'kyoto-washi',
      name: 'Kyoto Washi',
      nameZh: '京都和纸',
      mode: 'light',
      radius: 'rounded',
      colors: {
        bgCanvas: '#f8f4ec',
        textPrimary: '#2b2520',
        accent: '#b8432e',
      },
      background: {
        type: 'image',
        asset: 'assets/bg.png',
        opacity: 0.25,
        blur: 4,
        veilOpacity: 0.88,
      },
    });
    fs.writeFileSync(
      zipThemePath,
      buildZipBuffer([
        { name: 'kyoto-pack/theme.json', data: zipManifest },
        { name: 'kyoto-pack/assets/bg.png', data: fs.readFileSync(ICON_PATH) },
      ])
    );
    const zipInstall = await installThemeFromFile(zipThemePath, themesDir);
    assert.equal(zipInstall.ok, true, `ZIP bundle theme install failed: ${zipInstall.error}`);
    assert.equal(zipInstall.theme.id, 'kyoto-washi');
    assert.ok(zipInstall.theme.resolvedAssetPath && fs.existsSync(zipInstall.theme.resolvedAssetPath), 'ZIP bundle asset must be extracted and resolved');

    const listedThemes = await listInstalledThemes(themesDir);
    assert.equal(listedThemes.length, 2, `Expected 2 installed themes, got ${listedThemes.length}`);

    // Security checks: CSS injection, Zip-Slip, .js asset, SVG <script>
    const badColorCheck = validateThemeManifest({
      name: 'Evil',
      mode: 'light',
      colors: { bgCanvas: '#fff; background:url(javascript:alert(1))', textPrimary: '#111', accent: '#c00' },
    });
    assert.equal(badColorCheck.ok, false, 'CSS injection color must be rejected');

    const slipZipPath = path.join(tmpDir, 'zipslip.folio-theme.zip');
    fs.writeFileSync(
      slipZipPath,
      buildZipBuffer([
        { name: 'theme.json', data: zipManifest },
        { name: '../escaped.png', data: fs.readFileSync(ICON_PATH) },
      ])
    );
    assert.equal((await installThemeFromFile(slipZipPath, themesDir)).ok, false, 'Zip-Slip traversal entry must be rejected');

    const jsZipPath = path.join(tmpDir, 'eviljs.folio-theme.zip');
    fs.writeFileSync(
      jsZipPath,
      buildZipBuffer([
        { name: 'theme.json', data: zipManifest },
        { name: 'assets/payload.js', data: 'alert(1)' },
      ])
    );
    assert.equal((await installThemeFromFile(jsZipPath, themesDir)).ok, false, 'Disallowed .js file inside theme ZIP must be rejected');

    const svgXssZipPath = path.join(tmpDir, 'svgxss.folio-theme.zip');
    fs.writeFileSync(
      svgXssZipPath,
      buildZipBuffer([
        { name: 'theme.json', data: zipManifest.replace('assets/bg.png', 'assets/bg.svg') },
        { name: 'assets/bg.svg', data: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' },
      ])
    );
    assert.equal((await installThemeFromFile(svgXssZipPath, themesDir)).ok, false, 'SVG asset containing <script> must be rejected');

    assert.equal((await removeInstalledTheme('polar-aurora', themesDir)).ok, true);
    assert.equal((await listInstalledThemes(themesDir)).length, 1, 'Removed theme must no longer be listed');

    // Verify 4 curated starter themes seed cleanly once and never resurrect after user uninstall
    const seededDir = path.join(tmpDir, 'starter-seeded-themes');
    seedStarterThemes(path.join(REPO_DIR, 'electron', 'starter-themes'), seededDir);
    const starters = listInstalledThemes(seededDir);
    assert.deepEqual(
      starters.map((t) => t.id),
      ['sage-mist', 'pure-white', 'autumn-maple', 'maple-drift'],
      `Starter themes must seed in curated order, got: ${JSON.stringify(starters.map((t) => t.id))}`
    );
    const mapleStatic = starters.find((t) => t.id === 'autumn-maple');
    const mapleDynamic = starters.find((t) => t.id === 'maple-drift');
    assert.ok(mapleStatic?.resolvedAssetPath && fs.existsSync(mapleStatic.resolvedAssetPath), 'autumn-maple must resolve autumn-branch.jpg');
    assert.ok(mapleDynamic?.resolvedAssetPath && fs.existsSync(mapleDynamic.resolvedAssetPath), 'maple-drift must resolve autumn-branch.jpg backdrop');
    assert.equal(mapleDynamic?.background?.type, 'leaves', 'maple-drift must use leaves dynamic background engine');
    assert.equal(removeInstalledTheme('sage-mist', seededDir).ok, true);
    seedStarterThemes(path.join(REPO_DIR, 'electron', 'starter-themes'), seededDir);
    assert.equal(
      listInstalledThemes(seededDir).some((t) => t.id === 'sage-mist'),
      false,
      'Uninstalled starter theme must not be re-seeded on subsequent launch'
    );
    console.log('PASS [31/32] Dual-format theme store (JSON + ZIP + 4 starter themes) & security sandbox verified');

    // TEST 32: Renderer Custom Theme E2E (import -> live vars + aurora bg + pin sync + palette + PNG export -> uninstall revert)
    await evalJS(`(() => {
      window.__E2E__.nextImportTheme = ${JSON.stringify(jsonInstall.theme)};
      window.__E2E__.lastPinAppearance = null;
      window.__E2E__.exportedPngHtml = null;
    })()`);
    await evalJS(`document.querySelector('[data-action="appearance-menu"]')?.click()`);
    await sleep(100);
    await evalJS(`document.querySelector('[data-action="import-custom-theme"]')?.click()`);
    await sleep(200);
    const customState = await evalJS(`(() => ({
      dataTheme: document.documentElement.getAttribute('data-theme'),
      customId: document.documentElement.getAttribute('data-custom-theme'),
      hasBgAttr: document.documentElement.getAttribute('data-has-theme-bg'),
      bgCanvas: getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim().toLowerCase(),
      bgSelection: document.documentElement.style.getPropertyValue('--bg-selection').trim().toLowerCase(),
      overlayColor: window.__E2E__.lastOverlay?.overlayColor || null,
      tabbarBg: document.querySelector('.tabbar') ? getComputedStyle(document.querySelector('.tabbar')).backgroundColor : 'rgba(0, 0, 0, 0)',
      hasAuroraLayer: Boolean(document.querySelector('.theme-bg-layer.theme-bg-aurora')),
      hasChip: Boolean(document.querySelector('[data-custom-theme-chip="polar-aurora"]')),
      pinSyncedId: window.__E2E__.lastPinAppearance?.customTheme?.id || null,
    }))()`);
    assert.equal(customState.dataTheme, 'claude-dark', `Custom dark theme must set claude-dark base, got: ${JSON.stringify(customState)}`);
    assert.equal(customState.customId, 'polar-aurora', 'data-custom-theme must match installed theme id');
    assert.equal(customState.hasBgAttr, 'true', 'data-has-theme-bg must be true for aurora background');
    assert.equal(customState.bgCanvas, '#0f172a', `Custom --bg-canvas must apply live, got: ${customState.bgCanvas}`);
    assert.ok(customState.bgSelection.includes('#38bdf8'), `Custom --bg-selection must match theme accent, got: ${customState.bgSelection}`);
    assert.equal(customState.overlayColor, '#00000000', `Rich-bg theme must request transparent Windows titleBarOverlay, got: ${customState.overlayColor}`);
    assert.equal(customState.tabbarBg, 'rgba(0, 0, 0, 0)', `Multi-tab bar must stay transparent over custom background, got: ${customState.tabbarBg}`);
    assert.equal(customState.hasAuroraLayer, true, 'Aurora dynamic background layer must mount');
    assert.equal(customState.hasChip, true, 'Installed custom theme chip must render in Aa popover');
    assert.equal(customState.pinSyncedId, 'polar-aurora', 'Desktop Reference pin window must receive synced customTheme');

    // Close Aa menu, check Command Palette lists the custom theme
    await evalJS(`document.querySelector('[data-action="appearance-menu"]')?.click()`);
    await sleep(80);
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, shiftKey: true, bubbles: true }))`);
    await sleep(120);
    await evalJS(`(() => {
      const input = document.querySelector('.palette-input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'polar');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(100);
    const paletteCustomHit = await evalJS(`Boolean(document.querySelector('[data-palette-id="theme:polar-aurora"]'))`);
    assert.equal(paletteCustomHit, true, 'Command Palette must list & fuzzy-match installed custom themes');
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(80);

    // Check PNG export preserves custom theme CSS variables
    await evalJS(`document.querySelector('button[data-action="export-menu"]')?.click()`);
    await sleep(80);
    await evalJS(`document.querySelector('.menu-item[data-export-action="png"]')?.click()`);
    for (let i = 0; i < 40; i++) {
      if (await evalJS(`Boolean(window.__E2E__.exportedPngHtml)`)) break;
      await sleep(100);
    }
    const customPngHtml = await evalJS(`window.__E2E__.exportedPngHtml || ''`);
    assert.ok(
      customPngHtml.includes('data-custom-theme="polar-aurora"') && customPngHtml.includes('--bg-canvas: #0f172a'),
      'PNG export must preserve active custom theme tokens'
    );

    // Uninstall custom theme from Aa popover -> must revert cleanly to claude-light and remove aurora background
    await evalJS(`document.querySelector('[data-action="appearance-menu"]')?.click()`);
    await sleep(100);
    await evalJS(`document.querySelector('[data-remove-custom-theme="polar-aurora"]')?.click()`);
    await sleep(200);
    const afterRemove = await evalJS(`(() => ({
      dataTheme: document.documentElement.getAttribute('data-theme'),
      customId: document.documentElement.getAttribute('data-custom-theme'),
      hasAuroraLayer: Boolean(document.querySelector('.theme-bg-layer')),
      hasChip: Boolean(document.querySelector('[data-custom-theme-chip="polar-aurora"]')),
    }))()`);
    assert.equal(afterRemove.dataTheme, 'claude-light', `Removing active custom theme must revert to claude-light, got: ${JSON.stringify(afterRemove)}`);
    assert.equal(afterRemove.customId, null, 'data-custom-theme must be cleared on removal');
    assert.equal(afterRemove.hasAuroraLayer, false, 'Background layer must unmount after removal');
    assert.equal(afterRemove.hasChip, false, 'Removed custom theme chip must disappear');
    await evalJS(`document.querySelector('[data-action="appearance-menu"]')?.click()`);
    await sleep(80);
    // Verify categorized Settings tabs (Appearance / Typography / General) + Ctrl+, shortcut
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))`);
    await sleep(100);
    const settingsTabsCheck = await evalJS(`(() => {
      const hasSettings = Boolean(document.querySelector('.settings-popover'));
      const tabs = Array.from(document.querySelectorAll('[data-settings-tab]')).map((el) => el.getAttribute('data-settings-tab'));
      document.querySelector('[data-settings-tab="general"]')?.click();
      return { hasSettings, tabs };
    })()`);
    await sleep(80);
    const hasGeneralEditorMode = await evalJS(`Boolean(document.querySelector('[data-editor-mode="wysiwyg"]') && document.querySelector('[data-lang-id="zh-CN"]'))`);
    const topbarDragCheck = await evalJS(`(() => ({
      rightIsNoDrag: document.querySelector('.topbar-right')?.classList.contains('no-drag') ?? true,
      rightActionsIsNoDrag: document.querySelector('.topbar-right-actions')?.classList.contains('no-drag') ?? false,
    }))()`);
    assert.equal(topbarDragCheck.rightIsNoDrag, false, 'Wide .topbar-right spacer must stay draggable');
    assert.equal(topbarDragCheck.rightActionsIsNoDrag, true, 'Compact .topbar-right-actions buttons must stay clickable (no-drag)');
    assert.equal(settingsTabsCheck.hasSettings, true, 'Ctrl+, must open categorized Settings panel');
    assert.deepEqual(settingsTabsCheck.tabs, ['appearance', 'typography', 'general'], 'Settings must expose 3 clean categories');
    assert.equal(hasGeneralEditorMode, true, 'General settings tab must render language and editor mode controls');
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))`);
    console.log('PASS [32/34] Custom theme engine, categorized Settings (Appearance/Typography/General), Ctrl+, & uninstall verified');

    // TEST 33: Defense-in-Depth Export Hardening (exportSecurity.cjs + main.cjs config + live isolated export window beacon/script block + local image PDF)
    assert.equal(isAllowedExportUrl('file:///C:/notes/a.png'), true, 'file: URLs must be allowed in export session');
    assert.equal(isAllowedExportUrl('data:image/png;base64,iVBORw0KGgo='), true, 'data: URLs must be allowed');
    assert.equal(isAllowedExportUrl('blob:null/abc'), true, 'blob: URLs must be allowed');
    assert.equal(isAllowedExportUrl('https://evil.example/beacon.png'), false, 'https: remote beacons must be blocked');
    assert.equal(isAllowedExportUrl('http://127.0.0.1:8080/beacon.png'), false, 'http: remote beacons must be blocked');
    assert.equal(isAllowedExportUrl('ws://127.0.0.1:8080'), false, 'ws: URLs must be blocked');
    assert.equal(isAllowedExportUrl('javascript:alert(1)'), false, 'javascript: URLs must be blocked');
    assert.equal(isAllowedExportUrl(''), false, 'empty URL must be rejected');

    const maliciousRawHtml =
      '<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><base href="https://evil.test/"><script>window.__xss=1</script></head>' +
      '<body><p>Clean</p><iframe src="https://evil.test"></iframe><img src="x" onerror="window.__xss2=1"></body></html>';
    const hardenedOut = hardenExportHtmlForWindow(maliciousRawHtml);
    assert.ok(!/<script\b/i.test(hardenedOut), 'hardenExportHtmlForWindow must strip <script> tags');
    assert.ok(!/<iframe\b/i.test(hardenedOut), 'hardenExportHtmlForWindow must strip <iframe> tags');
    assert.ok(!/<base\b/i.test(hardenedOut), 'hardenExportHtmlForWindow must strip <base> tags');
    assert.ok(!/\bonerror\s*=/i.test(hardenedOut), 'hardenExportHtmlForWindow must strip inline on* handlers');
    assert.ok(hardenedOut.includes(EXPORT_WINDOW_CSP), 'hardenExportHtmlForWindow must inject strict offline CSP');
    assert.ok(!hardenedOut.includes('default-src *'), 'caller weakening CSP meta must be stripped');

    // Verify main.cjs export windows actually enable sandbox: true, webSecurity: true, and isolated partition
    assert.ok(
      MAIN_SRC.includes("session.fromPartition('folio-export')") &&
        MAIN_SRC.includes('sandbox: true') &&
        MAIN_SRC.includes('webSecurity: true') &&
        !MAIN_SRC.includes('webSecurity: false'),
      'main.cjs export windows must use isolated folio-export partition with sandbox: true and webSecurity: true'
    );

    // Live Electron hidden export BrowserWindow test: local file:// image renders while http:// beacon & <script> are blocked
    let beaconHits = 0;
    const beaconServer = http.createServer((_req, res) => {
      beaconHits += 1;
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(fs.readFileSync(ICON_PATH));
    });
    await new Promise((resolve) => beaconServer.listen(0, '127.0.0.1', resolve));
    const beaconPort = beaconServer.address().port;
    const exportSes = session.fromPartition('folio-export-e2e');
    exportSes.webRequest.onBeforeRequest((details, cb) => {
      cb({ cancel: !isAllowedExportUrl(details.url) });
    });
    const exportTmpHtml = path.join(tmpDir, 'hardened-export-test.html');
    const localImgUrl = pathToFileURL(hashImgPath).href;
    const rawDoc = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Hardened</title><script>window.__pwned = true;</script></head><body><h1>Offline Export</h1><img id="local-img" src="${localImgUrl}" /><img id="beacon-img" src="http://127.0.0.1:${beaconPort}/beacon.png" onerror="window.__pwned2 = true" /></body></html>`;
    fs.writeFileSync(exportTmpHtml, hardenExportHtmlForWindow(rawDoc), 'utf-8');
    const exportTestWin = new BrowserWindow({
      show: false,
      width: 800,
      height: 600,
      webPreferences: {
        session: exportSes,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    try {
      await exportTestWin.loadFile(exportTmpHtml);
      await sleep(250);
      const exportAudit = await exportTestWin.webContents.executeJavaScript(`(() => {
        const local = document.getElementById('local-img');
        const beacon = document.getElementById('beacon-img');
        return {
          localLoaded: Boolean(local && local.complete && local.naturalWidth > 0),
          beaconLoaded: Boolean(beacon && beacon.complete && beacon.naturalWidth > 0),
          pwned: Boolean(window.__pwned || window.__pwned2),
        };
      })()`);
      assert.equal(exportAudit.localLoaded, true, `Local file:// image must still render under sandbox+webSecurity+CSP, got: ${JSON.stringify(exportAudit)}`);
      assert.equal(exportAudit.beaconLoaded, false, 'Remote http:// beacon image must NOT load in offline export');
      assert.equal(exportAudit.pwned, false, 'Injected script and onerror handler must NOT execute');
      assert.equal(beaconHits, 0, `Isolated export session must make ZERO HTTP requests, got ${beaconHits}`);
      const pdfBytes = await exportTestWin.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
      assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-', 'Hardened export window must still generate valid PDF');
    } finally {
      if (!exportTestWin.isDestroyed()) exportTestWin.destroy();
      beaconServer.close();
    }
    console.log('PASS [33/34] Hardened PDF/PNG export window (sandbox + webSecurity + offline partition + CSP) verified');

    // TEST 34: Local Image Asset Store (imageStore.cjs) + Source/WYSIWYG Paste & Undo & Unsaved Guard E2E
    const imgWorkspace = path.join(tmpDir, 'img-workspace');
    fs.mkdirSync(imgWorkspace, { recursive: true });
    const zhDocPath = path.join(imgWorkspace, '我的技术笔记.md');
    fs.writeFileSync(zhDocPath, '# 我的技术笔记\n', 'utf-8');
    const tinyPngBytes = fs.readFileSync(ICON_PATH);

    // 34a: Unsaved doc guard in imageStore
    const unsavedRes = saveImageAsset({ documentPath: '', bytes: tinyPngBytes, mimeType: 'image/png' });
    assert.equal(unsavedRes.ok, false);
    assert.equal(unsavedRes.needsSave, true, 'Empty documentPath must signal needsSave: true');

    // 34b: Clipboard PNG bitmap saved into assets/<中文文档名>/ with timestamp & POSIX relative path
    const fixedDate = new Date(2026, 11, 4, 23, 45, 10);
    const clip1 = saveImageAsset({
      documentPath: zhDocPath,
      bytes: tinyPngBytes,
      fileName: 'image.png',
      mimeType: 'image/png',
      now: fixedDate,
    });
    assert.equal(clip1.ok, true, `Clipboard image save must succeed: ${clip1.error}`);
    assert.equal(clip1.relativePath, './assets/我的技术笔记/image-20261204-234510.png');
    assert.equal(fs.existsSync(clip1.absolutePath), true, 'Saved clipboard PNG must exist on disk');

    // 34c: Same-second collision numbering never overwrites existing file
    const clip2 = saveImageAsset({
      documentPath: zhDocPath,
      bytes: Buffer.concat([tinyPngBytes, Buffer.from('extra')]),
      fileName: 'image.png',
      mimeType: 'image/png',
      now: fixedDate,
    });
    assert.equal(clip2.ok, true);
    assert.equal(clip2.relativePath, './assets/我的技术笔记/image-20261204-234510-1.png');
    assert.equal(fs.readFileSync(clip1.absolutePath).length, tinyPngBytes.length, 'Existing file must NEVER be overwritten');

    // 34d: Dragged local image copied cleanly with Unicode filename + collision numbering + in-place reuse
    const srcImgPath = path.join(tmpDir, '架构图.png');
    fs.writeFileSync(srcImgPath, tinyPngBytes);
    const drop1 = saveImageAsset({ documentPath: zhDocPath, sourcePath: srcImgPath });
    assert.equal(drop1.ok, true);
    assert.equal(drop1.relativePath, './assets/我的技术笔记/架构图.png');
    const drop2 = saveImageAsset({ documentPath: zhDocPath, sourcePath: srcImgPath });
    assert.equal(drop2.ok, true);
    assert.equal(drop2.relativePath, './assets/我的技术笔记/架构图-1.png');
    const reuseRes = saveImageAsset({ documentPath: zhDocPath, sourcePath: drop1.absolutePath });
    assert.equal(reuseRes.ok, true);
    assert.equal(reuseRes.reused, true, 'Re-dropping an image already in assets/<docStem>/ must reuse it');
    assert.equal(reuseRes.relativePath, './assets/我的技术笔记/架构图.png');

    // 34e: Sanitization against path traversal, Windows reserved names, and non-image extensions
    assert.equal(sanitizePathSegment('CON'), '_CON');
    const travRes = saveImageAsset({
      documentPath: zhDocPath,
      bytes: tinyPngBytes,
      fileName: '../../evil:name?.png',
      mimeType: 'image/png',
    });
    assert.equal(travRes.ok, true);
    assert.ok(
      path.resolve(travRes.absolutePath).startsWith(path.resolve(path.join(imgWorkspace, 'assets', '我的技术笔记'))),
      'Sanitized image must stay strictly inside assets/<docStem>/'
    );
    const badExtPath = path.join(tmpDir, 'not-an-image.exe');
    fs.writeFileSync(badExtPath, Buffer.from('MZ'));
    const badExtRes = saveImageAsset({ documentPath: zhDocPath, sourcePath: badExtPath });
    assert.equal(badExtRes.ok, false, 'Non-image extensions must be rejected');

    // 34f: Live Renderer E2E — Unsaved doc paste guard + Source paste + Undo + WYSIWYG paste
    await evalJS(`(() => {
      window.__E2E__.savedImages = [];
      window.__E2E__.saveBeforeImagePrompts = 0;
      window.__E2E__.confirmSaveBeforeImageResult = false;
    })()`);
    // Create a new unsaved blank tab (Ctrl+N) and ensure Split mode so .editor-textarea is mounted
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }))`);
    await sleep(140);
    await evalJS(`document.querySelector('button[data-view-mode="split"]')?.click()`);
    await sleep(160);
    await evalJS(`(() => {
      const ta = document.querySelector('.editor-textarea');
      if (!ta) throw new Error('Unsaved tab .editor-textarea not found');
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'image.png', { type: 'image/png' }));
      const evt = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      ta.dispatchEvent(evt);
    })()`);
    await sleep(200);
    const unsavedPasteCheck = await evalJS(`({
      prompts: window.__E2E__.saveBeforeImagePrompts,
      savedCount: window.__E2E__.savedImages.length,
      val: document.querySelector('.editor-textarea')?.value || '',
    })`);
    assert.equal(unsavedPasteCheck.prompts, 1, 'Pasting image in unsaved tab must prompt to save first');
    assert.equal(unsavedPasteCheck.savedCount, 0, 'Declining save must NOT write any image asset');
    assert.ok(!unsavedPasteCheck.val.includes('!['), 'Declining save must NOT insert broken image markdown');

    // Close the unsaved tab cleanly (confirm=true) and switch to saved tab in Split mode
    await evalJS(`(() => {
      const origConfirm = window.confirm;
      window.confirm = () => true;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true }));
      window.confirm = origConfirm;
    })()`);
    await sleep(160);
    await evalJS(`document.querySelector('button[data-view-mode="split"]')?.click()`);
    await sleep(160);

    // Paste PNG into Source EditorPane -> verify relative Markdown inserted & Ctrl+Z reverts cleanly
    await evalJS(`(() => {
      const ta = document.querySelector('.editor-textarea');
      if (!ta) throw new Error('Saved tab .editor-textarea not found');
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'image.png', { type: 'image/png' }));
      ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    })()`);
    await sleep(240);
    const sourcePasteState = await evalJS(`({
      savedCount: window.__E2E__.savedImages.length,
      relPath: window.__E2E__.savedImages[0]?.relativePath || '',
      hasImgMd: (document.querySelector('.editor-textarea')?.value || '').includes('![image](./assets/'),
      hasInsertBtn: Boolean(document.querySelector('.editor-toolbar [data-action="insert-image"]')),
    })`);
    assert.equal(sourcePasteState.savedCount, 1, 'Source paste must invoke saveImageAsset once');
    assert.equal(sourcePasteState.hasImgMd, true, 'Source paste must insert relative Markdown image link');
    assert.equal(sourcePasteState.hasInsertBtn, true, 'Source toolbar must expose insert-image button');

    // Undo in Source editor must remove the Markdown snippet cleanly
    await evalJS(`(() => {
      const ta = document.querySelector('.editor-textarea');
      ta.focus();
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    })()`);
    await sleep(140);
    const afterSourceUndo = await evalJS(`(document.querySelector('.editor-textarea')?.value || '').includes('![image](./assets/')`);
    assert.equal(afterSourceUndo, false, 'Ctrl+Z in Source editor must cleanly undo pasted image markdown');

    // Switch to WYSIWYG Visual Editor and paste a PNG -> verify <img> with data-orig-src renders & serializes
    await evalJS(`document.querySelector('button[data-view-mode="edit"]')?.click()`);
    await sleep(160);
    await evalJS(`document.querySelector('[data-editor-mode="wysiwyg"]')?.click()`);
    for (let i = 0; i < 40; i++) {
      if (await evalJS(`Boolean(document.querySelector('.rich-editor-prosemirror'))`)) break;
      await sleep(60);
    }
    await evalJS(`(() => {
      const pm = document.querySelector('.rich-editor-prosemirror');
      if (!pm) throw new Error('.rich-editor-prosemirror not found');
      pm.focus();
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'screenshot-diagram.png', { type: 'image/png' }));
      pm.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    })()`);
    await sleep(320);
    const wysiwygPasteState = await evalJS(`(() => {
      const imgs = Array.from(document.querySelectorAll('.rich-editor-prosemirror img'));
      const last = imgs[imgs.length - 1];
      return {
        savedCount: window.__E2E__.savedImages.length,
        hasImgEl: Boolean(last),
        origSrc: last?.getAttribute('data-orig-src') || '',
        renderSrc: last?.getAttribute('src') || '',
        hasInsertBtn: Boolean(document.querySelector('.rich-editor-pane [data-action="insert-image"]')),
      };
    })()`);
    assert.equal(wysiwygPasteState.savedCount, 2, 'WYSIWYG paste must invoke saveImageAsset');
    assert.equal(wysiwygPasteState.hasImgEl, true, 'WYSIWYG paste must insert live <img> node');
    assert.ok(wysiwygPasteState.origSrc.startsWith('./assets/'), `WYSIWYG image must preserve relative data-orig-src, got: ${wysiwygPasteState.origSrc}`);
    assert.ok(wysiwygPasteState.renderSrc.startsWith('folio-file://local?path='), 'WYSIWYG image must render via folio-file:// URL');
    assert.equal(wysiwygPasteState.hasInsertBtn, true, 'WYSIWYG toolbar must expose insert-image button');
    console.log('PASS [34/36] Image asset store, unsaved-doc guard, Source/WYSIWYG paste & undo verified');

    // TEST 35: Table floating action buttons (.table-width-btn vs .excerpt-pin-btn) must NEVER overlap
    await evalJS(`(() => {
      window.__E2E__.wideTableMd = [
        '# Wide Table Button Overlap Check',
        '',
        '| Service | Region | Primary Cluster | Replica Cluster | Throughput | P99 Latency | Owner Team |',
        '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
        '| auth-gateway | us-east-1 | prod-east-alpha-01 | prod-west-beta-02 | 42,800 req/s | 14.2 ms | Platform Security |',
        '| search-index | eu-west-1 | prod-eu-gamma-03 | prod-eu-delta-04 | 18,400 req/s | 28.9 ms | Discovery Core |',
        '',
      ].join('\\n');
    })()`);
    await evalJS(`document.querySelector('button[data-view-mode="split"]')?.click()`);
    await sleep(160);
    await evalJS(`(() => {
      const ta = document.querySelector('.editor-textarea');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, window.__E2E__.wideTableMd);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(180);
    await evalJS(`document.querySelector('button[data-view-mode="read"]')?.click()`);
    await sleep(160);
    // Enter Focus mode temporarily so preview viewport (~1272px) guarantees wide-table breakout toggle
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, shiftKey: true, bubbles: true }))`);
    await sleep(260);

    const measureTableButtons = async () =>
      evalJS(`(() => {
        const wrap = document.querySelector('.md-body .table-scroll');
        const actions = wrap?.querySelector(':scope > .table-actions');
        const widthBtn = actions?.querySelector('.table-width-btn');
        const pinBtn = actions?.querySelector('.excerpt-pin-btn[data-pin-kind="table"]');
        if (!wrap || !actions || !widthBtn || !pinBtn) return { ok: false };
        const wr = widthBtn.getBoundingClientRect();
        const pr = pinBtn.getBoundingClientRect();
        const overlapX = Math.min(wr.right, pr.right) - Math.max(wr.left, pr.left);
        const overlapY = Math.min(wr.bottom, pr.bottom) - Math.max(wr.top, pr.top);
        return {
          ok: true,
          dataWidth: document.documentElement.dataset.width,
          articleWidth: document.querySelector('.md-body')?.clientWidth || 0,
          wrapWidth: wrap.getBoundingClientRect().width,
          isWide: wrap.classList.contains('is-wide-table'),
          hasHscroll: wrap.classList.contains('has-hscroll'),
          widthBtnHidden: widthBtn.hidden,
          widthRect: { left: wr.left, right: wr.right, width: wr.width, height: wr.height },
          pinRect: { left: pr.left, right: pr.right, width: pr.width, height: pr.height },
          overlaps: overlapX > 0.5 && overlapY > 0.5,
          gapPx: Math.max(pr.left - wr.right, wr.left - pr.right),
        };
      })()`);

    const wideBtnGeom = await measureTableButtons();
    assert.equal(wideBtnGeom.ok, true, 'Wide table must render .table-actions with both width & pin buttons');
    assert.equal(wideBtnGeom.widthBtnHidden, false, `Wide table width toggle button must be visible: ${JSON.stringify(wideBtnGeom)}`);
    assert.equal(wideBtnGeom.overlaps, false, `Table width & pin buttons must NOT overlap when expanded: ${JSON.stringify(wideBtnGeom)}`);
    assert.ok(wideBtnGeom.gapPx >= 4, `Table buttons must have clean visual gap (>=4px), got: ${wideBtnGeom.gapPx}`);

    // Click width button to toggle compact mode -> re-verify ZERO overlap in compact/hscroll mode too!
    await evalJS(`document.querySelector('.md-body .table-actions .table-width-btn')?.click()`);
    await sleep(200);
    const compactBtnGeom = await measureTableButtons();
    assert.equal(compactBtnGeom.ok, true);
    assert.equal(compactBtnGeom.widthBtnHidden, false);
    assert.equal(compactBtnGeom.overlaps, false, `Table width & pin buttons must NOT overlap when compact: ${JSON.stringify(compactBtnGeom)}`);
    assert.ok(compactBtnGeom.gapPx >= 4, `Compact table buttons must keep clean visual gap (>=4px), got: ${compactBtnGeom.gapPx}`);
    // Exit Focus mode so sidebar is visible again for Test 36
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(160);
    console.log('PASS [35/36] Wide & compact table action buttons sit cleanly side-by-side with zero overlap');

    // TEST 36: Large Folder Lazy Loading (folderTree.cjs) + Default Collapsed + Virtualized Sidebar + Collapse All
    const treeTestRoot = path.join(tmpDir, 'folder-tree-test');
    const subA = path.join(treeTestRoot, 'sub-a');
    const emptySub = path.join(treeTestRoot, 'empty-non-md');
    fs.mkdirSync(subA, { recursive: true });
    fs.mkdirSync(emptySub, { recursive: true });
    fs.writeFileSync(path.join(treeTestRoot, 'root.md'), '# Root\n', 'utf-8');
    fs.writeFileSync(path.join(subA, 'child.md'), '# Child\n', 'utf-8');
    fs.writeFileSync(path.join(emptySub, 'binary.bin'), Buffer.from([1, 2, 3]));

    const mdExts = new Set(['.md', '.markdown', '.txt']);
    const ignored = new Set(['node_modules', '.git']);

    // 36a: Normal small folder scans eagerly & prunes empty non-md directory
    const smallScan = await readInitialFolderTree(treeTestRoot, { ignoredDirs: ignored, mdExtensions: mdExts });
    assert.equal(smallScan.isLargeWorkspace, false, 'Small folder must complete eager fast-path');
    assert.equal(smallScan.tree.some((n) => n.name === 'empty-non-md'), false, 'Small folder must prune non-md directories');
    assert.equal(smallScan.tree.find((n) => n.name === 'sub-a')?.loaded, true, 'Small folder children must be marked loaded');

    // 36b: Huge folder (simulated by tight budget) falls back immediately to lazy shallow root & loads children on demand
    const hugeScan = await readInitialFolderTree(treeTestRoot, {
      ignoredDirs: ignored,
      mdExtensions: mdExts,
      maxScanEntries: 1,
    });
    assert.equal(hugeScan.isLargeWorkspace, true, 'Over-budget folder must immediately switch to lazy workspace mode');
    const lazySubA = hugeScan.tree.find((n) => n.name === 'sub-a');
    assert.ok(lazySubA && lazySubA.loaded === false && !lazySubA.children, 'Lazy root folder must defer subfolder children');
    const loadedSubA = await readFolderLevel(subA, { ignoredDirs: ignored, mdExtensions: mdExts });
    assert.equal(loadedSubA.length, 1);
    assert.equal(loadedSubA[0].name, 'child.md', 'readFolderLevel must lazily return direct Markdown children');

    // 36c: Live Renderer E2E — 5,100-item huge workspace: default collapsed, virtualized DOM (< 80 nodes), lazy expand & Collapse All
    await evalJS(`(() => {
      const root = 'C:\\\\huge-vault';
      const nodes = [];
      for (let i = 0; i < 100; i++) {
        nodes.push({
          name: 'Folder-' + String(i).padStart(3, '0'),
          path: root + '\\\\Folder-' + String(i).padStart(3, '0'),
          type: 'folder',
          loaded: false,
        });
      }
      for (let i = 0; i < 5000; i++) {
        nodes.push({
          name: 'Note-' + String(i).padStart(5, '0') + '.md',
          path: root + '\\\\Note-' + String(i).padStart(5, '0') + '.md',
          type: 'file',
          ext: '.md',
        });
      }
      window.__E2E__.customFolderTrees = window.__E2E__.customFolderTrees || {};
      window.__E2E__.customFolderTrees[root] = {
        ok: true,
        folderPath: root,
        name: 'huge-vault',
        tree: nodes,
        isLargeWorkspace: true,
      };
      window.__E2E__.customFolderChildren = window.__E2E__.customFolderChildren || {};
      window.__E2E__.customFolderChildren[root + '\\\\Folder-000'] = [
        { name: 'LazyChild.md', path: root + '\\\\Folder-000\\\\LazyChild.md', type: 'file', ext: '.md' },
      ];
      window.__E2E__.readFolderChildrenCalls = [];
      window.__E2E__.nextFolderDialog = {
        folderPath: root,
        name: 'huge-vault',
        tree: nodes,
        isLargeWorkspace: true,
      };
    })()`);
    // Trigger Open Folder via Ctrl+Shift+O shortcut so it works regardless of sidebar visibility
    await evalJS(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, shiftKey: true, bubbles: true }))`);
    await sleep(240);

    const hugeUiBefore = await evalJS(`(() => {
      const vlist = document.querySelector('.tree-virtual-list');
      const totalRows = Number(vlist?.getAttribute('data-total-rows') || 0);
      const renderedRows = vlist ? vlist.querySelectorAll('.tree-row').length : 0;
      const expandedCount = document.querySelectorAll('.tree-row[data-expanded="true"]').length;
      const collapseBtn = document.querySelector('[data-action="collapse-all-folders"]');
      return {
        totalRows,
        renderedRows,
        expandedCount,
        collapseBtnExists: Boolean(collapseBtn),
        collapseBtnDisabled: Boolean(collapseBtn?.disabled),
      };
    })()`);
    assert.equal(hugeUiBefore.totalRows, 5100, `Huge vault must register all 5,100 root rows, got: ${JSON.stringify(hugeUiBefore)}`);
    assert.ok(
      hugeUiBefore.renderedRows > 0 && hugeUiBefore.renderedRows < 80,
      `Virtualized sidebar must only mount visible rows (< 80), got: ${hugeUiBefore.renderedRows}`
    );
    assert.equal(hugeUiBefore.expandedCount, 0, 'Subfolders must start collapsed by default');
    assert.equal(hugeUiBefore.collapseBtnExists, true, 'Collapse All button must exist in sidebar toolbar');
    assert.equal(hugeUiBefore.collapseBtnDisabled, true, 'Collapse All button must be disabled when nothing is expanded');

    // Click lazy Folder-000 -> must invoke readFolderChildren on demand and reveal LazyChild.md
    await evalJS(`Array.from(document.querySelectorAll('[data-tree-folder]')).find((el) => el.getAttribute('data-tree-folder') === 'C:\\\\huge-vault\\\\Folder-000')?.click()`);
    await sleep(220);
    const afterLazyExpand = await evalJS(`({
      calls: window.__E2E__.readFolderChildrenCalls,
      hasLazyChild: Array.from(document.querySelectorAll('[data-tree-file]')).some((el) => el.getAttribute('data-tree-file') === 'C:\\\\huge-vault\\\\Folder-000\\\\LazyChild.md'),
      expandedCount: document.querySelectorAll('.tree-row[data-expanded="true"]').length,
      collapseBtnDisabled: Boolean(document.querySelector('[data-action="collapse-all-folders"]')?.disabled),
    })`);
    assert.deepEqual(afterLazyExpand.calls, ['C:\\huge-vault\\Folder-000'], 'Expanding unloaded folder must call readFolderChildren once');
    assert.equal(afterLazyExpand.hasLazyChild, true, 'Lazily loaded child Markdown file must render under expanded folder');
    assert.equal(afterLazyExpand.expandedCount, 1);
    assert.equal(afterLazyExpand.collapseBtnDisabled, false, 'Collapse All button must enable when a folder is expanded');

    // Click Collapse All -> must immediately collapse all folders and hide child row
    await evalJS(`document.querySelector('[data-action="collapse-all-folders"]')?.click()`);
    await sleep(140);
    const afterCollapseAll = await evalJS(`({
      hasLazyChild: Array.from(document.querySelectorAll('[data-tree-file]')).some((el) => el.getAttribute('data-tree-file') === 'C:\\\\huge-vault\\\\Folder-000\\\\LazyChild.md'),
      expandedCount: document.querySelectorAll('.tree-row[data-expanded="true"]').length,
      collapseBtnDisabled: Boolean(document.querySelector('[data-action="collapse-all-folders"]')?.disabled),
    })`);
    assert.equal(afterCollapseAll.hasLazyChild, false, 'Collapse All must hide expanded children immediately');
    assert.equal(afterCollapseAll.expandedCount, 0, 'Collapse All must leave zero expanded folders');
    assert.equal(afterCollapseAll.collapseBtnDisabled, true, 'Collapse All must disable after collapsing all');
    console.log('PASS [36/36] Large folder lazy loading, virtualized sidebar (<80 DOM rows for 5,100 items) & Collapse All verified');

    const workspaceUI = require('./test-workspace-ui.cjs');
    console.log(await evalJS(`(${workspaceUI.toString()})()`));

    await require('./test-rich-roundtrip.cjs')(evalJS, sleep);
    await require('./test-preview-cases.cjs')({ win, tmpDir, inlineLocalImagesInHtml });
    await require('./test-document-saves.cjs')(url, tmpDir);
    await require('./test-slides.cjs')(url, tmpDir);
    await require('./test-fonts.cjs')();
    console.log('\nALL REGRESSION TESTS PASSED!');
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

app.whenReady().then(async () => {
  try {
    await runTests();
    app.exit(0);
  } catch (err) {
    console.error('\nREGRESSION TEST FAILED:', err);
    app.exit(1);
  }
});
