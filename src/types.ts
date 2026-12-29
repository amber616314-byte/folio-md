export type BuiltInThemeId = 'claude-light' | 'claude-dark' | 'sepia' | 'midnight';
export type ThemeId = BuiltInThemeId | (string & {});
export type FontStyle = 'editorial' | 'serif' | 'sans' | 'system' | 'custom';
export type ViewMode = 'read' | 'split' | 'edit' | 'slides';
export type EditorMode = 'wysiwyg' | 'source';
export type ContentWidth = 'narrow' | 'comfortable' | 'wide' | 'full';
export type SidebarTab = 'files' | 'outline';
export type Language = 'zh-CN' | 'en';

export type CustomThemeBackgroundType =
  | 'none'
  | 'grain'
  | 'dots'
  | 'grid'
  | 'aurora'
  | 'gradient-mesh'
  | 'rain'
  | 'snow'
  | 'fireflies'
  | 'stars'
  | 'leaves'
  | 'image'
  | 'video';

export type CustomThemeBackgroundPosition =
  | 'center'
  | 'top'
  | 'bottom'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export type CustomThemeRadius = 'sharp' | 'soft' | 'rounded';

export interface CustomThemeColors {
  bgCanvas: string;
  textPrimary: string;
  accent: string;
  bgSidebar?: string;
  bgElevated?: string;
  bgCodeBlock?: string;
  textHeading?: string;
  textSecondary?: string;
  textMuted?: string;
  border?: string;
  codeInlineBg?: string;
  codeInlineText?: string;
}

export interface CustomThemeSyntax {
  keyword?: string;
  string?: string;
  comment?: string;
  number?: string;
  function?: string;
  type?: string;
}

export interface CustomThemeBackground {
  type: CustomThemeBackgroundType;
  /** Relative asset path inside a .folio-theme.zip bundle (e.g. "assets/bg.webp") or inline data:image/* */
  asset?: string;
  /** Optional anchor position for image/video/backdrop assets */
  position?: CustomThemeBackgroundPosition;
  /** Accent colors used by aurora / gradient-mesh / particles */
  colors?: string[];
  /** Visual intensity of the background layer (0.04..1.0) */
  opacity?: number;
  /** Optional blur in px for image/video backgrounds (0..24) */
  blur?: number;
  /** Translucent paper veil opacity behind prose (0.2..0.98) for readability */
  veilOpacity?: number;
  /** Animation speed multiplier for animated backgrounds (0.3..2.0) */
  speed?: number;
}

export interface CustomThemeManifest {
  $schema?: string;
  id: string;
  name: string;
  nameZh?: string;
  author?: string;
  description?: string;
  mode: 'light' | 'dark';
  colors: CustomThemeColors;
  syntax?: CustomThemeSyntax;
  radius?: CustomThemeRadius;
  background?: CustomThemeBackground;
}

export interface InstalledCustomTheme extends CustomThemeManifest {
  /** Absolute local path to the resolved image/video asset on disk (if any) */
  resolvedAssetPath?: string | null;
  /** Installed timestamp */
  installedAt: number;
}

export interface UpdateInfo {
  version: string;
  releaseUrl: string;
  assetName?: string;
  downloadUrl?: string;
  assetSize?: number;
  assetDigest?: string;
  canInstallInApp?: boolean;
}

export interface UpdateProgress {
  phase: 'downloading' | 'verifying' | 'ready' | 'error';
  version: string;
  downloaded?: number;
  total?: number;
  percent?: number;
  error?: string;
}

export type ExcerptKind = 'code' | 'table' | 'math' | 'mermaid' | 'alert' | 'selection';

export interface PinnedExcerpt {
  id: string;
  title: string;
  kind: ExcerptKind;
  html: string;
  plainText: string;
  sourceFilePath: string | null;
  sourceFileName: string;
  sourceDirPath: string | null;
  sourceHeading: string | null;
  sourceLine: number | null;
  createdAt: number;
}

export interface PinWindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  expandedHeight: number;
  collapsed: boolean;
  alwaysOnTop: boolean;
  opacity?: number;
}

export interface FolderSearchMatch {
  line: number;
  snippet: string;
  matchStart: number;
  matchLength: number;
}

export interface FolderSearchFileResult {
  filePath: string;
  fileName: string;
  relPath: string;
  matches: FolderSearchMatch[];
}

export interface FolderSearchResult {
  ok: boolean;
  query: string;
  files: FolderSearchFileResult[];
  totalMatches: number;
  truncated?: boolean;
  cancelled?: boolean;
  error?: string;
}

export interface PinBoardState {
  items: PinnedExcerpt[];
  activeId: string | null;
  bounds: PinWindowBounds;
  visible?: boolean;
}

export interface PinAppearance {
  theme: ThemeId;
  customTheme?: InstalledCustomTheme | null;
  fontStyle: FontStyle;
  customFontFamily: string;
  fontSize: number;
  language: Language;
}

export interface ExcerptSourceTarget {
  filePath: string;
  sourceLine: number | null;
  heading: string | null;
}

export interface SavedTabSession {
  filePath: string;
  scrollTop: number;
  scrollRatio: number;
  editorScrollTop?: number;
  slideCursor?: number;
}

export interface ReadingSession {
  tabs: SavedTabSession[];
  activeFilePath: string | null;
  savedAt: number;
}

export interface FolderChange {
  folderPath: string;
  tree?: FileTreeNode[];
  error?: string;
  isLargeWorkspace?: boolean;
  shallow?: boolean;
}

export interface FileTreeNode {
  name: string;
  path: string;
  type: 'folder' | 'file';
  ext?: string;
  loaded?: boolean;
  error?: string;
  children?: FileTreeNode[];
}

export interface TocItem {
  id: string;
  text: string;
  level: number;
  line?: number;
}

export type FileEncoding = 'utf-8' | 'gb18030' | 'utf-16le' | 'utf-16be' | 'unknown';
export type LineEnding = '\n' | '\r\n';

export interface DiskVersion {
  content: string;
  mtimeMs?: number;
  encoding?: FileEncoding;
  lineEnding?: LineEnding;
  hasBom?: boolean;
}

export interface DocTab {
  id: string;
  title: string;
  filePath: string | null;
  dirPath: string | null;
  content: string;
  savedContent: string;
  mtimeMs?: number;
  sourceEncoding?: FileEncoding;
  lineEnding?: LineEnding;
  hasBom?: boolean;
  encodingBannerDismissed?: boolean;
  isWelcome?: boolean;
  slides?: boolean;
  externalConflict?: DiskVersion | null;
}

export interface RecentFile {
  path: string;
  name: string;
  openedAt: number;
}

export interface AppSettings {
  theme: ThemeId;
  fontStyle: FontStyle;
  customFontFamily: string;
  fontSize: number; // 14 - 22
  contentWidth: ContentWidth;
  language: Language;
  showLeftSidebar: boolean;
  showRightOutline: boolean;
  leftSidebarTab: SidebarTab;
  viewMode: ViewMode;
  editorMode: EditorMode;
  focusMode: boolean;
  lastFolderPath: string | null;
  recentFiles: RecentFile[];
}

export interface FolioAPI {
  platform?: string;
  openFileDialog: () => Promise<string[] | null>;
  readFile: (filePath: string) => Promise<{
    ok: boolean;
    filePath?: string;
    name?: string;
    dir?: string;
    content?: string;
    encoding?: FileEncoding;
    lineEnding?: LineEnding;
    hasBom?: boolean;
    mtimeMs?: number;
    size?: number;
    error?: string;
  }>;
  writeFile: (
    filePath: string,
    content: string,
    options?: {
      lineEnding?: LineEnding;
      hasBom?: boolean;
      expectedMtimeMs?: number;
      expectedSavedContent?: string;
      expectedEncoding?: FileEncoding;
      expectedLineEnding?: LineEnding;
      expectedHasBom?: boolean;
      expectedExists?: boolean;
      confirmedDiskContent?: string;
      confirmedDiskEncoding?: FileEncoding;
      confirmedDiskLineEnding?: LineEnding;
      confirmedDiskHasBom?: boolean;
      force?: boolean;
    }
  ) => Promise<{
    ok: boolean;
    filePath?: string;
    mtimeMs?: number;
    conflict?: boolean;
    encodingChanged?: boolean;
    missingOnDisk?: boolean;
    diskContent?: string;
    diskEncoding?: FileEncoding;
    diskLineEnding?: LineEnding;
    diskHasBom?: boolean;
    diskMtimeMs?: number;
    recoveryPath?: string;
    error?: string;
  }>;
  saveAsDialog: (defaultName: string) => Promise<{
    ok: boolean;
    canceled?: boolean;
    filePath?: string;
    name?: string;
    dir?: string;
    error?: string;
  }>;
  createFileInFolder: (
    folderPath: string,
    fileName: string,
    initialContent?: string
  ) => Promise<{ ok: boolean; filePath?: string; name?: string; content?: string; error?: string }>;
  revealInExplorer: (targetPath: string) => Promise<boolean>;

  // Image assets (clipboard paste / drag-drop / picker -> local assets/<doc>/ folder)
  saveImageAsset?: (payload: {
    documentPath: string;
    bytes?: Uint8Array;
    dataBase64?: string;
    sourcePath?: string;
    fileName?: string;
    mimeType?: string;
  }) => Promise<{
    ok: boolean;
    needsSave?: boolean;
    reused?: boolean;
    fileName?: string;
    absolutePath?: string;
    relativePath?: string;
    alt?: string;
    error?: string;
  }>;
  pickImageDialog?: () => Promise<string[] | null>;
  confirmSaveBeforeImage?: () => Promise<boolean>;

  openFolderDialog: () => Promise<{
    folderPath: string;
    name: string;
    tree: FileTreeNode[];
    isLargeWorkspace?: boolean;
  } | null>;
  readFolderTree: (folderPath: string) => Promise<{
    ok: boolean;
    folderPath?: string;
    name?: string;
    tree?: FileTreeNode[];
    isLargeWorkspace?: boolean;
    error?: string;
  }>;
  readFolderChildren?: (dirPath: string) => Promise<{
    ok: boolean;
    dirPath?: string;
    children?: FileTreeNode[];
    error?: string;
  }>;
  searchFolderContent?: (
    folderPath: string,
    query: string,
    options?: { mode?: 'content' | 'filename'; requestId?: string }
  ) => Promise<FolderSearchResult>;
  cancelFolderSearch?: (requestId: string) => Promise<void>;
  statPath: (targetPath: string) => Promise<{
    ok: boolean;
    isDirectory?: boolean;
    isFile?: boolean;
    ext?: string;
  }>;

  watchFile: (filePath: string | null) => Promise<boolean>;
  watchFolder: (folderPath: string | null, options?: { isLargeWorkspace?: boolean }) => Promise<boolean>;

  setPresentationFullscreen?: (active: boolean) => Promise<void>;
  exportPdf: (
    html: string,
    defaultName: string,
    slides?: boolean
  ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
  exportHtml: (
    html: string,
    defaultName: string
  ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
  exportPng?: (
    html: string,
    defaultName: string
  ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; truncated?: boolean; error?: string }>;

  // Custom Theme Packages (.folio-theme / .folio-theme.json / .folio-theme.zip)
  listCustomThemes?: () => Promise<InstalledCustomTheme[]>;
  importCustomThemeDialog?: () => Promise<{
    ok: boolean;
    canceled?: boolean;
    theme?: InstalledCustomTheme;
    themes?: InstalledCustomTheme[];
    error?: string;
  }>;
  installCustomThemePath?: (filePath: string) => Promise<{
    ok: boolean;
    theme?: InstalledCustomTheme;
    themes?: InstalledCustomTheme[];
    error?: string;
  }>;
  removeCustomTheme?: (id: string) => Promise<{
    ok: boolean;
    themes?: InstalledCustomTheme[];
    error?: string;
  }>;

  // Desktop Excerpt (Pin Board)
  pinGetState?: () => Promise<PinBoardState>;
  pinAddExcerpt?: (excerpt: Omit<PinnedExcerpt, 'id' | 'createdAt'>) => Promise<PinBoardState>;
  pinRemoveExcerpt?: (id: string) => Promise<PinBoardState>;
  pinClearExcerpts?: () => Promise<PinBoardState>;
  pinSelectExcerpt?: (id: string) => Promise<PinBoardState>;
  pinSetAlwaysOnTop?: (flag: boolean) => Promise<PinBoardState>;
  pinSetOpacity?: (opacity: number) => Promise<PinBoardState>;
  pinSetHovering?: (hovering: boolean) => Promise<void>;
  pinToggleCollapse?: () => Promise<PinBoardState>;
  pinShow?: () => Promise<PinBoardState>;
  pinHide?: () => Promise<PinBoardState>;
  pinSyncAppearance?: (appearance: PinAppearance) => Promise<void>;
  pinJumpToSource?: (target: ExcerptSourceTarget) => Promise<boolean>;
  onPinStateChanged?: (cb: (state: PinBoardState) => void) => () => void;
  onPinAppearanceChanged?: (cb: (appearance: PinAppearance) => void) => () => void;
  onJumpToSource?: (cb: (target: ExcerptSourceTarget) => void) => () => void;

  setThemeOverlay: (color: string, symbolColor: string, overlayColor?: string) => Promise<void>;
  checkForUpdate: () => Promise<UpdateInfo | null | undefined>;
  downloadUpdate?: (update: UpdateInfo) => Promise<{ ok: boolean; installerPath?: string; error?: string }>;
  installUpdate?: () => Promise<{ ok: boolean; error?: string }>;
  onUpdateProgress?: (cb: (progress: UpdateProgress) => void) => () => void;
  setLanguage?: (language: Language) => Promise<void>;
  confirmUnsavedClose?: (titles: string[]) => Promise<'save' | 'discard' | 'cancel'>;
  confirmOverwriteConflict?: (title: string) => Promise<boolean>;
  confirmEncodingSave?: (title: string, encoding: FileEncoding) => Promise<'utf8' | 'save-as' | 'cancel'>;
  confirmMissingFile?: (title: string) => Promise<boolean>;
  confirmClose?: () => Promise<void>;
  openExternal: (url: string) => Promise<boolean>;
  openLocalPath?: (targetPath: string) => Promise<boolean>;
  getInitialPath: () => Promise<string | null>;
  getPathForFile: (file: File) => string;

  onFileExternalChange: (
    cb: (payload: {
      filePath: string;
      content: string;
      encoding?: FileEncoding;
      lineEnding?: LineEnding;
      hasBom?: boolean;
      mtimeMs: number;
    }) => void
  ) => () => void;
  onFolderChanged: (cb: (payload: FolderChange) => void) => () => void;
  onOpenPathFromOS: (cb: (targetPath: string) => void) => () => void;
  onRequestClose?: (cb: () => void) => () => void;
}

declare global {
  const __APP_VERSION__: string;
  interface Window {
    folioAPI?: FolioAPI;
  }
}
