import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Clock,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { getMessages } from '../lib/i18n';
import type {
  FileTreeNode,
  FolderSearchFileResult,
  Language,
  RecentFile,
  SidebarTab,
  TocItem,
} from '../types';

interface SidebarProps {
  language: Language;
  isMac?: boolean;
  activeTab: SidebarTab;
  onSelectTab: (tab: SidebarTab) => void;
  folderPath: string | null;
  folderName: string | null;
  tree: FileTreeNode[];
  activeFilePath: string | null;
  recentFiles: RecentFile[];
  toc: TocItem[];
  activeHeadingId: string | null;
  searchFocusRequest?: { mode: 'files' | 'content'; token: number } | null;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onNewBlankTab: () => void;
  onRefreshFolder: () => void;
  onLoadFolderChildren?: (dirPath: string) => Promise<void>;
  onOpenFilePath: (filePath: string) => void;
  onOpenSearchMatch?: (filePath: string, sourceLine: number) => void;
  onRemoveRecentFile: (filePath: string) => void;
  onClearRecentFiles: () => void;
  onCreateFileInFolder: (fileName: string) => Promise<void>;
  onJumpToHeading: (id: string) => void;
  onCollapse: () => void;
}

const TREE_ROW_HEIGHT = 28;
const TREE_OVERSCAN = 12;

interface VisibleTreeRow {
  key: string;
  kind: 'node' | 'loading';
  node?: FileTreeNode;
  depth: number;
  isExpanded?: boolean;
}

function filterTree(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const result: FileTreeNode[] = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      if (node.name.toLowerCase().includes(q)) result.push(node);
    } else if (node.children) {
      const filteredChildren = filterTree(node.children, q);
      if (filteredChildren.length > 0 || node.name.toLowerCase().includes(q)) {
        result.push({
          ...node,
          children: filteredChildren.length > 0 ? filteredChildren : node.children,
        });
      }
    } else if (node.name.toLowerCase().includes(q)) {
      result.push(node);
    }
  }
  return result;
}

function flattenVisibleRows(
  nodes: FileTreeNode[],
  expandedDirs: Set<string>,
  loadingDirs: Set<string>,
  forceExpandAll: boolean,
  depth = 0,
  out: VisibleTreeRow[] = []
): VisibleTreeRow[] {
  for (const node of nodes) {
    if (node.type === 'folder') {
      const isExpanded = forceExpandAll || expandedDirs.has(node.path);
      out.push({ key: node.path, kind: 'node', node, depth, isExpanded });
      if (isExpanded) {
        if (loadingDirs.has(node.path) && !node.children) {
          out.push({ key: `${node.path}::__loading__`, kind: 'loading', depth: depth + 1 });
        } else if (node.children && node.children.length > 0) {
          flattenVisibleRows(node.children, expandedDirs, loadingDirs, forceExpandAll, depth + 1, out);
        }
      }
    } else {
      out.push({ key: node.path, kind: 'node', node, depth });
    }
  }
  return out;
}

const SidebarInner: React.FC<SidebarProps> = ({
  language,
  isMac = false,
  activeTab,
  onSelectTab,
  folderPath,
  folderName,
  tree,
  activeFilePath,
  recentFiles,
  toc,
  activeHeadingId,
  searchFocusRequest = null,
  onOpenFile,
  onOpenFolder,
  onNewBlankTab,
  onRefreshFolder,
  onLoadFolderChildren,
  onOpenFilePath,
  onOpenSearchMatch,
  onRemoveRecentFile,
  onClearRecentFiles,
  onCreateFileInFolder,
  onJumpToHeading,
  onCollapse,
}) => {
  const [filterText, setFilterText] = useState('');
  const [searchMode, setSearchMode] = useState<'files' | 'content'>('files');
  const [contentSearching, setContentSearching] = useState(false);
  const [contentResults, setContentResults] = useState<FolderSearchFileResult[]>([]);
  const [contentTotalMatches, setContentTotalMatches] = useState(0);
  // Default all subfolders collapsed so huge workspaces (30k+ docs) stay tidy and render instantaneously
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set());
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [treeScrollTop, setTreeScrollTop] = useState(0);
  const [treeViewportHeight, setTreeViewportHeight] = useState(640);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sidebarBodyRef = useRef<HTMLDivElement>(null);
  const searchSeqRef = useRef(0);
  const lastFocusTokenRef = useRef(0);
  const msg = getMessages(language);

  // Reset expanded folders & scroll offset whenever workspace root switches
  useEffect(() => {
    setExpandedDirs(new Set());
    setLoadingDirs(new Set());
    setTreeScrollTop(0);
    if (sidebarBodyRef.current) {
      sidebarBodyRef.current.scrollTop = 0;
    }
  }, [folderPath]);

  // Keep virtual list viewport height in sync with sidebar container size
  useEffect(() => {
    const el = sidebarBodyRef.current;
    if (!el || activeTab !== 'files') return;
    const updateHeight = () => {
      if (el.clientHeight > 0) setTreeViewportHeight(el.clientHeight);
    };
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeTab, folderPath]);

  useEffect(() => {
    if (!searchFocusRequest || searchFocusRequest.token === lastFocusTokenRef.current) return;
    lastFocusTokenRef.current = searchFocusRequest.token;
    setSearchMode(searchFocusRequest.mode);
    window.setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 30);
  }, [searchFocusRequest]);

  useEffect(() => {
    if (searchMode !== 'content' || !folderPath) {
      setContentSearching(false);
      setContentResults([]);
      setContentTotalMatches(0);
      return;
    }
    const q = filterText.trim();
    if (!q) {
      setContentSearching(false);
      setContentResults([]);
      setContentTotalMatches(0);
      return;
    }
    const seq = ++searchSeqRef.current;
    setContentSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await window.folioAPI?.searchFolderContent?.(folderPath, q);
        if (seq !== searchSeqRef.current) return;
        if (res && res.ok) {
          setContentResults(res.files);
          setContentTotalMatches(res.totalMatches);
        } else {
          setContentResults([]);
          setContentTotalMatches(0);
        }
      } finally {
        if (seq === searchSeqRef.current) {
          setContentSearching(false);
        }
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
    };
  }, [searchMode, folderPath, filterText]);

  const filteredTree = useMemo(() => filterTree(tree, filterText), [tree, filterText]);

  const visibleRows = useMemo(
    () =>
      flattenVisibleRows(
        filteredTree,
        expandedDirs,
        loadingDirs,
        Boolean(filterText.trim())
      ),
    [filteredTree, expandedDirs, loadingDirs, filterText]
  );

  const normalizedActiveFile = useMemo(
    () => (activeFilePath ? activeFilePath.replace(/\\/g, '/').toLowerCase() : ''),
    [activeFilePath]
  );

  const handleTreeScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setTreeScrollTop(e.currentTarget.scrollTop);
  }, []);

  const duplicateRecentNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of recentFiles) {
      const display = item.name.replace(/\.(md|markdown)$/i, '').toLowerCase();
      counts.set(display, (counts.get(display) || 0) + 1);
    }
    const dups = new Set<string>();
    for (const [name, count] of counts) {
      if (count > 1) dups.add(name);
    }
    return dups;
  }, [recentFiles]);

  const getParentFolderHint = (filePath: string): string => {
    const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
    return parts.length >= 2 ? parts[parts.length - 2] : '';
  };

  const toggleDir = useCallback(
    (node: FileTreeNode) => {
      const dirPath = node.path;
      const isExpanding = !expandedDirs.has(dirPath);
      setExpandedDirs((prev) => {
        const next = new Set(prev);
        if (next.has(dirPath)) next.delete(dirPath);
        else next.add(dirPath);
        return next;
      });
      if (isExpanding && node.loaded === false && !node.children && onLoadFolderChildren) {
        setLoadingDirs((prev) => {
          const next = new Set(prev);
          next.add(dirPath);
          return next;
        });
        void onLoadFolderChildren(dirPath).finally(() => {
          setLoadingDirs((prev) => {
            if (!prev.has(dirPath)) return prev;
            const next = new Set(prev);
            next.delete(dirPath);
            return next;
          });
        });
      }
    },
    [expandedDirs, onLoadFolderChildren]
  );

  const collapseAllDirs = useCallback(() => {
    setExpandedDirs(new Set());
    if (sidebarBodyRef.current && sidebarBodyRef.current.scrollTop > 0) {
      sidebarBodyRef.current.scrollTop = 0;
      setTreeScrollTop(0);
    }
  }, []);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileName.trim()) {
      setCreatingFile(false);
      return;
    }
    await onCreateFileInFolder(newFileName.trim());
    setNewFileName('');
    setCreatingFile(false);
  };

  const renderVirtualTree = () => {
    const totalCount = visibleRows.length;
    const totalHeight = totalCount * TREE_ROW_HEIGHT;
    const startIdx = Math.max(0, Math.floor(treeScrollTop / TREE_ROW_HEIGHT) - TREE_OVERSCAN);
    const endIdx = Math.min(
      totalCount,
      Math.ceil((treeScrollTop + treeViewportHeight) / TREE_ROW_HEIGHT) + TREE_OVERSCAN
    );

    const renderedSlice: React.ReactNode[] = [];
    for (let idx = startIdx; idx < endIdx; idx++) {
      const row = visibleRows[idx];
      const top = idx * TREE_ROW_HEIGHT;
      if (row.kind === 'loading') {
        renderedSlice.push(
          <div
            key={row.key}
            className="tree-row tree-row-loading"
            style={{
              position: 'absolute',
              top,
              left: 0,
              right: 0,
              paddingLeft: `${22 + row.depth * 13}px`,
            }}
          >
            <span className="tree-row-name">{msg.sidebar.loadingFolder}</span>
          </div>
        );
        continue;
      }

      const node = row.node!;
      if (node.type === 'folder') {
        const isExpanded = Boolean(row.isExpanded);
        renderedSlice.push(
          <button
            key={row.key}
            type="button"
            className="tree-row"
            data-tree-folder={node.path}
            data-expanded={isExpanded ? 'true' : 'false'}
            style={{
              position: 'absolute',
              top,
              left: 0,
              right: 0,
              paddingLeft: `${8 + row.depth * 13}px`,
            }}
            onClick={() => toggleDir(node)}
            title={node.path}
          >
            {isExpanded ? (
              <ChevronDown size={12.5} strokeWidth={1.7} style={{ flexShrink: 0 }} />
            ) : (
              <ChevronRight size={12.5} strokeWidth={1.7} style={{ flexShrink: 0 }} />
            )}
            {isExpanded ? (
              <FolderOpen size={13.5} strokeWidth={1.6} style={{ flexShrink: 0, opacity: 0.9 }} />
            ) : (
              <Folder size={13.5} strokeWidth={1.6} style={{ flexShrink: 0, opacity: 0.72 }} />
            )}
            <span className="tree-row-name">{node.name}</span>
          </button>
        );
      } else {
        const isActive =
          Boolean(normalizedActiveFile) &&
          node.path.replace(/\\/g, '/').toLowerCase() === normalizedActiveFile;
        renderedSlice.push(
          <button
            key={row.key}
            type="button"
            className={`tree-row ${isActive ? 'active' : ''}`}
            data-tree-file={node.path}
            style={{
              position: 'absolute',
              top,
              left: 0,
              right: 0,
              paddingLeft: `${22 + row.depth * 13}px`,
            }}
            onClick={() => onOpenFilePath(node.path)}
            title={node.path}
          >
            <FileText size={13} strokeWidth={1.6} style={{ flexShrink: 0, opacity: isActive ? 0.9 : 0.55 }} />
            <span className="tree-row-name">{node.name.replace(/\.(md|markdown)$/i, '')}</span>
          </button>
        );
      }
    }

    return (
      <div className="tree-virtual-list" data-total-rows={totalCount} style={{ height: totalHeight }}>
        {renderedSlice}
      </div>
    );
  };

  return (
    <aside className="sidebar">
      {/* Full-height top bar inside sidebar (Claude Desktop style) */}
      <div className="sidebar-top">
        <div className="brand-wordmark">
          <span className="brand-monogram" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
              <rect x="2.25" y="1.75" width="11.5" height="12.5" rx="2.25" stroke="currentColor" strokeWidth="1.35" />
              <path d="M5.25 5.5H10.75M5.25 8.25H10.75M5.25 11H8.25" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            </svg>
          </span>
          <span>Folio</span>
          <span className="brand-version">v{__APP_VERSION__}</span>
        </div>
        <div className="sidebar-top-actions no-drag">
          <button
            type="button"
            className="icon-btn"
            data-action="collapse-sidebar"
            style={{ height: 26, minWidth: 26, padding: 0 }}
            onClick={onCollapse}
            title={msg.topbar.collapseSidebar}
          >
            <PanelLeftClose size={14.5} strokeWidth={1.6} />
          </button>
        </div>
      </div>

      {/* Quiet underline nav tabs */}
      <div className="sidebar-nav-tabs">
        <button
          type="button"
          className={`sidebar-nav-tab ${activeTab === 'files' ? 'active' : ''}`}
          onClick={() => onSelectTab('files')}
        >
          {msg.sidebar.files}
        </button>
        <button
          type="button"
          className={`sidebar-nav-tab ${activeTab === 'outline' ? 'active' : ''}`}
          onClick={() => onSelectTab('outline')}
        >
          {msg.sidebar.outline}
        </button>
      </div>

      {activeTab === 'files' ? (
        <>
          {folderPath && (
            <>
              <div className="sidebar-toolbar">
                <span className="folder-badge" title={folderPath}>
                  {folderName || folderPath}
                </span>
                <div className="sidebar-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 24, minWidth: 24, padding: 0 }}
                    onClick={() => setCreatingFile((v) => !v)}
                    title={msg.sidebar.newFileInFolder}
                  >
                    <FilePlus2 size={13.5} strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    data-action="collapse-all-folders"
                    style={{ height: 24, minWidth: 24, padding: 0 }}
                    onClick={collapseAllDirs}
                    disabled={expandedDirs.size === 0}
                    title={msg.sidebar.collapseAllFolders}
                  >
                    <ChevronsDownUp size={13.5} strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 24, minWidth: 24, padding: 0 }}
                    onClick={onRefreshFolder}
                    title={msg.common.refresh}
                  >
                    <RefreshCw size={12.5} strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 24, minWidth: 24, padding: 0 }}
                    onClick={onOpenFolder}
                    title={msg.sidebar.switchFolder}
                  >
                    <FolderOpen size={13.5} strokeWidth={1.6} />
                  </button>
                </div>
              </div>

              {creatingFile && (
                <form className="new-file-box" onSubmit={handleCreateSubmit}>
                  <input
                    className="new-file-input"
                    autoFocus
                    placeholder={msg.sidebar.newFilePlaceholder}
                    value={newFileName}
                    onChange={(e) => setNewFileName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setCreatingFile(false);
                        setNewFileName('');
                      }
                    }}
                  />
                </form>
              )}

              <div className="sidebar-search">
                <div className="sidebar-search-wrap">
                  <Search size={12.5} strokeWidth={1.65} className="sidebar-search-icon" />
                  <input
                    ref={searchInputRef}
                    className="sidebar-search-input"
                    data-search-mode={searchMode}
                    placeholder={
                      searchMode === 'content'
                        ? msg.sidebar.contentSearchPlaceholder
                        : msg.sidebar.filterPlaceholder
                    }
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                  />
                  {filterText && (
                    <button
                      type="button"
                      className="sidebar-search-clear"
                      onClick={() => setFilterText('')}
                      aria-label={msg.find.closeTitle}
                    >
                      <X size={11.5} strokeWidth={1.8} />
                    </button>
                  )}
                </div>
                <div className="sidebar-search-mode" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={searchMode === 'files'}
                    data-sidebar-search-mode="files"
                    className={`sidebar-search-mode-btn ${searchMode === 'files' ? 'active' : ''}`}
                    onClick={() => setSearchMode('files')}
                  >
                    {msg.sidebar.searchModeFiles}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={searchMode === 'content'}
                    data-sidebar-search-mode="content"
                    className={`sidebar-search-mode-btn ${searchMode === 'content' ? 'active' : ''}`}
                    onClick={() => {
                      setSearchMode('content');
                      searchInputRef.current?.focus();
                    }}
                  >
                    {msg.sidebar.searchModeContent}
                  </button>
                </div>
              </div>
            </>
          )}

          <div ref={sidebarBodyRef} className="sidebar-body" onScroll={handleTreeScroll}>
            {folderPath ? (
              searchMode === 'content' && filterText.trim() ? (
                contentSearching ? (
                  <div className="sidebar-empty">{msg.sidebar.searchingContent}</div>
                ) : contentResults.length > 0 ? (
                  <div className="sidebar-content-results">
                    <div className="sidebar-content-summary">
                      {msg.sidebar.contentMatchSummary(contentResults.length, contentTotalMatches)}
                    </div>
                    {contentResults.map((fileRes) => (
                      <div key={fileRes.filePath} className="sidebar-match-group">
                        <button
                          type="button"
                          className="sidebar-match-file"
                          onClick={() => onOpenFilePath(fileRes.filePath)}
                          title={fileRes.relPath}
                        >
                          <FileText size={12.5} strokeWidth={1.6} style={{ flexShrink: 0, opacity: 0.7 }} />
                          <span className="sidebar-match-filename">
                            {fileRes.fileName.replace(/\.(md|markdown)$/i, '')}
                          </span>
                          <span className="sidebar-match-count">{fileRes.matches.length}</span>
                        </button>
                        {fileRes.matches.map((m, idx) => {
                          const before = m.snippet.slice(0, m.matchStart);
                          const hit = m.snippet.slice(m.matchStart, m.matchStart + m.matchLength);
                          const after = m.snippet.slice(m.matchStart + m.matchLength);
                          return (
                            <button
                              key={`${fileRes.filePath}:${m.line}:${idx}`}
                              type="button"
                              className="sidebar-match-snippet"
                              data-search-match-line={m.line}
                              onClick={() =>
                                onOpenSearchMatch
                                  ? onOpenSearchMatch(fileRes.filePath, m.line)
                                  : onOpenFilePath(fileRes.filePath)
                              }
                            >
                              <span className="sidebar-match-line">L{m.line + 1}</span>
                              <span className="sidebar-match-text">
                                {before}
                                <mark className="sidebar-match-hit">{hit}</mark>
                                {after}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="sidebar-empty">{msg.sidebar.noContentMatches}</div>
                )
              ) : visibleRows.length > 0 ? (
                renderVirtualTree()
              ) : (
                <div className="sidebar-empty">
                  {filterText.trim() ? msg.sidebar.noMatchingDocs : msg.sidebar.noMarkdownInFolder}
                </div>
              )
            ) : (
              <div className="sidebar-empty">
                <div className="sidebar-empty-title">{msg.sidebar.noFolderOpen}</div>
                <div>{msg.sidebar.dropHint}</div>
                <div className="sidebar-empty-actions">
                  <button type="button" className="sidebar-action-btn" onClick={onOpenFolder}>
                    <FolderOpen size={13.5} strokeWidth={1.6} />
                    <span>{msg.sidebar.openFolder}</span>
                    <span className="shortcut-hint">{isMac ? '⌘⇧O' : 'Ctrl+Shift+O'}</span>
                  </button>
                  <button type="button" className="sidebar-action-btn" onClick={onOpenFile}>
                    <FileText size={13.5} strokeWidth={1.6} />
                    <span>{msg.sidebar.openDocument}</span>
                    <span className="shortcut-hint">{isMac ? '⌘O' : 'Ctrl+O'}</span>
                  </button>
                </div>
              </div>
            )}

            {recentFiles.length > 0 && (
              <div className="recent-section">
                <div className="sidebar-section-header">
                  <span className="sidebar-section-title">{msg.sidebar.recent}</span>
                  <button
                    type="button"
                    className="recent-clear-btn"
                    onClick={onClearRecentFiles}
                    title={msg.sidebar.clearRecent}
                  >
                    {msg.sidebar.clearRecent}
                  </button>
                </div>
                {recentFiles.map((item) => {
                  const isActive =
                    activeFilePath &&
                    item.path.replace(/\\/g, '/').toLowerCase() ===
                      activeFilePath.replace(/\\/g, '/').toLowerCase();
                  const displayName = item.name.replace(/\.(md|markdown)$/i, '');
                  const parentHint = duplicateRecentNames.has(displayName.toLowerCase())
                    ? getParentFolderHint(item.path)
                    : '';
                  return (
                    <div key={item.path} className={`recent-row ${isActive ? 'active' : ''}`}>
                      <button
                        type="button"
                        className={`tree-row recent-open-btn ${isActive ? 'active' : ''}`}
                        onClick={() => onOpenFilePath(item.path)}
                        title={item.path}
                      >
                        <Clock size={12.5} strokeWidth={1.6} style={{ flexShrink: 0, opacity: 0.55 }} />
                        <span className="tree-row-name">{displayName}</span>
                        {parentHint && <span className="recent-parent-hint">{parentHint}</span>}
                      </button>
                      <button
                        type="button"
                        className="recent-remove-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveRecentFile(item.path);
                        }}
                        title={msg.sidebar.removeRecentTitle}
                        aria-label={`${msg.sidebar.removeRecentTitle}: ${displayName}`}
                      >
                        <X size={11.5} strokeWidth={1.7} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="sidebar-body">
          {toc.length === 0 ? (
            <div className="toc-empty">{msg.sidebar.noOutline}</div>
          ) : (
            toc.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`toc-item ${activeHeadingId === item.id ? 'active' : ''}`}
                style={{ paddingLeft: `${8 + (item.level - 1) * 11}px` }}
                onClick={() => onJumpToHeading(item.id)}
                title={item.text}
              >
                {item.text}
              </button>
            ))
          )}
        </div>
      )}

      {/* Subtle pinned bottom bar for file/new triggers */}
      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-footer-btn"
          onClick={onOpenFile}
          title={msg.sidebar.openFileTitle}
        >
          <FileText size={13} strokeWidth={1.6} />
          <span>{msg.sidebar.open}</span>
        </button>
        <button
          type="button"
          className="sidebar-footer-btn"
          onClick={onNewBlankTab}
          title={msg.sidebar.newDocTitle}
        >
          <Plus size={13.5} strokeWidth={1.6} />
          <span>{msg.sidebar.newBtn}</span>
        </button>
      </div>
    </aside>
  );
};

export const Sidebar = React.memo(SidebarInner);
