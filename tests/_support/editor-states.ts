import type { SerializedEditorState } from 'lexical';
import { restoreEditorStateDefaults } from '#tools/editor-state-defaults';

/** A serialized Lexical node, written without the properties `restoreEditorStateDefaults` fills in. */
type Node = Record<string, unknown>;

export const text = (text: string): Node => ({ type: 'text', text });

export function note(noteId: string | undefined, value: number, children: object[], { indent = 0, marker = 'bullet' } = {}): Node {
  return { type: 'listitem', marker, value, indent, ...(noteId === undefined ? {} : { noteId }), children };
}

/** The list item holding a nested list: Lexical's form of a note's children. */
export function wrapper(value: number, children: object[], { indent = 0 } = {}): Node {
  return { type: 'listitem', value, indent, children: [{ type: 'list', children }] };
}

export function editorState(...items: Node[]): SerializedEditorState {
  return restoreEditorStateDefaults({ root: { type: 'root', children: [{ type: 'list', children: items }] } } as unknown as SerializedEditorState);
}
