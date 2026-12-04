import type { SerializedEditorState } from 'lexical';
import { restoreEditorStateDefaults } from '#tools/editor-state-defaults';

/** A serialized Lexical node, written without the properties `restoreEditorStateDefaults` fills in. */
type Node = Record<string, unknown>;

export const text = (text: string): Node => ({ type: 'text', text });

export function note(noteId: string | undefined, value: number, children: object[], { indent = 0, marker = 'bullet' } = {}): Node {
  return { type: 'listitem', marker, value, ...(noteId === undefined ? {} : { noteId }), ...(indent === 0 ? {} : { indent }), children };
}

/** The list item holding a nested list: Lexical's form of a note's children. */
export function wrapper(value: number, children: object[], indent = 0): Node {
  return { type: 'listitem', value, ...(indent === 0 ? {} : { indent }), children: [{ type: 'list', children }] };
}

export function editorState(...items: Node[]): SerializedEditorState {
  return restoreEditorStateDefaults({ root: { type: 'root', children: [{ type: 'list', children: items }] } } as unknown as SerializedEditorState);
}

/** Note links as editor documents store them: one to a note of the same document, one to another document's. */
export const linkedNotesState = () => editorState(
  note('note1', 1, [
    text('same '),
    { type: 'note-link', noteId: 'note2', children: [text('note2')] },
    text(' cross '),
    { type: 'note-link', docId: 'otherDoc', noteId: 'remoteNote', children: [text('/n/otherDoc_remoteNote')] },
  ]),
  note('note2', 2, [text('note2')]),
  note('note3', 3, [text('note3')]),
);
