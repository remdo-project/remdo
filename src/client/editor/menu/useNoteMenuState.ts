import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { NoteRefusal } from '#note-sdk';
import type { EditorSession, NoteId, NoteListType } from '#note-sdk';

const LIST_TYPES: readonly NoteListType[] = ['bullet', 'number', 'check'];

interface NoteMenuState {
  folded: boolean;
  canToggleFold: boolean;
  /** Null until known. */
  childListTypeChanges: readonly NoteListType[] | null;
}

/** The menu's view of note `noteId`, or null once the note is gone. */
export function useNoteMenuState(session: EditorSession, noteId: NoteId): NoteMenuState | null {
  const getSnapshot = useMemo(() => {
    let current = { folded: false, canToggleFold: false };
    return () => {
      const next = { folded: session.view.getFolded(noteId), canToggleFold: session.view.canToggleFold(noteId) };
      if (current.folded !== next.folded || current.canToggleFold !== next.canToggleFold) current = next;
      return current;
    };
  }, [session, noteId]);
  const view = useSyncExternalStore(session.subscribe, getSnapshot, getSnapshot);
  const [changes, setChanges] = useState<{ noteId: NoteId; types: readonly NoteListType[] | null } | null>(null);

  useEffect(() => {
    let current = true;
    const ref = `${session.documentId}_${noteId}`;
    // A dry run says whether setting the children to a list type would change them.
    const check = async () => {
      const outcomes = await Promise.all(LIST_TYPES.map((listType) =>
        session.document.call([{ op: 'setListType', target: ref, listType }], { dryRun: true }).then(
          () => true,
          // Only a refusal that names another cause leaves the note in place.
          (error: unknown) => (error instanceof NoteRefusal && error.code !== 'NOT_FOUND' ? false : null),
        )));
      if (current) setChanges({ noteId, types: outcomes.includes(null) ? null : LIST_TYPES.filter((_, index) => outcomes[index]) });
    };
    void check();
    const unsubscribe = session.subscribe(() => void check());
    return () => {
      current = false;
      unsubscribe();
    };
  }, [session, noteId]);

  const known = changes?.noteId === noteId ? changes : null;
  if (known !== null && known.types === null) return null;
  return { ...view, childListTypeChanges: known?.types ?? null };
}
