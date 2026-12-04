import { useSyncExternalStore } from 'react';

function subscribe(onStoreChange: () => void) {
  globalThis.addEventListener('online', onStoreChange);
  globalThis.addEventListener('offline', onStoreChange);
  return () => {
    globalThis.removeEventListener('online', onStoreChange);
    globalThis.removeEventListener('offline', onStoreChange);
  };
}

const getSnapshot = () => navigator.onLine;
const getServerSnapshot = () => true;

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
