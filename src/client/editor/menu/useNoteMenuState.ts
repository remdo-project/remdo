import { useEffect, useState } from 'react';
import { NoteRefusal } from '#note-sdk';
import type { EditorSession, NoteId, NoteListType } from '#note-sdk';

const LIST_TYPES: readonly NoteListType[] = ['bullet', 'number', 'check'];

interface NoteMenuState {
  folded: boolean;
  /** Bodies read as children but don't fold. */
  hasOutlineChildren: boolean;
  childListTypeChanges: readonly NoteListType[];
}

/** The menu's view of note `noteId`: undefined until known, null once the note is gone. */
export function useNoteMenuState(session: EditorSession, noteId: NoteId): NoteMenuState | null | undefined {
  const [known, setKnown] = useState<{ noteId: NoteId; state: NoteMenuState | null } | null>(null);

  useEffect(() => {
    let current = true;
    const ref = `${session.documentId}_${noteId}`;
    // A dry run says whether setting the children to a list type would change them.
    const changes = (listType: NoteListType) => session.document.call([{ op: 'setListType', target: ref, listType }], { dryRun: true }).then(
      (result) => result.changes.length > 0,
      (error: unknown) => {
        if (error instanceof NoteRefusal && error.code !== 'NOT_FOUND') return false;
        throw error;
      },
    );
    const check = async () => {
      let state: NoteMenuState | null;
      try {
        const [read, ...outcomes] = await Promise.all([session.document.read(ref, { depth: 1 }), ...LIST_TYPES.map(changes)]);
        state = {
          folded: read.folded ?? false,
          hasOutlineChildren: read.children?.some((child) => child.kind === 'outlineNote') ?? false,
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
