import type { CachedSaveOutcome } from '#collaboration/save-cached-notebook';
import type { LocalRisk } from '#collaboration/unsynced-local-changes';
import { saveRefusalLabel } from '#client/editor/view/app-surface';

export type SaveAttempt = 'saving' | 'offline' | CachedSaveOutcome;

export interface NotebookRisk {
  room: string;
  /** Another open tab holds edits it hasn't sent; only that tab can save them. */
  openElsewhere: boolean;
}

export interface SignOutRisk {
  notebooks: NotebookRisk[];
  /** Work this account can't save or name, such as another account's. */
  otherAccounts: boolean;
}

/** `live` is null when the browser can't tell which tabs are open, so every other tab counts as open. */
export function readSignOutRisk(entries: LocalRisk[], account: string | null, ownTab: string, live: Set<string> | null): SignOutRisk {
  const rooms = new Map<string, boolean>();
  let otherAccounts = false;
  for (const entry of entries) {
    if (account === null || entry.account !== account) {
      otherAccounts = true;
      continue;
    }
    const elsewhere = entry.kind === 'unsynced' && entry.tab !== ownTab && (live === null || live.has(entry.tab));
    rooms.set(entry.room, (rooms.get(entry.room) ?? false) || elsewhere);
  }
  return { notebooks: [...rooms].map(([room, openElsewhere]) => ({ room, openElsewhere })), otherAccounts };
}

export function isAtRisk(risk: SignOutRisk): boolean {
  return risk.notebooks.length > 0 || risk.otherAccounts;
}

/** Whether everything `next` puts at risk was already listed in `shown`. */
export function isCoveredBy(next: SignOutRisk, shown: SignOutRisk): boolean {
  return (!next.otherAccounts || shown.otherAccounts)
    && next.notebooks.every(({ room }) => shown.notebooks.some(listed => listed.room === room));
}

/** A save not yet attempted, running, or finished but not yet reflected in the record. */
export function isSaving(attempt: SaveAttempt | undefined): attempt is undefined | 'saving' | 'saved' {
  return attempt === undefined || attempt === 'saving' || attempt === 'saved';
}

export function notebookRiskLabel({ openElsewhere }: NotebookRisk, attempt: SaveAttempt | undefined): string {
  if (openElsewhere) return 'Not saved yet by another open tab';
  if (isSaving(attempt)) return 'Saving…';
  if (attempt === 'offline') return 'Not saved · this device is offline';
  if (attempt === 'unavailable') return 'Not saved · it can\'t be opened';
  if (attempt === 'failed') return 'Not saved · the server couldn\'t save it';
  return saveRefusalLabel(attempt.refused);
}

export function isRetryable(attempt: SaveAttempt | undefined): boolean {
  return attempt === 'offline' || attempt === 'failed';
}
