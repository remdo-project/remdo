import type { Provider } from '@lexical/yjs';
import {
  createBindingV2__EXPERIMENTAL,
  syncLexicalUpdateToYjsV2__EXPERIMENTAL,
  syncYjsStateToLexicalV2__EXPERIMENTAL,
} from '@lexical/yjs';
import { createEditor } from 'lexical';
import type { LexicalEditor } from 'lexical';
import { encodeStateAsUpdate } from 'yjs';
import type { Doc } from 'yjs';
import { editorConfig } from '#client/editor/runtime/config';
import { $applyTree } from './apply';
import { $readTree } from './read';
import type { Document } from './tree';

// Conversions run on a short-lived editor with no peers, so nothing reads or draws cursors.
const noPeers: Provider = {
  awareness: {
    getLocalState: () => null,
    getStates: () => new Map(),
    off: () => {},
    on: () => {},
    setLocalState: () => {},
    setLocalStateField: () => {},
  },
  connect: () => {},
  disconnect: () => {},
  off: () => {},
  on: () => {},
};

function withEditor<T>(doc: Doc, run: (editor: LexicalEditor, binding: ReturnType<typeof createBindingV2__EXPERIMENTAL>) => T): T {
  const editor = createEditor(editorConfig);
  const binding = createBindingV2__EXPERIMENTAL(editor, 'outline-tree', doc, new Map([['outline-tree', doc]]));
  syncYjsStateToLexicalV2__EXPERIMENTAL(binding, noPeers);
  editor.update(() => {}, { discrete: true });
  return run(editor, binding);
}

/** What `read` returns from a document's current Yjs state, read as the editor holds it. */
export function readDoc<T>(doc: Doc, read: () => T): T {
  return withEditor(doc, (editor) => editor.getEditorState().read(read));
}

/** The tree of a document's current Yjs state. */
export function readTree(doc: Doc): Document {
  return readDoc(doc, $readTree);
}

/** The tree of a document's current Yjs state, with that state. */
export function saveTree(doc: Doc): { tree: Document; state: Uint8Array } {
  return { tree: readTree(doc), state: encodeStateAsUpdate(doc) };
}

/** Change a document's Yjs state to hold `tree`. */
export function applyTree(doc: Doc, tree: Document): void {
  updateDoc(doc, () => $applyTree(tree));
}

/** Change a document's Yjs state through an editor update. */
export function updateDoc(doc: Doc, update: () => void): void {
  withEditor(doc, (editor, binding) => {
    const unregister = editor.registerUpdateListener(({ prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags }) => {
      syncLexicalUpdateToYjsV2__EXPERIMENTAL(
        binding, noPeers, prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags,
      );
    });
    try {
      editor.update(update, { discrete: true });
    } finally {
      unregister();
    }
  });
}
