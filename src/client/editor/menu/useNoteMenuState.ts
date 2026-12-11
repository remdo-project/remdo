import { useEffect, useState } from 'react';
import { NoteRefusal } from '#note-sdk';
import type { EditorSession, HandleResult, NoteId, NoteListType } from '#note-sdk';

const LIST_TYPES: readonly NoteListType[] = ['bullet', 'number', 'check'];

interface NoteMenuState {
  folded: boolean;
  /** Bodies read as children but don't fold. */
  hasOutlineChildren: boolean;
  childListTypeChanges: readonly NoteListType[];
}

const sameState = (a: NoteMenuState | null, b: NoteMenuState | null) =>
  a === b || (a !== null && b !== null && a.folded === b.folded && a.hasOutlineChildren === b.hasOutlineChildren
    && a.childListTypeChanges.join() === b.childListTypeChanges.join());

/** The menu's view of note `noteId`: undefined until known, null once the note is gone. */
export function useNoteMenuState(session: EditorSession, noteId: NoteId): NoteMenuState | null | undefined {
  const [known, setKnown] = useState<{ noteId: NoteId; state: NoteMenuState | null } | null>(null);

  useEffect(() => {
    let current = true;
    const note = session.note(noteId);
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
        const [read, ...outcomes] = await Promise.all([
          note.read({ depth: 1 }),
          ...LIST_TYPES.map((listType) => changes(note.setListType(listType, { dryRun: true }))),
        ]);
        state = {
          folded: read.kind === 'outlineNote' && (read.folded ?? false),
          hasOutlineChildren: read.children?.some((child) => child.kind === 'outlineNote') ?? false,
          childListTypeChanges: LIST_TYPES.filter((_, index) => outcomes[index]),
        };
      } catch {
        state = null;
      }
      // Keeping the previous view while nothing in it changed spares the menu a render per edit.
      if (current) setKnown((known) => (known?.noteId === noteId && sameState(known.state, state) ? known : { noteId, state }));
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
