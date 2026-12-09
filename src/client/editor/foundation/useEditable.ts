import type { LexicalEditor } from 'lexical';
import { useCallback, useSyncExternalStore } from 'react';

export function useEditable(editor: LexicalEditor): boolean {
  const subscribe = useCallback((listener: () => void) => editor.registerEditableListener(listener), [editor]);
  const read = () => editor.isEditable();
  return useSyncExternalStore(subscribe, read, read);
}
