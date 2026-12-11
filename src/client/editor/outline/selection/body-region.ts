import type { ListItemNode, ListNode } from '@lexical/list';
import { $createListItemNode } from '@lexical/list';
import { $isRootNode } from 'lexical';
import type { LexicalNode, RangeSelection } from 'lexical';

import { findNearestListItem, isBodyItem } from '#client/editor/outline/list-structure';
import { $setNoteMarker } from '#client/editor/outline/note-state';
import { resolveContentItemFromNode } from '#client/editor/outline/schema';
import { $insertFirstNotes } from '#client/editor/outline/selection/split-content-item';
import { getNestedList, getParentContentItem } from '#client/editor/outline/selection/tree';

export function getNoteBodies(note: ListItemNode): ListItemNode[] {
  return getNestedList(note)?.getChildren().filter(isBodyItem) ?? [];
}

/** The note's first body, which the add gesture continues. */
export function getNoteBody(note: ListItemNode): ListItemNode | null {
  return getNestedList(note)?.getChildren().find(isBodyItem) ?? null;
}

export function getNoteBodyText(note: ListItemNode): string | null {
  const bodies = getNoteBodies(note);
  return bodies.length > 0 ? bodies.map((body) => body.getTextContent()).join('\n') : null;
}

export function $getNoteBodyFromNode(node: LexicalNode | null): ListItemNode | null {
  const item = findNearestListItem(node);
  return isBodyItem(item) ? item : null;
}

/** A body belongs to the note whose children hold it; a body outside any note has none. */
export function $getNoteForBody(body: ListItemNode): ListItemNode | null {
  return getParentContentItem(body);
}

/** For selection a body belongs to its note, so the structural snap can take a
 * range with a body endpoint and snap it around whole notes. */
export function $resolveNoteForSelectionPoint(node: LexicalNode | null): ListItemNode | null {
  const body = $getNoteBodyFromNode(node);
  if (body) {
    return $getNoteForBody(body);
  }
  return resolveContentItemFromNode(node);
}

export function $getSelectionBody(selection: RangeSelection): ListItemNode | null {
  const anchorBody = $getNoteBodyFromNode(selection.anchor.getNode());
  return anchorBody !== null && anchorBody === $getNoteBodyFromNode(selection.focus.getNode())
    ? anchorBody
    : null;
}

/** An inline range within one body; the outline leaves it alone. */
export function $isSelectionWithinOneBody(selection: RangeSelection): boolean {
  return $getSelectionBody(selection) !== null;
}

/** Crossing a region is always a note range, even within one note
 * (content to its own body) — hence separate from the multi-note checks. */
export function $selectionCrossesRegionBoundary(selection: RangeSelection): boolean {
  return $getNoteBodyFromNode(selection.anchor.getNode()) !== $getNoteBodyFromNode(selection.focus.getNode());
}

/** Moves the caret to the end of the document's own body, after any front matter, adding one above the first note when it has none. */
export function $focusDocumentBody(list: ListNode): void {
  let child = list.getFirstChild();
  if (isBodyItem(child) && $isFrontMatter(child)) child = child.getNextSibling();
  if (isBodyItem(child)) {
    child.selectEnd();
    return;
  }
  const body = $createBody();
  $insertFirstNotes(list, [body]);
  body.select(0, 0);
}

export function $createBody(): ListItemNode {
  const body = $createListItemNode();
  $setNoteMarker(body, 'block');
  return body;
}

export function $isFrontMatter(body: ListItemNode): boolean {
  const lines = body.getTextContent().split('\n');
  return $isRootNode(body.getParent()?.getParent()) && body.getPreviousSibling() === null && lines.length > 1 && lines[0] === '---' && lines.at(-1) === '---';
}
