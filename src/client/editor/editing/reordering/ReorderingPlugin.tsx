import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import type { LexicalEditor } from 'lexical';
import { COMMAND_PRIORITY_LOW, mergeRegister } from 'lexical';
import { useEffect } from 'react';
import { REORDER_NOTES_DOWN_COMMAND, REORDER_NOTES_UP_COMMAND } from '#client/editor/foundation/commands';
import { moveNotesDownInRange, moveNotesUpInRange } from '#client/editor/outline/note-ops';
import { $resolveViewRoot } from '#client/editor/outline/view-root';
import { $resolveSelectedNoteRange } from '#client/editor/outline/selection/selected-note-range';
import { useBulletInteractions } from './useBulletInteractions';

type MoveDirection = 'up' | 'down';

function $moveSelection(
  editor: LexicalEditor,
  direction: MoveDirection
): boolean {
  const range = $resolveSelectedNoteRange(editor);
  if (!range) {
    return false;
  }
  const viewRoot = $resolveViewRoot(editor);
  return direction === 'up' ? moveNotesUpInRange(range, viewRoot) : moveNotesDownInRange(range, viewRoot);
}

export function ReorderingPlugin() {
  const [editor] = useLexicalComposerContext();

  useBulletInteractions(editor);

  useEffect(() => {
    const $moveUp = () => $moveSelection(editor, 'up');
    const $moveDown = () => $moveSelection(editor, 'down');

    return mergeRegister(
      editor.registerCommand(REORDER_NOTES_UP_COMMAND, $moveUp, COMMAND_PRIORITY_LOW),
      editor.registerCommand(REORDER_NOTES_DOWN_COMMAND, $moveDown, COMMAND_PRIORITY_LOW)
    );
  }, [editor]);

  return null;
}
