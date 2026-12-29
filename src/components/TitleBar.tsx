import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlignRight,
  Download,
  FileCode2,
  FileDown,
  Image,
  Maximize2,
  Minimize2,
  Minus,
  Palette,
  PanelLeft,
  Plus,
  Save,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { getCustomThemeDisplayName } from '../lib/customThemes';
import { getMessages } from '../lib/i18n';
import type {
  AppSettings,
  BuiltInThemeId,
  ContentWidth,
  FontStyle,
  InstalledCustomTheme,
  Language,
  ViewMode,
} from '../types';

export type SettingsTabId = 'appearance' | 'typography' | 'general';

interface TitleBarProps {
  settings: AppSettings;
  isMac?: boolean;
  customThemes: InstalledCustomTheme[];
  settingsOpenRequest?: { tab?: SettingsTabId; token: number } | null;
  docTitle: string;
  folderName: string | null;
  showSingleDocTitle: boolean;
  isDirty: boolean;
  isScrolled: boolean;
  isExporting: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onImportCustomTheme: () => void;
  onRemoveCustomTheme: (id: string) => void;
  onCopyAiThemePrompt: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onExportPdf: () => void;
  onExportHtml: () => void;
  onExportPng: () => void;
  onToggleFind: () => void;
  onToggleFocus: () => void;
}

const THEMES: { id: BuiltInThemeId; bg: string; accent: string }[] = [
  { id: 'claude-light', bg: '#FAF9F5', accent: '#C96442' },
  { id: 'claude-dark', bg: '#242422', accent: '#D97757' },
  { id: 'sepia', bg: '#F5EFE1', accent: '#B85838' },
  { id: 'midnight', bg: '#161615', accent: '#D97757' },
];

const FONTS: { id: FontStyle; previewFont: string }[] = [
  { id: 'editorial', previewFont: 'var(--preset-serif)' },
  { id: 'serif', previewFont: 'var(--preset-serif)' },
  { id: 'sans', previewFont: 'var(--preset-sans)' },
  { id: 'system', previewFont: 'system-ui' },
];

const WIDTHS: ContentWidth[] = ['narrow', 'comfortable', 'wide', 'full'];

const LANGUAGES: { id: Language; labelKey: 'langZh' | 'langEn' }[] = [
  { id: 'zh-CN', labelKey: 'langZh' },
  { id: 'en', labelKey: 'langEn' },
];

type LocalFontList =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'ready'; families: string[]; focusSelect: boolean };

function LocalFontPicker({
  settings, onUpdateSettings,
}: Pick<TitleBarProps, 'settings' | 'onUpdateSettings'>) {
  const [list, setList] = useState<LocalFontList>({ status: 'idle' });
  const loadButton = useRef<HTMLButtonElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const msg = getMessages(settings.language).appearance;
  const selected = settings.fontStyle === 'custom' ? settings.customFontFamily : '';

  useLayoutEffect(() => {
    if (list.status === 'ready' && list.focusSelect && navigator.userActivation.isActive) {
      selectRef.current?.showPicker();
    }
  }, [list]);

  async function loadFonts() {
    if (list.status === 'loading') return;
    const fontWindow: Window & {
      queryLocalFonts?: () => Promise<{ family: string }[]>;
    } = window;
    if (!fontWindow.queryLocalFonts) {
      setList({ status: 'error' });
      return;
    }
    setList({ status: 'loading' });
    try {
      const faces = await fontWindow.queryLocalFonts();
      const names = new Set(faces.map((face) => face.family).filter(Boolean));
      const collator = new Intl.Collator(settings.language);
      setList({
        status: 'ready',
        families: [...names].sort(collator.compare),
        focusSelect: document.activeElement === loadButton.current,
      });
    } catch {
      setList({ status: 'error' });
    }
  }

  if (list.status === 'ready' && list.families.length > 0) {
    return (
      <select
        id="local-font-family"
        ref={selectRef}
        className={`choice-btn local-font-control ${selected ? 'active' : ''}`}
        aria-label={msg.fonts.custom}
        autoFocus={list.focusSelect}
        value={selected}
        onChange={(e) => onUpdateSettings({ fontStyle: 'custom', customFontFamily: e.target.value })}
      >
        <option value="" disabled hidden>{msg.selectLocalFont}</option>
        {selected && !list.families.includes(selected) && (
          <option value={selected} disabled>{msg.missingLocalFont(selected)}</option>
        )}
        {list.families.map((family) => <option key={family} value={family}>{family}</option>)}
      </select>
    );
  }

  const statusText = list.status === 'error' ? msg.localFontsError
    : list.status === 'ready' ? msg.noLocalFonts : '';
  let buttonText = selected || msg.selectLocalFont;
  if (list.status === 'loading') buttonText = msg.loadingLocalFonts;
  if (statusText) buttonText = msg.retryLocalFonts;

  return (
    <>
      <button
        type="button"
        data-font-id="custom"
        ref={loadButton}
        className={`choice-btn local-font-control ${selected ? 'active' : ''}`}
        title={selected ? `${msg.fonts.custom} · ${selected}` : msg.selectLocalFont}
        aria-haspopup="listbox"
        aria-disabled={list.status === 'loading'}
        onClick={loadFonts}
      >
        <span>{buttonText}</span>
      </button>
      {statusText && <div className="local-font-status" role="status">{statusText}</div>}
    </>
  );
}

export const TitleBar: React.FC<TitleBarProps> = ({
  settings,
  isMac = false,
  customThemes,
  settingsOpenRequest,
  docTitle,
  folderName,
  showSingleDocTitle,
  isDirty,
  isScrolled,
  isExporting,
  onUpdateSettings,
  onImportCustomTheme,
  onRemoveCustomTheme,
  onCopyAiThemePrompt,
  onSave,
  onSaveAs,
  onExportPdf,
  onExportHtml,
  onExportPng,
  onToggleFind,
  onToggleFocus,
}) => {
  const [openMenu, setOpenMenu] = useState<'appearance' | 'export' | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('appearance');
  const menuRef = useRef<HTMLDivElement>(null);
  const appearanceButton = useRef<HTMLButtonElement>(null);
  const msg = getMessages(settings.language);
  const mod = isMac ? '⌘' : 'Ctrl+';

  useEffect(() => {
    if (!settingsOpenRequest) return;
    if (settingsOpenRequest.tab) {
      setSettingsTab(settingsOpenRequest.tab);
      setOpenMenu('appearance');
    } else {
      setOpenMenu((prev) => (prev === 'appearance' ? null : 'appearance'));
    }
  }, [settingsOpenRequest]);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [openMenu]);

  const setMode = (mode: ViewMode) => onUpdateSettings({ viewMode: mode });
  const sidebarHidden = !settings.showLeftSidebar || settings.focusMode;

  return (
    <header className={`topbar ${isScrolled && showSingleDocTitle ? 'scrolled' : ''}`}>
      <div className="topbar-left">
        {sidebarHidden && settings.viewMode !== 'slides' && (
          <button
            type="button"
            className="icon-btn no-drag"
            data-action="expand-sidebar"
            onClick={() =>
              settings.focusMode
                ? onToggleFocus()
                : onUpdateSettings({ showLeftSidebar: true })
            }
            title={msg.topbar.expandSidebar}
          >
            <PanelLeft size={15} strokeWidth={1.65} />
          </button>
        )}

        {showSingleDocTitle ? (
          <div className="doc-title-crumb" title={docTitle}>
            {isDirty && <span className="dirty-dot" title={msg.topbar.unsavedChanges} />}
            <strong>{docTitle.replace(/\.(md|markdown)$/i, '')}</strong>
          </div>
        ) : (
          <div className="doc-title-crumb" title={folderName || msg.common.openDocuments}>
            <span>{folderName || msg.common.documents}</span>
          </div>
        )}
      </div>

      <div className="topbar-center">
        <div className="mode-pill no-drag" role="tablist" aria-label={msg.modes.viewModeAria}>
          <button
            type="button"
            data-view-mode="read"
            className={`mode-pill-btn ${settings.viewMode === 'read' ? 'active' : ''}`}
            onClick={() => setMode('read')}
            title={msg.modes.readTitle}
          >
            {msg.modes.read}
          </button>
          <button
            type="button"
            data-view-mode="split"
            className={`mode-pill-btn ${settings.viewMode === 'split' ? 'active' : ''}`}
            onClick={() => setMode('split')}
            title={msg.modes.splitTitle}
          >
            {msg.modes.split}
          </button>
          <button
            type="button"
            data-view-mode="edit"
            className={`mode-pill-btn ${settings.viewMode === 'edit' ? 'active' : ''}`}
            onClick={() => setMode('edit')}
            title={msg.modes.editTitle}
          >
            {msg.modes.edit}
          </button>
          <button
            type="button"
            data-view-mode="slides"
            className={`mode-pill-btn ${settings.viewMode === 'slides' ? 'active' : ''}`}
            onClick={() => setMode('slides')}
            title={msg.modes.slidesTitle}
          >
            {msg.modes.slides}
          </button>
        </div>
      </div>

      <div className="topbar-right">
        <div className="topbar-right-actions no-drag" ref={menuRef}>
          {isDirty && (
          <button
            type="button"
            className="icon-btn primary"
            onClick={onSave}
            title={msg.topbar.saveCurrentTitle}
            aria-label={msg.common.save}
          >
            <Save size={13.5} strokeWidth={1.8} />
            <span>{msg.common.save}</span>
          </button>
        )}

        <button
          type="button"
          className="icon-btn"
          data-action="find"
          onClick={onToggleFind}
          title={msg.topbar.findTitle}
        >
          <Search size={14.5} strokeWidth={1.65} />
        </button>

        {/* Export Menu */}
        <div className="popover-anchor">
          <button
            type="button"
            data-action="export-menu"
            className={`icon-btn ${openMenu === 'export' ? 'active' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'export' ? null : 'export')}
            title={msg.topbar.exportTitle}
            disabled={isExporting}
          >
            <Download size={14.5} strokeWidth={1.65} />
          </button>
          {openMenu === 'export' && (
            <div className="popover-menu compact">
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setOpenMenu(null);
                  onExportPdf();
                }}
              >
                <FileDown size={14.5} strokeWidth={1.65} />
                <span>{settings.viewMode === 'slides' ? msg.modes.slides + ' · PDF' : msg.topbar.exportPdf}</span>
                <span className="menu-item-hint">.pdf</span>
              </button>
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setOpenMenu(null);
                  onExportHtml();
                }}
              >
                <FileCode2 size={14.5} strokeWidth={1.65} />
                <span>{msg.topbar.exportHtml}</span>
                <span className="menu-item-hint">.html</span>
              </button>
              <button
                type="button"
                className="menu-item"
                data-export-action="png"
                onClick={() => {
                  setOpenMenu(null);
                  onExportPng();
                }}
              >
                <Image size={14.5} strokeWidth={1.65} />
                <span>{msg.topbar.exportPng}</span>
                <span className="menu-item-hint">.png</span>
              </button>
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setOpenMenu(null);
                  onSaveAs();
                }}
              >
                <Save size={14.5} strokeWidth={1.65} />
                <span>{msg.topbar.saveAsMd}</span>
                <span className="menu-item-hint">.md</span>
              </button>
            </div>
          )}
        </div>

        {/* Categorized Settings Popover */}
        <div className="popover-anchor">
          <button
            type="button"
            data-action="appearance-menu"
            data-action-settings="true"
            ref={appearanceButton}
            aria-expanded={openMenu === 'appearance'}
            aria-label={msg.topbar.appearanceTitle}
            className={`icon-btn ${openMenu === 'appearance' ? 'active' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'appearance' ? null : 'appearance')}
            title={msg.topbar.appearanceTitle}
          >
            <Settings size={14.5} strokeWidth={1.65} />
          </button>
          {openMenu === 'appearance' && (
            <div
              className="popover-menu appearance-popover settings-popover"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  if (e.currentTarget.querySelector('select:open')) return;
                  setOpenMenu(null);
                  appearanceButton.current?.focus();
                }
              }}
            >
              <div className="settings-header">
                <span className="settings-header-title">{msg.appearance.settingsTitle}</span>
                <button
                  type="button"
                  className="settings-close-btn"
                  onClick={() => {
                    setOpenMenu(null);
                    appearanceButton.current?.focus();
                  }}
                  title={msg.common.close}
                  aria-label={msg.common.close}
                >
                  <X size={13} strokeWidth={1.75} />
                </button>
              </div>

              <div className="settings-tabs" role="tablist" aria-label={msg.appearance.settingsTitle}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={settingsTab === 'appearance'}
                  data-settings-tab="appearance"
                  className={`settings-tab-btn ${settingsTab === 'appearance' ? 'active' : ''}`}
                  onClick={() => setSettingsTab('appearance')}
                >
                  <Palette size={12.5} strokeWidth={1.7} />
                  <span>{msg.appearance.tabs.appearance}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={settingsTab === 'typography'}
                  data-settings-tab="typography"
                  className={`settings-tab-btn ${settingsTab === 'typography' ? 'active' : ''}`}
                  onClick={() => setSettingsTab('typography')}
                >
                  <Type size={12.5} strokeWidth={1.7} />
                  <span>{msg.appearance.tabs.typography}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={settingsTab === 'general'}
                  data-settings-tab="general"
                  className={`settings-tab-btn ${settingsTab === 'general' ? 'active' : ''}`}
                  onClick={() => setSettingsTab('general')}
                >
                  <SlidersHorizontal size={12.5} strokeWidth={1.7} />
                  <span>{msg.appearance.tabs.general}</span>
                </button>
              </div>

              {settingsTab === 'appearance' && (
                <div className="settings-panel" role="tabpanel">
                  <div className="popover-section">
                    <div className="popover-label">{msg.appearance.paperAndTheme}</div>
                    <div className="theme-grid">
                      {THEMES.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          data-theme-id={t.id}
                          className={`theme-swatch ${settings.theme === t.id ? 'active' : ''}`}
                          onClick={() => onUpdateSettings({ theme: t.id })}
                        >
                          <span
                            className="theme-dot"
                            style={{
                              background: `linear-gradient(135deg, ${t.bg} 62%, ${t.accent} 62%)`,
                            }}
                          />
                          <span>{msg.appearance.themes[t.id]}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="popover-section">
                    <div className="popover-label popover-label-row">
                      <span>{msg.appearance.customThemes}</span>
                      {customThemes.length > 4 && (
                        <span className="popover-label-count">{customThemes.length}</span>
                      )}
                    </div>
                    {customThemes.length > 0 && (
                      <div className="custom-theme-list">
                        {customThemes.map((ct) => {
                          const label = getCustomThemeDisplayName(ct, settings.language);
                          return (
                            <div key={ct.id} className="custom-theme-card">
                              <button
                                type="button"
                                data-theme-id={ct.id}
                                data-custom-theme-chip={ct.id}
                                className={`theme-swatch ${settings.theme === ct.id ? 'active' : ''}`}
                                onClick={() => onUpdateSettings({ theme: ct.id })}
                                title={ct.description || label}
                              >
                                <span
                                  className="theme-dot"
                                  style={{
                                    background: `linear-gradient(135deg, ${ct.colors.bgCanvas} 62%, ${ct.colors.accent} 62%)`,
                                  }}
                                />
                                <span className="theme-swatch-label">{label}</span>
                              </button>
                              <button
                                type="button"
                                className="custom-theme-remove"
                                data-remove-custom-theme={ct.id}
                                title={msg.appearance.removeCustomThemeTitle}
                                aria-label={msg.appearance.removeCustomThemeTitle}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRemoveCustomTheme(ct.id);
                                }}
                              >
                                <X size={11} strokeWidth={1.9} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="custom-theme-actions">
                      <button
                        type="button"
                        className="custom-theme-action-btn"
                        data-action="import-custom-theme"
                        onClick={onImportCustomTheme}
                      >
                        <Upload size={12} strokeWidth={1.75} />
                        <span>{msg.appearance.importTheme}</span>
                      </button>
                      <button
                        type="button"
                        className="custom-theme-action-btn"
                        data-action="copy-ai-theme-prompt"
                        onClick={onCopyAiThemePrompt}
                      >
                        <Sparkles size={12} strokeWidth={1.75} />
                        <span>{msg.appearance.copyAiThemePrompt}</span>
                      </button>
                    </div>
                    <div className="custom-theme-hint">{msg.appearance.customThemeHint}</div>
                  </div>
                </div>
              )}

              {settingsTab === 'typography' && (
                <div className="settings-panel" role="tabpanel">
                  <div className="popover-section">
                    <div className="popover-label">{msg.appearance.typographyFont}</div>
                    <div className="choice-row">
                      {FONTS.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          data-font-id={f.id}
                          aria-pressed={settings.fontStyle === f.id}
                          className={`choice-btn ${settings.fontStyle === f.id ? 'active' : ''}`}
                          style={{ fontFamily: f.previewFont }}
                          onClick={() => onUpdateSettings({ fontStyle: f.id })}
                        >
                          {msg.appearance.fonts[f.id]}
                        </button>
                      ))}
                    </div>
                    <LocalFontPicker settings={settings} onUpdateSettings={onUpdateSettings} />
                  </div>

                  <div className="popover-section">
                    <div className="popover-label">{msg.appearance.fontSize}</div>
                    <div className="font-size-control">
                      <button
                        type="button"
                        className="choice-btn"
                        onClick={() =>
                          onUpdateSettings({ fontSize: Math.max(13, settings.fontSize - 1) })
                        }
                        title={msg.appearance.decreaseFont}
                      >
                        <Minus size={13} />
                      </button>
                      <span className="font-size-value">{settings.fontSize}px</span>
                      <button
                        type="button"
                        className="choice-btn"
                        onClick={() =>
                          onUpdateSettings({ fontSize: Math.min(23, settings.fontSize + 1) })
                        }
                        title={msg.appearance.increaseFont}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="popover-section">
                    <div className="popover-label">{msg.appearance.readingWidth}</div>
                    <div className="choice-row">
                      {WIDTHS.map((widthId) => (
                        <button
                          key={widthId}
                          type="button"
                          className={`choice-btn ${settings.contentWidth === widthId ? 'active' : ''}`}
                          onClick={() => onUpdateSettings({ contentWidth: widthId })}
                        >
                          {msg.appearance.widths[widthId]}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {settingsTab === 'general' && (
                <div className="settings-panel" role="tabpanel">
                  <div className="popover-section">
                    <div className="popover-label">{msg.appearance.language}</div>
                    <div className="choice-row">
                      {LANGUAGES.map((lang) => (
                        <button
                          key={lang.id}
                          type="button"
                          data-lang-id={lang.id}
                          className={`choice-btn ${settings.language === lang.id ? 'active' : ''}`}
                          onClick={() => onUpdateSettings({ language: lang.id })}
                        >
                          {msg.appearance[lang.labelKey]}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="popover-section">
                    <div className="popover-label">{msg.appearance.editorMode}</div>
                    <div className="choice-row">
                      <button
                        type="button"
                        data-editor-mode="wysiwyg"
                        className={`choice-btn ${settings.editorMode === 'wysiwyg' ? 'active' : ''}`}
                        onClick={() => onUpdateSettings({ editorMode: 'wysiwyg' })}
                      >
                        {msg.appearance.editorVisual}
                      </button>
                      <button
                        type="button"
                        data-editor-mode="source"
                        className={`choice-btn ${settings.editorMode === 'source' ? 'active' : ''}`}
                        onClick={() => onUpdateSettings({ editorMode: 'source' })}
                      >
                        {msg.appearance.editorSource}
                      </button>
                    </div>
                  </div>

                  <div className="popover-section">
                    <div className="popover-label">{msg.appearance.shortcutsTitle}</div>
                    <div className="settings-shortcuts">
                      <div className="settings-shortcut-row">
                        <span>{msg.appearance.shortcutPalette}</span>
                        <kbd>{mod}K</kbd>
                      </div>
                      <div className="settings-shortcut-row">
                        <span>{msg.appearance.shortcutPin}</span>
                        <kbd>Alt+Shift+P</kbd>
                      </div>
                      <div className="settings-shortcut-row">
                        <span>{msg.appearance.shortcutFocus}</span>
                        <kbd>{mod}Shift+F</kbd>
                      </div>
                      <div className="settings-shortcut-row">
                        <span>{msg.appearance.shortcutSettings}</span>
                        <kbd>{mod},</kbd>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          data-action="focus-mode"
          className={`icon-btn ${settings.focusMode ? 'active' : ''}`}
          onClick={onToggleFocus}
          title={settings.focusMode ? msg.topbar.exitFocus : msg.topbar.enterFocus}
        >
          {settings.focusMode ? (
            <Minimize2 size={14} strokeWidth={1.65} />
          ) : (
            <Maximize2 size={14} strokeWidth={1.65} />
          )}
        </button>

          {!settings.focusMode && settings.viewMode !== 'edit' && settings.viewMode !== 'slides' && (
            <button
              type="button"
              data-action="toggle-outline"
              className={`icon-btn ${settings.showRightOutline ? 'active' : ''}`}
              onClick={() => onUpdateSettings({ showRightOutline: !settings.showRightOutline })}
              title={msg.topbar.outlineTitle}
            >
              <AlignRight size={15} strokeWidth={1.65} />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
