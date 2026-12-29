import React, { useEffect, useRef, useState } from 'react';
import { EditorContent, Extension, Mark, Node as EditorNode, useEditor } from '@tiptap/react';
import { DOMParser as ProseMirrorDOMParser } from '@tiptap/pm/model';
import { EditorState, Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import { BulletList, OrderedList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import {
  Bold,
  Check,
  CheckSquare,
  Code,
  FileCode,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Undo2,
  Unlink,
  X,
} from 'lucide-react';
import { getMessages } from '../lib/i18n';
import {
  extractImageFilesFromDataTransfer,
  toFolioFileUrl,
  type EditorImageInput,
  type SavedEditorImage,
} from '../lib/editorImages';
import { registerTabCacheClear, setActiveRichEditorFlusher } from '../lib/editorCacheBridge';
import { SAFE_URI_REGEXP } from '../lib/markdown';
import {
  editorDocToMarkdown,
  markdownToEditorHtml,
} from '../lib/wysiwygMarkdown';
import { splitYamlFrontmatter } from '../lib/frontmatter';
import type { EditorMode, Language } from '../types';

interface FindState {
  query: string;
  index: number;
}

interface CachedTabEditorState {
  state: EditorState;
  markdown: string;
  frontmatter: string;
}

// Per-tab ProseMirror EditorState cache preserving isolated undo/redo history across tab switches
const tabEditorStateCache = new Map<string, CachedTabEditorState>();

export function clearRichEditorTabState(tabId: string): void {
  tabEditorStateCache.delete(tabId);
}

registerTabCacheClear(clearRichEditorTabState);

const findHighlightKey = new PluginKey<FindState>('folioFindHighlight');

/**
 * Normalizes a link entered in the toolbar without turning relative document paths
 * like `beta.md` or `./docs/ch2.md` into `https://beta.md`.
 */
function normalizeLinkHref(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^(?:https?:|mailto:|tel:|#|\/|\.\.?\/)/i.test(trimmed)) return trimmed;
  if (
    /\.(?:md|markdown|mdown|mkd|mdx|txt|html?|pdf|png|jpe?g|gif|webp|svg)(?:[?#].*)?$/i.test(
      trimmed
    )
  ) {
    return trimmed;
  }
  if (/^(?:www\.|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/:?#]|$)/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

/**
 * Finds all case-insensitive phrase matches across formatting boundaries (e.g. `alpha **beta**`)
 * by concatenating each textblock's inline text and mapping character offsets to exact ProseMirror positions.
 */
function collectDocMatches(
  doc: Parameters<typeof DecorationSet.create>[0],
  rawQuery: string
): Array<{ from: number; to: number }> {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const matches: Array<{ from: number; to: number }> = [];

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;

    let blockText = '';
    const posMap: number[] = [];
    let offset = pos + 1;

    node.forEach((child) => {
      if (child.isText && child.text) {
        for (let i = 0; i < child.text.length; i++) {
          blockText += child.text[i];
          posMap.push(offset + i);
        }
      } else {
        // Non-text inline leaf (e.g. hardBreak or inline image) acts as a boundary separator
        blockText += '\u0000';
        posMap.push(offset);
      }
      offset += child.nodeSize;
    });

    const lower = blockText.toLowerCase();
    let idx = lower.indexOf(q);
    while (idx !== -1) {
      const from = posMap[idx];
      const to = posMap[idx + q.length - 1] + 1;
      if (from !== undefined && to !== undefined && to > from) {
        matches.push({ from, to });
      }
      idx = lower.indexOf(q, idx + q.length);
    }

    return false;
  });

  return matches;
}

function createFindHighlightExtension() {
  return Extension.create({
    name: 'folioFindHighlight',
    addProseMirrorPlugins() {
      return [
        new Plugin<FindState>({
          key: findHighlightKey,
          state: {
            init: () => ({ query: '', index: 0 }),
            apply(tr, prev) {
              const meta = tr.getMeta(findHighlightKey) as FindState | undefined;
              return meta ? { query: meta.query, index: meta.index } : prev;
            },
          },
          props: {
            decorations(state) {
              const pluginState = findHighlightKey.getState(state);
              if (!pluginState || !pluginState.query) return DecorationSet.empty;
              const matches = collectDocMatches(state.doc, pluginState.query);
              if (matches.length === 0) return DecorationSet.empty;
              const activeIdx = Math.max(0, Math.min(pluginState.index, matches.length - 1));
              const decos = matches.map((m, i) =>
                Decoration.inline(m.from, m.to, {
                  class: i === activeIdx ? 'folio-find-hit current' : 'folio-find-hit',
                })
              );
              return DecorationSet.create(state.doc, decos);
            },
          },
        }),
      ];
    },
  });
}

function markdownSourceNode(inline: boolean) {
  const type = inline ? 'inline' : 'block';
  const tag = inline ? 'code' : 'pre';
  return EditorNode.create({
    name: inline ? 'markdownSourceInline' : 'markdownSourceBlock',
    priority: 110,
    inline,
    group: type,
    content: 'text*',
    marks: '',
    code: true,
    defining: true,
    parseHTML: () => [{
      tag: tag + '[data-markdown-source="' + type + '"]',
      priority: 60,
      preserveWhitespace: 'full',
    }],
    renderHTML: () => [tag, { 'data-markdown-source': type }, 0],
  });
}

const MarkdownSourceBlock = markdownSourceNode(false);
const MarkdownSourceInline = markdownSourceNode(true);

const MarkdownEntity = Mark.create({
  name: 'markdownEntity',
  priority: 10,
  inclusive: false,
  addAttributes: () => ({ 'data-markdown-entity': { default: null } }),
  parseHTML: () => [{ tag: 'span[data-markdown-entity]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
});

const FolioImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      origSrc: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-orig-src'),
        renderHTML: (attrs) => (attrs.origSrc ? { 'data-orig-src': attrs.origSrc } : {}),
      },
    };
  },
});

const FolioOrderedList = OrderedList.extend({
  content: '(listItem | taskItem)+',
  addAttributes() {
    return {
      ...this.parent?.(),
      delimiter: {
        default: '.',
        parseHTML: (el) => el.getAttribute('data-delimiter') === ')' ? ')' : '.',
        renderHTML: (attrs) => ({ 'data-delimiter': attrs.delimiter }),
      },
    };
  },
});

const FolioBulletList = BulletList.extend({ content: '(listItem | taskItem)+' });

const MarkdownAttributes = Extension.create({
  name: 'markdownAttributes',
  addGlobalAttributes: () => [{
    types: ['image', 'link'],
    attributes: {
      reference: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-markdown-reference'),
        renderHTML: (attrs) => attrs.reference ? { 'data-markdown-reference': attrs.reference } : {},
      },
      referenceLabel: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-reference-label'),
        renderHTML: (attrs) => attrs.referenceLabel ? { 'data-reference-label': attrs.referenceLabel } : {},
      },
    },
  }, {
    types: ['hardBreak'],
    attributes: {
      soft: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-markdown-break') === 'soft',
        renderHTML: (attrs) => attrs.soft ? { 'data-markdown-break': 'soft' } : {},
      },
    },
  }, {
    types: ['code'],
    attributes: {
      'data-markdown-delimiter': { default: null },
      'data-markdown-padded': { default: null },
    },
  }, {
    types: ['codeBlock'],
    attributes: {
      fence: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-markdown-fence'),
        renderHTML: (attrs) => attrs.fence ? { 'data-markdown-fence': attrs.fence } : {},
      },
    },
  }],
});

const textAlignAttribute = {
  textAlign: {
    default: null,
    parseHTML: (el: HTMLElement) => el.style.textAlign || el.getAttribute('align') || null,
    renderHTML: (attrs: { textAlign?: string | null }) =>
      attrs.textAlign ? { style: `text-align: ${attrs.textAlign}` } : {},
  },
};

const FolioTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...textAlignAttribute,
    };
  },
});

const FolioTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...textAlignAttribute,
    };
  },
});

export interface RichEditorPaneProps {
  language: Language;
  tabId: string;
  value: string;
  dirPath: string | null;
  fontSize: number;
  editorMode: EditorMode;
  findQuery?: string;
  findIndex?: number;
  onFindMatchCount?: (count: number) => void;
  onChangeEditorMode: (mode: EditorMode) => void;
  onChange: (tabId: string, next: string) => void;
  getTabContent: (tabId: string) => string | undefined;
  onSaveImages?: (inputs: EditorImageInput[]) => Promise<SavedEditorImage[]>;
  onPickImages?: () => Promise<SavedEditorImage[]>;
  onClearDragOverlay?: () => void;
}

export const RichEditorPane: React.FC<RichEditorPaneProps> = ({
  language,
  tabId,
  value,
  dirPath,
  fontSize,
  editorMode,
  findQuery = '',
  findIndex = 0,
  onFindMatchCount,
  onChangeEditorMode,
  onChange,
  getTabContent,
  onSaveImages,
  onPickImages,
  onClearDragOverlay,
}) => {
  const msg = getMessages(language);
  const [initialContent] = useState(() => {
    const { frontmatter, body } = splitYamlFrontmatter(value);
    return { frontmatter, html: markdownToEditorHtml(body, dirPath) };
  });
  const lastTabIdRef = useRef<string>(tabId);
  const frontmatterRef = useRef<string>(initialContent.frontmatter);
  const lastEmittedRef = useRef<string>(value);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveImagesRef = useRef(onSaveImages);
  onSaveImagesRef.current = onSaveImages;
  const onClearDragOverlayRef = useRef(onClearDragOverlay);
  onClearDragOverlayRef.current = onClearDragOverlay;
  const placeholderRef = useRef(msg.editor.richPlaceholder);
  placeholderRef.current = msg.editor.richPlaceholder;
  const findExtensionRef = useRef(createFindHighlightExtension());
  const syncTimerRef = useRef<number | null>(null);
  const hasPendingSyncRef = useRef(false);
  const [, forceToolbarSync] = useState(0);

  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const linkInputRef = useRef<HTMLInputElement>(null);

  const insertImages = async (
    view: EditorView,
    save: () => Promise<SavedEditorImage[]>,
    from: number,
    to = from
  ) => {
    const owner = lastTabIdRef.current;
    const saved = await save();
    if (!saved.length) return;

    // The same ProseMirror view hosts different documents as tabs change.
    const active = !view.isDestroyed && owner === lastTabIdRef.current;
    const target = active
      ? { state: view.state, markdown: lastEmittedRef.current, frontmatter: frontmatterRef.current }
      : tabEditorStateCache.get(owner);
    if (!target || getTabContent(owner) !== target.markdown) return;

    const { state, frontmatter } = target;
    const images = saved.map((img) => state.schema.nodes.image.create({
      src: toFolioFileUrl(img.absolutePath),
      alt: img.alt,
      origSrc: img.relativePath,
    }));
    const size = state.doc.content.size;
    const tr = state.tr.replaceWith(Math.min(from, size), Math.min(to, size), images);
    if (active) {
      view.dispatch(tr.scrollIntoView());
      view.focus();
    } else {
      const next = state.apply(tr);
      const markdown = frontmatter + editorDocToMarkdown(next.doc);
      tabEditorStateCache.set(owner, { state: next, markdown, frontmatter });
      onChangeRef.current(owner, markdown);
    }
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        orderedList: false,
        bulletList: false,
        link: {
          openOnClick: false,
          autolink: true,
          isAllowedUri: (url) => SAFE_URI_REGEXP.test(url),
          HTMLAttributes: {
            rel: 'noopener noreferrer',
          },
        },
      }),
      Table.configure({
        resizable: false,
      }),
      TableRow,
      FolioTableHeader,
      FolioTableCell,
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      FolioImage.configure({
        inline: true,
        allowBase64: true,
      }),
      MarkdownSourceBlock,
      MarkdownSourceInline,
      MarkdownEntity,
      FolioOrderedList,
      FolioBulletList,
      MarkdownAttributes,
      Placeholder.configure({
        placeholder: () => placeholderRef.current,
      }),
      findExtensionRef.current,
    ],
    content: initialContent.html,
    parseOptions: { preserveWhitespace: true },
    editorProps: {
      attributes: {
        class: 'md-body rich-editor-prosemirror',
        spellcheck: 'false',
      },
      handlePaste: (view, event) => {
        const saveFn = onSaveImagesRef.current;
        if (!saveFn) return false;
        const imageFiles = extractImageFilesFromDataTransfer(event.clipboardData);
        if (imageFiles.length === 0) return false;
        event.preventDefault();
        void insertImages(view, () => saveFn(imageFiles.map((file) => ({ file }))), view.state.selection.from);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false;
        const saveFn = onSaveImagesRef.current;
        if (!saveFn) return false;
        const totalFiles = event.dataTransfer?.files?.length || 0;
        if (totalFiles === 0) return false;
        const imageFiles = extractImageFilesFromDataTransfer(event.dataTransfer);
        if (imageFiles.length === 0 || imageFiles.length !== totalFiles) return false;
        event.preventDefault();
        event.stopPropagation();
        onClearDragOverlayRef.current?.();
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        const insertAt = coords ? coords.pos : view.state.selection.from;
        void insertImages(view, () => saveFn(imageFiles.map((file) => ({ file }))), insertAt);
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      hasPendingSyncRef.current = true;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      // Debounce full HTML -> Markdown serialization on long documents for snappy typing;
      // synchronous flush runs automatically on save, tab switch, mode switch, or unmount.
      const delay = ed.state.doc.content.size > 12000 ? 180 : 60;
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        if (ed.isDestroyed) return;
        hasPendingSyncRef.current = false;
        const bodyMd = editorDocToMarkdown(ed.state.doc);
        const nextMd = frontmatterRef.current ? `${frontmatterRef.current}${bodyMd}` : bodyMd;
        tabEditorStateCache.set(lastTabIdRef.current, {
          state: ed.state,
          markdown: nextMd,
          frontmatter: frontmatterRef.current,
        });
        if (nextMd !== lastEmittedRef.current) {
          lastEmittedRef.current = nextMd;
          onChangeRef.current(lastTabIdRef.current, nextMd);
        }
      }, delay);
    },
  });

  const flushSyncNow = React.useCallback(() => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    if (!editor || editor.isDestroyed || !hasPendingSyncRef.current) return;
    hasPendingSyncRef.current = false;
    const bodyMd = editorDocToMarkdown(editor.state.doc);
    const nextMd = frontmatterRef.current ? `${frontmatterRef.current}${bodyMd}` : bodyMd;
    tabEditorStateCache.set(lastTabIdRef.current, {
      state: editor.state,
      markdown: nextMd,
      frontmatter: frontmatterRef.current,
    });
    if (nextMd !== lastEmittedRef.current) {
      lastEmittedRef.current = nextMd;
      onChangeRef.current(lastTabIdRef.current, nextMd);
    }
  }, [editor]);

  // Register synchronous flusher and restore cached per-tab EditorState on mount
  useEffect(() => {
    if (!editor) return;
    setActiveRichEditorFlusher(flushSyncNow);
    const cached = tabEditorStateCache.get(tabId);
    if (cached && cached.markdown === value) {
      frontmatterRef.current = cached.frontmatter;
      lastEmittedRef.current = cached.markdown;
      // Rebind keyboard shortcuts and view plugins to the mounted editor, keeping history.
      editor.view.updateState(cached.state.reconfigure({ plugins: editor.state.plugins }));
      forceToolbarSync((v) => v + 1);
    }
    return () => {
      flushSyncNow();
      setActiveRichEditorFlusher(null);
      if (!editor.isDestroyed) {
        tabEditorStateCache.set(lastTabIdRef.current, {
          state: editor.state,
          markdown: lastEmittedRef.current,
          frontmatter: frontmatterRef.current,
        });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, flushSyncNow]);

  // Refresh find highlights, match count, and smooth-scroll to active hit in WYSIWYG mode
  useEffect(() => {
    if (!editor) return;
    const matches = collectDocMatches(editor.state.doc, findQuery);
    onFindMatchCount?.(matches.length);
    editor.view.dispatch(
      editor.state.tr.setMeta(findHighlightKey, { query: findQuery, index: findIndex })
    );

    if (matches.length > 0) {
      const activeIdx = Math.max(0, Math.min(findIndex, matches.length - 1));
      const hit = matches[activeIdx];
      requestAnimationFrame(() => {
        try {
          const domPos = editor.view.domAtPos(hit.from);
          const el =
            domPos.node instanceof HTMLElement ? domPos.node : domPos.node.parentElement;
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch {
          // ignore stale pos
        }
      });
    }
  }, [editor, findQuery, findIndex, value, tabId, onFindMatchCount]);

  // Refresh placeholder decoration if UI language changes while editor is open
  useEffect(() => {
    if (!editor) return;
    editor.view.dispatch(editor.state.tr);
  }, [editor, language]);

  // Swap isolated per-tab EditorState on tab switch or rebuild fresh EditorState on external reload
  useEffect(() => {
    if (!editor) return;
    const prevTabId = lastTabIdRef.current;
    if (tabId === prevTabId && value === lastEmittedRef.current) {
      return;
    }

    // Flush any pending debounced edits & save outgoing tab's EditorState (preserving its undo/redo stack)
    if (tabId !== prevTabId) {
      flushSyncNow();
      tabEditorStateCache.set(prevTabId, {
        state: editor.state,
        markdown: lastEmittedRef.current,
        frontmatter: frontmatterRef.current,
      });
    } else if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
      hasPendingSyncRef.current = false;
    }

    lastTabIdRef.current = tabId;

    // If incoming tab has a cached state matching current content, restore its exact undo history
    const cached = tabEditorStateCache.get(tabId);
    if (tabId !== prevTabId && cached && cached.markdown === value) {
      frontmatterRef.current = cached.frontmatter;
      lastEmittedRef.current = cached.markdown;
      editor.view.updateState(cached.state.reconfigure({ plugins: editor.state.plugins }));
      editor.view.dispatch(
        editor.state.tr.setMeta(findHighlightKey, { query: findQuery, index: findIndex })
      );
      forceToolbarSync((v) => v + 1);
      return;
    }

    // Otherwise create a brand-new ProseMirror EditorState with an isolated fresh history stack
    const { frontmatter, body } = splitYamlFrontmatter(value);
    frontmatterRef.current = frontmatter;
    lastEmittedRef.current = value;

    const html = markdownToEditorHtml(body, dirPath);
    const dom = document.createElement('div');
    dom.innerHTML = html;
    const newDoc = ProseMirrorDOMParser.fromSchema(editor.schema).parse(dom, editor.options.parseOptions);
    const freshState = EditorState.create({
      doc: newDoc,
      plugins: editor.state.plugins,
    });
    editor.view.updateState(freshState);
    if (findQuery) {
      editor.view.dispatch(
        editor.state.tr.setMeta(findHighlightKey, { query: findQuery, index: findIndex })
      );
    }
    tabEditorStateCache.set(tabId, {
      state: freshState,
      markdown: value,
      frontmatter,
    });
    forceToolbarSync((v) => v + 1);
  }, [editor, tabId, value, dirPath, flushSyncNow]);

  useEffect(() => {
    if (linkOpen) {
      requestAnimationFrame(() => linkInputRef.current?.focus());
    }
  }, [linkOpen]);

  const openLinkBar = () => {
    if (!editor) return;
    const prev = (editor.getAttributes('link').href as string | undefined) || '';
    setLinkUrl(prev);
    setLinkOpen(true);
  };

  const applyLink = () => {
    if (!editor) return;
    const normalized = normalizeLinkHref(linkUrl);
    if (!normalized) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else {
      const link = editor.getAttributes('link');
      const attrs = link.reference && link.href !== normalized
        ? { href: normalized, reference: null, referenceLabel: null }
        : { href: normalized };
      editor.chain().focus().extendMarkRange('link').setLink(attrs).run();
    }
    setLinkOpen(false);
  };

  const inTable = Boolean(editor?.isActive('table'));

  return (
    <section className="editor-pane solo rich-editor-pane" aria-label={msg.editor.richAria}>
      <div className="editor-toolbar">
        <div className="editor-toolbar-group">
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => editor?.chain().focus().undo().run()}
            disabled={!editor?.can().undo()}
            title={msg.editor.undo}
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => editor?.chain().focus().redo().run()}
            disabled={!editor?.can().redo()}
            title={msg.editor.redo}
          >
            <Redo2 size={14} />
          </button>

          <div className="toolbar-sep" />

          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('heading', { level: 1 }) ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
            title={msg.editor.h1}
          >
            <Heading1 size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('heading', { level: 2 }) ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
            title={msg.editor.h2}
          >
            <Heading2 size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('heading', { level: 3 }) ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
            title={msg.editor.h3}
          >
            <Heading3 size={14} />
          </button>

          <div className="toolbar-sep" />

          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('bold') ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleBold().run()}
            title={msg.editor.bold}
          >
            <Bold size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('italic') ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
            title={msg.editor.italic}
          >
            <Italic size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('strike') ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
            title={msg.editor.strike}
          >
            <Strikethrough size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('code') ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleCode().run()}
            title={msg.editor.inlineCode}
          >
            <Code size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('link') || linkOpen ? 'active' : ''}`}
            onClick={openLinkBar}
            title={msg.editor.editLink}
          >
            <Link2 size={14} />
          </button>
          {onPickImages && (
            <button
              type="button"
              className="editor-tool-btn"
              data-action="insert-image"
              onClick={() => {
                if (!editor || editor.isDestroyed) return;
                const { from, to } = editor.state.selection;
                void insertImages(editor.view, onPickImages, from, to);
              }}
              title={msg.editor.insertImage}
            >
              <ImagePlus size={14} />
            </button>
          )}

          <div className="toolbar-sep" />

          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('blockquote') ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}
            title={msg.editor.blockquote}
          >
            <Quote size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('bulletList') ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
            title={msg.editor.bulletList}
          >
            <List size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('orderedList') ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
            title={msg.editor.orderedList}
          >
            <ListOrdered size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('taskList') ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleTaskList().run()}
            title={msg.editor.taskList}
          >
            <CheckSquare size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor?.isActive('codeBlock') ? 'active' : ''}`}
            onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
            title={msg.editor.codeBlock}
          >
            <FileCode size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => editor?.chain().focus().setHorizontalRule().run()}
            title={msg.editor.hr}
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${inTable ? 'active' : ''}`}
            onClick={() =>
              editor
                ?.chain()
                .focus()
                .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                .run()
            }
            title={msg.editor.insertTable3x3}
          >
            <TableIcon size={14} />
          </button>

          {inTable && (
            <>
              <div className="toolbar-sep" />
              <button
                type="button"
                className="editor-tool-chip"
                onClick={() => editor?.chain().focus().addRowAfter().run()}
                title={msg.editor.addRowTitle}
              >
                {msg.editor.addRow}
              </button>
              <button
                type="button"
                className="editor-tool-chip"
                onClick={() => editor?.chain().focus().deleteRow().run()}
                title={msg.editor.deleteRowTitle}
              >
                {msg.editor.deleteRow}
              </button>
              <button
                type="button"
                className="editor-tool-chip"
                onClick={() => editor?.chain().focus().addColumnAfter().run()}
                title={msg.editor.addColTitle}
              >
                {msg.editor.addCol}
              </button>
              <button
                type="button"
                className="editor-tool-chip"
                onClick={() => editor?.chain().focus().deleteColumn().run()}
                title={msg.editor.deleteColTitle}
              >
                {msg.editor.deleteCol}
              </button>
              <button
                type="button"
                className="editor-tool-btn danger"
                onClick={() => editor?.chain().focus().deleteTable().run()}
                title={msg.editor.deleteTableTitle}
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>

        <div className="editor-mode-switch" role="tablist" aria-label={msg.modes.editorModeAria}>
          <button
            type="button"
            data-editor-mode="wysiwyg"
            className={`editor-mode-btn ${editorMode === 'wysiwyg' ? 'active' : ''}`}
            onClick={() => onChangeEditorMode('wysiwyg')}
            title={msg.modes.visualTitle}
          >
            {msg.modes.visual}
          </button>
          <button
            type="button"
            data-editor-mode="source"
            className={`editor-mode-btn ${editorMode === 'source' ? 'active' : ''}`}
            onClick={() => onChangeEditorMode('source')}
            title={msg.modes.sourceTitle}
          >
            {msg.modes.source}
          </button>
        </div>
      </div>

      {linkOpen && (
        <div className="editor-link-bar">
          <input
            ref={linkInputRef}
            type="text"
            className="editor-link-input"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyLink();
              } else if (e.key === 'Escape') {
                setLinkOpen(false);
              }
            }}
            placeholder={msg.editor.linkUrlPlaceholder}
          />
          <button type="button" className="icon-btn primary" onClick={applyLink} title={msg.editor.applyLink}>
            <Check size={13} />
            <span>{msg.common.confirm}</span>
          </button>
          {editor?.isActive('link') && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                editor.chain().focus().extendMarkRange('link').unsetLink().run();
                setLinkOpen(false);
              }}
              title={msg.editor.removeLink}
            >
              <Unlink size={13} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => setLinkOpen(false)}
            title={msg.common.cancel}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <div className="rich-editor-scroll">
        <div
          className="preview-container"
          style={{ '--reading-size': `${fontSize}px` } as React.CSSProperties}
        >
          <EditorContent editor={editor} />
        </div>
      </div>
    </section>
  );
};

export default RichEditorPane;
