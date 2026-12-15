// Runs inside the same renderer as the Electron regression suite.
module.exports = async function workspaceUI() {
  const api = window.folioAPI;
  const original = { ...api };
  const $ = (selector) => document.querySelector(selector);
  const check = (value, description) => { if (!value) throw new Error(description); };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (condition, description) => {
    for (let i = 0; i < 120; i++) {
      if (condition()) return;
      await sleep(25);
    }
    throw new Error(description);
  };
  const input = (value) => {
    const el = $('.sidebar-search-input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const root = 'C:/workspace';
  const dir = (name) => ({ name, path: root + '/' + name, type: 'folder', loaded: false });
  const file = (name) => ({ name, path: root + '/A/B/' + name, type: 'file' });
  const data = { ok: true, folderPath: root, name: 'workspace', isLargeWorkspace: true, tree: [dir('A'), dir('C')] };
  const open = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, shiftKey: true, bubbles: true }));
  const refresh = () => $('[data-action="refresh-folder"]').click();
  let denied = true;
  let name = 'before.md';
  const reads = [];
  try {
    api.openFolderDialog = async () => data;
    api.readFolderTree = async () => data;
    api.readFolderChildren = async (path) => {
      reads.push(path);
      if (denied) return { ok: false, error: 'EACCES' };
      return { ok: true, children: path.endsWith('/A') ? [dir('A/B')] : [file(name)] };
    };
    open();
    await until(() => $('[data-tree-folder="C:/workspace/A"]'), 'Open synthetic workspace');
    $('[data-tree-folder="C:/workspace/A"]').click();
    await until(() => $('[data-action="retry-folder"]'), 'Failed branch needs a retry action');
    check($('[data-tree-folder="C:/workspace/C"]'), 'Failed branch hid its sibling');
    denied = false;
    $('[data-action="retry-folder"]').click();
    await until(() => $('[data-tree-folder="C:/workspace/A/B"]'), 'Retry must recover');
    $('[data-tree-folder="C:/workspace/A/B"]').click();
    await until(() => $('[data-tree-file$="before.md"]'), 'Expand nested directory');
    name = 'after.md';
    reads.length = 0;
    refresh();
    await until(() => $('[data-tree-file$="after.md"]'), 'Same-root refresh did not reload the nested branch');
    check(!$('[data-tree-file$="before.md"]') && reads.join('|') === root + '/A|' + root + '/A/B', 'Refresh read collapsed folders or kept stale files');
    api.readFolderTree = async () => ({ ok: false, error: 'ENOENT' });
    refresh();
    await until(() => $('[data-action="retry-root"]'), 'Root read failure must be visible');
    check($('[data-tree-file$="after.md"]'), 'Failed refresh lost the old tree');
    api.readFolderTree = async () => data;
    $('[data-action="retry-root"]').click();
    await until(() => !$('[data-action="retry-root"]') && $('[data-tree-file$="after.md"]'), 'Root retry failed');

    // Filtered ancestors can be visually expanded without changing the normal tree.
    const parent = { ...dir('X'), loaded: true, children: [{ ...dir('X/target'), name: 'target' }] };
    api.openFolderDialog = async () => ({ ...data, tree: [parent, ...data.tree] });
    const oldRead = api.readFolderChildren;
    api.readFolderChildren = (path) => path.endsWith('/X/target')
      ? Promise.resolve({ ok: true, children: [{ type: 'file', name: 'note.md', path: path + '/note.md' }] })
      : oldRead(path);
    open();
    await until(() => $('[data-tree-folder$="/X"]'), 'New branch missing');
    input('target');
    await until(() => $('[data-tree-folder$="/X/target"]'), 'Filtered child missing');
    $('[data-tree-folder$="/X/target"]').click();
    await until(() => $('[data-tree-file$="note.md"]'), 'Filter left an unread child under a collapsed ancestor');
    input('');
    await until(() => $('[data-tree-file$="after.md"]'), 'Original branch not restored');
    check(!$('[data-tree-folder$="/X/target"]'), 'Filter changed normal expansion');
    api.openFolderDialog = async () => data;
    api.readFolderChildren = oldRead;

    const searches = [];
    const cancelled = [];
    let resolvePending;
    const opened = [];
    api.readFile = async (path) => {
      opened.push(path);
      return { ok: true, filePath: path, name: '手册.md', dir: root, content: '# Guide', encoding: 'utf-8', lineEnding: '\n', mtimeMs: 1 };
    };
    api.searchFolderContent = async (path, query, opts) => {
      searches.push({ path, query, ...opts });
      if (opts.mode === 'content') return new Promise((resolve) => { resolvePending = resolve; });
      const files = ['A', 'C'].map((sub) => ({
        fileName: '手册.md', relPath: sub + '/手册.md', filePath: path + '/' + sub + '/手册.md', matches: [],
      }));
      return { ok: true, files, query, totalMatches: files.length, truncated: true };
    };
    api.cancelFolderSearch = async (id) => { cancelled.push(id); };
    input('手册');
    await until(() => $('[data-action="search-all-filenames"]'), 'Partial filename scope missing');
    check(!searches.length, 'Typing started a disk scan in local filter mode');
    $('[data-action="search-all-filenames"]').click();
    await until(() => document.querySelectorAll('.sidebar-match-file').length === 2, 'Expected two filename matches');
    check(searches[0].mode === 'filename' && searches[0].requestId, 'Wrong filename search contract');
    for (const button of document.querySelectorAll('.sidebar-match-file')) {
      check(button.textContent.includes(button.title), 'Duplicate filenames require visible relative paths');
      button.click();
    }
    await until(() => opened.length === 2, 'Clicking filename results must open both files');
    check(opened.join('|') === root + '/A/手册.md|' + root + '/C/手册.md', 'Opened incorrect file');
    check($('.sidebar-content-summary div'), 'Missing partial result hint');
    refresh();
    await until(() => searches.length === 2, 'Manual refresh left stale filename results');
    check(searches[0].requestId !== searches[1].requestId, 'Refresh reused a search ID');
    input('');
    await until(() => $('[data-tree-file$="after.md"]'), 'Clearing filter lost previous expansion');
    $('[data-sidebar-search-mode="content"]').click();
    input('pending');
    await until(() => resolvePending, 'Content search did not start');
    input('');
    await until(() => cancelled.includes(searches.at(-1).requestId), 'Clearing query did not cancel background search');
    resolvePending({ ok: false, error: 'stale', files: [] });
    await sleep(50);
    check(!$('.sidebar-body [role="alert"]'), 'Stale error surfaced after cancellation');

    // Delay one branch across a refresh of the SAME path, where comparing
    // paths alone cannot distinguish the obsolete response.
    let releaseBranch;
    api.readFolderChildren = () => new Promise((resolve) => { releaseBranch = resolve; });
    const oldChild = root + '/C';
    $('[data-tree-folder="C:/workspace/C"]').click();
    await until(() => releaseBranch, 'Old child request did not start');
    api.readFolderChildren = async (path) => ({
      ok: true, children: path === oldChild ? [{ ...file('fresh.md'), path: oldChild + '/fresh.md' }] : [],
    });
    refresh();
    await until(() => $('[data-tree-file$="fresh.md"]'), 'Refresh blocked by one old read');
    releaseBranch({ ok: true, children: [{ ...file('obsolete.md'), path: oldChild + '/obsolete.md' }] });
    await sleep(60);
    check($('[data-tree-file$="fresh.md"]') && !$('[data-tree-file$="obsolete.md"]'), 'Stale child applied after refresh');

    // Exercise the queue with six open branches. Hold the first four,
    // then collapse one queued folder before releasing the others.
    const many = { ...data, tree: Array.from({ length: 6 }, (_, i) => dir('batch-' + i)) };
    api.openFolderDialog = async () => many;
    const queued = [];
    let concurrent = 0;
    let peak = 0;
    api.readFolderChildren = async (path) => {
      peak = Math.max(peak, ++concurrent);
      await new Promise((resume) => queued.push({ path, resume }));
      concurrent--;
      return { ok: true, children: [] };
    };
    open();
    await until(() => $('[data-tree-folder$="/batch-5"]'), 'Batch tree missing');
    for (const row of document.querySelectorAll('[data-tree-folder]')) row.click();
    await until(() => queued.length >= 4 && document.querySelectorAll('[data-expanded="true"]').length === 6, 'Opening 6 folders');
    check(peak === 4, 'More than 4 concurrent reads');
    $('[data-tree-folder$="/batch-5"]').click();
    await until(() => $('[data-tree-folder$="/batch-5"]').dataset.expanded === 'false', 'Collapse queued folder');
    for (const task of queued) task.resume();
    await until(() => queued.length === 5, 'Queue did not resume');
    queued[4].resume();
    await until(() => !$('.tree-row-loading'), 'Stuck loading row');
    check(!queued.some((task) => task.path.endsWith('batch-5')), 'Read a collapsed folder');
    check(peak === 4, 'Concurrent read limit exceeded');

    let finish;
    api.readFolderTree = () => new Promise((resolve) => { finish = resolve; });
    refresh();
    await until(() => finish, 'Refresh did not start');
    api.openFolderDialog = async () => ({ ...data, folderPath: 'D:/other', name: 'other', tree: [] });
    open();
    await until(() => $('.folder-badge')?.title === 'D:/other', 'Could not switch roots');
    finish(data);
    await sleep(80);
    check($('.folder-badge')?.title === 'D:/other', 'Late root response overwrote current workspace');
    return 'PASS workspace retry, nested refresh, filename scope, cancellation and stale responses';
  } finally {
    Object.assign(api, original);
  }
};
