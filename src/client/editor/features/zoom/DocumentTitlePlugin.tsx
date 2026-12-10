import { $createListItemNode } from '@lexical/list';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getSelection, $isRangeSelection, COMMAND_PRIORITY_BEFORE_CRITICAL, KEY_ARROW_UP_COMMAND } from 'lexical';
import { useEffect, useImperativeHandle } from 'react';
import type { Ref } from 'react';
import { stopKeyboardEvent } from '#client/editor/foundation/keyboard-event';
import { $placeNotes } from '#client/editor/outline/placement';
import { $requireRootContentList, resolveContentItemFromNode } from '#client/editor/outline/schema';
import { $selectItemEdge } from '#client/editor/outline/selection/caret';
import { $insertFirstNotes } from '#client/editor/outline/selection/split-content-item';
import { getFirstDescendantListItem } from '#client/editor/outline/selection/tree';
import { $isCaretOnElementEdgeVisualLine } from '#client/editor/outline/selection/visual-line';
import { isAnyPopupActive } from '#client/editor/triggers/active-popup';
import { focusEditorRoot } from '#client/editor/runtime/focus';

export type DocumentTitleAction = 'insert' | 'focus';
/** Whether the caret moved into the outline; a document with no note leaves it in the title. */
export type EnterOutline = (action: DocumentTitleAction) => boolean;

export interface DocumentTitleBindings {
  enterOutlineRef: Ref<EnterOutline>;
  focusTitle: () => void;
}

export function DocumentTitlePlugin({ enterOutlineRef, focusTitle }: DocumentTitleBindings) {
  const [editor] = useLexicalComposerContext();
  useImperativeHandle(enterOutlineRef, () => (action) => {
    let entered = false;
    editor.update(() => {
      const list = $requireRootContentList();
      let first = getFirstDescendantListItem(list);
      if (action === 'insert') {
        first = $createListItemNode();
        $insertFirstNotes(list, [first]);
        $placeNotes([first]);
      }
      if (!first) return;
      focusEditorRoot(editor);
      $selectItemEdge(first, 'start');
      entered = true;
    });
    return entered;
  }, [editor]);

  // At the document boundary, Up crosses to the title even when a body precedes the first note.
  useEffect(() => editor.registerCommand(KEY_ARROW_UP_COMMAND, event => {
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return false;
    if (editor.selection.isStructural() || isAnyPopupActive(editor)) return false;
    const selection = $getSelection();
    if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
    const note = resolveContentItemFromNode(selection.anchor.getNode());
    if (!note || !note.is(getFirstDescendantListItem($requireRootContentList()))) return false;
    const row = editor.getElementByKey(note.getKey());
    if (row && $isCaretOnElementEdgeVisualLine(editor, row, 'leading') === false) return false;
    focusTitle();
    return stopKeyboardEvent(event);
  }, COMMAND_PRIORITY_BEFORE_CRITICAL), [editor, focusTitle]);
  return null;
}
