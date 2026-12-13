import React, { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, Plus, X } from 'lucide-react';
import { getMessages, resolveInitialLanguage } from '../lib/i18n';
import {
  applyThemeToDocument,
  getAiThemePrompt,
  getCustomThemeDisplayName,
  isBuiltInTheme,
  isThemePackageFileName,
} from '../lib/customThemes';
import { cssFontFamily } from '../lib/fonts';
import { clearAllTabEditorCaches, flushActiveRichEditor } from '../lib/editorCacheBridge';
import {
  formatMarkdownImage,
  isImageFile,
  isImageFilePath,
  type EditorImageInput,
  type SavedEditorImage,
} from '../lib/editorImages';
import { renderMarkdown } from '../lib/markdown';
import { getWelcomeMarkdown } from '../lib/welcomeDoc';
import { TitleBar, type SettingsTabId } from './TitleBar';
import { Sidebar } from './Sidebar';
import { OutlinePanel } from './OutlinePanel';
import { EditorPane, clearSourceEditorTabState } from './EditorPane';
import { PreviewPane, type PinExcerptPayload } from './PreviewPane';
import { FindBar } from './FindBar';
import { StatusBar } from './StatusBar';
import { CommandPalette } from './CommandPalette';
import { ThemeBackground } from './ThemeBackground';
import type {
  AppSettings,
  BuiltInThemeId,
  DocTab,
  FileTreeNode,
  InstalledCustomTheme,
  PinBoardState,
  ReadingSession,
  SavedTabSession,
  SidebarTab,
  TocItem,
  UpdateInfo,
  UpdateProgress,
} from '../types';

const EMPTY_TOC: TocItem[] = [];

function updateFolderNodeChildren(
  nodes: FileTreeNode[],
  targetKey: string,
  children: FileTreeNode[]
): FileTreeNode[] {
  let changed = false;
  const next = nodes.map((node) => {
    if (node.type !== 'folder') return node;
    const nodeKey = node.path.replace(/\\/g, '/').toLowerCase();
    if (nodeKey === targetKey) {
      changed = true;
      return { ...node, loaded: true, children };
    }
    if (node.children && node.children.length > 0 && targetKey.startsWith(`${nodeKey}/`)) {
      const updated = updateFolderNodeChildren(node.children, targetKey, children);
      if (updated !== node.children) {
        changed = true;
        return { ...node, children: updated };
      }
    }
    return node;
  });
  return changed ? next : nodes;
}

function mergeShallowRootTree(
  prevTree: FileTreeNode[],
  nextRoot: FileTreeNode[]
): FileTreeNode[] {
  if (prevTree.length === 0) return nextRoot;
  const prevByPath = new Map<string, FileTreeNode>();
  for (const node of prevTree) {
    if (node.type === 'folder' && node.loaded && node.children) {
      prevByPath.set(node.path.replace(/\\/g, '/').toLowerCase(), node);
    }
  }
  if (prevByPath.size === 0) return nextRoot;
  return nextRoot.map((node) => {
    if (node.type !== 'folder' || node.loaded) return node;
    const prev = prevByPath.get(node.path.replace(/\\/g, '/').toLowerCase());
    return prev ? { ...node, loaded: true, children: prev.children } : node;
  });
}

const RichEditorPane = lazy(() => import('./RichEditorPane'));

const SETTINGS_KEY = 'folio-md-settings-v2';
const SESSION_KEY = 'folio-md-session-v1';
const MAX_SESSION_TABS = 15;
const UPDATE_CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const UPDATE_RETRY_COOLDOWN = 5 * 60 * 1000;

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'claude-light',
  fontStyle: 'editorial',
  customFontFamily: '',
  fontSize: 16,
  contentWidth: 'comfortable',
  language: 'en',
  showLeftSidebar: true,
  showRightOutline: true,
  leftSidebarTab: 'files',
  viewMode: 'read',
  editorMode: 'wysiwyg',
  focusMode: false,
  lastFolderPath: null,
  recentFiles: [],
};

const THEME_OVERLAY_COLORS: Record<BuiltInThemeId, { color: string; symbol: string }> = {
  'claude-light': { color: '#FAF9F5', symbol: '#3D3929' },
  'claude-dark': { color: '#242422', symbol: '#D8D4CA' },
  sepia: { color: '#F5EFE1', symbol: '#393026' },
  midnight: { color: '#161615', symbol: '#D8D4CA' },
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return { ...DEFAULT_SETTINGS, language: resolveInitialLanguage() };
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      language: resolveInitialLanguage(parsed.language),
    };
  } catch {
    return { ...DEFAULT_SETTINGS, language: resolveInitialLanguage() };
  }
}

function loadReadingSession(): ReadingSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReadingSession>;
    if (!parsed || !Array.isArray(parsed.tabs)) return null;
    const tabs: SavedTabSession[] = parsed.tabs
      .filter((t): t is SavedTabSession => Boolean(t && typeof t.filePath === 'string' && t.filePath))
      .slice(0, MAX_SESSION_TABS)
      .map((t) => ({
        filePath: t.filePath,
        scrollTop: typeof t.scrollTop === 'number' && Number.isFinite(t.scrollTop) ? Math.max(0, t.scrollTop) : 0,
        scrollRatio:
          typeof t.scrollRatio === 'number' && Number.isFinite(t.scrollRatio)
            ? Math.max(0, Math.min(1, t.scrollRatio))
            : 0,
      }));
    return {
      tabs,
      activeFilePath: typeof parsed.activeFilePath === 'string' ? parsed.activeFilePath : null,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function makeId() {
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizePathKey(p: string | null | undefined): string {
  return p ? p.replace(/\\/g, '/').toLowerCase() : '';
}

const TEXT_DOC_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.mdown',
  '.mkd',
  '.mdx',
  '.txt',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.csv',
  '.log',
  '.ini',
  '.conf',
]);

function toggleTaskAtLine(source: string, line: number): string {
  const lines = source.split('\n');
  if (!Object.hasOwn(lines, line)) return source;
  lines[line] = lines[line].replace(/\[([ xX])\]/, (_marker, state: string) =>
    state === ' ' ? '[x]' : '[ ]'
  );
  return lines.join('\n');
}

interface ToastItem {
  id: number;
  message: string;
  isError?: boolean;
}

function detectAppPlatform(): 'darwin' | 'win32' | 'linux' {
  if (typeof window !== 'undefined') {
    try {
      const override = new URLSearchParams(window.location.search).get('platform')?.toLowerCase();
      if (override === 'darwin' || override === 'mac' || override === 'macos') return 'darwin';
      if (override === 'win32' || override === 'win' || override === 'windows') return 'win32';
      if (override === 'linux') return 'linux';
    } catch {
      // ignore
    }
    const apiPlat = window.folioAPI?.platform;
    if (apiPlat === 'darwin' || apiPlat === 'win32' || apiPlat === 'linux') return apiPlat;
    if (/mac/i.test(navigator.platform || '')) return 'darwin';
  }
  return 'win32';
}

export const App: React.FC = () => {
  const appPlatform = useMemo(detectAppPlatform, []);
  const isMac = appPlatform === 'darwin';
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const msg = useMemo(() => getMessages(settings.language), [settings.language]);
  const [tabs, setTabState] = useState<DocTab[]>(() => {
    const initialLang = settings.language;
    const initialMsg = getMessages(initialLang);
    if (typeof window !== 'undefined' && window.folioAPI) {
      // Avoid eagerly rendering the welcome doc + Mermaid diagram before checking if the OS launched a target .md file
      return [
        {
          id: 'welcome-tab',
          title: 'Folio',
          filePath: null,
          dirPath: null,
          content: '',
          savedContent: '',
          isWelcome: true,
        },
      ];
    }
    const welcomeContent = getWelcomeMarkdown(initialLang);
    return [
      {
        id: 'welcome-tab',
        title: initialMsg.common.welcomeTitle,
        filePath: null,
        dirPath: null,
        content: welcomeContent,
        savedContent: welcomeContent,
        isWelcome: true,
      },
    ];
  });
  const [activeTabId, setActiveTabId] = useState<string>('welcome-tab');

  // Folder explorer state
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [folderTree, setFolderTree] = useState<FileTreeNode[]>([]);

  // Scroll state, TOC, find bar, drag overlay, export status, toasts
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpenRequest, setSettingsOpenRequest] = useState<{
    tab?: SettingsTabId;
    token: number;
  } | null>(null);
  const [sidebarSearchFocusRequest, setSidebarSearchFocusRequest] = useState<{
    mode: 'files' | 'content';
    token: number;
  } | null>(null);
  const [findQuery, setFindQuery] = useState('');
  const [findMatchCount, setFindMatchCount] = useState(0);
  const [findIndex, setFindIndex] = useState(0);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [watchedPath, setWatchedPath] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const [pinBoard, setPinBoard] = useState<PinBoardState | null>(null);
  const [customThemes, setCustomThemes] = useState<InstalledCustomTheme[]>([]);
  const [customThemesLoaded, setCustomThemesLoaded] = useState(false);
  const [editorScrollRequest, setEditorScrollRequest] = useState<{ line: number; token: number } | null>(null);
  const [previewScrollRequest, setPreviewScrollRequest] = useState<{ id: string; token: number; instant?: boolean } | null>(null);
  const [sourceJumpRequest, setSourceJumpRequest] = useState<{ line: number; token: number } | null>(null);
  const [restoreScrollRequest, setRestoreScrollRequest] = useState<{
    scrollTop: number;
    scrollRatio: number;
    token: number;
  } | null>(null);
  const scrollPositionsRef = useRef<Map<string, { scrollTop: number; scrollRatio: number }>>(new Map());
  const sessionRestoredRef = useRef(false);
  const suppressNextScrollRestoreRef = useRef(false);
  const sessionSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const api = window.folioAPI;
    if (!api) return;

    let disposed = false;
    let inFlight = false;
    let lastAttemptAt = 0;
    let lastCheckFailed = false;
    const refreshUpdate = async () => {
      if (disposed || inFlight) return;
      inFlight = true;
      lastAttemptAt = Date.now();
      try {
        const update = await api.checkForUpdate().catch(() => undefined);
        if (disposed) return;
        if (update === undefined) {
          lastCheckFailed = true;
        } else {
          lastCheckFailed = false;
          setAvailableUpdate(update);
        }
      } finally {
        inFlight = false;
      }
    };
    const maybeRetryUpdate = () => {
      if (disposed || inFlight) return;
      const elapsed = Date.now() - lastAttemptAt;
      if (lastCheckFailed ? elapsed >= UPDATE_RETRY_COOLDOWN : elapsed >= UPDATE_CHECK_INTERVAL) {
        void refreshUpdate();
      }
    };
    const handleOnline = () => {
      if (lastCheckFailed) void refreshUpdate();
    };
    const startupCheck = window.setTimeout(refreshUpdate, 0);
    const scheduledCheck = window.setInterval(refreshUpdate, UPDATE_CHECK_INTERVAL);
    window.addEventListener('focus', maybeRetryUpdate);
    window.addEventListener('online', handleOnline);
    const unsubProgress = api.onUpdateProgress?.((progress) => {
      if (!disposed) setUpdateProgress(progress);
    });

    return () => {
      disposed = true;
      window.clearTimeout(startupCheck);
      window.clearInterval(scheduledCheck);
      window.removeEventListener('focus', maybeRetryUpdate);
      window.removeEventListener('online', handleOnline);
      unsubProgress?.();
    };
  }, []);

  const previewScrollRef = useRef<HTMLDivElement>(null);
  const previewArticleRef = useRef<HTMLElement>(null);
  const dragCounterRef = useRef(0);
  const tabsRef = useRef<DocTab[]>(tabs);
  const getTabContent = useCallback((id: string) => tabsRef.current.find((tab) => tab.id === id)?.content, []);
  const setTabs = useCallback((update: (current: DocTab[]) => DocTab[]) => {
    const next = update(tabsRef.current);
    tabsRef.current = next;
    setTabState(next);
  }, []);
  const previousTabsRef = useRef(tabs);
  useEffect(() => {
    const openIds = new Set(tabs.map((tab) => tab.id));
    for (const { id: tabId } of previousTabsRef.current) {
      if (!openIds.has(tabId)) {
        clearAllTabEditorCaches(tabId);
        clearSourceEditorTabState(tabId);
      }
    }
    previousTabsRef.current = tabs;
  }, [tabs]);
  const saveQueue = useRef(Promise.resolve());
  const closingInProgressRef = useRef(false);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || tabs[0],
    [tabs, activeTabId]
  );

  const isDirty = activeTab.content !== activeTab.savedContent;

  const deferredContent = useDeferredValue(activeTab.content);
  const rendered = useMemo(
    () => renderMarkdown(deferredContent, activeTab.dirPath, settings.language),
    [deferredContent, activeTab.dirPath, settings.language]
  );

  const pushToast = useCallback((message: string, isError = false) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, isError }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2800);
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const recordRecentFile = useCallback((filePath: string, name: string) => {
    setSettings((prev) => {
      const targetKey = normalizePathKey(filePath);
      const filtered = prev.recentFiles.filter((r) => normalizePathKey(r.path) !== targetKey);
      const nextRecent = [{ path: filePath, name, openedAt: Date.now() }, ...filtered].slice(0, 12);
      const next = { ...prev, recentFiles: nextRecent };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const handleRemoveRecentFile = useCallback((filePath: string) => {
    setSettings((prev) => {
      const targetKey = normalizePathKey(filePath);
      const nextRecent = prev.recentFiles.filter((r) => normalizePathKey(r.path) !== targetKey);
      if (nextRecent.length === prev.recentFiles.length) return prev;
      const next = { ...prev, recentFiles: nextRecent };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const handleClearRecentFiles = useCallback(() => {
    setSettings((prev) => {
      if (prev.recentFiles.length === 0) return prev;
      const next = { ...prev, recentFiles: [] };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const activeCustomTheme = useMemo(
    () => customThemes.find((t) => t.id === settings.theme) || null,
    [customThemes, settings.theme]
  );

  // Load installed custom themes on startup
  useEffect(() => {
    let active = true;
    const api = window.folioAPI;
    if (!api?.listCustomThemes) {
      setCustomThemesLoaded(true);
      return;
    }
    api
      .listCustomThemes()
      .then((list) => {
        if (!active) return;
        setCustomThemes(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (active) setCustomThemes([]);
      })
      .finally(() => {
        if (active) setCustomThemesLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Fall back to default built-in theme if saved custom theme was removed externally
  useEffect(() => {
    if (!customThemesLoaded) return;
    if (!isBuiltInTheme(settings.theme) && !activeCustomTheme) {
      updateSettings({ theme: 'claude-light' });
    }
  }, [customThemesLoaded, settings.theme, activeCustomTheme, updateSettings]);

  useEffect(() => {
    const root = document.documentElement;
    applyThemeToDocument(root, settings.theme, activeCustomTheme);
    root.setAttribute('data-width', settings.contentWidth);
    root.setAttribute('data-platform', appPlatform);
    root.lang = settings.language;

    const hexRe = /^#[0-9a-fA-F]{6}$/;
    const overlay = activeCustomTheme
      ? {
          color: hexRe.test(activeCustomTheme.colors.bgCanvas)
            ? activeCustomTheme.colors.bgCanvas
            : THEME_OVERLAY_COLORS[activeCustomTheme.mode === 'dark' ? 'claude-dark' : 'claude-light'].color,
          symbol: hexRe.test(activeCustomTheme.colors.textPrimary)
            ? activeCustomTheme.colors.textPrimary
            : THEME_OVERLAY_COLORS[activeCustomTheme.mode === 'dark' ? 'claude-dark' : 'claude-light'].symbol,
        }
      : THEME_OVERLAY_COLORS[isBuiltInTheme(settings.theme) ? settings.theme : 'claude-light'];
    const hasRichBg = Boolean(activeCustomTheme?.background && activeCustomTheme.background.type !== 'none');
    window.folioAPI?.setThemeOverlay(
      overlay.color,
      overlay.symbol,
      hasRichBg ? '#00000000' : overlay.color
    );
    window.folioAPI?.setLanguage?.(settings.language);
  }, [settings.theme, activeCustomTheme, settings.contentWidth, settings.language, appPlatform]);

  useEffect(() => {
    window.folioAPI?.pinSyncAppearance?.({
      theme: settings.theme,
      customTheme: activeCustomTheme,
      fontStyle: settings.fontStyle,
      customFontFamily: settings.customFontFamily,
      fontSize: settings.fontSize,
      language: settings.language,
    });
  }, [
    settings.theme,
    activeCustomTheme,
    settings.fontStyle,
    settings.customFontFamily,
    settings.fontSize,
    settings.language,
  ]);

  // Keep Desktop Reference (Pin Board) state synchronized with main process
  useEffect(() => {
    const api = window.folioAPI;
    if (!api) return;
    api.pinGetState?.().then((state) => {
      if (state) setPinBoard(state);
    });
    const unsubPin = api.onPinStateChanged?.((next) => {
      setPinBoard(next);
    });
    return () => {
      unsubPin?.();
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.font = settings.fontStyle;
    if (settings.fontStyle === 'custom' && settings.customFontFamily) {
      root.style.setProperty('--custom-font-family', cssFontFamily(settings.customFontFamily));
    } else {
      root.style.removeProperty('--custom-font-family');
    }
  }, [settings.fontStyle, settings.customFontFamily]);

  // Keep unmodified welcome guide synced with active UI language
  useEffect(() => {
    const welcomeContent = getWelcomeMarkdown(settings.language);
    const welcomeTitle = getMessages(settings.language).common.welcomeTitle;
    setTabs((prev) =>
      prev.map((t) => {
        if (t.isWelcome && t.content !== '' && t.content === t.savedContent) {
          if (t.content === welcomeContent && t.title === welcomeTitle) return t;
          return { ...t, title: welcomeTitle, content: welcomeContent, savedContent: welcomeContent };
        }
        return t;
      })
    );
  }, [settings.language]);

  useEffect(() => {
    document.title = `${isDirty ? '● ' : ''}${activeTab.title} — Folio`;
  }, [activeTab.title, isDirty]);

  useEffect(() => {
    const filePath = activeTab.filePath;
    const api = window.folioAPI;
    if (!api) return;
    let cancelled = false;
    setWatchedPath(null);
    void api.watchFile(filePath).then((watching) => {
      if (!cancelled && watching) setWatchedPath(filePath);
    }).catch(() => {});
    if (!filePath) return;

    // Re-check disk content & encoding whenever a previously backgrounded tab becomes active
    const targetTabId = activeTab.id;
    api.readFile(filePath).then((res) => {
      if (cancelled || !res.ok || res.content === undefined) return;
      const current = tabsRef.current.find((tab) => tab.id === targetTabId);
      if (
        !current || current.filePath !== filePath ||
        current.savedContent !== activeTab.savedContent || current.mtimeMs !== activeTab.mtimeMs ||
        current.sourceEncoding !== activeTab.sourceEncoding || current.externalConflict !== activeTab.externalConflict
      ) return;
      if (res.content === current.savedContent && (!res.encoding || res.encoding === current.sourceEncoding)) return;
      flushActiveRichEditor();
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== targetTabId) return tab;
          const nextEncoding = res.encoding ?? tab.sourceEncoding;
          const nextLineEnding = res.lineEnding ?? tab.lineEnding;
          const nextHasBom = res.hasBom ?? tab.hasBom;
          const encodingChanged = Boolean(res.encoding && res.encoding !== tab.sourceEncoding);
          const contentChanged = res.content !== tab.savedContent;
          const tabDirty = tab.content !== tab.savedContent;
          if (!tabDirty) {
            return {
              ...tab,
              content: res.content!,
              savedContent: res.content!,
              mtimeMs: res.mtimeMs ?? tab.mtimeMs,
              sourceEncoding: nextEncoding,
              lineEnding: nextLineEnding,
              hasBom: nextHasBom,
              encodingBannerDismissed:
                encodingChanged && nextEncoding !== 'utf-8' ? false : tab.encodingBannerDismissed,
              externalConflict: null,
              externalConflictMtimeMs: null,
              externalConflictEncoding: null,
            };
          }

          return {
            ...tab,
            sourceEncoding:
              !contentChanged && encodingChanged ? nextEncoding : tab.sourceEncoding,
            encodingBannerDismissed:
              !contentChanged && encodingChanged && nextEncoding !== 'utf-8'
                ? false
                : tab.encodingBannerDismissed,
            externalConflict: contentChanged ? res.content! : tab.externalConflict,
            externalConflictMtimeMs: contentChanged
              ? (res.mtimeMs ?? tab.externalConflictMtimeMs)
              : tab.externalConflictMtimeMs,
            externalConflictEncoding: contentChanged ? (nextEncoding ?? null) : tab.externalConflictEncoding,
          };
        })
      );
    });

    return () => {
      cancelled = true;
    };
  }, [activeTab.id, activeTab.filePath]);

  const handleInstallCustomThemePath = useCallback(
    async (filePath: string) => {
      if (!window.folioAPI?.installCustomThemePath) return false;
      const res = await window.folioAPI.installCustomThemePath(filePath);
      if (!res.ok || !res.theme) {
        pushToast(
          res.error ? `${msg.toasts.themeInstallFailed}: ${res.error}` : msg.toasts.themeInstallFailed,
          true
        );
        return false;
      }
      const installed = res.theme;
      setCustomThemes((prev) => {
        const next = prev.filter((t) => t.id !== installed.id);
        return [installed, ...next];
      });
      updateSettings({ theme: installed.id });
      pushToast(msg.toasts.themeInstalled(getCustomThemeDisplayName(installed, settings.language)));
      return true;
    },
    [pushToast, updateSettings, msg, settings.language]
  );

  const handleImportCustomTheme = useCallback(async () => {
    if (!window.folioAPI?.importCustomThemeDialog) return;
    const res = await window.folioAPI.importCustomThemeDialog();
    if (res.canceled) return;
    if (!res.ok || !res.theme) {
      pushToast(
        res.error ? `${msg.toasts.themeInstallFailed}: ${res.error}` : msg.toasts.themeInstallFailed,
        true
      );
      return;
    }
    const installed = res.theme;
    setCustomThemes((prev) => {
      const next = prev.filter((t) => t.id !== installed.id);
      return [installed, ...next];
    });
    updateSettings({ theme: installed.id });
    pushToast(msg.toasts.themeInstalled(getCustomThemeDisplayName(installed, settings.language)));
  }, [pushToast, updateSettings, msg, settings.language]);

  const handleRemoveCustomTheme = useCallback(
    async (id: string) => {
      const target = customThemes.find((t) => t.id === id);
      const res = await window.folioAPI?.removeCustomTheme?.(id);
      if (res && !res.ok) {
        pushToast(res.error || msg.toasts.themeInstallFailed, true);
        return;
      }
      setCustomThemes((prev) => prev.filter((t) => t.id !== id));
      if (settings.theme === id) {
        updateSettings({ theme: 'claude-light' });
      }
      if (target) {
        pushToast(msg.toasts.themeRemoved(getCustomThemeDisplayName(target, settings.language)));
      }
    },
    [customThemes, settings.theme, settings.language, updateSettings, pushToast, msg]
  );

  const handleCopyAiThemePrompt = useCallback(async () => {
    const prompt = getAiThemePrompt(settings.language);
    try {
      await navigator.clipboard.writeText(prompt);
      pushToast(msg.toasts.aiPromptCopied);
    } catch {
      pushToast(msg.toasts.copyFailed, true);
    }
  }, [settings.language, pushToast, msg]);

  const loadFolder = useCallback(
    async (targetFolderPath: string) => {
      if (!window.folioAPI) return;
      const res = await window.folioAPI.readFolderTree(targetFolderPath);
      if (res.ok && res.folderPath && res.tree) {
        setFolderPath(res.folderPath);
        setFolderName(res.name || res.folderPath);
        setFolderTree(res.tree);
        updateSettings({
          lastFolderPath: res.folderPath,
          showLeftSidebar: true,
          leftSidebarTab: 'files',
          focusMode: false,
        });
        window.folioAPI.watchFolder(res.folderPath, {
          isLargeWorkspace: Boolean(res.isLargeWorkspace),
        });
        return true;
      } else if (res.error) {
        pushToast(res.error, true);
      }
    },
    [updateSettings, pushToast]
  );

  const handleLoadFolderChildren = useCallback(async (dirPath: string) => {
    if (!window.folioAPI?.readFolderChildren) return;
    const res = await window.folioAPI.readFolderChildren(dirPath);
    if (res.ok && res.children) {
      const targetKey = normalizePathKey(dirPath);
      setFolderTree((prev) => updateFolderNodeChildren(prev, targetKey, res.children!));
    }
  }, []);

  const openFilePath = useCallback(
    async (filePath: string) => {
      const targetKey = normalizePathKey(filePath);
      const existing = tabsRef.current.find(
        (t) => t.filePath && normalizePathKey(t.filePath) === targetKey
      );
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }

      if (!window.folioAPI) return;
      const res = await window.folioAPI.readFile(filePath);
      if (!res.ok || res.content === undefined || !res.filePath) {
        pushToast(res.error || msg.toasts.cannotOpenFile, true);
        return;
      }

      const newTab: DocTab = {
        id: makeId(),
        title: res.name || msg.common.untitledMd,
        filePath: res.filePath,
        dirPath: res.dir || null,
        content: res.content,
        savedContent: res.content,
        mtimeMs: res.mtimeMs,
        sourceEncoding: res.encoding || 'utf-8',
        lineEnding: res.lineEnding || '\n',
        hasBom: Boolean(res.hasBom),
      };

      const alreadyOpen = tabsRef.current.find((t) => normalizePathKey(t.filePath) === normalizePathKey(res.filePath));
      if (alreadyOpen) {
        setActiveTabId(alreadyOpen.id);
        return;
      }
      flushActiveRichEditor();
      setTabs((prev) => {
        if (prev.length === 1 && prev[0].isWelcome && prev[0].content === prev[0].savedContent) {
          return [newTab];
        }
        return [...prev, newTab];
      });
      setActiveTabId(newTab.id);
      setIsScrolled(false);
      recordRecentFile(res.filePath, newTab.title);
    },
    [setTabs, recordRecentFile, pushToast, msg]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!window.folioAPI) return;

      // 1. Prioritize opening the target file or folder passed from OS (double-click / Open With / CLI)
      const initPath = await window.folioAPI.getInitialPath();
      let openedExplicitFolder = false;
      let explicitFileKey: string | null = null;
      if (mounted && initPath) {
        const st = await window.folioAPI.statPath(initPath);
        if (mounted && st.ok && st.isDirectory) {
          openedExplicitFolder = true;
          await loadFolder(initPath);
        } else if (mounted && st.ok && st.isFile) {
          if (isThemePackageFileName(initPath)) {
            await handleInstallCustomThemePath(initPath);
          } else {
            explicitFileKey = normalizePathKey(initPath);
            await openFilePath(initPath);
          }
        }
      }

      // 1b. Restore previous reading session tabs & scroll positions (never stealing focus from explicit OS file open)
      const savedSession = loadReadingSession();
      if (mounted && savedSession && savedSession.tabs.length > 0) {
        const loadedTabs: DocTab[] = [];
        const seenKeys = new Set<string>(explicitFileKey ? [explicitFileKey] : []);
        for (const item of savedSession.tabs) {
          const key = normalizePathKey(item.filePath);
          if (!key || seenKeys.has(key)) continue;
          try {
            const res = await window.folioAPI.readFile(item.filePath);
            if (!mounted) break;
            if (res.ok && res.content !== undefined && res.filePath) {
              seenKeys.add(normalizePathKey(res.filePath));
              scrollPositionsRef.current.set(normalizePathKey(res.filePath), {
                scrollTop: item.scrollTop,
                scrollRatio: item.scrollRatio,
              });
              loadedTabs.push({
                id: makeId(),
                title: res.name || msg.common.untitledMd,
                filePath: res.filePath,
                dirPath: res.dir || null,
                content: res.content,
                savedContent: res.content,
                mtimeMs: res.mtimeMs,
                sourceEncoding: res.encoding || 'utf-8',
                lineEnding: res.lineEnding || '\n',
                hasBom: Boolean(res.hasBom),
              });
            }
          } catch {
            // Silently skip missing or unreadable session files
          }
        }

        if (mounted && loadedTabs.length > 0) {
          flushActiveRichEditor();
          const liveTabs = tabsRef.current;
          const untouched = liveTabs.length === 1 && liveTabs[0].id === 'welcome-tab'
            && liveTabs[0].isWelcome && liveTabs[0].content === liveTabs[0].savedContent;
          if (!untouched || explicitFileKey) {
            const openPaths = new Set(liveTabs.map((t) => normalizePathKey(t.filePath)));
            const additional = loadedTabs.filter((t) => !openPaths.has(normalizePathKey(t.filePath)));
            if (additional.length) setTabs((prev) => [...prev, ...additional]);
          } else {
            const targetActiveKey = normalizePathKey(savedSession.activeFilePath);
            const activeMatch =
              loadedTabs.find((t) => normalizePathKey(t.filePath) === targetActiveKey) ||
              loadedTabs[loadedTabs.length - 1];
            setTabs(() => loadedTabs);
            setActiveTabId(activeMatch.id);
            const savedPos = activeMatch.filePath
              ? scrollPositionsRef.current.get(normalizePathKey(activeMatch.filePath))
              : undefined;
            if (savedPos && (savedPos.scrollTop > 0 || savedPos.scrollRatio > 0)) {
              setRestoreScrollRequest({
                scrollTop: savedPos.scrollTop,
                scrollRatio: savedPos.scrollRatio,
                token: Date.now() + Math.random(),
              });
            }
          }
        }
      }
      if (mounted) {
        sessionRestoredRef.current = true;
      }

      // Hydrate the welcome guide only if no file replaced the initial placeholder tab
      if (mounted) {
        const welcomeContent = getWelcomeMarkdown(settings.language);
        const welcomeTitle = getMessages(settings.language).common.welcomeTitle;
        setTabs((prev) =>
          prev.length === 1 && prev[0].isWelcome && prev[0].content === ''
            ? [
                {
                  ...prev[0],
                  title: welcomeTitle,
                  content: welcomeContent,
                  savedContent: welcomeContent,
                },
              ]
            : prev
        );
      }

      // 2. Restore last folder tree only when no explicit startup folder was requested
      if (mounted && !openedExplicitFolder && settings.lastFolderPath && settings.lastFolderPath !== initPath) {
        const res = await window.folioAPI.readFolderTree(settings.lastFolderPath);
        if (mounted && res.ok && res.folderPath && res.tree) {
          setFolderPath(res.folderPath);
          setFolderName(res.name || res.folderPath);
          setFolderTree(res.tree);
          window.folioAPI.watchFolder(res.folderPath, {
            isLargeWorkspace: Boolean(res.isLargeWorkspace),
          });
        }
      }
    })();

    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!window.folioAPI) return;

    const unsubFile = window.folioAPI.onFileExternalChange(
      ({ filePath, content, encoding, lineEnding, hasBom, mtimeMs }) => {
        const targetKey = normalizePathKey(filePath);
        const diskChanged = tabsRef.current.some((tab) =>
          normalizePathKey(tab.filePath) === targetKey &&
          (content !== tab.savedContent || (encoding && encoding !== tab.sourceEncoding))
        );
        if (diskChanged) flushActiveRichEditor();
        setTabs((prev) =>
          prev.map((tab) => {
            if (!tab.filePath || normalizePathKey(tab.filePath) !== targetKey) return tab;
            const nextEncoding = encoding ?? tab.sourceEncoding;
            const nextLineEnding = lineEnding ?? tab.lineEnding;
            const nextHasBom = hasBom ?? tab.hasBom;
            const encodingChanged = Boolean(encoding && encoding !== tab.sourceEncoding);
            if (tab.content === content && !encodingChanged) return tab;
            const tabDirty = tab.content !== tab.savedContent;
            if (!tabDirty) {
              return {
                ...tab,
                content,
                savedContent: content,
                mtimeMs,
                sourceEncoding: nextEncoding,
                lineEnding: nextLineEnding,
                hasBom: nextHasBom,
                encodingBannerDismissed: encodingChanged && nextEncoding !== 'utf-8' ? false : tab.encodingBannerDismissed,
                externalConflict: null,
                externalConflictMtimeMs: null,
                externalConflictEncoding: null,
              };
            }
            return {
              ...tab,
              externalConflict: content,
              externalConflictMtimeMs: mtimeMs,
              externalConflictEncoding: nextEncoding ?? null,
            };
          })
        );
      }
    );

    const unsubFolder = window.folioAPI.onFolderChanged(({ folderPath: changedPath, tree, shallow }) => {
      setFolderPath((curr) => {
        if (curr && normalizePathKey(curr) === normalizePathKey(changedPath)) {
          setFolderTree((prev) => (shallow ? mergeShallowRootTree(prev, tree) : tree));
        }
        return curr;
      });
    });

    const unsubOS = window.folioAPI.onOpenPathFromOS(async (targetPath) => {
      const st = await window.folioAPI?.statPath(targetPath);
      if (st?.ok && st.isDirectory) loadFolder(targetPath);
      else if (st?.ok && st.isFile) {
        if (isThemePackageFileName(targetPath)) {
          await handleInstallCustomThemePath(targetPath);
        } else {
          openFilePath(targetPath);
        }
      }
    });

    const unsubJump = window.folioAPI.onJumpToSource?.(async ({ filePath, sourceLine }) => {
      suppressNextScrollRestoreRef.current = true;
      if (filePath) {
        await openFilePath(filePath);
      }
      if (typeof sourceLine === 'number' && Number.isFinite(sourceLine)) {
        const token = Date.now() + Math.random();
        setSourceJumpRequest({ line: sourceLine, token });
        setEditorScrollRequest({ line: sourceLine, token });
      }
    });

    return () => {
      unsubFile();
      unsubFolder();
      unsubOS();
      unsubJump?.();
    };
  }, [loadFolder, openFilePath, handleInstallCustomThemePath]);

  const persistSessionNow = useCallback(() => {
    if (!sessionRestoredRef.current) return;
    const currentTabs = tabsRef.current;
    const fileTabs = currentTabs.filter((t) => Boolean(t.filePath)).slice(0, MAX_SESSION_TABS);
    const active = currentTabs.find((t) => t.id === activeTabId);
    const session: ReadingSession = {
      tabs: fileTabs.map((t) => {
        const pos = scrollPositionsRef.current.get(normalizePathKey(t.filePath));
        return {
          filePath: t.filePath!,
          scrollTop: pos?.scrollTop ?? 0,
          scrollRatio: pos?.scrollRatio ?? 0,
        };
      }),
      activeFilePath: active?.filePath || null,
      savedAt: Date.now(),
    };
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // ignore storage quota errors
    }
  }, [activeTabId]);

  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    persistSessionNow();
  }, [tabs, activeTabId, persistSessionNow]);

  // Restore saved scroll position when switching between already-open session tabs
  useEffect(() => {
    if (suppressNextScrollRestoreRef.current) {
      suppressNextScrollRestoreRef.current = false;
      return;
    }
    if (!activeTab.filePath) return;
    const saved = scrollPositionsRef.current.get(normalizePathKey(activeTab.filePath));
    if (saved && (saved.scrollTop > 0 || saved.scrollRatio > 0)) {
      setRestoreScrollRequest({
        scrollTop: saved.scrollTop,
        scrollRatio: saved.scrollRatio,
        token: Date.now() + Math.random(),
      });
    }
  }, [activeTab.id, activeTab.filePath]);

  const handlePreviewScrollPosition = useCallback(
    (scrollTop: number, scrollRatio: number) => {
      const fp = activeTab.filePath;
      if (!fp) return;
      scrollPositionsRef.current.set(normalizePathKey(fp), { scrollTop, scrollRatio });
      if (sessionSaveTimerRef.current) window.clearTimeout(sessionSaveTimerRef.current);
      sessionSaveTimerRef.current = window.setTimeout(() => {
        persistSessionNow();
      }, 300);
    },
    [activeTab.filePath, persistSessionNow]
  );

  const handleOpenFileDialog = useCallback(async () => {
    if (!window.folioAPI) return;
    const paths = await window.folioAPI.openFileDialog();
    if (!paths) return;
    for (const p of paths) {
      await openFilePath(p);
    }
  }, [openFilePath]);

  const handleOpenFolderDialog = useCallback(async () => {
    if (!window.folioAPI) return;
    const res = await window.folioAPI.openFolderDialog();
    if (!res) return;
    setFolderPath(res.folderPath);
    setFolderName(res.name);
    setFolderTree(res.tree);
    updateSettings({
      lastFolderPath: res.folderPath,
      showLeftSidebar: true,
      leftSidebarTab: 'files',
      focusMode: false,
    });
    window.folioAPI.watchFolder(res.folderPath, {
      isLargeWorkspace: Boolean(res.isLargeWorkspace),
    });
  }, [updateSettings]);

  const handleSelectSidebarTab = useCallback(
    (tab: SidebarTab) => updateSettings({ leftSidebarTab: tab }),
    [updateSettings]
  );

  const handleCollapseSidebar = useCallback(
    () => updateSettings({ showLeftSidebar: false }),
    [updateSettings]
  );

  const handleRefreshFolder = useCallback(async () => {
    if (folderPath && await loadFolder(folderPath)) {
      pushToast(msg.toasts.folderRefreshed);
    }
  }, [folderPath, loadFolder, pushToast, msg]);

  const handleCreateFileInFolder = useCallback(
    async (fileName: string) => {
      if (!folderPath || !window.folioAPI) return;
      const res = await window.folioAPI.createFileInFolder(folderPath, fileName);
      if (!res.ok || !res.filePath) {
        pushToast(res.error || msg.toasts.createFailed, true);
        return;
      }
      await loadFolder(folderPath);
      await openFilePath(res.filePath);
      updateSettings({ viewMode: 'split' });
      pushToast(msg.toasts.createdFile(res.name || fileName));
    },
    [folderPath, loadFolder, openFilePath, updateSettings, pushToast, msg]
  );

  const handleNewBlankTab = useCallback(() => {
    const newTab: DocTab = {
      id: makeId(),
      title: msg.common.untitledMd,
      filePath: null,
      dirPath: folderPath,
      content: `# ${msg.common.untitled}\n\n`,
      savedContent: '',
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
    if (settings.viewMode === 'read') {
      updateSettings({ viewMode: 'split' });
    }
  }, [folderPath, settings.viewMode, updateSettings, msg]);

  const handleCloseTab = useCallback(
    (tabId: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      flushActiveRichEditor();
      const target = tabsRef.current.find((t) => t.id === tabId);
      if (!target) return;
      if (target.content !== target.savedContent) {
        const ok = window.confirm(msg.toasts.confirmCloseUnsaved(target.title));
        if (!ok) return;
      }

      setTabs((prev) => {
        if (prev.length <= 1) {
          const welcomeContent = getWelcomeMarkdown(settings.language);
          const fallback: DocTab = {
            id: makeId(),
            title: msg.common.welcomeTitle,
            filePath: null,
            dirPath: null,
            content: welcomeContent,
            savedContent: welcomeContent,
            isWelcome: true,
          };
          setActiveTabId(fallback.id);
          return [fallback];
        }
        const idx = prev.findIndex((t) => t.id === tabId);
        const next = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId) {
          const nextActive = next[Math.max(0, idx - 1)] || next[0];
          setActiveTabId(nextActive.id);
        }
        return next;
      });
    },
    [activeTabId, settings.language, msg, setTabs]
  );

  const changeTabContent = useCallback(
    (tabId: string, nextContent: string) => {
      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, content: nextContent } : t))
      );
    },
    [setTabs]
  );
  const handleContentChange = useCallback(
    (content: string) => changeTabContent(activeTab.id, content),
    [activeTab.id, changeTabContent]
  );

  const confirmOverwrite = useCallback(
    async (title: string): Promise<boolean> => {
      if (window.folioAPI?.confirmOverwriteConflict) {
        return window.folioAPI.confirmOverwriteConflict(title);
      }
      return window.confirm(msg.conflict.confirmOverwrite(title));
    },
    [msg]
  );

  const saveTabAs = useCallback(
    async (targetTab: DocTab): Promise<boolean> => {
      if (!window.folioAPI) return false;
      const defaultName = targetTab.title.endsWith('.md')
        ? targetTab.title
        : `${targetTab.title}.md`;
      const res = await window.folioAPI.saveAsDialog(defaultName);
      if (res.canceled) return false;
      if (!res.ok || !res.filePath) {
        pushToast(res.error || msg.toasts.saveFailed, true);
        return false;
      }

      const savedKey = normalizePathKey(res.filePath);
      const isDestination = (t: DocTab) =>
        t.id !== targetTab.id && normalizePathKey(t.filePath) === savedKey;
      flushActiveRichEditor();
      if (!tabsRef.current.some((t) => t.id === targetTab.id)) return false;
      const destination = tabsRef.current.find(isDestination);
      if (destination && destination.content !== destination.savedContent) {
        pushToast(msg.toasts.saveAsTargetDirty(destination.title), true);
        return false;
      }
      const written = await window.folioAPI.writeFile(res.filePath, targetTab.content, {
        lineEnding: targetTab.lineEnding,
        hasBom: targetTab.hasBom,
      });
      if (!written.ok) {
        pushToast(written.error || msg.toasts.saveFailed, true);
        return false;
      }
      flushActiveRichEditor();
      setTabs((prev) => {
        const other = prev.find(isDestination);
        if (other && (other.content !== other.savedContent || !prev.some((t) => t.id === targetTab.id))) {
          // Keep the destination's live draft if it changed while the write was pending.
          const observedOwnWrite = other.externalConflict === targetTab.content &&
            (!other.externalConflictEncoding || other.externalConflictEncoding === 'utf-8');
          return prev.map((t) => t.id === other.id ? {
            ...t,
            content: t.content === t.savedContent ? targetTab.content : t.content,
            savedContent: targetTab.content,
            mtimeMs: written.mtimeMs,
            sourceEncoding: 'utf-8',
            lineEnding: targetTab.lineEnding,
            hasBom: targetTab.hasBom,
            ...(observedOwnWrite && {
              externalConflict: null,
              externalConflictMtimeMs: null,
              externalConflictEncoding: null,
            }),
          } : t);
        }
        if (other) setActiveTabId((id) => id === other.id ? targetTab.id : id);
        return prev
          .filter((t) => !isDestination(t))
          .map((t) =>
            t.id === targetTab.id
              ? {
                  ...t,
                  title: res.name || t.title,
                  filePath: res.filePath!,
                  dirPath: res.dir || null,
                  savedContent: targetTab.content,
                  mtimeMs: written.mtimeMs,
                  sourceEncoding: 'utf-8',
                  encodingBannerDismissed: false,
                  isWelcome: false,
                  externalConflict: null,
                  externalConflictMtimeMs: null,
                  externalConflictEncoding: null,
                }
              : t
          );
      });
      recordRecentFile(res.filePath, res.name || defaultName);
      pushToast(msg.toasts.savedFile(res.name || defaultName));
      return true;
    },
    [setTabs, recordRecentFile, pushToast, msg]
  );

  const saveTab = useCallback(
    async (snapshot: DocTab): Promise<boolean> => {
      if (!window.folioAPI) return false;
      if (!snapshot.filePath) return saveTabAs(snapshot);

      // Never rewrite an unchanged file on disk (protects legacy/GBK files and avoids needless disk writes)
      if (
        snapshot.content === snapshot.savedContent &&
        (snapshot.externalConflict === null || snapshot.externalConflict === undefined)
      ) {
        return true;
      }

      const promptEncodingDecision = async (enc: DocTab['sourceEncoding']): Promise<'utf8' | 'save-as' | 'cancel'> => {
        const encodingLabel = enc || 'unknown';
        if (window.folioAPI?.confirmEncodingSave) {
          return window.folioAPI.confirmEncodingSave(snapshot.title, encodingLabel);
        }
        return window.confirm(msg.encoding.confirmConvert(snapshot.title, encodingLabel))
          ? 'utf8'
          : 'cancel';
      };

      // If this file was decoded from a legacy non-UTF-8 encoding (e.g. GBK/UTF-16), confirm before converting to UTF-8
      let encodingConfirmed = false;
      if (snapshot.sourceEncoding && snapshot.sourceEncoding !== 'utf-8') {
        const encChoice = await promptEncodingDecision(snapshot.sourceEncoding);
        if (encChoice === 'cancel') return false;
        if (encChoice === 'save-as') {
          return saveTabAs(snapshot);
        }
        encodingConfirmed = true;
      }

      let forceWrite = false;
      let expectedExists = true;
      let confirmedDiskContent: string | undefined;
      let confirmedDiskEncoding: DocTab['sourceEncoding'];

      if (snapshot.externalConflict !== null && snapshot.externalConflict !== undefined) {
        const ok = await confirmOverwrite(snapshot.title);
        if (!ok) return false;
        forceWrite = true;
        confirmedDiskContent = snapshot.externalConflict;
        confirmedDiskEncoding = snapshot.externalConflictEncoding ?? undefined;
      }

      const writePayload = () =>
        window.folioAPI!.writeFile(snapshot.filePath!, snapshot.content, {
          lineEnding: snapshot.lineEnding || '\n',
          hasBom: Boolean(snapshot.hasBom),
          expectedMtimeMs: snapshot.mtimeMs,
          expectedSavedContent: snapshot.savedContent,
          expectedEncoding: encodingConfirmed ? undefined : snapshot.sourceEncoding,
          expectedExists,
          confirmedDiskContent,
          confirmedDiskEncoding,
          force: forceWrite,
        });

      let res = await writePayload();

      // Handle disk-level guards (deleted/renamed externally, background encoding change, or secondary conflict)
      for (let attempt = 0; attempt < 3 && !res.ok; attempt++) {
        if (res.missingOnDisk) {
          const recreate = window.folioAPI.confirmMissingFile
            ? await window.folioAPI.confirmMissingFile(snapshot.title)
            : window.confirm(msg.conflict.confirmOverwrite(snapshot.title));
          if (!recreate) return false;
          expectedExists = false;
          forceWrite = false;
          confirmedDiskContent = undefined;
          confirmedDiskEncoding = undefined;
          res = await writePayload();
          continue;
        }

        if (res.encodingChanged && res.diskEncoding) {
          const detectedEnc = res.diskEncoding;
          setTabs((prev) =>
            prev.map((t) =>
              t.id === snapshot.id
                ? {
                    ...t,
                    sourceEncoding: detectedEnc,
                    encodingBannerDismissed: false,
                  }
                : t
            )
          );
          const encChoice = await promptEncodingDecision(detectedEnc);
          if (encChoice === 'cancel') return false;
          if (encChoice === 'save-as') {
            return saveTabAs(snapshot);
          }
          encodingConfirmed = true;
          res = await writePayload();
          continue;
        }

        if (res.conflict) {
          setTabs((prev) =>
            prev.map((t) =>
              t.id === snapshot.id
                ? {
                    ...t,
                    externalConflict: res.diskContent ?? t.externalConflict,
                    externalConflictMtimeMs: res.diskMtimeMs ?? t.externalConflictMtimeMs,
                    externalConflictEncoding: res.diskEncoding ?? t.externalConflictEncoding,
                  }
                : t
            )
          );
          const ok = await confirmOverwrite(snapshot.title);
          if (!ok) return false;
          expectedExists = true;
          forceWrite = true;
          confirmedDiskContent = res.diskContent;
          confirmedDiskEncoding = res.diskEncoding;
          res = await writePayload();
          continue;
        }

        break;
      }

      if (!res.ok) {
        pushToast(res.error || msg.toasts.saveFailed, true);
        return false;
      }
      setTabs((prev) =>
        prev.map((t) =>
          t.id === snapshot.id
            ? {
                ...t,
                savedContent: snapshot.content,
                mtimeMs: res.mtimeMs,
                sourceEncoding: 'utf-8',
                encodingBannerDismissed: false,
                externalConflict: null,
                externalConflictMtimeMs: null,
                externalConflictEncoding: null,
              }
            : t
        )
      );
      pushToast(msg.toasts.savedFile(snapshot.title));
      return true;
    },
    [setTabs, saveTabAs, confirmOverwrite, pushToast, msg]
  );

  const requestSave = useCallback((tabId: string, saveAs = false) => {
    const result = saveQueue.current.then(async () => {
      flushActiveRichEditor();
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab) return false;
      return saveAs ? saveTabAs(tab) : saveTab(tab);
    }).catch((error: unknown) => {
      pushToast(error instanceof Error ? error.message : msg.toasts.saveFailed, true);
      return false;
    });
    saveQueue.current = result.then(() => {});
    return result;
  }, [saveTab, saveTabAs, pushToast, msg]);

  const handleSaveAs = useCallback(() => requestSave(activeTab.id, true), [requestSave, activeTab.id]);
  const handleSave = useCallback(() => requestSave(activeTab.id), [requestSave, activeTab.id]);

  const clearDragOverlay = useCallback(() => {
    dragCounterRef.current = 0;
    setIsDraggingOver(false);
  }, []);

  const saveImagesForActiveTab = useCallback(
    async (inputs: EditorImageInput[]): Promise<SavedEditorImage[]> => {
      if (inputs.length === 0 || !window.folioAPI?.saveImageAsset) return [];
      const tab = tabsRef.current.find((t) => t.id === activeTabId);
      if (!tab) return [];

      let documentPath = tab.filePath;
      if (!documentPath) {
        const shouldSave = window.folioAPI.confirmSaveBeforeImage
          ? await window.folioAPI.confirmSaveBeforeImage()
          : window.confirm(msg.toasts.imageSaveBeforeInsertConfirm);
        if (!shouldSave) {
          pushToast(msg.toasts.imageNeedsSave);
          return [];
        }
        const saved = await requestSave(tab.id, true);
        if (!saved) {
          pushToast(msg.toasts.imageNeedsSave);
          return [];
        }
        documentPath = tabsRef.current.find((t) => t.id === tab.id)?.filePath || null;
        if (!documentPath) return [];
      }

      const results: SavedEditorImage[] = [];
      let lastError: string | null = null;
      for (const input of inputs) {
        const sourcePath =
          input.sourcePath ||
          (input.file ? window.folioAPI.getPathForFile(input.file) : '') ||
          undefined;
        let res;
        if (sourcePath) {
          res = await window.folioAPI.saveImageAsset({
            documentPath,
            sourcePath,
            fileName: input.fileName || input.file?.name,
            mimeType: input.mimeType || input.file?.type,
          });
        } else if (input.file) {
          const buf = await input.file.arrayBuffer();
          res = await window.folioAPI.saveImageAsset({
            documentPath,
            bytes: new Uint8Array(buf),
            fileName: input.fileName || input.file.name,
            mimeType: input.mimeType || input.file.type,
          });
        } else {
          continue;
        }

        if (res.ok && res.relativePath && res.absolutePath && res.fileName) {
          results.push({
            relativePath: res.relativePath,
            absolutePath: res.absolutePath,
            fileName: res.fileName,
            alt: res.alt || 'image',
          });
        } else {
          lastError = res.error || msg.toasts.imageInsertFailed;
        }
      }

      if (results.length > 0) {
        pushToast(msg.toasts.imageInserted(results.length));
      } else if (lastError) {
        pushToast(lastError, true);
      }
      return results;
    },
    [activeTabId, requestSave, pushToast, msg]
  );

  const handlePickAndSaveImages = useCallback(async (): Promise<SavedEditorImage[]> => {
    if (!window.folioAPI?.pickImageDialog) return [];
    const paths = await window.folioAPI.pickImageDialog();
    if (!paths || paths.length === 0) return [];
    return saveImagesForActiveTab(paths.map((sourcePath) => ({ sourcePath })));
  }, [saveImagesForActiveTab]);

  const getDirtyTabs = useCallback(() => {
    flushActiveRichEditor();
    return tabsRef.current.filter((t) => t.content !== t.savedContent);
  }, []);

  const confirmEditsBeforeExit = useCallback(async () => {
    await saveQueue.current;
    const dirty = getDirtyTabs();
    if (!dirty.length) return true;
    const choice = window.folioAPI?.confirmUnsavedClose
      ? await window.folioAPI.confirmUnsavedClose(dirty.map((t) => t.title))
      : window.confirm(msg.toasts.confirmCloseUnsaved(dirty[0].title)) ? 'discard' : 'cancel';
    if (choice !== 'save') return choice === 'discard';
    for (const tab of dirty) {
      if (!await requestSave(tab.id)) return false;
    }
    return getDirtyTabs().length === 0;
  }, [getDirtyTabs, requestSave, msg]);

  // Guard main window close against losing unsaved changes
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      persistSessionNow();
      if (window.folioAPI?.onRequestClose) return; // Handled via native Electron close dialog
      const hasDirty = getDirtyTabs().length > 0;
      if (hasDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    const unsubClose = window.folioAPI?.onRequestClose?.(async () => {
      if (closingInProgressRef.current) return;
      closingInProgressRef.current = true;
      try {
        persistSessionNow();
        if (await confirmEditsBeforeExit()) {
          await window.folioAPI?.confirmClose?.();
        }
      } finally {
        closingInProgressRef.current = false;
      }
    });

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      unsubClose?.();
    };
  }, [getDirtyTabs, confirmEditsBeforeExit, persistSessionNow]);

  const exportDocument = useCallback(async (format: 'pdf' | 'html' | 'png') => {
    const api = window.folioAPI;
    if (!api || isExporting) return;
    const write = { pdf: api.exportPdf, html: api.exportHtml, png: api.exportPng }[format];
    if (!write) return;

    flushActiveRichEditor();
    const snapshot = tabsRef.current.find((tab) => tab.id === activeTab.id);
    if (!snapshot) return;
    const baseName = snapshot.title.replace(/\.(md|markdown|mdown|mkd|mdx|txt)$/i, '');
    const failed = msg.toasts[`${format}ExportFailed`];
    setIsExporting(true);
    try {
      // Capture one document before loading export code or awaiting diagram rendering.
      const html = snapshot.content === deferredContent
        ? rendered.html
        : renderMarkdown(snapshot.content, snapshot.dirPath, settings.language).html;
      const { buildStandaloneHtml, buildPngExportHtml } = await import('../lib/exportHtml');
      const documentHtml = format === 'png'
        ? await buildPngExportHtml(html, baseName, settings, activeCustomTheme)
        : await buildStandaloneHtml(html, baseName, settings, format === 'pdf', activeCustomTheme);
      const result = await write(documentHtml, baseName);
      if (result.canceled) return;
      if (!result.ok) pushToast(result.error || failed, true);
      else if ('truncated' in result && result.truncated) pushToast(msg.toasts.pngExportedTruncated);
      else pushToast(msg.toasts[`${format}Exported`]);
    } catch (error) {
      pushToast(error instanceof Error ? `${failed}: ${error.message}` : failed, true);
    } finally {
      setIsExporting(false);
    }
  }, [activeTab.id, deferredContent, rendered.html, settings, activeCustomTheme, isExporting, pushToast, msg]);

  const handleExportPdf = useCallback(() => exportDocument('pdf'), [exportDocument]);
  const handleExportHtml = useCallback(() => exportDocument('html'), [exportDocument]);
  const handleExportPng = useCallback(() => exportDocument('png'), [exportDocument]);

  const handlePinExcerpt = useCallback(
    async (payload: PinExcerptPayload) => {
      if (!window.folioAPI?.pinAddExcerpt) return;
      const next = await window.folioAPI.pinAddExcerpt({
        ...payload,
        sourceFilePath: activeTab.filePath,
        sourceFileName: activeTab.title,
        sourceDirPath: activeTab.dirPath,
      });
      if (next) setPinBoard(next);
      pushToast(msg.toasts.pinnedToDesktop);
    },
    [activeTab.filePath, activeTab.title, activeTab.dirPath, pushToast, msg]
  );

  const handleOpenSearchMatch = useCallback(
    async (filePath: string, sourceLine: number) => {
      suppressNextScrollRestoreRef.current = true;
      await openFilePath(filePath);
      const token = Date.now() + Math.random();
      setSourceJumpRequest({ line: sourceLine, token });
      setEditorScrollRequest({ line: sourceLine, token });
    },
    [openFilePath]
  );

  const handleFocusFolderContentSearch = useCallback(() => {
    updateSettings({
      showLeftSidebar: true,
      leftSidebarTab: 'files',
      focusMode: false,
    });
    setSidebarSearchFocusRequest({ mode: 'content', token: Date.now() + Math.random() });
  }, [updateSettings]);

  const handleTogglePinWindow = useCallback(() => {
    if (pinBoard?.visible) {
      window.folioAPI?.pinHide?.();
    } else {
      window.folioAPI?.pinShow?.();
    }
  }, [pinBoard?.visible]);

  const handleDownloadUpdate = useCallback(async () => {
    if (!availableUpdate || !window.folioAPI) return;
    if (!availableUpdate.canInstallInApp || !window.folioAPI.downloadUpdate) {
      window.folioAPI.openExternal(availableUpdate.releaseUrl);
      return;
    }
    setUpdateProgress({
      phase: 'downloading',
      version: availableUpdate.version,
      percent: 0,
    });
    const res = await window.folioAPI.downloadUpdate(availableUpdate);
    if (!res.ok) {
      setUpdateProgress(null);
      pushToast(
        res.error ? `${msg.status.updateDownloadFailed}: ${res.error}` : msg.status.updateDownloadFailed,
        true
      );
    }
  }, [availableUpdate, pushToast, msg]);

  const handleInstallUpdate = useCallback(async () => {
    if (!window.folioAPI?.installUpdate) return;
    if (!await confirmEditsBeforeExit()) return;

    const res = await window.folioAPI.installUpdate();
    if (!res.ok && availableUpdate) {
      setUpdateProgress(null);
      pushToast(res.error || msg.status.updateDownloadFailed, true);
      window.folioAPI.openExternal(availableUpdate.releaseUrl);
    }
  }, [confirmEditsBeforeExit, availableUpdate, pushToast, msg]);

  const handleJumpToHeading = useCallback(
    (id: string) => {
      const tocItem = rendered.toc.find((t) => t.id === id);
      const targetLine = tocItem?.line;
      const token = Date.now() + Math.random();

      if (settings.viewMode === 'edit') {
        updateSettings({ viewMode: 'split' });
        if (typeof targetLine === 'number') {
          setEditorScrollRequest({ line: targetLine, token });
        }
        setPreviewScrollRequest({ id, token, instant: true });
      } else if (settings.viewMode === 'split') {
        if (typeof targetLine === 'number') {
          setEditorScrollRequest({ line: targetLine, token });
        }
        setPreviewScrollRequest({ id, token, instant: false });
      } else {
        setPreviewScrollRequest({ id, token, instant: false });
      }
      setActiveHeadingId(id);
    },
    [rendered.toc, settings.viewMode, updateSettings]
  );

  const handleFindMatchCount = useCallback((c: number) => {
    setFindMatchCount(c);
    setFindIndex((curr) => (c > 0 ? Math.min(curr, c - 1) : 0));
  }, []);

  const handleOpenRelativeLink = useCallback(
    async (resolvedPath: string, hash?: string) => {
      if (!window.folioAPI) return;
      const st = await window.folioAPI.statPath(resolvedPath);
      if (st.ok && st.isDirectory) {
        await loadFolder(resolvedPath);
        return;
      }
      if (st.ok && st.isFile) {
        const ext = (st.ext || '').toLowerCase();
        if (!TEXT_DOC_EXTENSIONS.has(ext)) {
          const opened = await window.folioAPI.openLocalPath?.(resolvedPath);
          if (!opened) {
            pushToast(msg.toasts.cannotOpenFile, true);
          }
          return;
        }
        await openFilePath(resolvedPath);
        if (hash) {
          setTimeout(() => {
            try {
              const targetId = decodeURIComponent(hash);
              const dest = previewArticleRef.current?.querySelector(
                `[id="${CSS.escape(targetId)}"]`
              );
              dest?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } catch {
              // ignore invalid hash
            }
          }, 120);
        }
      } else {
        pushToast(msg.toasts.cannotOpenFile, true);
      }
    },
    [loadFolder, openFilePath, pushToast, msg]
  );

  const handleToggleTask = useCallback(
    (line: number) => {
      if (activeTab.content !== deferredContent) return;
      handleContentChange(toggleTaskAtLine(activeTab.content, line));
    },
    [activeTab.content, deferredContent, handleContentChange]
  );

  const handleEditorScrollSync = useCallback((ratio: number) => {
    const preview = previewScrollRef.current;
    if (!preview) return;
    const maxScroll = preview.scrollHeight - preview.clientHeight;
    if (maxScroll > 0) {
      preview.scrollTop = ratio * maxScroll;
    }
  }, []);

  const toggleFocusMode = useCallback(() => {
    updateSettings({ focusMode: !settings.focusMode });
  }, [settings.focusMode, updateSettings]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && paletteOpen) {
        e.preventDefault();
        setPaletteOpen(false);
        return;
      }
      if (e.key === 'Escape' && settings.focusMode && !findOpen) {
        updateSettings({ focusMode: false });
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      const key = e.key.toLowerCase();
      if (key === 'p' && e.shiftKey) {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (key === 'k' && !e.shiftKey) {
        const targetEl = e.target as HTMLElement | null;
        const inEditable = Boolean(
          targetEl &&
            (targetEl.tagName === 'INPUT' ||
              targetEl.tagName === 'TEXTAREA' ||
              targetEl.isContentEditable ||
              targetEl.closest('.ProseMirror'))
        );
        if (!inEditable) {
          e.preventDefault();
          setPaletteOpen((v) => !v);
          return;
        }
      }
      if (key === ',') {
        e.preventDefault();
        setSettingsOpenRequest({ token: Date.now() + Math.random() });
      } else if (key === 'o' && e.shiftKey) {
        e.preventDefault();
        handleOpenFolderDialog();
      } else if (key === 'o') {
        e.preventDefault();
        handleOpenFileDialog();
      } else if (key === 's' && e.shiftKey) {
        e.preventDefault();
        handleSaveAs();
      } else if (key === 's') {
        e.preventDefault();
        handleSave();
      } else if (key === 'n') {
        e.preventDefault();
        handleNewBlankTab();
      } else if (key === 'w') {
        e.preventDefault();
        handleCloseTab(activeTab.id);
      } else if (key === 'e') {
        e.preventDefault();
        const cycle =
          settings.viewMode === 'read' ? 'split' : settings.viewMode === 'split' ? 'edit' : 'read';
        updateSettings({ viewMode: cycle });
      } else if (key === '\\') {
        e.preventDefault();
        if (settings.focusMode) {
          updateSettings({ focusMode: false, showLeftSidebar: true });
        } else {
          updateSettings({ showLeftSidebar: !settings.showLeftSidebar });
        }
      } else if (key === 'f' && e.shiftKey) {
        e.preventDefault();
        toggleFocusMode();
      } else if (key === 'f') {
        e.preventDefault();
        setFindOpen(true);
      } else if (key === '=' || key === '+') {
        e.preventDefault();
        updateSettings({ fontSize: Math.min(23, settings.fontSize + 1) });
      } else if (key === '-') {
        e.preventDefault();
        updateSettings({ fontSize: Math.max(13, settings.fontSize - 1) });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab.id,
    findOpen,
    paletteOpen,
    settings.viewMode,
    settings.showLeftSidebar,
    settings.focusMode,
    settings.fontSize,
    handleOpenFileDialog,
    handleOpenFolderDialog,
    handleSave,
    handleSaveAs,
    handleNewBlankTab,
    handleCloseTab,
    toggleFocusMode,
    updateSettings,
  ]);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingOver(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingOver(false);

    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0 || !window.folioAPI) return;

    const allImages = files.every(
      (f) => isImageFile(f) || isImageFilePath(window.folioAPI?.getPathForFile(f))
    );
    if (allImages) {
      if (settings.viewMode === 'split' || settings.viewMode === 'edit') {
        const saved = await saveImagesForActiveTab(files.map((file) => ({ file })));
        if (saved.length > 0) {
          flushActiveRichEditor();
          const current = tabsRef.current.find((t) => t.id === activeTabId);
          if (current) {
            const snippet = saved
              .map((img) => formatMarkdownImage(img.relativePath, img.alt))
              .join('\n');
            const sep = current.content && !current.content.endsWith('\n') ? '\n\n' : '\n';
            changeTabContent(current.id, `${current.content}${sep}${snippet}\n`);
          }
        }
      } else {
        pushToast(msg.toasts.imageDropRequiresEdit);
      }
      return;
    }

    for (const f of files) {
      const filePath = window.folioAPI.getPathForFile(f);
      if (!filePath) continue;
      if (isThemePackageFileName(filePath) || isThemePackageFileName(f.name)) {
        await handleInstallCustomThemePath(filePath);
        continue;
      }
      const st = await window.folioAPI.statPath(filePath);
      if (st.ok && st.isDirectory) {
        await loadFolder(filePath);
      } else if (st.ok && st.isFile) {
        await openFilePath(filePath);
      }
    }
  };

  const showPreview = settings.viewMode === 'read' || settings.viewMode === 'split';
  const showEditor = settings.viewMode === 'split' || settings.viewMode === 'edit';
  const showSidebar = settings.showLeftSidebar && !settings.focusMode;
  const showOutlineRail = settings.showRightOutline && !settings.focusMode && showPreview;
  const showTabBar = tabs.length > 1;

  const effectiveMermaidTheme = activeCustomTheme
    ? activeCustomTheme.mode === 'dark'
      ? 'claude-dark'
      : 'claude-light'
    : settings.theme;

  return (
    <>
      <ThemeBackground theme={activeCustomTheme} />
      <div
        className={`app-shell ${settings.focusMode ? 'focus-mode' : ''} ${!showSidebar ? 'sidebar-collapsed' : ''}`}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
      {showSidebar && (
        <Sidebar
          language={settings.language}
          isMac={isMac}
          activeTab={settings.leftSidebarTab}
          onSelectTab={handleSelectSidebarTab}
          folderPath={folderPath}
          folderName={folderName}
          tree={folderTree}
          activeFilePath={activeTab.filePath}
          recentFiles={settings.recentFiles}
          toc={settings.leftSidebarTab === 'outline' ? rendered.toc : EMPTY_TOC}
          activeHeadingId={settings.leftSidebarTab === 'outline' ? activeHeadingId : null}
          searchFocusRequest={sidebarSearchFocusRequest}
          onOpenFile={handleOpenFileDialog}
          onOpenFolder={handleOpenFolderDialog}
          onNewBlankTab={handleNewBlankTab}
          onRefreshFolder={handleRefreshFolder}
          onLoadFolderChildren={handleLoadFolderChildren}
          onOpenFilePath={openFilePath}
          onOpenSearchMatch={handleOpenSearchMatch}
          onRemoveRecentFile={handleRemoveRecentFile}
          onClearRecentFiles={handleClearRecentFiles}
          onCreateFileInFolder={handleCreateFileInFolder}
          onJumpToHeading={handleJumpToHeading}
          onCollapse={handleCollapseSidebar}
        />
      )}

      <div className="stage">
        <TitleBar
          settings={settings}
          isMac={isMac}
          customThemes={customThemes}
          settingsOpenRequest={settingsOpenRequest}
          docTitle={activeTab.title}
          folderName={folderName}
          showSingleDocTitle={!showTabBar}
          isDirty={isDirty}
          isScrolled={isScrolled}
          isExporting={isExporting}
          onUpdateSettings={updateSettings}
          onImportCustomTheme={handleImportCustomTheme}
          onRemoveCustomTheme={handleRemoveCustomTheme}
          onCopyAiThemePrompt={handleCopyAiThemePrompt}
          onSave={handleSave}
          onSaveAs={handleSaveAs}
          onExportPdf={handleExportPdf}
          onExportHtml={handleExportHtml}
          onExportPng={handleExportPng}
          onToggleFind={() => setFindOpen((v) => !v)}
          onToggleFocus={toggleFocusMode}
        />

        {/* Multi-document tab strip — exact 36px height aligned with sidebar nav tabs */}
        {showTabBar && (
          <div className="tabbar">
            {tabs.map((tab) => {
              const tabDirty = tab.content !== tab.savedContent;
              const isActive = tab.id === activeTab.id;
              return (
                <div
                  key={tab.id}
                  className={`doc-tab ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveTabId(tab.id)}
                  title={tab.filePath || tab.title}
                >
                  {tabDirty && <span className="dirty-dot" title={msg.common.unsaved} />}
                  <span className="doc-tab-title">
                    {tab.title.replace(/\.(md|markdown)$/i, '')}
                  </span>
                  <button
                    type="button"
                    className="tab-close"
                    onClick={(e) => handleCloseTab(tab.id, e)}
                    title={msg.common.closeTabTitle}
                  >
                    <X size={11.5} />
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              className="tab-add-btn"
              onClick={handleNewBlankTab}
              title={msg.sidebar.newDocTitle}
            >
              <Plus size={13.5} />
            </button>
            <div className="tabbar-drag-spacer" aria-hidden="true" />
          </div>
        )}

        {activeTab.externalConflict !== null && activeTab.externalConflict !== undefined && (
          <div className="conflict-banner">
            <span>{msg.conflict.message}</span>
            <div className="conflict-actions">
              <button
                type="button"
                className="icon-btn primary"
                onClick={() => {
                  const latest = activeTab.externalConflict!;
                  const latestMtime = activeTab.externalConflictMtimeMs ?? activeTab.mtimeMs;
                  const latestEncoding = activeTab.externalConflictEncoding ?? activeTab.sourceEncoding;
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.id === activeTab.id
                        ? {
                            ...t,
                            content: latest,
                            savedContent: latest,
                            mtimeMs: latestMtime,
                            sourceEncoding: latestEncoding,
                            encodingBannerDismissed:
                              latestEncoding && latestEncoding !== 'utf-8' ? false : t.encodingBannerDismissed,
                            externalConflict: null,
                            externalConflictMtimeMs: null,
                            externalConflictEncoding: null,
                          }
                        : t
                    )
                  );
                  pushToast(msg.conflict.reloaded);
                }}
              >
                {msg.conflict.reload}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.id === activeTab.id ? { ...t, externalConflict: null } : t
                    )
                  );
                }}
              >
                {msg.conflict.keepLocal}
              </button>
            </div>
          </div>
        )}

        {activeTab.sourceEncoding &&
          activeTab.sourceEncoding !== 'utf-8' &&
          !activeTab.encodingBannerDismissed && (
            <div className="conflict-banner encoding-banner">
              <span>
                {activeTab.sourceEncoding === 'gb18030'
                  ? msg.encoding.bannerGb18030
                  : msg.encoding.bannerUnknown}
              </span>
              <div className="conflict-actions">
                <button type="button" className="icon-btn primary" onClick={handleSaveAs}>
                  {msg.encoding.saveAsUtf8}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => {
                    setTabs((prev) =>
                      prev.map((t) =>
                        t.id === activeTab.id ? { ...t, encodingBannerDismissed: true } : t
                      )
                    );
                  }}
                >
                  {msg.encoding.dismiss}
                </button>
              </div>
            </div>
          )}

        <div className="stage-body">
          {findOpen && (
            <FindBar
              language={settings.language}
              query={findQuery}
              matchCount={findMatchCount}
              currentIndex={findIndex}
              onChangeQuery={(q) => {
                setFindQuery(q);
                setFindIndex(0);
              }}
              onNext={() =>
                setFindIndex((idx) => (findMatchCount > 0 ? (idx + 1) % findMatchCount : 0))
              }
              onPrev={() =>
                setFindIndex((idx) =>
                  findMatchCount > 0 ? (idx - 1 + findMatchCount) % findMatchCount : 0
                )
              }
              onClose={() => {
                setFindOpen(false);
                setFindQuery('');
              }}
            />
          )}

          <div className={`panes ${settings.viewMode}`}>
            {showEditor &&
              (settings.viewMode === 'edit' && settings.editorMode === 'wysiwyg' ? (
                <Suspense
                  fallback={
                    <div className="rich-editor-loading">{msg.editor.loadingRichEditor}</div>
                  }
                >
                  <RichEditorPane
                    getTabContent={getTabContent}
                    language={settings.language}
                    tabId={activeTab.id}
                    value={activeTab.content}
                    dirPath={activeTab.dirPath}
                    fontSize={settings.fontSize}
                    editorMode={settings.editorMode}
                    findQuery={findQuery}
                    findIndex={findIndex}
                    onFindMatchCount={handleFindMatchCount}
                    onChangeEditorMode={(mode) => updateSettings({ editorMode: mode })}
                    onChange={changeTabContent}
                    onSaveImages={saveImagesForActiveTab}
                    onPickImages={handlePickAndSaveImages}
                    onClearDragOverlay={clearDragOverlay}
                  />
                </Suspense>
              ) : (
                <EditorPane
                  getTabContent={getTabContent}
                  key={activeTab.id}
                  tabId={activeTab.id}
                  language={settings.language}
                  value={activeTab.content}
                  solo={settings.viewMode === 'edit'}
                  editorMode={settings.editorMode}
                  findQuery={settings.viewMode === 'edit' ? findQuery : ''}
                  findIndex={findIndex}
                  scrollToLineRequest={editorScrollRequest}
                  onFindMatchCount={settings.viewMode === 'edit' ? handleFindMatchCount : undefined}
                  onChangeEditorMode={(mode) => updateSettings({ editorMode: mode })}
                  onChange={handleContentChange}
                  onScrollRatio={settings.viewMode === 'split' ? handleEditorScrollSync : undefined}
                  onSaveImages={saveImagesForActiveTab}
                  onPickImages={handlePickAndSaveImages}
                  onClearDragOverlay={clearDragOverlay}
                />
              ))}

            {showPreview && (
              <PreviewPane
                language={settings.language}
                html={rendered.html}
                dirPath={activeTab.dirPath}
                toc={rendered.toc}
                theme={effectiveMermaidTheme}
                fontSize={settings.fontSize}
                fontStyle={settings.fontStyle}
                customFontFamily={settings.customFontFamily}
                contentWidth={settings.contentWidth}
                layoutKey={`${settings.viewMode}:${settings.focusMode}:${settings.showLeftSidebar}:${settings.showRightOutline}`}
                findQuery={findQuery}
                findIndex={findIndex}
                scrollToHeadingRequest={previewScrollRequest}
                sourceJumpRequest={deferredContent === activeTab.content ? sourceJumpRequest : null}
                restoreScrollRequest={deferredContent === activeTab.content ? restoreScrollRequest : null}
                onFindMatchCount={handleFindMatchCount}
                onActiveHeadingChange={setActiveHeadingId}
                onScrolledChange={setIsScrolled}
                onScrollPositionChange={handlePreviewScrollPosition}
                onPinExcerpt={handlePinExcerpt}
                onToggleTask={handleToggleTask}
                onOpenRelativeLink={handleOpenRelativeLink}
                scrollContainerRef={previewScrollRef}
                articleRef={previewArticleRef}
              />
            )}
          </div>

          {showOutlineRail && (
            <OutlinePanel
              language={settings.language}
              toc={rendered.toc}
              activeHeadingId={activeHeadingId}
              onJumpToHeading={handleJumpToHeading}
            />
          )}
        </div>

        <StatusBar
          watching={Boolean(watchedPath && watchedPath === activeTab.filePath)}
          language={settings.language}
          availableUpdate={availableUpdate}
          updateProgress={updateProgress}
          onDownloadUpdate={handleDownloadUpdate}
          onInstallUpdate={handleInstallUpdate}
          pinnedCount={pinBoard?.items.length ?? 0}
          pinWindowVisible={Boolean(pinBoard?.visible)}
          onShowPinWindow={() => window.folioAPI?.pinShow?.()}
          tab={activeTab}
          isDirty={isDirty}
          wordCount={rendered.wordCount}
          charCount={rendered.charCount}
          readingMinutes={rendered.readingMinutes}
          onRevealPath={(p) => window.folioAPI?.revealInExplorer(p)}
        />
      </div>

      {isDraggingOver && (
        <div className="drop-overlay">
          <div className="drop-card">
            <FileUp size={28} strokeWidth={1.5} style={{ color: 'var(--text-secondary)' }} />
            <div className="drop-card-title">{msg.drop.title}</div>
            <div className="drop-card-sub">{msg.drop.subtitle}</div>
          </div>
        </div>
      )}

      {toasts.length > 0 && (
        <div className="toast-container">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.isError ? 'error' : ''}`}>
              {t.message}
            </div>
          ))}
        </div>
      )}

      <CommandPalette
        open={paletteOpen}
        isMac={isMac}
        settings={settings}
        customThemes={customThemes}
        tabs={tabs}
        activeTabId={activeTab.id}
        folderPath={folderPath}
        folderTree={folderTree}
        recentFiles={settings.recentFiles}
        onClose={() => setPaletteOpen(false)}
        onActivateTab={(id) => setActiveTabId(id)}
        onOpenFilePath={openFilePath}
        onOpenFileDialog={handleOpenFileDialog}
        onOpenFolderDialog={handleOpenFolderDialog}
        onNewBlankTab={handleNewBlankTab}
        onFocusFolderContentSearch={handleFocusFolderContentSearch}
        onTogglePinWindow={handleTogglePinWindow}
        onToggleFocusMode={toggleFocusMode}
        onOpenSettings={() =>
          setSettingsOpenRequest({ tab: 'appearance', token: Date.now() + Math.random() })
        }
        onExportPdf={handleExportPdf}
        onExportHtml={handleExportHtml}
        onExportPng={handleExportPng}
        onUpdateSettings={updateSettings}
      />
      </div>
    </>
  );
};

export default App;
