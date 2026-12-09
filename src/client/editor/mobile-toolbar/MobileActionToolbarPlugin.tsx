import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { useLexicalEditable } from '@lexical/react/useLexicalEditable';
import { useCallback, useEffect, useState } from 'react';
import type { EditorSession } from '#note-sdk';

import { OPEN_NOTE_MENU_COMMAND } from '#client/editor/foundation/commands';
import { MobileActionToolbar } from './MobileActionToolbar';

/** Lexical host binding for the otherwise adapter-neutral toolbar surface. */
export function MobileActionToolbarPlugin({ editorSession }: { editorSession: EditorSession }) {
  const [editor] = useLexicalComposerContext();
  const editable = useLexicalEditable();
  const [portalRoot, setPortalRoot] = useState<Element | null>(null);

  useEffect(
    () => editor.registerRootListener((root) => {
      setPortalRoot(root?.closest('.editor-container') ?? null);
    }),
    [editor],
  );

  const focusEditor = useCallback(() => editor.focus(), [editor]);
  const openNoteMenu = useCallback(() => {
    editor.dispatchCommand(OPEN_NOTE_MENU_COMMAND, undefined);
  }, [editor]);

  if (!editable) return null;
  return (
    <MobileActionToolbar
      editorSession={editorSession}
      portalRoot={portalRoot}
      focusEditor={focusEditor}
      openNoteMenu={openNoteMenu}
    />
  );
}
