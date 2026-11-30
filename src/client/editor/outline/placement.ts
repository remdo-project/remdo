import type { ListItemNode, ListNode } from '@lexical/list';
import { $isListNode } from '@lexical/list';
import type { LexicalNode } from 'lexical';
import { $getState, $isElementNode, $setState } from 'lexical';
import type { NoteListType } from '#note-sdk';
import { getContentSiblings, getPreviousContentSibling } from './list-structure';
import { $getNoteChecked, $hasNoteCheckbox, $setNoteCheckedRaw, checkboxState, markerState } from './note-state';
import { getContentSiblingsForItem, getNestedList, getNextContentSibling, getParentContentItem } from './selection/tree';

// Placement, conversion and checkbox rules: docs/specs/outliner/list-types.md.

const $isHeading = (item: ListItemNode) => $getState(item, markerState)?.startsWith('heading:') === true;

/** An outline note other than a heading, which the rules count as a sibling. */
const $counts = (item: ListItemNode) => $getState(item, markerState) !== 'block' && !$isHeading(item);

const $isNumbered = (item: ListItemNode) => $getState(item, markerState)?.startsWith('number') === true;

/** Whether notes read as a check list: every one a bullet with a checkbox. */
const $isCheckList = (notes: readonly ListItemNode[]) =>
  notes.length > 0 && notes.every((note) => $hasNoteCheckbox(note) && !$isNumbered(note));

const $setCheckbox = (item: ListItemNode, boxed: boolean) => {
  if (($getState(item, checkboxState) === true) !== boxed) $setState(item, checkboxState, boxed ? true : undefined);
};

/** Whether siblings read as a check list, headings and bodies aside. */
export function $readsAsCheckList(siblings: readonly ListItemNode[]): boolean {
  return $isCheckList(siblings.filter($counts));
}

const $inCheckList = (item: ListItemNode) => $readsAsCheckList(getContentSiblingsForItem(item));

/** Whether a note shows its checkbox: it has one, in a list that reads as a check list. */
export function $showsCheckbox(note: ListItemNode): boolean {
  return $hasNoteCheckbox(note) && $inCheckList(note);
}

/**
 * Sets the checked state of notes, each keeping a checkbox while checked and, unchecked, only where
 * its list reads as a check list; headings and bodies have none.
 */
export function $setNotesChecked(items: readonly ListItemNode[], checked: boolean): void {
  const checkLists = new Map<string | undefined, boolean>();
  const $keepsBox = (item: ListItemNode) => {
    const key = item.getParent()?.getKey();
    if (!checkLists.has(key)) checkLists.set(key, $inCheckList(item));
    return checkLists.get(key)!;
  };
  const boxed = items.map((item) => checked || $keepsBox(item));
  items.forEach((item, index) => {
    $setNoteCheckedRaw(item, checked);
    if ($counts(item)) $setCheckbox(item, boxed[index]!);
  });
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

/** How notes read: a check list when every one is a bullet with a checkbox, otherwise as their first note. */
function $listTypeOf(notes: readonly ListItemNode[]): NoteListType | null {
  if (notes.length === 0) return null;
  if ($isCheckList(notes)) return 'check';
  return $isNumbered(notes[0]!) ? 'number' : 'bullet';
}

export function $getNestedListType(note: ListItemNode): NoteListType | null {
  return $listTypeOf($countedNotes(getNestedList(note)));
}

export function $getListTypeOfList(list: ListNode): NoteListType {
  return $listTypeOf($countedNotes(list)) ?? 'bullet';
}

const $openBox = (item: ListItemNode) => $hasNoteCheckbox(item) && $getNoteChecked(item) !== true;

/** Whether setting a child list type would change the note: a marker, or a checkbox the type adds or removes. */
const $changes = (item: ListItemNode, type: NoteListType) => (type === 'check'
  ? $isNumbered(item) || !$hasNoteCheckbox(item)
  : $isNumbered(item) !== (type === 'number') || $openBox(item));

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
    if (type === 'check') $setCheckbox(child, true);
    else if ($openBox(child)) $setCheckbox(child, false);
  }
}
