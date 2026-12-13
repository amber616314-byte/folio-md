export function toFolioFileUrl(path: string): string {
  const prefix = '__TAURI_INTERNALS__' in window && navigator.platform.startsWith('Win')
    ? 'http://folio-file.localhost/local'
    : 'folio-file://local';
  return `${prefix}?path=${encodeURIComponent(path)}`;
}
