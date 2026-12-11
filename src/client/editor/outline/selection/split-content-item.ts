import type { ListItemNode, ListNode } from '@lexical/list';
import { $createListItemNode, $isListItemNode } from '@lexical/list';
import type { LexicalNode, RangeSelection } from 'lexical';
import { $autoExpandIfFolded, $isNoteFolded, $setNoteFolded } from '#client/editor/outline/fold-state';
import { $getOrCreateChildList, getNodesForNote, insertBefore } from '#client/editor/outline/list-structure';
import { getFirstDescendantListItem } from '#client/editor/outline/selection/tree';
import { resolveContentItemFromNode } from '#client/editor/outline/schema';
import { $selectItemEdge } from '#client/editor/outline/selection/caret';
import { $placeNotes } from '../placement';

export function $insertFirstChildNodes(contentItem: ListItemNode, nodes: LexicalNode[]): void {
  if (nodes.length === 0) {
    return;
  }

  $autoExpandIfFolded(contentItem);
  // A note's leading bodies stay right below its text.
  $insertFirstNotes($getOrCreateChildList(contentItem), nodes);
}

export function $insertFirstNotes(list: ListNode, nodes: LexicalNode[]): void {
  const firstNote = getFirstDescendantListItem(list);
  if (firstNote) {
    insertBefore(firstNote, nodes);
    return;
  }
  list.append(...nodes);
}

/** Inserts an empty note as the first of `list` and puts the caret in it. */
export function $insertFirstNote(list: ListNode): void {
  const note = $createListItemNode();
  $insertFirstNotes(list, [note]);
  $placeNotes([note]);
  note.selectStart();
}

/** Puts the caret at the start of the first note of `list`, adding an empty one when it holds none. */
export function $focusFirstNote(list: ListNode): void {
  const first = getFirstDescendantListItem(list);
  if (first) $selectItemEdge(first, 'start');
  else $insertFirstNote(list);
}

export function $splitContentItemAtSelection(
  contentItem: ListItemNode,
  selection: RangeSelection,
  destination: 'sibling' | 'first-child' = 'sibling'
): ListItemNode | null {
  if (!selection.isCollapsed()) {
    return null;
  }

  if (resolveContentItemFromNode(selection.anchor.getNode())?.getKey() !== contentItem.getKey()) {
    return null;
  }

  const wasFolded = $isNoteFolded(contentItem);
  const trailingItem = selection.insertParagraph();
  if (!$isListItemNode(trailingItem)) {
    return null;
  }

  if (wasFolded) {
    $setNoteFolded(contentItem, false);
    $setNoteFolded(trailingItem, true);
  }

  if (destination === 'first-child') {
    const trailingNoteNodes = getNodesForNote(trailingItem);
    $insertFirstChildNodes(contentItem, trailingNoteNodes);
  }
  $placeNotes([trailingItem]);

  $selectItemEdge(trailingItem, 'start');
  return trailingItem;
}
