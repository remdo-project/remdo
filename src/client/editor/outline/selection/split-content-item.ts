import type { ListItemNode, ListNode } from '@lexical/list';
import { $isListItemNode } from '@lexical/list';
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
