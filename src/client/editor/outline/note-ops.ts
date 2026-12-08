import type { ListItemNode, ListNode } from '@lexical/list';
import { $applyNoteOperations, applies } from '../../../headless/outline-tree/operations';
import { $autoExpandIfFolded } from './fold-state';
import { getChildItems, getContentSiblings, getPreviousContentSibling, isBodyItem } from './list-structure';
import { $requireContentItemNoteId } from './schema';
import type { OutlineSelectionRange } from './selection/model';
import { $resolveStructuralHeadsFromRange } from './selection/range';
import { resolveContiguousSiblingRangeFromHeads } from './selection/sibling-run';
import { getNestedList, getNextContentSibling, getParentContentItem, isContentDescendantOf, isWithinBoundary } from './selection/tree';

interface Place {
  parent: ListItemNode | null;
  position: 'last' | 'before' | 'after';
  sibling?: ListItemNode;
}

/**
 * Move `range`, contiguous siblings, to `place` as one change; their parent's bodies among them
 * first step out before them, staying with it. A Refusal, as of a place the text format can't
 * hold, moves nothing.
 */
function $moveRange(range: readonly ListItemNode[], { parent, position, sibling }: Place): boolean {
  const id = $requireContentItemNoteId;
  const first = range[0]!;
  const items = getChildItems(first.getParent() as ListNode);
  const bodies = items.slice(items.indexOf(first), items.indexOf(range.at(-1)!)).filter(isBodyItem);
  const from = getParentContentItem(first);
  return applies(() => $applyNoteOperations([
    ...bodies.map((body) => ({ op: 'move' as const, target: id(body), parent: from && id(from), position: 'before' as const, sibling: id(first) })),
    { op: 'move', target: id(first), through: id(range.at(-1)!), parent: parent && id(parent), position, sibling: sibling && id(sibling) },
  ]));
}

function resolveRange(notes: readonly ListItemNode[], boundaryRoot: ListItemNode | null): ListItemNode[] | null {
  if (!notes.every((note) => isWithinBoundary(note, boundaryRoot))) {
    return null;
  }
  return resolveContiguousSiblingRangeFromHeads(notes);
}

function $indentNotes(notes: ListItemNode[], boundaryRoot: ListItemNode | null): boolean {
  const range = resolveRange(notes, boundaryRoot);
  const previous = range && getPreviousContentSibling(range[0]!);
  if (!range || !previous || !isWithinBoundary(previous, boundaryRoot) || !$moveRange(range, { parent: previous, position: 'last' })) {
    return false;
  }
  $autoExpandIfFolded(previous);
  return true;
}
export const indentNotes = $indentNotes;

function $indentNotesInRange(range: OutlineSelectionRange, boundaryRoot: ListItemNode | null): boolean {
  return indentNotes($resolveStructuralHeadsFromRange(range), boundaryRoot);
}
export const indentNotesInRange = $indentNotesInRange;

const beside = (parent: ListItemNode, position: 'before' | 'after'): Place => ({ parent: getParentContentItem(parent), position, sibling: parent });

/** Whether the parent can give up the range to its own parent: the boundary, if any, holds the parent's parent. */
function canLeave(parent: ListItemNode, boundaryRoot: ListItemNode | null): boolean {
  return !boundaryRoot || (isContentDescendantOf(parent, boundaryRoot) && parent.getKey() !== boundaryRoot.getKey());
}

function $outdentNotes(notes: ListItemNode[], boundaryRoot: ListItemNode | null): boolean {
  const range = resolveRange(notes, boundaryRoot);
  const parent = range && getParentContentItem(range[0]!);
  if (!range || !parent || !canLeave(parent, boundaryRoot)) {
    return false;
  }
  return $moveRange(range, beside(parent, 'after'));
}
export const outdentNotes = $outdentNotes;

function $outdentNotesInRange(range: OutlineSelectionRange, boundaryRoot: ListItemNode | null): boolean {
  return outdentNotes($resolveStructuralHeadsFromRange(range), boundaryRoot);
}
export const outdentNotesInRange = $outdentNotesInRange;

type MoveDirection = 'up' | 'down';

/** Where the first available step of the reordering cascade puts the range, and the note it lands under, if it reparents. */
function resolveMovePlace(
  range: readonly ListItemNode[],
  direction: MoveDirection,
  boundaryRoot: ListItemNode | null
): { place: Place; under?: ListItemNode } | null {
  const down = direction === 'down';
  const first = range[0]!;
  const parent = getParentContentItem(first);
  const neighbour = down ? getNextContentSibling(range.at(-1)!) : getPreviousContentSibling(first);
  if (neighbour && isWithinBoundary(neighbour, boundaryRoot)) {
    return { place: { parent, position: down ? 'after' : 'before', sibling: neighbour } };
  }
  if (!parent || !isWithinBoundary(parent, boundaryRoot)) {
    return null;
  }

  const under = down ? getNextContentSibling(parent) : getPreviousContentSibling(parent);
  if (under && isWithinBoundary(under, boundaryRoot)) {
    // Moving down, the range goes first among the new parent's outline notes, after any body it starts with.
    const children = down ? getNestedList(under) : null;
    const firstChild = children ? getContentSiblings(children)[0] : undefined;
    const place: Place = firstChild ? { parent: under, position: 'before', sibling: firstChild } : { parent: under, position: 'last' };
    return { place, under };
  }
  if (!canLeave(parent, boundaryRoot)) {
    return null;
  }
  return { place: beside(parent, down ? 'after' : 'before') };
}

function $moveNotes(notes: ListItemNode[], direction: MoveDirection, boundaryRoot: ListItemNode | null): boolean {
  const range = resolveRange(notes, boundaryRoot);
  const step = range && resolveMovePlace(range, direction, boundaryRoot);
  if (!range || !step || !$moveRange(range, step.place)) {
    return false;
  }
  if (step.under) {
    $autoExpandIfFolded(step.under);
  }
  return true;
}

function $moveNotesDown(notes: ListItemNode[], boundaryRoot: ListItemNode | null): boolean {
  return $moveNotes(notes, 'down', boundaryRoot);
}
export const moveNotesDown = $moveNotesDown;

function $moveNotesDownInRange(range: OutlineSelectionRange, boundaryRoot: ListItemNode | null): boolean {
  return moveNotesDown($resolveStructuralHeadsFromRange(range), boundaryRoot);
}
export const moveNotesDownInRange = $moveNotesDownInRange;

function $moveNotesUp(notes: ListItemNode[], boundaryRoot: ListItemNode | null): boolean {
  return $moveNotes(notes, 'up', boundaryRoot);
}
export const moveNotesUp = $moveNotesUp;

function $moveNotesUpInRange(range: OutlineSelectionRange, boundaryRoot: ListItemNode | null): boolean {
  return moveNotesUp($resolveStructuralHeadsFromRange(range), boundaryRoot);
}
export const moveNotesUpInRange = $moveNotesUpInRange;
