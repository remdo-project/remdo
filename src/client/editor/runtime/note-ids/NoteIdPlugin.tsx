import { ListItemNode } from '@lexical/list';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getRoot, $setState } from 'lexical';
import { useEffect } from 'react';
import { createUniqueNoteId } from '#domain/notes/ids';
import { $getNoteId, noteIdState } from '#client/editor/runtime/note-ids/note-id-state';
import { isChildrenWrapper } from '#client/editor/outline/list-structure';
import { useCollaborationStatus } from '#client/editor/runtime/collaboration';
import { $normalizeNoteIdsOnLoad } from './note-id-normalization';
import { NOTE_ID_NORMALIZE_TAG } from '#client/editor/foundation/update-tags';

function $ensureNoteId(item: ListItemNode) {
  if (isChildrenWrapper(item) || $getNoteId(item)) {
    return;
  }

  $setState(item, noteIdState, createUniqueNoteId());
}

export function NoteIdPlugin() {
  const [editor] = useLexicalComposerContext();
  const { hydrated, docEpoch, docId } = useCollaborationStatus();
  useEffect(() => {
    if (hydrated) {
      editor.update(() => {
        $normalizeNoteIdsOnLoad($getRoot(), docId);
      }, { tag: NOTE_ID_NORMALIZE_TAG });
    }

    return editor.registerNodeTransform(ListItemNode, $ensureNoteId);
  }, [editor, hydrated, docEpoch, docId]);

  return null;
}
