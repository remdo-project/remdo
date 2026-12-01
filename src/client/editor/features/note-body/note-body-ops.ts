import type { ListItemNode } from '@lexical/list';
import { $createListItemNode } from '@lexical/list';
import { $getSelection, $isRangeSelection } from 'lexical';
import type { LexicalEditor } from 'lexical';
import { $isCaretOnElementEdgeVisualLine } from '#client/editor/outline/selection/visual-line';

import { $getOrCreateChildList, getChildItems, getPreviousContentSibling, isBodyItem, isContentItem, removeChildItem } from '#client/editor/outline/list-structure';
import { $isNoteFolded } from '#client/editor/outline/fold-state';
import { resolveContentItemFromNode } from '#client/editor/outline/schema';
import { $selectItemEdge, isPointAtBoundary } from '#client/editor/outline/selection/caret';
import {
  getFirstDescendantListItem,
  getLastDescendantListItem,
  getNestedList,
  getNextContentSibling,
  getParentContentItem,
  isWithinBoundary,
} from '#client/editor/outline/selection/tree';
import { $setNoteMarker } from '#client/editor/outline/note-state';
import { getNoteBody, $getNoteForBody } from '#client/editor/outline/selection/body-region';

/**
 * The content note directly below `note` in document order, ignoring any body:
 * its first child when expanded with children, otherwise the next content
 * sibling, climbing to ancestors when `note` is a last child. Null at the end.
 */
function $noteBelow(note: ListItemNode): ListItemNode | null {
  if (!$isNoteFolded(note)) {
    const firstChild = getFirstDescendantListItem(getNestedList(note));
    if (firstChild) {
      return firstChild;
    }
  }
  let current: ListItemNode | null = note;
  while (current) {
    const next = getNextContentSibling(current);
    if (next) {
      return next;
    }
    current = getParentContentItem(current);
  }
  return null;
}

/**
 * The content note directly above `note` in document order, ignoring any body:
 * the previous content sibling's deepest last descendant (its visually-last
 * line), otherwise the parent. Null at the top.
 */
function $noteAbove(note: ListItemNode): ListItemNode | null {
  const previous = getPreviousContentSibling(note);
  if (previous) {
    return $isNoteFolded(previous) ? previous : getLastDescendantListItem(getNestedList(previous)) ?? previous;
  }
  return getParentContentItem(note);
}

/** The items a note shows below its text: its children, or only its bodies while folded. */
function $shownChildItems(note: ListItemNode): ListItemNode[] {
  const nested = getNestedList(note);
  const items = nested ? getChildItems(nested) : [];
  return $isNoteFolded(note) ? items.filter(isBodyItem) : items;
}

function $nextItem(item: ListItemNode): ListItemNode | null {
  for (let sibling = item.getNextSibling(); sibling; sibling = sibling.getNextSibling()) {
    if (isBodyItem(sibling) || isContentItem(sibling)) return sibling;
  }
  return null;
}

function $previousItem(item: ListItemNode): ListItemNode | null {
  for (let sibling = item.getPreviousSibling(); sibling; sibling = sibling.getPreviousSibling()) {
    if (isBodyItem(sibling) || isContentItem(sibling)) return sibling;
  }
  return null;
}

/** The line shown right below `note`'s text: a note or a body. */
function $lineBelow(note: ListItemNode): ListItemNode | null {
  const first = $shownChildItems(note)[0];
  if (first) return first;
  for (let current: ListItemNode | null = note; current; current = getParentContentItem(current)) {
    const next = $nextItem(current);
    if (next) return next;
  }
  return null;
}

/** The line shown right above `note`'s text: a note or a body. */
function $lineAbove(note: ListItemNode): ListItemNode | null {
  let line = $previousItem(note);
  if (!line) return getParentContentItem(note);
  for (let last = $shownChildItems(line).at(-1); last; last = $shownChildItems(line).at(-1)) line = last;
  return line;
}

// Is the caret on the visual edge line of `note`'s content toward `edge`? A
// note's label can soft-wrap over several visual lines, so a vertical arrow only
// leaves the note (into an adjacent body) from the edge line; from an interior
// wrapped line it must move within the note. Unknown geometry (null) is treated
// as "on the edge" so the body stays transparent in the common single-line case.
function $caretOnNoteEdgeLine(
  editor: LexicalEditor,
  note: ListItemNode,
  edge: 'leading' | 'trailing'
): boolean {
  const element = editor.getElementByKey(note.getKey());
  if (!element) {
    return true;
  }
  return $isCaretOnElementEdgeVisualLine(editor, element, edge) ?? true;
}

/**
 * Arrows skip bodies when entering from outside. Vertical movement leaves from
 * the rendered edge line; horizontal movement leaves only at the text edge.
 * At the final note, vertical movement lands at its end and horizontal movement
 * is a no-op. Folding and zoom determine the visible destination.
 */
export function $skipBodyForNav(
  editor: LexicalEditor,
  direction: 'up' | 'down' | 'left' | 'right',
  boundaryRoot: ListItemNode | null
): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
  const note = resolveContentItemFromNode(selection.anchor.getNode());
  if (!note) return false;
  const forward = direction === 'down' || direction === 'right';
  const vertical = direction === 'up' || direction === 'down';
  const line = forward ? $lineBelow(note) : $lineAbove(note);
  if (!isBodyItem(line) || !isWithinBoundary(line, boundaryRoot)) return false;
  const nearest = forward ? $noteBelow(note) : $noteAbove(note);
  const target = nearest && isWithinBoundary(nearest, boundaryRoot) ? nearest : null;
  if (!forward && !target) return false;
  const onEdge = vertical
    ? $caretOnNoteEdgeLine(editor, note, forward ? 'trailing' : 'leading')
    : isPointAtBoundary(selection.anchor, note, forward ? 'end' : 'start');
  if (!onEdge) return false;
  if (target) $selectItemEdge(target, forward ? 'start' : 'end');
  else if (vertical) $selectItemEdge(note, 'end');
  return true;
}

/**
 * Add a body to the note as its first child, or continue its first body, with
 * the caret at the body's end.
 */
export function $addNoteBody(note: ListItemNode): ListItemNode {
  const existing = getNoteBody(note);
  if (existing) {
    existing.selectEnd();
    return existing;
  }
  const body = $createListItemNode();
  $setNoteMarker(body, 'block');
  const list = $getOrCreateChildList(note);
  const first = list.getFirstChild();
  if (first) first.insertBefore(body);
  else list.append(body);
  body.select(0, 0);
  return body;
}

/** Remove a body and place the caret at the end of the line above it. */
export function $removeNoteBody(body: ListItemNode): void {
  const above = $getNoteForBody(body) ?? $previousItem(body);
  removeChildItem(body);
  above?.selectEnd();
}

/** True when the body has no text content (after trimming whitespace). */
export function isNoteBodyEmpty(body: ListItemNode): boolean {
  return body.getTextContent().trim().length === 0;
}
