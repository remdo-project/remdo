import { useEffect, useState } from 'react';
import { NoteRefusal } from '#note-sdk';
import type { EditorSession, NoteId, NoteListType } from '#note-sdk';

const LIST_TYPES: readonly NoteListType[] = ['bullet', 'number', 'check'];

interface NoteMenuState {
  folded: boolean;
  hasChildren: boolean;
  childListTypeChanges: readonly NoteListType[];
}

/** The menu's view of note `noteId`: undefined until known, null once the note is gone. */
export function useNoteMenuState(session: EditorSession, noteId: NoteId): NoteMenuState | null | undefined {
  const [known, setKnown] = useState<{ noteId: NoteId; state: NoteMenuState | null } | null>(null);

  useEffect(() => {
    let current = true;
    const note = session.notes.note(`${session.documentId}_${noteId}`);
    // A dry run says whether setting the children to a list type would change them.
    const changes = (listType: NoteListType) => note.setListType(listType, { dryRun: true }).then(
      (result) => result.changed,
      (error: unknown) => {
        if (error instanceof NoteRefusal && error.code !== 'NOT_FOUND') return false;
        throw error;
      },
    );
    const check = async () => {
      let state: NoteMenuState | null;
      try {
        const [read, ...outcomes] = await Promise.all([note.read({ depth: 0 }), ...LIST_TYPES.map(changes)]);
        state = {
          folded: read.folded ?? false,
          hasChildren: read.hasChildren ?? false,
          childListTypeChanges: LIST_TYPES.filter((_, index) => outcomes[index]),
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
