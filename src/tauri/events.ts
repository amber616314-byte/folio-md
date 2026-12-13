import { listen } from '@tauri-apps/api/event';

export function subscribe<T>(event: string, callback: (payload: T) => void) {
  let active = true;
  const unlisten = listen<T>(event, ({ payload }) => {
    if (active) callback(payload);
  });
  return () => {
    active = false;
    void unlisten.then((dispose) => dispose());
  };
}
