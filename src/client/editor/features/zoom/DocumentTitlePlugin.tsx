import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getSelection, $isRangeSelection, COMMAND_PRIORITY_BEFORE_CRITICAL, COMMAND_PRIORITY_EDITOR, KEY_ARROW_UP_COMMAND } from 'lexical';
import { useEffect, useImperativeHandle } from 'react';
import type { Ref } from 'react';
import { FOCUS_DOCUMENT_TITLE_COMMAND } from '#client/editor/foundation/commands';
import { stopKeyboardEvent } from '#client/editor/foundation/keyboard-event';
import { $focusDocumentBody } from '#client/editor/outline/selection/body-region';
import { $requireRootContentList, resolveContentItemFromNode } from '#client/editor/outline/schema';
import { $selectItemEdge } from '#client/editor/outline/selection/caret';
import { $addFirstNote, $focusFirstNote } from '#client/editor/outline/selection/split-content-item';
import { getFirstDescendantListItem } from '#client/editor/outline/selection/tree';
import { $isCaretOnElementEdgeVisualLine } from '#client/editor/outline/selection/visual-line';
import { isAnyPopupActive } from '#client/editor/triggers/active-popup';
import { focusEditorRoot } from '#client/editor/runtime/focus';

export type DocumentTitleAction = 'insert' | 'focus' | 'body';
export type EnterOutline = (action: DocumentTitleAction) => void;

export interface DocumentTitleBindings {
  enterOutlineRef: Ref<EnterOutline>;
  focusTitle: () => void;
}

export function DocumentTitlePlugin({ enterOutlineRef, focusTitle }: DocumentTitleBindings) {
  const [editor] = useLexicalComposerContext();
  useImperativeHandle(enterOutlineRef, () => (action) => {
    editor.update(() => {
      const list = $requireRootContentList();
      focusEditorRoot(editor);
      if (action === 'insert') $selectItemEdge($addFirstNote(list), 'start');
      else if (action === 'body') $focusDocumentBody(list);
      else $focusFirstNote(list);
    });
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

  useEffect(() => editor.registerCommand(FOCUS_DOCUMENT_TITLE_COMMAND, () => {
    focusTitle();
    return true;
  }, COMMAND_PRIORITY_EDITOR), [editor, focusTitle]);

  return null;
}
