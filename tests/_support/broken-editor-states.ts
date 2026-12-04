import { editorState, note, text, wrapper } from './editor-states';

/**
 * Invalid editor states, which test documents can't hold, shared by schema-check and load-time repair
 * tests: the shapes older saves, imports, other writers or merged concurrent edits can hand the
 * editor.
 */
export const brokenEditorStates = {
  missingNoteId: () => editorState(note(undefined, 1, [text('note1')])),
  duplicateNoteId: () => editorState(
    note('duplicated', 1, [text('note1')]),
    note('duplicated', 2, [text('note2')]),
  ),
  wrapperWithoutPreviousNote: () => editorState(
    wrapper(2, [note('note1', 1, [text('note1-child-of-orphaned-wrapper')], { indent: 1 })]),
    note('note3', 2, [text('note3-root-2nd-child')]),
  ),
  wrapperAfterWrapper: () => editorState(
    note('note1', 1, [text('note1')]),
    wrapper(2, [note('note2', 1, [text('note2-valid-child')], { indent: 1 })]),
    wrapper(3, [note('note3', 1, [text('note3-child-of-orphaned-wrapper')], { indent: 1 })]),
  ),
};
