import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileTreeNode, FolderChange } from '../types';

// Preserve case on case-sensitive volumes. Windows paths may use either separator.
export function folderKey(path: string): string {
  return /^(?:[A-Za-z]:|\\\\)/.test(path) ? path.replace(/\\/g, '/').toLowerCase() : path;
}

type Workspace = {
  path: string | null;
  name: string | null;
  tree: FileTreeNode[];
  error?: string;
  revision: number;
  // Only explicit root reads should refresh search results. File watcher
  // notifications must not keep restarting a running disk scan.
  refreshId: number;
  expanded: Set<string>;
  // Filtering reveals ancestors without actually opening them in the normal tree.
  filterOverrides: Map<string, boolean>;
};

function updateBranch(
  nodes: FileTreeNode[], key: string, patch: Partial<FileTreeNode>
): FileTreeNode[] {
  let changed = false;
  const next = nodes.map((node) => {
    if (node.type !== 'folder') return node;
    const here = folderKey(node.path);
    if (here === key) {
      changed = true;
      return { ...node, ...patch };
    }
    if (node.children && key.startsWith(here + '/')) {
      const children = updateBranch(node.children, key, patch);
      if (children !== node.children) {
        changed = true;
        return { ...node, children };
      }
    }
    return node;
  });
  return changed ? next : nodes;
}

// An unread ancestor makes a descendant unknown, not deleted. Preserve its
// expansion until the ancestor has actually been enumerated.
function reconcile({ tree, expanded, filterOverrides }: Workspace) {
  const keep = new Set<string>();
  const unknown = new Set<string>();
  const pending: string[] = [];
  function visit(items: FileTreeNode[], visible: boolean, filterVisible: boolean) {
    for (const item of items) {
      if (item.type !== 'folder') continue;
      const key = folderKey(item.path);
      const open = expanded.has(key);
      if (open) keep.add(key);
      const filtered = filterOverrides.get(key);
      if (item.children) visit(item.children, visible && open, filterVisible && filtered !== false);
      else if (item.loaded === false) {
        unknown.add(key);
        if (!item.error && ((visible && open) || (filterVisible && filtered))) pending.push(item.path);
      }
    }
  }
  if (expanded.size || filterOverrides.size) visit(tree, true, true);
  for (const key of expanded) {
    if (keep.has(key)) continue;
    let parent = key;
    while (parent.lastIndexOf('/') > 0) {
      parent = parent.slice(0, parent.lastIndexOf('/'));
      if (unknown.has(parent)) {
        keep.add(key);
        break;
      }
    }
  }
  return { keep, pending };
}

export function useWorkspace(report: (error: string) => void) {
  const [workspace, setWorkspace] = useState<Workspace>({
    path: null, name: null, tree: [], revision: 0, refreshId: 0, expanded: new Set(), filterOverrides: new Map(),
  });
  const request = useRef(0);
  const active = useRef(new Set<string>());

  // A read of the last session must never take priority over an explicit open.
  const open = useCallback(async (target: string | null, restore = false) => {
    const api = window.folioAPI;
    if (!api || (restore && request.current)) return;
    const id = ++request.current;
    try {
      const result = target === null ? await api.openFolderDialog() : await api.readFolderTree(target);
      if (!result || id !== request.current) return;
      if ('ok' in result && !result.ok) throw new Error(result.error || target || '');
      const { folderPath, name, tree, isLargeWorkspace } = result;
      if (!folderPath || !tree) throw new Error(target || '');
      setWorkspace((prev) => ({
        path: folderPath, name: name || folderPath, tree, revision: prev.revision + 1, refreshId: id,
        filterOverrides: new Map(),
        expanded: prev.path && folderKey(prev.path) === folderKey(folderPath) ? prev.expanded : new Set(),
      }));
      void api.watchFolder(folderPath, { isLargeWorkspace: Boolean(isLargeWorkspace) })
        .catch((e) => { if (id === request.current) report(String(e)); });
      return folderPath;
    } catch (e) {
      if (id !== request.current) return;
      const error = e instanceof Error ? e.message : String(e);
      setWorkspace((prev) => prev.path && target && folderKey(prev.path) === folderKey(target)
        ? { ...prev, error } : prev);
      report(error);
    }
  }, [report]);

  const changed = useCallback(({ folderPath, tree: incoming, error, shallow }: FolderChange) => {
    setWorkspace((prev) => {
      let tree = incoming;
      if (!prev.path || folderKey(prev.path) !== folderKey(folderPath)) return prev;
      if (!tree || error) return { ...prev, error: error || folderPath };
      // Root-only notifications can't tell us which descendants changed.
      // Preserve loaded branches here. Manual refresh always reads them anew.
      if (shallow) {
        const cached = new Map<string, FileTreeNode>();
        for (const item of prev.tree) {
          if (item.loaded && item.children) cached.set(folderKey(item.path), item);
        }
        tree = tree.map((node) => {
          const old = node.type === 'folder' && !node.loaded && !node.error && cached.get(folderKey(node.path));
          return old ? { ...node, loaded: true, children: old.children } : node;
        });
      }
      return { ...prev, tree, error: undefined, revision: prev.revision + 1 };
    });
  }, []);

  // The same queue serves a click and restoration after refreshing a shallow tree.
  // Each completed level reveals the next. Never prefetch a collapsed subtree.
  useEffect(() => {
    const { expanded, revision } = workspace;
    const { keep, pending } = reconcile(workspace);
    if (keep.size !== expanded.size) {
      setWorkspace((prev) => prev === workspace ? { ...prev, expanded: keep } : prev);
    }
    const loading = active.current;
    for (const path of pending) {
      if (loading.size >= 4) break;
      const key = folderKey(path);
      const token = revision + ':' + key;
      if (loading.has(token)) continue;
      loading.add(token);
      void (async () => {
        let patch: Partial<FileTreeNode>;
        try {
          const result = await window.folioAPI?.readFolderChildren?.(path);
          if (!result?.ok || !result.children) throw new Error(result?.error || path);
          patch = { loaded: true, children: result.children, error: undefined };
        } catch (e) {
          patch = { loaded: false, error: e instanceof Error ? e.message : String(e) };
        }
        loading.delete(token);
        setWorkspace((prev) => {
          // Even a discarded completion releases a slot for the new root.
          if (prev.revision !== revision) return { ...prev };
          return { ...prev, tree: updateBranch(prev.tree, key, patch) };
        });
      })();
    }
  }, [workspace]);

  const setFolderOpen = useCallback((path: string, value: boolean, filtering: boolean) => {
    const key = folderKey(path);
    setWorkspace((prev) => {
      if (filtering) return { ...prev, filterOverrides: new Map(prev.filterOverrides).set(key, value) };
      const expanded = new Set(prev.expanded);
      if (value) expanded.add(key);
      else expanded.delete(key);
      return { ...prev, expanded };
    });
  }, []);
  const resetFilter = useCallback(() => {
    setWorkspace((prev) => prev.filterOverrides.size ? { ...prev, filterOverrides: new Map() } : prev);
  }, []);
  const retry = useCallback((path: string) => {
    const key = folderKey(path);
    setWorkspace((prev) => ({
      ...prev,
      tree: updateBranch(prev.tree, key, { error: undefined }),
    }));
  }, []);
  const collapse = useCallback(() => {
    setWorkspace((prev) => ({ ...prev, expanded: new Set() }));
  }, []);

  return { workspace, open, changed, setFolderOpen, resetFilter, retry, collapse };
}
