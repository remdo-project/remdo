import { useCallback, useEffect, useRef, useState } from 'react';
import { saveCachedNotebook } from '#collaboration/save-cached-notebook';
import type { CachedSaveOutcome } from '#collaboration/save-cached-notebook';
import { currentTab, forgetSavedRoom, liveTabs, readLocalRisk } from '#collaboration/unsynced-local-changes';
import { isRetryable, readSignOutRisk } from './sign-out-risk';
import type { SaveAttempt, SignOutRisk } from './sign-out-risk';

const POLL_MS = 1000;

async function readRisk(account: string | null): Promise<SignOutRisk> {
  return readSignOutRisk(readLocalRisk(), account, currentTab(), await liveTabs());
}

async function saveRoom(account: string, room: string, signal: AbortSignal): Promise<CachedSaveOutcome> {
  const before = await liveTabs();
  const outcome = await saveCachedNotebook(account, room, signal);
  if (outcome === 'saved') {
    const after = await liveTabs();
    // Only a tab without its lock both before and after the save can't hold edits newer than what it sent.
    forgetSavedRoom(account, room, owner => !!before && !!after && !before.has(owner) && !after.has(owner));
  }
  return outcome;
}

/**
 * The device's unsaved work as the sign-out confirmation shows it, saving the account's notebooks
 * that no open tab is editing, one at a time.
 */
export function useSignOutRisk(account: string | null) {
  const [risk, setRisk] = useState<SignOutRisk | null>(null);
  const [attempts, setAttempts] = useState<ReadonlyMap<string, SaveAttempt>>(() => new Map());
  const [online, setOnline] = useState(() => navigator.onLine);
  const savingRef = useRef(false);
  const unmountedRef = useRef<AbortSignal | null>(null);

  const refresh = useCallback(async () => {
    const next = await readRisk(account);
    setRisk(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    return next;
  }, [account]);

  const retry = useCallback(() => {
    setAttempts(current => new Map([...current].filter(([, attempt]) => !isRetryable(attempt))));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    unmountedRef.current = controller.signal;
    void refresh();
    // Other tabs change the record, and closing one changes which of its marks still have an open tab.
    const poll = setInterval(() => { void refresh(); }, POLL_MS);
    const syncOnline = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) retry();
    };
    globalThis.addEventListener('online', syncOnline);
    globalThis.addEventListener('offline', syncOnline);
    return () => {
      controller.abort();
      clearInterval(poll);
      globalThis.removeEventListener('online', syncOnline);
      globalThis.removeEventListener('offline', syncOnline);
    };
  }, [refresh, retry]);

  useEffect(() => {
    const signal = unmountedRef.current;
    if (!risk || account === null || savingRef.current || !signal) return;
    const pending = risk.notebooks.filter(({ room, openElsewhere }) => {
      const attempt = attempts.get(room);
      // A notebook still listed after its save was marked again since.
      return !openElsewhere && (attempt === undefined || attempt === 'saved');
    });
    if (!pending.length) return;
    if (!online) {
      setAttempts(current => new Map([...current, ...pending.map(({ room }) => [room, 'offline'] as const)]));
      return;
    }
    const [{ room }] = pending as [typeof pending[number]];
    savingRef.current = true;
    setAttempts(current => new Map(current).set(room, 'saving'));
    void saveRoom(account, room, signal).then(async (outcome) => {
      // Read the record first, so a saved notebook isn't taken for one marked again.
      await refresh();
      savingRef.current = false;
      if (!signal.aborted) setAttempts(current => new Map(current).set(room, outcome));
    });
  }, [account, attempts, online, refresh, risk]);

  return { risk, attempts, online, refresh, retry };
}
