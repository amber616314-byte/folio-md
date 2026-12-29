import type { BuiltInThemeId, ContentWidth, FontStyle, Language } from '../types';

export function isValidLanguage(value: unknown): value is Language {
  return value === 'zh-CN' || value === 'en';
}

export function getQueryLanguageOverride(): Language | null {
  if (typeof window === 'undefined') return null;
  try {
    const param = new URLSearchParams(window.location.search).get('lang')?.toLowerCase();
    if (!param) return null;
    if (param === 'en' || param.startsWith('en-')) return 'en';
    if (param === 'zh' || param === 'cn' || param.startsWith('zh-')) return 'zh-CN';
  } catch {
    // ignore URL parsing issues
  }
  return null;
}

export function detectDefaultLanguage(): Language {
  if (typeof navigator === 'undefined') return 'en';
  const navLang = (navigator.languages?.[0] || navigator.language || 'en').toLowerCase();
  return navLang.startsWith('zh') ? 'zh-CN' : 'en';
}

export function resolveInitialLanguage(stored?: unknown): Language {
  const override = getQueryLanguageOverride();
  if (override) return override;
  if (isValidLanguage(stored)) return stored;
  return detectDefaultLanguage();
}

export interface Messages {
  common: {
    untitled: string;
    untitledMd: string;
    welcomeTitle: string;
    documents: string;
    openDocuments: string;
    unsaved: string;
    save: string;
    close: string;
    closeTabTitle: string;
    cancel: string;
    confirm: string;
    refresh: string;
    copy: string;
    copied: string;
    zoom: string;
  };
  modes: {
    read: string;
    readTitle: string;
    split: string;
    splitTitle: string;
    edit: string;
    editTitle: string;
    slides: string;
    slidesTitle: string;
    viewModeAria: string;
    visual: string;
    visualTitle: string;
    source: string;
    sourceTitle: string;
    editorModeAria: string;
  };
  topbar: {
    expandSidebar: string;
    collapseSidebar: string;
    findTitle: string;
    exportTitle: string;
    exportPdf: string;
    exportHtml: string;
    exportPng: string;
    saveAsMd: string;
    appearanceTitle: string;
    enterFocus: string;
    exitFocus: string;
    outlineTitle: string;
    saveCurrentTitle: string;
    unsavedChanges: string;
  };
  appearance: {
    settingsTitle: string;
    tabs: {
      appearance: string;
      typography: string;
      general: string;
    };
    paperAndTheme: string;
    themes: Record<BuiltInThemeId, string>;
    customThemes: string;
    importTheme: string;
    copyAiThemePrompt: string;
    removeCustomThemeTitle: string;
    customThemeHint: string;
    typographyFont: string;
    fonts: Record<FontStyle, string>;
    selectLocalFont: string;
    loadingLocalFonts: string;
    localFontsError: string;
    noLocalFonts: string;
    retryLocalFonts: string;
    missingLocalFont: (family: string) => string;
    fontSize: string;
    decreaseFont: string;
    increaseFont: string;
    readingWidth: string;
    widths: Record<ContentWidth, string>;
    language: string;
    langZh: string;
    langEn: string;
    editorMode: string;
    editorVisual: string;
    editorSource: string;
    shortcutsTitle: string;
    shortcutPalette: string;
    shortcutPin: string;
    shortcutFocus: string;
    shortcutSettings: string;
  };
  sidebar: {
    files: string;
    outline: string;
    newFileInFolder: string;
    collapseAllFolders: string;
    switchFolder: string;
    loadingFolder: string;
    folderReadError: string;
    retry: string;
    loadedOnly: string;
    noLoadedMatches: string;
    searchAllNames: string;
    filterLoaded: string;
    searchingNames: string;
    filenameCount: (count: number) => string;
    newFilePlaceholder: string;
    filterPlaceholder: string;
    contentSearchPlaceholder: string;
    searchModeFiles: string;
    searchModeContent: string;
    searchingContent: string;
    contentSearchFailed: string;
    partialSearchResults: string;
    partialSearchEmpty: string;
    noContentMatches: string;
    contentMatchSummary: (files: number, matches: number) => string;
    noMatchingDocs: string;
    noMarkdownInFolder: string;
    noFolderOpen: string;
    dropHint: string;
    openFolder: string;
    openDocument: string;
    recent: string;
    clearRecent: string;
    removeRecentTitle: string;
    noOutline: string;
    open: string;
    openFileTitle: string;
    newBtn: string;
    newDocTitle: string;
  };
  outline: {
    title: string;
    ariaLabel: string;
  };
  find: {
    placeholder: string;
    prevTitle: string;
    nextTitle: string;
    closeTitle: string;
  };
  status: {
    revealTooltip: (path: string) => string;
    liveWatchTooltip: string;
    sampleDoc: string;
    draft: string;
    wordCount: (count: number) => string;
    readingTime: (minutes: number) => string;
    updateAvailable: (version: string) => string;
    updateDownloading: (percent: number) => string;
    updateVerifying: string;
    updateRestartInstall: (version: string) => string;
    updateDownloadFailed: string;
    pinnedExcerpts: (count: number) => string;
    pinnedExcerptsTitle: string;
  };
  editor: {
    sourceAria: string;
    richAria: string;
    sourcePlaceholder: string;
    richPlaceholder: string;
    loadingRichEditor: string;
    undo: string;
    redo: string;
    h1: string;
    h2: string;
    h3: string;
    bold: string;
    boldPlaceholder: string;
    italic: string;
    italicPlaceholder: string;
    strike: string;
    inlineCode: string;
    insertLink: string;
    insertImage: string;
    linkPlaceholder: string;
    editLink: string;
    blockquote: string;
    bulletList: string;
    orderedList: string;
    taskList: string;
    codeBlock: string;
    codePlaceholder: string;
    hr: string;
    insertTable: string;
    insertTable3x3: string;
    tableCol1: string;
    tableCol2: string;
    tableCol3: string;
    tableCell: string;
    insertMath: string;
    insertMermaid: string;
    mermaidStart: string;
    mermaidProcess: string;
    mermaidDone: string;
    addRow: string;
    addRowTitle: string;
    deleteRow: string;
    deleteRowTitle: string;
    addCol: string;
    addColTitle: string;
    deleteCol: string;
    deleteColTitle: string;
    deleteTableTitle: string;
    linkUrlPlaceholder: string;
    applyLink: string;
    removeLink: string;
  };
  preview: {
    ariaLabel: string;
    mermaidLightboxTitle: string;
    mermaidRendering: string;
    mermaidErrorPrefix: string;
    copyCodeTitle: string;
    copySourceTitle: string;
    zoomDiagramTitle: string;
    zoomInTitle: string;
    zoomOutTitle: string;
    zoomFit: string;
    zoomActual: string;
    zoomHint: string;
    tableCompact: string;
    tableExpand: string;
    pinToDesktop: string;
    pinToDesktopTitle: string;
    pinSelection: string;
    alerts: Record<'note' | 'tip' | 'important' | 'warning' | 'caution', string>;
  };
  pin: {
    title: string;
    count: (n: number) => string;
    alwaysOnTop: string;
    unpinTop: string;
    opacityTitle: (percent: number) => string;
    collapse: string;
    expand: string;
    hide: string;
    clearAll: string;
    removeItem: string;
    empty: string;
    backToSource: string;
    readOnlyHint: string;
    kindLabels: Record<'code' | 'table' | 'math' | 'mermaid' | 'alert' | 'selection', string>;
  };
  palette: {
    placeholder: string;
    noResults: string;
    groupOpenTabs: string;
    groupFolderDocs: string;
    groupRecent: string;
    groupActions: string;
    groupAppearance: string;
    openFile: string;
    openFolder: string;
    newDoc: string;
    searchFolderContent: string;
    togglePinWindow: string;
    toggleFocusMode: string;
    openSettings: string;
    switchThemePrefix: string;
    switchModePrefix: string;
    switchLanguage: string;
    footerHint: string;
  };
  conflict: {
    message: string;
    reload: string;
    reloaded: string;
    reloadCancelled: string;
    recovery: (path: string) => string;
    keepLocal: string;
    saveDraft: string;
    chooseOtherPath: string;
    confirmOverwrite: (title: string) => string;
  };
  encoding: {
    bannerGb18030: string;
    bannerUnknown: string;
    saveAsUtf8: string;
    dismiss: string;
    confirmConvert: (title: string, encoding: string) => string;
  };
  drop: {
    title: string;
    subtitle: string;
  };
  toasts: {
    cannotOpenFile: string;
    folderRefreshed: string;
    createFailed: string;
    createdFile: (name: string) => string;
    confirmCloseUnsaved: (title: string) => string;
    saveFailed: string;
    saveAsTargetDirty: (name: string) => string;
    savedFile: (name: string) => string;
    pdfExported: string;
    pdfExportFailed: string;
    htmlExported: string;
    htmlExportFailed: string;
    pngExported: string;
    pngExportedTruncated: string;
    pngExportFailed: string;
    pinnedToDesktop: string;
    themeInstalled: (name: string) => string;
    themeInstallFailed: string;
    themeRemoved: (name: string) => string;
    aiPromptCopied: string;
    copyFailed: string;
    imageInserted: (count: number) => string;
    imageInsertFailed: string;
    imageTooLarge: string;
    imageNeedsSave: string;
    imageSaveBeforeInsertConfirm: string;
    imageDropRequiresEdit: string;
  };
}

const ZH_CN: Messages = {
  common: {
    untitled: '未命名',
    untitledMd: '未命名.md',
    welcomeTitle: 'Folio 使用指南.md',
    documents: '文档',
    openDocuments: '已打开的文档',
    unsaved: '未保存',
    save: '保存',
    close: '关闭',
    closeTabTitle: '关闭 (Ctrl+W)',
    cancel: '取消',
    confirm: '确定',
    refresh: '刷新',
    copy: '复制',
    copied: '已复制 ✓',
    zoom: '放大查看',
  },
  modes: {
    read: '阅读',
    readTitle: '阅读模式 (Ctrl+E)',
    split: '分屏',
    splitTitle: '分屏预览',
    edit: '编辑',
    editTitle: '排版与源码编辑',
    slides: '演示',
    slidesTitle: '制作和放映 Markdown 幻灯片',
    viewModeAria: '视图模式',
    visual: '排版',
    visualTitle: '所见即所得排版编辑',
    source: '源码',
    sourceTitle: '原始 Markdown 源码编辑',
    editorModeAria: '编辑方式',
  },
  topbar: {
    expandSidebar: '展开侧边栏 (Ctrl+\\)',
    collapseSidebar: '收起侧边栏 (Ctrl+\\)',
    findTitle: '查找 (Ctrl+F)',
    exportTitle: '导出文档',
    exportPdf: '导出为 PDF',
    exportHtml: '导出独立 HTML',
    exportPng: '导出 PNG 长图',
    saveAsMd: '另存为 Markdown',
    appearanceTitle: '设置 (Ctrl+,)',
    enterFocus: '专注阅读模式 (Ctrl+Shift+F)',
    exitFocus: '退出专注模式 (Ctrl+Shift+F)',
    outlineTitle: '目录大纲',
    saveCurrentTitle: '保存当前文档 (Ctrl+S)',
    unsavedChanges: '有未保存更改',
  },
  appearance: {
    settingsTitle: '设置',
    tabs: {
      appearance: '外观',
      typography: '排版',
      general: '通用',
    },
    paperAndTheme: '内置纸张与主题',
    themes: {
      'claude-light': '暖白纸张',
      'claude-dark': '深炭夜色',
      sepia: '羊皮古纸',
      midnight: '石墨墨黑',
    },
    customThemes: '自定义主题包',
    importTheme: '导入主题包',
    copyAiThemePrompt: '复制 AI 提示词',
    removeCustomThemeTitle: '卸载此主题包',
    customThemeHint: '支持拖入 .folio-theme 或 .folio-theme.zip',
    typographyFont: '排版字体',
    fonts: {
      editorial: '混排',
      serif: '衬线',
      sans: '无衬线',
      system: '跟随系统字体',
      custom: '本机字体',
    },
    selectLocalFont: '选择本机字体…',
    loadingLocalFonts: '正在读取字体…',
    localFontsError: '无法读取本机字体。',
    noLocalFonts: '未找到可用的本机字体。',
    retryLocalFonts: '重新读取本机字体',
    missingLocalFont: (family) => `${family}（未安装）`,
    fontSize: '正文字号',
    decreaseFont: '减小字号',
    increaseFont: '增大字号',
    readingWidth: '版心宽度',
    widths: {
      narrow: '紧凑',
      comfortable: '舒适',
      wide: '宽幅',
      full: '全宽',
    },
    language: '界面语言',
    langZh: '简体中文',
    langEn: 'English',
    editorMode: '默认编辑方式',
    editorVisual: '所见即所得',
    editorSource: 'Markdown 源码',
    shortcutsTitle: '常用快捷键',
    shortcutPalette: '命令面板',
    shortcutPin: '桌面参考窗',
    shortcutFocus: '专注阅读',
    shortcutSettings: '打开设置',
  },
  sidebar: {
    files: '目录',
    outline: '大纲',
    newFileInFolder: '在当前目录新建文档',
    collapseAllFolders: '全部折叠目录',
    switchFolder: '切换目录',
    loadingFolder: '正在读取…',
    folderReadError: '无法读取目录',
    retry: '重试',
    loadedOnly: '仅筛选已加载的目录',
    noLoadedMatches: '已加载的目录里没有匹配文件。',
    searchAllNames: '搜索整个文件夹的文件名',
    filterLoaded: '返回已加载目录',
    searchingNames: '正在搜索文件名…',
    filenameCount: (count) => `找到 ${count} 个文件`,
    newFilePlaceholder: '文件名，例如 notes.md',
    filterPlaceholder: '筛选文件名…',
    contentSearchPlaceholder: '搜索目录内全文内容…',
    searchModeFiles: '文件',
    searchModeContent: '全文',
    searchingContent: '正在搜索全文…',
    contentSearchFailed: '搜索失败，请检查目录能否访问后重试。',
    partialSearchResults: '仅显示部分结果。可在更小的目录中搜索。',
    partialSearchEmpty: '已搜索的文件中没有匹配项，部分文件未搜索。请缩小目录范围后重试。',
    noContentMatches: '当前目录中没有匹配的正文内容。',
    contentMatchSummary: (files, matches) => `${files} 篇文档 · ${matches} 处命中`,
    noMatchingDocs: '无匹配文档。',
    noMarkdownInFolder: '当前目录没有 Markdown 文件。',
    noFolderOpen: '未打开工作目录',
    dropHint: '拖入文件或文件夹即可开始阅读。',
    openFolder: '打开文件夹',
    openDocument: '打开文档',
    recent: '最近',
    clearRecent: '清空',
    removeRecentTitle: '从最近列表中移除',
    noOutline: '无标题大纲',
    open: '打开',
    openFileTitle: '打开文件 (Ctrl+O)',
    newBtn: '新建',
    newDocTitle: '新建文档 (Ctrl+N)',
  },
  outline: {
    title: '目录',
    ariaLabel: '目录大纲',
  },
  find: {
    placeholder: '在当前文档中查找…',
    prevTitle: '上一个 (Shift+Enter)',
    nextTitle: '下一个 (Enter)',
    closeTitle: '关闭 (Esc)',
  },
  status: {
    revealTooltip: (p) => `${p}（点击在资源管理器中打开）`,
    liveWatchTooltip: '已启用本地实时监听',
    sampleDoc: '示例文档',
    draft: '草稿',
    wordCount: (n) => `${n.toLocaleString()} 字`,
    readingTime: (m) => `约 ${m} 分钟`,
    updateAvailable: (version) => `新版 v${version}`,
    updateDownloading: (percent) => `下载更新 ${percent}%`,
    updateVerifying: '校验安装包…',
    updateRestartInstall: (version) => `重启安装 v${version}`,
    updateDownloadFailed: '内置更新下载失败，已改为打开发布页',
    pinnedExcerpts: (count) => `桌面摘录 ${count}`,
    pinnedExcerptsTitle: '打开桌面参考窗',
  },
  editor: {
    sourceAria: 'Markdown 编辑器',
    richAria: 'Markdown 排版编辑器',
    sourcePlaceholder: '开始用 Markdown 写作…',
    richPlaceholder: '以阅读排版直接写作，支持 # 标题、**加粗**、- 列表、``` 代码块…',
    loadingRichEditor: '正在加载排版编辑器…',
    undo: '撤销 (Ctrl+Z)',
    redo: '重做 (Ctrl+Y)',
    h1: '一级标题',
    h2: '二级标题',
    h3: '三级标题',
    bold: '粗体 (Ctrl+B)',
    boldPlaceholder: '加粗文字',
    italic: '斜体 (Ctrl+I)',
    italicPlaceholder: '斜体文字',
    strike: '删除线',
    inlineCode: '行内代码',
    insertLink: '插入链接 (Ctrl+K)',
    insertImage: '插入本地图片',
    linkPlaceholder: '链接文字',
    editLink: '插入或编辑链接',
    blockquote: '引用块',
    bulletList: '无序列表',
    orderedList: '有序列表',
    taskList: '任务清单',
    codeBlock: '代码块',
    codePlaceholder: '// 代码内容',
    hr: '分隔线',
    insertTable: '插入表格',
    insertTable3x3: '插入表格 (3×3)',
    tableCol1: '列 1',
    tableCol2: '列 2',
    tableCol3: '列 3',
    tableCell: '内容',
    insertMath: '插入 LaTeX 公式块',
    insertMermaid: '插入 Mermaid 图表',
    mermaidStart: '开始',
    mermaidProcess: '处理',
    mermaidDone: '完成',
    addRow: '+行',
    addRowTitle: '在下方插入一行',
    deleteRow: '-行',
    deleteRowTitle: '删除当前行',
    addCol: '+列',
    addColTitle: '在右侧插入一列',
    deleteCol: '-列',
    deleteColTitle: '删除当前列',
    deleteTableTitle: '删除整个表格',
    linkUrlPlaceholder: '输入链接地址，例如 https://example.com',
    applyLink: '应用链接',
    removeLink: '移除链接',
  },
  preview: {
    ariaLabel: 'Markdown 预览',
    mermaidLightboxTitle: 'Mermaid 图表全屏视图',
    mermaidRendering: '渲染图表中…',
    mermaidErrorPrefix: 'Mermaid 语法解析失败：',
    copyCodeTitle: '复制代码',
    copySourceTitle: '复制源码',
    zoomDiagramTitle: '放大查看',
    zoomInTitle: '放大 (+)',
    zoomOutTitle: '缩小 (-)',
    zoomFit: '适配窗口',
    zoomActual: '1:1',
    zoomHint: '滚轮缩放 · 拖拽移动 · Esc 关闭',
    tableCompact: '收窄表格',
    tableExpand: '宽屏展开',
    pinToDesktop: '放到桌面',
    pinToDesktopTitle: '摘录到桌面参考窗',
    pinSelection: '摘录选中内容到桌面',
    alerts: {
      note: '说明',
      tip: '提示',
      important: '重要',
      warning: '注意',
      caution: '警示',
    },
  },
  pin: {
    title: '桌面参考',
    count: (n) => `${n} 条`,
    alwaysOnTop: '置顶显示',
    unpinTop: '取消置顶',
    opacityTitle: (percent) => `透明度 ${percent}%（点击切换，悬停自动恢复 100%）`,
    collapse: '收起成窄栏',
    expand: '展开参考窗',
    hide: '隐藏窗口（保留摘录）',
    clearAll: '清空',
    removeItem: '移除此摘录',
    empty: '在主窗口中点击内容块右上角的「放到桌面」，或选中文本右键摘录。',
    backToSource: '回到原文',
    readOnlyHint: '只读快照 · 原文保留',
    kindLabels: {
      code: '代码',
      table: '表格',
      math: '公式',
      mermaid: '图表',
      alert: '提示',
      selection: '摘录',
    },
  },
  palette: {
    placeholder: '搜索文档、切换主题或执行命令…',
    noResults: '没有找到匹配的文档或命令',
    groupOpenTabs: '已打开文档',
    groupFolderDocs: '当前目录文档',
    groupRecent: '最近打开',
    groupActions: '快捷操作',
    groupAppearance: '主题与视图',
    openFile: '打开本地文档',
    openFolder: '打开工作文件夹',
    newDoc: '新建空白文档',
    searchFolderContent: '在当前目录中搜索全文',
    togglePinWindow: '呼出 / 隐藏桌面参考窗',
    toggleFocusMode: '切换专注阅读模式',
    openSettings: '打开设置',
    switchThemePrefix: '切换主题：',
    switchModePrefix: '切换视图：',
    switchLanguage: '切换界面语言（中文 / English）',
    footerHint: '↑↓ 选择 · Enter 执行 · Esc 关闭',
  },
  conflict: {
    message: '磁盘文件已由外部程序更新。',
    reload: '重新加载',
    reloaded: '已重新加载',
    reloadCancelled: '读取期间内容有变，已保留当前编辑。请重新确认。',
    recovery: (path) => `保存时文件再次变化，外部版本已保留在\n${path}\n\n要在文件夹中查看吗？`,
    keepLocal: '保留本地',
    saveDraft: '另存草稿',
    chooseOtherPath: '请选择其他文件名，以保留磁盘上的版本。',
    confirmOverwrite: (title) =>
      `「${title}」在磁盘上已被外部程序修改。继续保存将覆盖外部版本，确定覆盖吗？`,
  },
  encoding: {
    bannerGb18030: '检测到该文件为旧版 GBK/GB18030 编码，已自动解码显示。未修改时按 Ctrl+S 不会改写原文件；修改后保存将转为 UTF-8。',
    bannerUnknown: '检测到该文件包含非 UTF-8 字节，已按兼容模式打开。为避免破坏原文件，建议先使用「另存为」。',
    saveAsUtf8: '另存为 UTF-8',
    dismiss: '知道了',
    confirmConvert: (title, enc) =>
      `「${title}」原文件为 ${enc} 编码，直接保存将覆盖并转为 UTF-8 编码。确定继续？`,
  },
  drop: {
    title: '松开以打开',
    subtitle: '支持 Markdown 文档、文件夹、图片或 .folio-theme 主题包',
  },
  toasts: {
    cannotOpenFile: '无法打开该文件',
    folderRefreshed: '目录已刷新',
    createFailed: '新建失败',
    createdFile: (name) => `已创建 ${name}`,
    confirmCloseUnsaved: (title) => `「${title}」有未保存的更改，确定关闭？`,
    saveFailed: '保存失败',
    saveAsTargetDirty: (name) => `「${name}」在另一个标签页中有未保存的更改。请先保存该标签页，或选择其他文件名。`,
    savedFile: (name) => `已保存 ${name}`,
    pdfExported: 'PDF 已导出',
    pdfExportFailed: '导出 PDF 失败',
    htmlExported: 'HTML 已导出',
    htmlExportFailed: '导出 HTML 失败',
    pngExported: 'PNG 长图已导出',
    pngExportedTruncated: 'PNG 长图已导出（文档超长已安全截断，建议使用导出 PDF）',
    pngExportFailed: '导出 PNG 长图失败',
    pinnedToDesktop: '已放到桌面参考窗',
    themeInstalled: (name) => `已安装并应用主题「${name}」`,
    themeInstallFailed: '主题包校验或安装失败',
    themeRemoved: (name) => `已卸载主题「${name}」`,
    aiPromptCopied: '已复制 AI 主题制作提示词，发给任意大模型即可生成主题包',
    copyFailed: '无法写入剪贴板',
    imageInserted: (count) => (count === 1 ? '图片已保存至 assets 并插入' : `已保存并插入 ${count} 张图片`),
    imageInsertFailed: '图片保存或插入失败',
    imageTooLarge: '图片不能超过 25 MB。',
    imageNeedsSave: '请先保存当前文档，再插入本地图片',
    imageSaveBeforeInsertConfirm: '插入本地图片前需要先保存当前文档，现在保存吗？',
    imageDropRequiresEdit: '切换到「分屏」或「编辑」模式后，拖入图片可直接插入文档',
  },
};

const EN: Messages = {
  common: {
    untitled: 'Untitled',
    untitledMd: 'Untitled.md',
    welcomeTitle: 'Folio Guide.md',
    documents: 'Documents',
    openDocuments: 'Open documents',
    unsaved: 'Unsaved',
    save: 'Save',
    close: 'Close',
    closeTabTitle: 'Close (Ctrl+W)',
    cancel: 'Cancel',
    confirm: 'Apply',
    refresh: 'Refresh',
    copy: 'Copy',
    copied: 'Copied ✓',
    zoom: 'Zoom',
  },
  modes: {
    read: 'Read',
    readTitle: 'Read mode (Ctrl+E)',
    split: 'Split',
    splitTitle: 'Split preview',
    edit: 'Edit',
    editTitle: 'Visual & source editing',
    slides: 'Slides',
    slidesTitle: 'Edit and present Markdown slides',
    viewModeAria: 'View mode',
    visual: 'Visual',
    visualTitle: 'WYSIWYG visual editing',
    source: 'Source',
    sourceTitle: 'Raw Markdown source',
    editorModeAria: 'Editor mode',
  },
  topbar: {
    expandSidebar: 'Show sidebar (Ctrl+\\)',
    collapseSidebar: 'Hide sidebar (Ctrl+\\)',
    findTitle: 'Find in document (Ctrl+F)',
    exportTitle: 'Export document',
    exportPdf: 'Export as PDF',
    exportHtml: 'Export as HTML',
    exportPng: 'Export as PNG Image',
    saveAsMd: 'Save as Markdown',
    appearanceTitle: 'Settings (Ctrl+,)',
    enterFocus: 'Focus reading mode (Ctrl+Shift+F)',
    exitFocus: 'Exit focus mode (Ctrl+Shift+F)',
    outlineTitle: 'Outline',
    saveCurrentTitle: 'Save current file (Ctrl+S)',
    unsavedChanges: 'Unsaved changes',
  },
  appearance: {
    settingsTitle: 'Settings',
    tabs: {
      appearance: 'Appearance',
      typography: 'Typography',
      general: 'General',
    },
    paperAndTheme: 'Built-in Paper & Theme',
    themes: {
      'claude-light': 'Warm Ivory',
      'claude-dark': 'Charcoal',
      sepia: 'Warm Paper',
      midnight: 'Deep Ink',
    },
    customThemes: 'Custom Theme Packages',
    importTheme: 'Import Theme',
    copyAiThemePrompt: 'Copy AI Prompt',
    removeCustomThemeTitle: 'Uninstall theme',
    customThemeHint: 'Drop .folio-theme or .folio-theme.zip anywhere',
    typographyFont: 'Typography',
    fonts: {
      editorial: 'Editorial',
      serif: 'Serif',
      sans: 'Sans',
      system: 'System font',
      custom: 'Installed fonts',
    },
    selectLocalFont: 'Choose an installed font…',
    loadingLocalFonts: 'Loading fonts…',
    localFontsError: 'Couldn’t read installed fonts.',
    noLocalFonts: 'No installed fonts found.',
    retryLocalFonts: 'Reload installed fonts',
    missingLocalFont: (family) => `${family} (not installed)`,
    fontSize: 'Font Size',
    decreaseFont: 'Decrease font size',
    increaseFont: 'Increase font size',
    readingWidth: 'Reading Width',
    widths: {
      narrow: 'Narrow',
      comfortable: 'Normal',
      wide: 'Wide',
      full: 'Full',
    },
    language: 'Language',
    langZh: '简体中文',
    langEn: 'English',
    editorMode: 'Default Editor Mode',
    editorVisual: 'Visual (WYSIWYG)',
    editorSource: 'Markdown Source',
    shortcutsTitle: 'Shortcuts',
    shortcutPalette: 'Command Palette',
    shortcutPin: 'Desktop Reference',
    shortcutFocus: 'Focus Mode',
    shortcutSettings: 'Open Settings',
  },
  sidebar: {
    files: 'Files',
    outline: 'Outline',
    newFileInFolder: 'New file in folder',
    collapseAllFolders: 'Collapse all folders',
    switchFolder: 'Switch folder',
    loadingFolder: 'Loading…',
    folderReadError: 'Could not read folder',
    retry: 'Retry',
    loadedOnly: 'Filtering loaded folders only',
    noLoadedMatches: 'No matching files in loaded folders.',
    searchAllNames: 'Search filenames in all folders',
    filterLoaded: 'Back to loaded folders',
    searchingNames: 'Searching filenames…',
    filenameCount: (count) => `${count} matching ${count === 1 ? 'file' : 'files'}`,
    newFilePlaceholder: 'File name, e.g. notes.md',
    filterPlaceholder: 'Filter files…',
    contentSearchPlaceholder: 'Search full text in folder…',
    searchModeFiles: 'Files',
    searchModeContent: 'Text',
    searchingContent: 'Searching folder…',
    contentSearchFailed: 'Search failed. Check that the folder is accessible and try again.',
    partialSearchResults: 'Showing partial results. Try searching a smaller folder.',
    partialSearchEmpty: 'No matches in the files searched. Some files were skipped. Try a smaller folder.',
    noContentMatches: 'No matching text found in folder.',
    contentMatchSummary: (files, matches) => `${files} ${files === 1 ? 'file' : 'files'} · ${matches} ${matches === 1 ? 'match' : 'matches'}`,
    noMatchingDocs: 'No matching documents.',
    noMarkdownInFolder: 'No Markdown files in this folder.',
    noFolderOpen: 'No folder open',
    dropHint: 'Drop files or a folder here to start reading.',
    openFolder: 'Open Folder',
    openDocument: 'Open File',
    recent: 'Recent',
    clearRecent: 'Clear',
    removeRecentTitle: 'Remove from recent',
    noOutline: 'No headings found',
    open: 'Open',
    openFileTitle: 'Open file (Ctrl+O)',
    newBtn: 'New',
    newDocTitle: 'New document (Ctrl+N)',
  },
  outline: {
    title: 'Outline',
    ariaLabel: 'Document outline',
  },
  find: {
    placeholder: 'Find in document…',
    prevTitle: 'Previous (Shift+Enter)',
    nextTitle: 'Next (Enter)',
    closeTitle: 'Close (Esc)',
  },
  status: {
    revealTooltip: (p) => `${p} (click to reveal in Explorer)`,
    liveWatchTooltip: 'Live file watching active',
    sampleDoc: 'Example document',
    draft: 'Draft',
    wordCount: (n) => `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}`,
    readingTime: (m) => `${m} min read`,
    updateAvailable: (version) => `v${version} available`,
    updateDownloading: (percent) => `Downloading ${percent}%`,
    updateVerifying: 'Verifying update…',
    updateRestartInstall: (version) => `Restart to install v${version}`,
    updateDownloadFailed: 'In-app update download failed; opening release page instead',
    pinnedExcerpts: (count) => `Pinned ${count}`,
    pinnedExcerptsTitle: 'Show desktop reference window',
  },
  editor: {
    sourceAria: 'Markdown editor',
    richAria: 'Markdown visual editor',
    sourcePlaceholder: 'Start writing in Markdown…',
    richPlaceholder: 'Write directly in editorial layout — supports # headings, **bold**, - lists, ``` code…',
    loadingRichEditor: 'Loading visual editor…',
    undo: 'Undo (Ctrl+Z)',
    redo: 'Redo (Ctrl+Y)',
    h1: 'Heading 1',
    h2: 'Heading 2',
    h3: 'Heading 3',
    bold: 'Bold (Ctrl+B)',
    boldPlaceholder: 'bold text',
    italic: 'Italic (Ctrl+I)',
    italicPlaceholder: 'italic text',
    strike: 'Strikethrough',
    inlineCode: 'Inline code',
    insertLink: 'Insert link (Ctrl+K)',
    insertImage: 'Insert local image',
    linkPlaceholder: 'link text',
    editLink: 'Insert or edit link',
    blockquote: 'Blockquote',
    bulletList: 'Bullet list',
    orderedList: 'Ordered list',
    taskList: 'Task list',
    codeBlock: 'Code block',
    codePlaceholder: '// code',
    hr: 'Horizontal rule',
    insertTable: 'Insert table',
    insertTable3x3: 'Insert table (3×3)',
    tableCol1: 'Column 1',
    tableCol2: 'Column 2',
    tableCol3: 'Column 3',
    tableCell: 'Cell',
    insertMath: 'Insert LaTeX math block',
    insertMermaid: 'Insert Mermaid diagram',
    mermaidStart: 'Start',
    mermaidProcess: 'Process',
    mermaidDone: 'Done',
    addRow: '+Row',
    addRowTitle: 'Insert row below',
    deleteRow: '-Row',
    deleteRowTitle: 'Delete current row',
    addCol: '+Col',
    addColTitle: 'Insert column right',
    deleteCol: '-Col',
    deleteColTitle: 'Delete current column',
    deleteTableTitle: 'Delete table',
    linkUrlPlaceholder: 'Enter URL, e.g. https://example.com',
    applyLink: 'Apply link',
    removeLink: 'Remove link',
  },
  preview: {
    ariaLabel: 'Markdown preview',
    mermaidLightboxTitle: 'Mermaid Diagram',
    mermaidRendering: 'Rendering diagram…',
    mermaidErrorPrefix: 'Mermaid syntax error:',
    copyCodeTitle: 'Copy code',
    copySourceTitle: 'Copy source',
    zoomDiagramTitle: 'Zoom diagram',
    zoomInTitle: 'Zoom in (+)',
    zoomOutTitle: 'Zoom out (-)',
    zoomFit: 'Fit',
    zoomActual: '1:1',
    zoomHint: 'Scroll to zoom · Drag to pan · Esc to close',
    tableCompact: 'Compact',
    tableExpand: 'Expand',
    pinToDesktop: 'Pin',
    pinToDesktopTitle: 'Pin to desktop reference window',
    pinSelection: 'Pin selection to desktop',
    alerts: {
      note: 'Note',
      tip: 'Tip',
      important: 'Important',
      warning: 'Warning',
      caution: 'Caution',
    },
  },
  pin: {
    title: 'Pinned',
    count: (n) => `${n} ${n === 1 ? 'item' : 'items'}`,
    alwaysOnTop: 'Keep on top',
    unpinTop: 'Unpin from top',
    opacityTitle: (percent) => `Opacity ${percent}% (click to cycle; auto-100% on hover)`,
    collapse: 'Collapse to strip',
    expand: 'Expand window',
    hide: 'Hide window (keep items)',
    clearAll: 'Clear',
    removeItem: 'Remove excerpt',
    empty: 'Hover any code block, table, formula, or diagram in Folio and click Pin to keep it at hand.',
    backToSource: 'Source',
    readOnlyHint: 'Read-only snapshot',
    kindLabels: {
      code: 'Code',
      table: 'Table',
      math: 'Formula',
      mermaid: 'Diagram',
      alert: 'Callout',
      selection: 'Excerpt',
    },
  },
  palette: {
    placeholder: 'Jump to document, theme, or command…',
    noResults: 'No matching documents or commands',
    groupOpenTabs: 'Open Tabs',
    groupFolderDocs: 'Folder Documents',
    groupRecent: 'Recent Files',
    groupActions: 'Actions',
    groupAppearance: 'Theme & View',
    openFile: 'Open Local File',
    openFolder: 'Open Workspace Folder',
    newDoc: 'New Blank Document',
    searchFolderContent: 'Search Full Text in Folder',
    togglePinWindow: 'Show / Hide Desktop Reference',
    toggleFocusMode: 'Toggle Focus Reading Mode',
    openSettings: 'Open Settings',
    switchThemePrefix: 'Theme: ',
    switchModePrefix: 'View: ',
    switchLanguage: 'Switch Language (EN / 中文)',
    footerHint: '↑↓ Navigate · Enter Run · Esc Close',
  },
  conflict: {
    message: 'This file was modified externally on disk.',
    reload: 'Reload',
    reloaded: 'Reloaded from disk',
    reloadCancelled: 'The document changed during reload. Your edits were kept. Please check again.',
    recovery: (path) => `The file changed during save. The external version was kept at\n${path}\n\nShow it in its folder?`,
    keepLocal: 'Keep Local',
    saveDraft: 'Save Draft As…',
    chooseOtherPath: 'Choose a different name to keep the version on disk.',
    confirmOverwrite: (title) =>
      `"${title}" was modified externally on disk. Saving now will overwrite the external changes. Overwrite anyway?`,
  },
  encoding: {
    bannerGb18030: 'Detected legacy GBK/GB18030 encoding and decoded automatically. Unmodified Ctrl+S will not overwrite the file; saving edits will convert it to UTF-8.',
    bannerUnknown: 'This file contains non-UTF-8 bytes and was opened in fallback mode. Use Save As to avoid altering the original file.',
    saveAsUtf8: 'Save As UTF-8',
    dismiss: 'Dismiss',
    confirmConvert: (title, enc) =>
      `"${title}" uses ${enc} encoding. Saving will overwrite and convert it to UTF-8. Continue?`,
  },
  drop: {
    title: 'Drop to open',
    subtitle: 'Supports Markdown files, folders, images, or .folio-theme packages',
  },
  toasts: {
    cannotOpenFile: 'Unable to open file',
    folderRefreshed: 'Folder refreshed',
    createFailed: 'Failed to create file',
    createdFile: (name) => `Created ${name}`,
    confirmCloseUnsaved: (title) => `"${title}" has unsaved changes. Close anyway?`,
    saveFailed: 'Failed to save file',
    saveAsTargetDirty: (name) => `“${name}” has unsaved changes in another tab. Save that tab first or choose a different name.`,
    savedFile: (name) => `Saved ${name}`,
    pdfExported: 'PDF exported',
    pdfExportFailed: 'Failed to export PDF',
    htmlExported: 'HTML exported',
    htmlExportFailed: 'Failed to export HTML',
    pngExported: 'PNG image exported',
    pngExportedTruncated: 'PNG exported (truncated for very long document; use PDF for full length)',
    pngExportFailed: 'Failed to export PNG image',
    pinnedToDesktop: 'Pinned to desktop reference',
    themeInstalled: (name) => `Installed and applied theme "${name}"`,
    themeInstallFailed: 'Failed to validate or install theme package',
    themeRemoved: (name) => `Uninstalled theme "${name}"`,
    aiPromptCopied: 'Copied AI theme prompt — paste it into any AI agent to generate a theme',
    copyFailed: 'Could not write to the clipboard',
    imageInserted: (count) =>
      count === 1 ? 'Saved image to assets and inserted' : `Saved and inserted ${count} images`,
    imageInsertFailed: 'Failed to save or insert image',
    imageTooLarge: 'Images must be 25 MB or smaller.',
    imageNeedsSave: 'Save this document first before inserting local images',
    imageSaveBeforeInsertConfirm: 'Please save this document before inserting local images. Save now?',
    imageDropRequiresEdit: 'Switch to Split or Edit mode to drop images into the document',
  },
};

export const MESSAGES: Record<Language, Messages> = {
  'zh-CN': ZH_CN,
  en: EN,
};

export function getMessages(language: Language): Messages {
  return MESSAGES[language] || EN;
}
