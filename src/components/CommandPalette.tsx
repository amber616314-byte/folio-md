import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Download,
  FileCode2,
  FileDown,
  FilePlus2,
  FileText,
  FolderOpen,
  Globe,
  Image,
  Layout,
  Maximize2,
  Palette,
  Pin,
  Search,
  Settings,
} from 'lucide-react';
import { getCustomThemeDisplayName } from '../lib/customThemes';
import { getMessages } from '../lib/i18n';
import type {
  AppSettings,
  BuiltInThemeId,
  DocTab,
  FileTreeNode,
  InstalledCustomTheme,
  RecentFile,
  ViewMode,
} from '../types';

export interface PaletteItem {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  isMac?: boolean;
  settings: AppSettings;
  customThemes: InstalledCustomTheme[];
  tabs: DocTab[];
  activeTabId: string;
  folderPath: string | null;
  folderTree: FileTreeNode[];
  recentFiles: RecentFile[];
  onClose: () => void;
  onActivateTab: (tabId: string) => void;
  onOpenFilePath: (filePath: string) => void;
  onOpenFileDialog: () => void;
  onOpenFolderDialog: () => void;
  onNewBlankTab: () => void;
  onFocusFolderContentSearch: () => void;
  onTogglePinWindow: () => void;
  onToggleFocusMode: () => void;
  onOpenSettings: () => void;
  onExportPdf: () => void;
  onExportHtml: () => void;
  onExportPng: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

function flattenFiles(
  nodes: FileTreeNode[],
  out: Array<{ name: string; path: string }> = [],
  limit = 3000
) {
  for (const node of nodes) {
    if (out.length >= limit) break;
    if (node.type === 'file') {
      out.push({ name: node.name, path: node.path });
    } else if (node.children) {
      flattenFiles(node.children, out, limit);
    }
  }
  return out;
}

function normalizeKey(p: string | null | undefined): string {
  return p ? p.replace(/\\/g, '/').toLowerCase() : '';
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  isMac = false,
  settings,
  customThemes,
  tabs,
  activeTabId,
  folderPath,
  folderTree,
  recentFiles,
  onClose,
  onActivateTab,
  onOpenFilePath,
  onOpenFileDialog,
  onOpenFolderDialog,
  onNewBlankTab,
  onFocusFolderContentSearch,
  onTogglePinWindow,
  onToggleFocusMode,
  onOpenSettings,
  onExportPdf,
  onExportHtml,
  onExportPng,
  onUpdateSettings,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const msg = getMessages(settings.language);
  const mod = isMac ? '⌘' : 'Ctrl+';

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    if (!open) return [];
    const items: PaletteItem[] = [];
    const seenPaths = new Set<string>();

    // 1. Open tabs
    for (const tab of tabs) {
      if (tab.filePath) seenPaths.add(normalizeKey(tab.filePath));
      items.push({
        id: `tab:${tab.id}`,
        group: msg.palette.groupOpenTabs,
        label: tab.title.replace(/\.(md|markdown)$/i, ''),
        subtitle: tab.id === activeTabId ? '●' : tab.filePath || undefined,
        keywords: `${tab.title} ${tab.filePath || ''}`,
        icon: <FileText size={14} strokeWidth={1.65} />,
        onSelect: () => onActivateTab(tab.id),
      });
    }

    // 2. Folder documents
    if (folderPath && folderTree.length > 0) {
      const folderFiles = flattenFiles(folderTree);
      const folderPrefixRe = new RegExp(
        `^${folderPath.replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?`,
        'i'
      );
      for (const f of folderFiles) {
        const key = normalizeKey(f.path);
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);
        const rel = f.path.replace(/\\/g, '/').replace(folderPrefixRe, '');
        items.push({
          id: `file:${key}`,
          group: msg.palette.groupFolderDocs,
          label: f.name.replace(/\.(md|markdown)$/i, ''),
          subtitle: rel !== f.name ? rel : undefined,
          keywords: `${f.name} ${rel}`,
          icon: <FileText size={14} strokeWidth={1.55} />,
          onSelect: () => onOpenFilePath(f.path),
        });
      }
    }

    // 3. Recent files
    for (const r of recentFiles) {
      const key = normalizeKey(r.path);
      if (seenPaths.has(key)) continue;
      seenPaths.add(key);
      items.push({
        id: `recent:${key}`,
        group: msg.palette.groupRecent,
        label: r.name.replace(/\.(md|markdown)$/i, ''),
        subtitle: r.path,
        keywords: `${r.name} ${r.path}`,
        icon: <Clock size={14} strokeWidth={1.55} />,
        onSelect: () => onOpenFilePath(r.path),
      });
    }

    // 4. Actions
    if (folderPath) {
      items.push({
        id: 'action:search-folder',
        group: msg.palette.groupActions,
        label: msg.palette.searchFolderContent,
        keywords: 'search full text grep find folder 搜索 全文 查找',
        icon: <Search size={14} strokeWidth={1.65} />,
        onSelect: onFocusFolderContentSearch,
      });
    }

    items.push(
      {
        id: 'action:toggle-pin',
        group: msg.palette.groupActions,
        label: msg.palette.togglePinWindow,
        shortcut: 'Alt+Shift+P',
        keywords: 'pin desktop reference excerpt float 桌面 摘录 置顶 参考窗',
        icon: <Pin size={14} strokeWidth={1.65} />,
        onSelect: onTogglePinWindow,
      },
      {
        id: 'action:export-png',
        group: msg.palette.groupActions,
        label: msg.topbar.exportPng,
        keywords: 'export png image long screenshot 导出 长图 图片',
        icon: <Image size={14} strokeWidth={1.65} />,
        onSelect: onExportPng,
      },
      {
        id: 'action:export-pdf',
        group: msg.palette.groupActions,
        label: msg.topbar.exportPdf,
        keywords: 'export pdf print 导出',
        icon: <FileDown size={14} strokeWidth={1.65} />,
        onSelect: onExportPdf,
      },
      {
        id: 'action:export-html',
        group: msg.palette.groupActions,
        label: msg.topbar.exportHtml,
        keywords: 'export html web 导出 网页',
        icon: <FileCode2 size={14} strokeWidth={1.65} />,
        onSelect: onExportHtml,
      },
      {
        id: 'action:open-file',
        group: msg.palette.groupActions,
        label: msg.palette.openFile,
        shortcut: `${mod}O`,
        keywords: 'open file document 打开 文件 文档',
        icon: <Download size={14} strokeWidth={1.65} />,
        onSelect: onOpenFileDialog,
      },
      {
        id: 'action:open-folder',
        group: msg.palette.groupActions,
        label: msg.palette.openFolder,
        shortcut: `${mod}Shift+O`,
        keywords: 'open folder workspace directory 打开 文件夹 目录',
        icon: <FolderOpen size={14} strokeWidth={1.65} />,
        onSelect: onOpenFolderDialog,
      },
      {
        id: 'action:new-doc',
        group: msg.palette.groupActions,
        label: msg.palette.newDoc,
        shortcut: `${mod}N`,
        keywords: 'new blank file create 新建 空白 文档',
        icon: <FilePlus2 size={14} strokeWidth={1.65} />,
        onSelect: onNewBlankTab,
      },
      {
        id: 'action:toggle-focus',
        group: msg.palette.groupActions,
        label: msg.palette.toggleFocusMode,
        shortcut: `${mod}Shift+F`,
        keywords: 'focus zen reading mode 专注 阅读',
        icon: <Maximize2 size={14} strokeWidth={1.65} />,
        onSelect: onToggleFocusMode,
      },
      {
        id: 'action:open-settings',
        group: msg.palette.groupActions,
        label: msg.palette.openSettings,
        shortcut: `${mod},`,
        keywords: 'settings preferences theme font language 设置 外观 排版 通用',
        icon: <Settings size={14} strokeWidth={1.65} />,
        onSelect: onOpenSettings,
      }
    );

    // 5. Themes & View modes & Language
    const themes: BuiltInThemeId[] = ['claude-light', 'claude-dark', 'sepia', 'midnight'];
    for (const themeId of themes) {
      items.push({
        id: `theme:${themeId}`,
        group: msg.palette.groupAppearance,
        label: `${msg.palette.switchThemePrefix}${msg.appearance.themes[themeId]}`,
        subtitle: settings.theme === themeId ? '✓' : undefined,
        keywords: `theme paper dark light ${themeId} ${msg.appearance.themes[themeId]} 主题 配色 纸张 深色 浅色`,
        icon: <Palette size={14} strokeWidth={1.65} />,
        onSelect: () => onUpdateSettings({ theme: themeId }),
      });
    }

    for (const ct of customThemes) {
      const displayName = getCustomThemeDisplayName(ct, settings.language);
      items.push({
        id: `theme:${ct.id}`,
        group: msg.palette.groupAppearance,
        label: `${msg.palette.switchThemePrefix}${displayName}`,
        subtitle: settings.theme === ct.id ? '✓' : undefined,
        keywords: `theme custom ${ct.id} ${ct.name} ${ct.nameZh || ''} ${ct.author || ''} 主题 自定义`,
        icon: <Palette size={14} strokeWidth={1.65} />,
        onSelect: () => onUpdateSettings({ theme: ct.id }),
      });
    }

    const modes: Array<{ id: ViewMode; label: string }> = [
      { id: 'read', label: msg.modes.read },
      { id: 'split', label: msg.modes.split },
      { id: 'edit', label: msg.modes.edit },
      { id: 'slides', label: msg.modes.slides },
    ];
    for (const m of modes) {
      items.push({
        id: `mode:${m.id}`,
        group: msg.palette.groupAppearance,
        label: `${msg.palette.switchModePrefix}${m.label}`,
        subtitle: settings.viewMode === m.id ? '✓' : undefined,
        keywords: `view mode ${m.id} ${m.label} 视图 阅读 分屏 编辑`,
        icon: <Layout size={14} strokeWidth={1.65} />,
        onSelect: () => onUpdateSettings({ viewMode: m.id }),
      });
    }

    items.push({
      id: 'action:switch-lang',
      group: msg.palette.groupAppearance,
      label: msg.palette.switchLanguage,
      subtitle: settings.language === 'zh-CN' ? 'EN' : '中文',
      keywords: 'language english chinese 语言 英文 中文',
      icon: <Globe size={14} strokeWidth={1.65} />,
      onSelect: () =>
        onUpdateSettings({ language: settings.language === 'zh-CN' ? 'en' : 'zh-CN' }),
    });

    return items;
  }, [
    open,
    tabs,
    activeTabId,
    folderPath,
    folderTree,
    recentFiles,
    customThemes,
    settings.theme,
    settings.viewMode,
    settings.language,
    msg,
    mod,
    onActivateTab,
    onOpenFilePath,
    onOpenFileDialog,
    onOpenFolderDialog,
    onNewBlankTab,
    onFocusFolderContentSearch,
    onTogglePinWindow,
    onToggleFocusMode,
    onOpenSettings,
    onExportPdf,
    onExportHtml,
    onExportPng,
    onUpdateSettings,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 32);
    const tokens = q.split(/\s+/).filter(Boolean);
    return allItems
      .filter((item) => {
        const hay = `${item.label} ${item.subtitle || ''} ${item.keywords || ''} ${item.group}`.toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      })
      .slice(0, 32);
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIndex((prev) => (filtered.length === 0 ? 0 : Math.min(prev, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>('.palette-item.active');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!open) return null;

  const runSelected = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.onSelect();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) setSelectedIndex((i) => (i + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) setSelectedIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      runSelected(filtered[selectedIndex]);
    }
  };

  let lastGroup = '';

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={msg.palette.placeholder}
    >
      <div className="palette-modal">
        <div className="palette-input-row">
          <Search size={15} strokeWidth={1.7} className="palette-search-icon" />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder={msg.palette.placeholder}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
          />
          <kbd className="palette-esc-kbd">Esc</kbd>
        </div>

        <div className="palette-list" ref={listRef}>
          {filtered.length === 0 ? (
            <div className="palette-empty">{msg.palette.noResults}</div>
          ) : (
            filtered.map((item, idx) => {
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              const isSelected = idx === selectedIndex;
              return (
                <React.Fragment key={item.id}>
                  {showGroup && <div className="palette-group-label">{item.group}</div>}
                  <button
                    type="button"
                    className={`palette-item ${isSelected ? 'active' : ''}`}
                    data-palette-id={item.id}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => runSelected(item)}
                  >
                    <span className="palette-item-icon">{item.icon}</span>
                    <span className="palette-item-label">{item.label}</span>
                    {item.subtitle && <span className="palette-item-sub">{item.subtitle}</span>}
                    {item.shortcut && <kbd className="palette-item-kbd">{item.shortcut}</kbd>}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="palette-footer">{msg.palette.footerHint}</div>
      </div>
    </div>
  );
};
