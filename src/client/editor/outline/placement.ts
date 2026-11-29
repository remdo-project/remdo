import type { ListItemNode, ListNode } from '@lexical/list';
import { $getState, $setState } from 'lexical';
import type { ChildConversion, NoteListType } from '#note-sdk';
import { getContentSiblings, getPreviousContentSibling } from './list-structure';
import { $getNoteChecked, $hasNoteCheckbox, checkboxState, markerState } from './note-state';
import { getContentSiblingsForItem, getNestedList, getNextContentSibling, getParentContentItem } from './selection/tree';

// Placement, conversion and checkbox rules: docs/specs/outliner/list-types.md.

const $isHeading = (item: ListItemNode) => $getState(item, markerState)?.startsWith('heading:') === true;

/** An outline note other than a heading, which the rules count as a sibling. */
const $counts = (item: ListItemNode) => $getState(item, markerState) !== 'block' && !$isHeading(item);

const $isNumbered = (item: ListItemNode) => $getState(item, markerState)?.startsWith('number') === true;

const $allBoxed = (items: readonly ListItemNode[]) => items.length > 0 && items.every($hasNoteCheckbox);

const $setCheckbox = (item: ListItemNode, boxed: boolean) => {
  if (($getState(item, checkboxState) === true) !== boxed) $setState(item, checkboxState, boxed ? true : undefined);
};

/** Gives a note a checkbox, as checking it does; headings and bodies have none. */
export function $giveCheckbox(item: ListItemNode): void {
  if ($counts(item)) $setCheckbox(item, true);
}

const $nearest = (item: ListItemNode, step: (item: ListItemNode) => ListItemNode | null) => {
  let sibling = step(item);
  while (sibling && !$counts(sibling)) sibling = step(sibling);
  return sibling;
};

/** Gives a note that lands where it was created or moved the marker and checkbox its place calls for. */
export function $placeNote(item: ListItemNode): void {
  if (!$counts(item)) return;
  const before = $nearest(item, getPreviousContentSibling);
  const after = $nearest(item, getNextContentSibling);
  const parent = getParentContentItem(item);
  const source = before ?? after ?? (parent && !$isHeading(parent) ? parent : null);
  const marker = source && $isNumbered(source) ? 'number' : 'bullet';
  if ($getState(item, markerState) !== marker) $setState(item, markerState, marker);
  if ($getNoteChecked(item) === true) {
    $setCheckbox(item, true);
    return;
  }
  const others = getContentSiblingsForItem(item).filter((sibling) => !sibling.is(item) && $counts(sibling));
  // A first child's boxes follow its parent's level, the parent included.
  const boxed = others.length > 0
    ? $allBoxed(others)
    : before === null && parent !== null && $allBoxed(getContentSiblingsForItem(parent).filter($counts));
  $setCheckbox(item, boxed);
}

const $countedNotes = (list: ListNode | null) => (list ? getContentSiblings(list).filter($counts) : []);

/** How notes read: a check list when every one has a checkbox, numbered when every one is numbered. */
function $listTypeOf(notes: readonly ListItemNode[]): NoteListType | null {
  if (notes.length === 0) return null;
  if ($allBoxed(notes)) return 'check';
  return notes.every($isNumbered) ? 'number' : 'bullet';
}

export function $getNestedListType(note: ListItemNode): NoteListType | null {
  return $listTypeOf($countedNotes(getNestedList(note)));
}

export function $getListTypeOfList(list: ListNode): NoteListType {
  return $listTypeOf($countedNotes(list)) ?? 'bullet';
}

/** The conversions that would change a note's children: their markers, then adding or removing checkboxes. */
export function $childConversions(note: ListItemNode): ChildConversion[] {
  const children = $countedNotes(getNestedList(note));
  if (children.length === 0) return [];
  const markers = (['number', 'bullet'] as const).filter((marker) => children.some((child) => $isNumbered(child) !== (marker === 'number')));
  return [...markers, $allBoxed(children) ? 'removeCheckboxes' : 'check'];
}

/** Converts a note's children other than headings, as Type conversion describes; deeper notes keep theirs. */
export function $convertChildren(note: ListItemNode, conversion: ChildConversion): void {
  for (const child of $countedNotes(getNestedList(note))) {
    if (conversion === 'bullet' || conversion === 'number') {
      // A number keeps its start when its list converts to numbers.
      if ($isNumbered(child) !== (conversion === 'number')) $setState(child, markerState, conversion);
    } else if (conversion === 'check') {
      $setCheckbox(child, true);
    } else if ($getNoteChecked(child) !== true) {
      $setCheckbox(child, false);
    }
  }
}
