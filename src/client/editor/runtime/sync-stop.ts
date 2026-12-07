import type { LexicalEditor } from 'lexical';

const stops = new WeakMap<LexicalEditor, () => boolean>();

/**
 * Has each error `editor` reports call `stop`, which returns whether the error stopped its
 * collaboration, as one from applying the shared state does while it still syncs.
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
