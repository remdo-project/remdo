import type { SerializedEditorState, SerializedLexicalNode } from 'lexical';

import { transformSerializedEditorState } from '#client/editor/runtime/serialized-editor-state';

/**
 * Drops elements' `textFormat` and `textStyle`: the format Lexical's selection handling gives the next
 * typed text. Selection moves and collaboration sync rewrite them, RemDo's code never sets them, and the
 * text format doesn't hold them.
 */
export function withoutTypingFormat(state: SerializedEditorState): SerializedEditorState {
  return transformSerializedEditorState(state, (node) => Object.fromEntries(
    Object.entries(node).filter(([key]) => key !== 'textFormat' && key !== 'textStyle'),
  ) as SerializedLexicalNode);
}
