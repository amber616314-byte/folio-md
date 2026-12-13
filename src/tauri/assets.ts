import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ask, open } from '@tauri-apps/plugin-dialog';
import { getMessages } from '../lib/i18n';
import type { FolioAPI, InstalledCustomTheme, PinAppearance, PinBoardState } from '../types';
import { subscribe } from './events';

type AssetResult<K extends 'saveImageAsset' | 'installCustomThemePath' | 'removeCustomTheme'> =
  Awaited<ReturnType<NonNullable<FolioAPI[K]>>>;

function messages() {
  return getMessages(document.documentElement.lang === 'zh-CN' ? 'zh-CN' : 'en');
}

function failed(error: unknown) {
  return { ok: false, error: String(error) };
}

function encodeImage(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([new Uint8Array(bytes)]));
  });
}

function installCustomThemePath(filePath: string) {
  return invoke<AssetResult<'installCustomThemePath'>>('install_theme', { filePath }).catch(failed);
}

function pin<T = PinBoardState>(type: string, payload?: unknown) {
  return invoke<T>('pin_board', { action: { type, payload } });
}

if (getCurrentWindow().label === 'pin') {
  document.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest('.pin-titlebar') && !event.target.closest('.no-drag')) {
      event.preventDefault();
      void getCurrentWindow().startDragging();
    }
  });
}

export const assetApi = {
  async saveImageAsset({ bytes, ...payload }) {
    if (!payload.documentPath) return { ok: false, needsSave: true };
    try {
      if (bytes) {
        if (bytes.byteLength > 25 * 1024 * 1024) {
          return failed(messages().toasts.imageTooLarge);
        }
        payload.dataBase64 = await encodeImage(bytes);
      }
      return await invoke<AssetResult<'saveImageAsset'>>('save_image_asset', { payload });
    } catch (error) {
      return failed(error);
    }
  },
  pickImageDialog: () => open({
    title: messages().editor.insertImage,
    multiple: true,
    filters: [{ name: messages().editor.insertImage, extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg'] }],
  }),
  confirmSaveBeforeImage: () => ask(messages().toasts.imageSaveBeforeInsertConfirm, 'Folio'),
  listCustomThemes: () => invoke<InstalledCustomTheme[]>('list_themes'),
  async importCustomThemeDialog() {
    try {
      const filePath = await open({
        title: messages().appearance.importTheme,
        filters: [{ name: 'Folio', extensions: ['folio-theme', 'json', 'zip', 'ftheme'] }],
      });
      return filePath ? installCustomThemePath(filePath) : { ok: false, canceled: true };
    } catch (error) {
      return failed(error);
    }
  },
  installCustomThemePath,
  removeCustomTheme: (id) => invoke<AssetResult<'removeCustomTheme'>>('remove_theme', { id }).catch(failed),
  pinGetState: () => pin('get'),
  pinAddExcerpt: (excerpt) => pin('add', excerpt),
  pinRemoveExcerpt: (id) => pin('remove', id),
  pinClearExcerpts: () => pin('clear'),
  pinSelectExcerpt: (id) => pin('select', id),
  pinSetAlwaysOnTop: (flag) => pin('alwaysOnTop', flag),
  pinSetOpacity: (opacity) => pin('opacity', opacity),
  pinSetHovering: (hovering) => pin<void>('hovering', hovering),
  pinToggleCollapse: () => pin('toggleCollapse'),
  pinShow: () => pin('show'),
  pinHide: () => pin('hide'),
  pinSyncAppearance: (appearance) => pin<void>('syncAppearance', appearance),
  pinJumpToSource: (target) => pin<boolean>('jump', target),
  onPinStateChanged: (cb) => subscribe('pin-state', cb),
  onPinAppearanceChanged(cb) {
    let awaitInitial = true;
    const off = subscribe<PinAppearance>('pin-appearance', (appearance) => {
      awaitInitial = false;
      cb(appearance);
    });
    void pin<PinAppearance | null>('getAppearance').then((initial) => {
      if (awaitInitial && initial) cb(initial);
    });
    return () => {
      awaitInitial = false;
      off();
    };
  },
  onJumpToSource: (cb) => subscribe('pin-jump', cb),
} satisfies Partial<FolioAPI>;
