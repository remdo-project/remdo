import { useMemo, useSyncExternalStore } from 'react';
import { NoteUnavailableError } from '#note-sdk';
import type { NoteListType, OpenDocumentNote } from '#note-sdk';

interface NoteMenuState {
  folded: boolean;
  canToggleFold: boolean;
  hasChildList: boolean;
  childListTypeChanges: readonly NoteListType[];
}

/** Keep React's cached snapshot protocol local to the menu's observation binding. */
export function useNoteMenuState(note: OpenDocumentNote): NoteMenuState | null {
  const getSnapshot = useMemo(() => {
    let current: NoteMenuState | null = null;
    return () => {
      try {
        const next = {
          folded: note.getFolded(),
          canToggleFold: note.canToggleFold(),
          hasChildList: note.canSetChildListType(),
          childListTypeChanges: note.getChildListTypeChanges(),
        };
        if (!current || current.folded !== next.folded || current.canToggleFold !== next.canToggleFold
          || current.hasChildList !== next.hasChildList
          || current.childListTypeChanges.join() !== next.childListTypeChanges.join()) {
          current = next;
        }
        return current;
      } catch (error) {
        if (!(error instanceof NoteUnavailableError)) throw error;
        current = null;
        return current;
      }
    };
  }, [note]);
  return useSyncExternalStore(note.subscribe, getSnapshot, getSnapshot);
}
