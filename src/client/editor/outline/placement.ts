import type { ListItemNode, ListNode } from '@lexical/list';
import { $isListNode } from '@lexical/list';
import type { LexicalNode } from 'lexical';
import { $getState, $isElementNode, $setState } from 'lexical';
import type { ChildConversion, NoteListType } from '#note-sdk';
import { getContentSiblings, getPreviousContentSibling } from './list-structure';
import { $getNoteChecked, $hasNoteCheckbox, $setNoteCheckedRaw, checkboxState, markerState } from './note-state';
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

/**
 * Gives notes that land where they were created or moved the markers and checkboxes their places
 * call for, each judged by the notes around it that aren't landing with it.
 */
export function $placeNotes(items: readonly ListItemNode[]): void {
  const landing = new Set(items.map((item) => item.getKey()));
  const $settled = (item: ListItemNode) => $counts(item) && !landing.has(item.getKey());
  const $nearest = (item: ListItemNode, step: (item: ListItemNode) => ListItemNode | null) => {
    let sibling = step(item);
    while (sibling && !$settled(sibling)) sibling = step(sibling);
    return sibling;
  };
  const placed = items.filter($counts).map((item) => {
    const before = $nearest(item, getPreviousContentSibling);
    const after = $nearest(item, getNextContentSibling);
    const parent = getParentContentItem(item);
    const source = before ?? after ?? (parent && !$isHeading(parent) ? parent : null);
    const marker = source && $isNumbered(source) ? 'number' : 'bullet';
    if ($getNoteChecked(item) === true) return { item, marker, boxed: true };
    const others = getContentSiblingsForItem(item).filter($settled);
    // A first child's boxes follow its parent's level, the parent included.
    const boxed = others.length > 0
      ? $allBoxed(others)
      : before === null && parent !== null && $allBoxed(getContentSiblingsForItem(parent).filter($counts));
    return { item, marker, boxed };
  });
  for (const { item, marker, boxed } of placed) {
    if ($getState(item, markerState) !== marker) $setState(item, markerState, marker);
    $setCheckbox(item, boxed);
  }
}

export function $placeNote(item: ListItemNode): void {
  $placeNotes([item]);
}

/** Turns the list types of imported lists, as HTML gives them, into their notes' own markers and checkboxes. */
export function $adoptListTypes(nodes: readonly LexicalNode[]): void {
  for (const node of nodes) {
    if (!$isElementNode(node)) continue;
    if ($isListNode(node)) {
      const type = node.getListType();
      for (const item of getContentSiblings(node)) {
        if ($getState(item, markerState) === undefined) $setState(item, markerState, type === 'number' ? 'number' : 'bullet');
        if (type === 'check') {
          $setCheckbox(item, true);
          // eslint-disable-next-line no-restricted-syntax -- an imported check list's own flag, read once into the note's state.
          if (item.getChecked() === true) $setNoteCheckedRaw(item, true);
        }
      }
      if (type !== 'bullet') node.setListType('bullet');
    }
    $adoptListTypes(node.getChildren());
  }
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
