import { useEffect, useState } from 'react';
import { NoteRefusal } from '#note-sdk';
import type { EditorSession, HandleResult, NoteId, NoteListType } from '#note-sdk';

const LIST_TYPES: readonly NoteListType[] = ['bullet', 'number', 'check'];

interface NoteMenuState {
  folded: boolean;
  /** Bodies read as children but don't fold. */
  hasOutlineChildren: boolean;
  childListTypeChanges: readonly NoteListType[];
  /** Whether checking the note would change its subtree; toggling unchecks it otherwise. */
  checkChanges: boolean;
}

/** The menu's view of note `noteId`: undefined until known, null once the note is gone. */
export function useNoteMenuState(session: EditorSession, noteId: NoteId): NoteMenuState | null | undefined {
  const [known, setKnown] = useState<{ noteId: NoteId; state: NoteMenuState | null } | null>(null);

  useEffect(() => {
    let current = true;
    const ref = `${session.documentId}_${noteId}`;
    const note = session.notes.note(ref);
    // A dry run says whether an operation would change the note.
    const changes = (dryRun: Promise<HandleResult>) => dryRun.then(
      (result) => result.changed,
      (error: unknown) => {
        if (error instanceof NoteRefusal && error.code !== 'NOT_FOUND') return false;
        throw error;
      },
    );
    const check = async () => {
      let state: NoteMenuState | null;
      try {
        const [read, checkChanges, ...outcomes] = await Promise.all([
          note.read({ depth: 1 }),
          // eslint-disable-next-line no-restricted-syntax -- SDK note operation, not Lexical's node method.
          changes(note.setChecked(true, { dryRun: true })),
          ...LIST_TYPES.map((listType) => changes(note.setListType(listType, { dryRun: true }))),
        ]);
        state = {
          folded: read.folded ?? false,
          hasOutlineChildren: read.children?.some((child) => child.kind === 'outlineNote') ?? false,
          childListTypeChanges: LIST_TYPES.filter((_, index) => outcomes[index]),
          checkChanges,
        };
      } catch {
        state = null;
      }
      if (current) setKnown({ noteId, state });
    };
    void check();
    const unsubscribe = session.subscribe(() => void check());
    return () => {
      current = false;
      unsubscribe();
    };
  }, [session, noteId]);

  return known?.noteId === noteId ? known.state : undefined;
}
