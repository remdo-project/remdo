import type { LexicalEditor } from 'lexical';

const stops = new WeakMap<LexicalEditor, () => boolean>();

/**
 * Has each error `editor` reports call `stop`, which stops its collaboration and returns true when
 * the error came from applying the shared state.
 */
export function registerSyncStop(editor: LexicalEditor, stop: () => boolean): () => void {
  stops.set(editor, stop);
  return () => {
    if (stops.get(editor) === stop) stops.delete(editor);
  };
}

export function stopSyncOnError(editor: LexicalEditor): boolean {
  return stops.get(editor)?.() ?? false;
}
