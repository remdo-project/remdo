import { createCommand } from 'lexical';

export const REORDER_NOTES_UP_COMMAND = createCommand<undefined>('remdo:reorder-notes-up');
export const REORDER_NOTES_DOWN_COMMAND = createCommand<undefined>('remdo:reorder-notes-down');
export const INDENT_NOTES_COMMAND = createCommand<undefined>('remdo:indent-notes');
export const OUTDENT_NOTES_COMMAND = createCommand<undefined>('remdo:outdent-notes');
export const DELETE_SELECTED_NOTES_COMMAND = createCommand<undefined>('remdo:delete-selected-notes');
/** Moves the caret to the end of the document's title, handled only where the title is editable. */
export const FOCUS_DOCUMENT_TITLE_COMMAND = createCommand<undefined>('remdo:focus-document-title');
export interface ToggleInlineFormatPayload {
  format: 'bold' | 'italic' | 'underline' | 'code';
  fingerprint?: string;
}
export const TOGGLE_INLINE_FORMAT_COMMAND = createCommand<ToggleInlineFormatPayload>('remdo:toggle-inline-format');
type NoteCheckedState = 'checked' | 'unchecked' | 'toggle';
export interface SetNoteCheckedPayload {
  state: NoteCheckedState;
  noteItemKey?: string;
}
export const SET_NOTE_CHECKED_COMMAND = createCommand<SetNoteCheckedPayload>('remdo:set-note-checked');
type NoteFoldState = 'folded' | 'unfolded' | 'toggle';
interface SetNoteFoldPayload {
  state: NoteFoldState;
  noteItemKey: string;
}
export const SET_NOTE_FOLD_COMMAND = createCommand<SetNoteFoldPayload>('remdo:set-note-fold');
export const FOLD_VIEW_TO_LEVEL_COMMAND = createCommand<{ level: number }>('remdo:fold-view-to-level');
export const OPEN_NOTE_MENU_COMMAND = createCommand<
  | {
    noteItemKey: string;
    anchor?: 'caret' | 'controls';
  }
  | undefined
>('remdo:open-note-menu');
// Keep zoom payload as noteId: callers can dispatch from persisted app/UI state
// outside the current editor state, while Lexical node keys are ephemeral and may be stale.
export const ZOOM_TO_NOTE_COMMAND = createCommand<{ noteId: string; history?: 'push' }>('remdo:zoom-to-note');
export const ZOOM_OUT_COMMAND = createCommand<undefined>('remdo:zoom-out');
export const COLLAPSE_STRUCTURAL_SELECTION_COMMAND = createCommand<{
  edge?: 'start' | 'end' | 'anchor';
}>('selection:collapse-structural');
export const PROGRESSIVE_SELECTION_DIRECTION_COMMAND = createCommand<{
  direction: 'up' | 'down';
}>('selection:progressive-direction');
