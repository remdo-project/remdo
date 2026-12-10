import type { ListItemNode } from '@lexical/list';
import { $createListItemNode } from '@lexical/list';
import { $createLineBreakNode, $getSelection, $isLineBreakNode, $isRangeSelection, $isTextNode } from 'lexical';
import type { LexicalEditor, LexicalNode } from 'lexical';
import { trim } from '../../../../headless/outline-tree/runs';
import { $isCaretOnElementEdgeVisualLine } from '#client/editor/outline/selection/visual-line';

import { $prependChildItems, getContentSiblings, getPreviousContentSibling, isBodyItem } from '#client/editor/outline/list-structure';
import { $isNoteFolded } from '#client/editor/outline/fold-state';
import { resolveContentItemFromNode } from '#client/editor/outline/schema';
import { $selectItemEdge, isPointAtBoundary } from '#client/editor/outline/selection/caret';
import {
  $getLastShownLine,
  $getShownChildEdge,
  getAdjacentItem,
  getFirstDescendantListItem,
  getNestedList,
  getNextContentSibling,
  getParentContentItem,
  isWithinBoundary,
  removeNoteSubtree,
} from '#client/editor/outline/selection/tree';
import { $setNoteMarker } from '#client/editor/outline/note-state';
import { getNoteBody, $getNoteForBody } from '#client/editor/outline/selection/body-region';

/**
 * The content note directly below `note` in document order, ignoring any body:
 * its first child when expanded with children, otherwise the next content
 * sibling, climbing to ancestors when `note` is a last child. Null at the end.
 */
function $noteBelow(note: ListItemNode, folded: boolean): ListItemNode | null {
  if (!folded) {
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
 * The content note shown directly above `note`, ignoring any body: the previous
 * content sibling's last shown descendant, otherwise the parent. Null at the top.
 */
function $noteAbove(note: ListItemNode): ListItemNode | null {
  let above = getPreviousContentSibling(note);
  if (!above) {
    return getParentContentItem(note);
  }
  while (!$isNoteFolded(above)) {
    const nested = getNestedList(above);
    const last = nested ? getContentSiblings(nested).at(-1) : undefined;
    if (!last) break;
    above = last;
  }
  return above;
}

/** The line shown right below `note`'s text: a note or a body. */
function $lineBelow(note: ListItemNode, folded: boolean): ListItemNode | null {
  const first = $getShownChildEdge(note, 'first', folded);
  if (first) return first;
  for (let current: ListItemNode | null = note; current; current = getParentContentItem(current)) {
    const next = getAdjacentItem(current, 'next');
    if (next) return next;
  }
  return null;
}

/** The line shown right above `note`'s text: a note or a body. */
function $lineAbove(note: ListItemNode): ListItemNode | null {
  const previous = getAdjacentItem(note, 'previous');
  return previous ? $getLastShownLine(previous) : getParentContentItem(note);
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
 * With no note past the body, vertical movement lands at the note's edge and
 * horizontal movement is a no-op. Folding and zoom determine the visible destination.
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
  // The zoom root shows all its children, folded or not.
  const folded = $isNoteFolded(note) && !note.is(boundaryRoot);
  const line = forward ? $lineBelow(note, folded) : $lineAbove(note);
  if (!isBodyItem(line) || !isWithinBoundary(line, boundaryRoot)) return false;
  const nearest = forward ? $noteBelow(note, folded) : $noteAbove(note);
  const target = nearest && isWithinBoundary(nearest, boundaryRoot) ? nearest : null;
  const onEdge = vertical
    ? $caretOnNoteEdgeLine(editor, note, forward ? 'trailing' : 'leading')
    : isPointAtBoundary(selection.anchor, note, forward ? 'end' : 'start');
  if (!onEdge) return false;
  if (target) $selectItemEdge(target, forward ? 'start' : 'end');
  else if (vertical) $selectItemEdge(note, forward ? 'end' : 'start');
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
  $prependChildItems(note, [body]);
  body.select(0, 0);
  return body;
}

/** Remove a body and return the caret to its note, or to the item before it when it has none. */
export function $removeNoteBody(body: ListItemNode): void {
  const above = $getNoteForBody(body) ?? getAdjacentItem(body, 'previous');
  removeNoteSubtree(body);
  above?.selectEnd();
}

/** True when the body has no text content (after trimming whitespace). */
export function isNoteBodyEmpty(body: ListItemNode): boolean {
  return trim(body.getTextContent()) === '';
}

function isBlank(node: LexicalNode | null): boolean {
  return $isLineBreakNode(node) || ($isTextNode(node) && trim(node.getTextContent()) === '');
}

/** Join `bodies`' texts, in order, into `into`, one of them, as paragraphs, removing the others; an empty body adds no text. */
export function $joinBodies(into: ListItemNode, bodies: readonly ListItemNode[]): void {
  const texts = bodies.filter((body) => !isNoteBodyEmpty(body));
  if (texts.length > 0 && !texts.includes(into)) into.clear();
  for (const body of texts.slice(1)) {
    while (isBlank(body.getFirstChild())) body.getFirstChild()!.remove();
  }
  for (const body of texts.slice(0, -1)) {
    while (isBlank(body.getLastChild())) body.getLastChild()!.remove();
  }
  const kept = texts[0] === into ? 1 : 0;
  into.append(...texts.slice(kept).flatMap((body, index) => [...(index + kept > 0 ? [$createLineBreakNode(), $createLineBreakNode()] : []), ...body.getChildren()]));
  for (const body of bodies) {
    if (body !== into) removeNoteSubtree(body);
  }
}
