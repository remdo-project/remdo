import type { ListItemNode, ListNode } from '@lexical/list';
import { $isListNode } from '@lexical/list';
import type { LexicalNode } from 'lexical';
import { $getState, $isElementNode, $setState } from 'lexical';
import type { NoteListType } from '#note-sdk';
import { getContentSiblings, getPreviousContentSibling } from './list-structure';
import { $setNoteCheckedRaw, checkboxState, markerState } from './note-state';
import { getContentSiblingsForItem, getNestedList, getNextContentSibling, getParentContentItem } from './selection/tree';

// Placement, conversion and checkbox rules: docs/specs/outliner/list-types.md.

const $isHeading = (item: ListItemNode) => $getState(item, markerState)?.startsWith('heading:') === true;

/** An outline note other than a heading or body line, which the rules count as a sibling. */
const $counts = (item: ListItemNode) => $getState(item, markerState) !== 'block' && !$isHeading(item);

const $isNumbered = (item: ListItemNode) => $getState(item, markerState)?.startsWith('number') === true;

/**
 * Whether a note belongs to a check list's checkboxes, which only check lists, placement and reading a
 * written checkbox give it; checking a note leaves this alone.
 */
const $hasCheckbox = (item: ListItemNode) => $getState(item, checkboxState) === true;

/** Whether notes read as a check list: every one a bullet with a checkbox. */
const $isCheckList = (notes: readonly ListItemNode[]) =>
  notes.length > 0 && notes.every((note) => $hasCheckbox(note) && !$isNumbered(note));

const $setCheckbox = (item: ListItemNode, boxed: boolean) => {
  if (($getState(item, checkboxState) === true) !== boxed) $setState(item, checkboxState, boxed ? true : undefined);
};

/** Whether siblings read as a check list, headings and bodies aside. */
export function $readsAsCheckList(siblings: readonly ListItemNode[]): boolean {
  return $isCheckList(siblings.filter($counts));
}

const $inCheckList = (item: ListItemNode) => $readsAsCheckList(getContentSiblingsForItem(item));

/** Whether a note shows its checkbox: it has one, in a list that reads as a check list; headings and bodies show none. */
export function $showsCheckbox(note: ListItemNode, checkList = $inCheckList(note)): boolean {
  return checkList && $counts(note) && $hasCheckbox(note);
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
    const others = getContentSiblingsForItem(item).filter($settled);
    // A first child's boxes follow its parent's level, the parent included.
    const boxed = others.length > 0
      ? $isCheckList(others)
      : before === null && parent !== null && $inCheckList(parent);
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

/** How a list's notes read: a check list when every one is a bullet with a checkbox, otherwise as their first note. */
export function $getListTypeOfList(list: ListNode): NoteListType {
  const notes = $countedNotes(list);
  if ($isCheckList(notes)) return 'check';
  return notes[0] && $isNumbered(notes[0]) ? 'number' : 'bullet';
}

/** How a note's children read, or null for a leaf. */
export function $getNestedListType(note: ListItemNode): NoteListType | null {
  const list = getNestedList(note);
  return list && getContentSiblings(list).length > 0 ? $getListTypeOfList(list) : null;
}


/** Whether setting a child list type would change the note: a marker, or a checkbox the type adds or removes. */
const $changes = (item: ListItemNode, type: NoteListType) => (type === 'check'
  ? $isNumbered(item) || !$hasCheckbox(item)
  : $isNumbered(item) !== (type === 'number') || $hasCheckbox(item));

/** The list types setting a note's children to would change them; none for a leaf. */
export function $childListTypeChanges(note: ListItemNode): NoteListType[] {
  const children = $countedNotes(getNestedList(note));
  return (['bullet', 'number', 'check'] as const).filter((type) => children.some((child) => $changes(child, type)));
}

/**
 * Sets a note's children other than headings to a list type: a check list gives each a bullet and a
 * checkbox; bullets and numbers take their marker and drop open checkboxes. Checked state stays.
 */
export function $setChildListType(note: ListItemNode, type: NoteListType): void {
  for (const child of $countedNotes(getNestedList(note))) {
    const numbered = type === 'number';
    // A number keeps its start when its list becomes numbered.
    if ($isNumbered(child) !== numbered) $setState(child, markerState, numbered ? 'number' : 'bullet');
    $setCheckbox(child, type === 'check');
  }
}
