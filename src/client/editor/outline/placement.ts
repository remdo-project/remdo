import type { ListItemNode, ListNode } from '@lexical/list';
import { $isListNode } from '@lexical/list';
import type { LexicalNode, NodeKey } from 'lexical';
import { $getState, $isElementNode } from 'lexical';
import type { NoteListType } from '#note-sdk';
import { getContentSiblings, getPreviousContentSibling } from './list-structure';
import { $hasNoteCheckbox, $setNoteCheckbox, $setNoteCheckedRaw, $setNoteMarker, markerState } from './note-state';
import { getNestedList, getNextContentSibling, getParentContentItem, noteHasChildren } from './selection/tree';

// Placement, conversion and checkbox rules: docs/specs/outliner/list-types.md.

const $isHeading = (item: ListItemNode) => $getState(item, markerState)?.startsWith('heading:') === true;

/** An outline note other than a heading or body line, which the rules count as a sibling. */
const $counts = (item: ListItemNode) => $getState(item, markerState) !== 'block' && !$isHeading(item);

const $isNumbered = (item: ListItemNode) => $getState(item, markerState)?.startsWith('number') === true;

/** The list type a note alone reads as; a numbered note with a checkbox reads as none. */
function $ownListType(item: ListItemNode): NoteListType | null {
  if (!$isNumbered(item)) return $hasNoteCheckbox(item) ? 'check' : 'bullet';
  return $hasNoteCheckbox(item) ? null : 'number';
}

/**
 * Gives notes that land where they were created or moved the marker and checkbox of the note beside
 * or above them, judged by the notes that aren't landing with them.
 */
export function $placeNotes(items: readonly ListItemNode[]): void {
  const landing = new Set(items.map((item) => item.getKey()));
  const $settled = (item: ListItemNode) => $counts(item) && !landing.has(item.getKey());
  // Notes landing side by side share the note they follow, so each walk stops where an earlier one did.
  const $nearest = (step: (item: ListItemNode) => ListItemNode | null) => {
    const found = new Map<NodeKey, ListItemNode | null>();
    return (item: ListItemNode) => {
      const passed = [item.getKey()];
      let sibling = step(item);
      let nearest: ListItemNode | null = null;
      while (sibling) {
        if ($settled(sibling)) {
          nearest = sibling;
          break;
        }
        if (found.has(sibling.getKey())) {
          nearest = found.get(sibling.getKey())!;
          break;
        }
        passed.push(sibling.getKey());
        sibling = step(sibling);
      }
      for (const key of passed) found.set(key, nearest);
      return nearest;
    };
  };
  const $before = $nearest(getPreviousContentSibling);
  const $after = $nearest(getNextContentSibling);
  for (const item of items.filter($counts)) {
    const parent = getParentContentItem(item);
    const source = $before(item) ?? $after(item) ?? (parent && !$isHeading(parent) ? parent : null);
    $setNoteMarker(item, source && $isNumbered(source) ? 'number' : 'bullet');
    $setNoteCheckbox(item, source !== null && $hasNoteCheckbox(source));
  }
}

/** Turns the list types of imported lists, as HTML gives them, into their notes' own markers and checkboxes. */
export function $adoptListTypes(nodes: readonly LexicalNode[]): void {
  for (const node of nodes) {
    if (!$isElementNode(node)) continue;
    if ($isListNode(node)) {
      const type = node.getListType();
      for (const item of getContentSiblings(node)) {
        if ($getState(item, markerState) === undefined) $setNoteMarker(item, type === 'number' ? 'number' : 'bullet');
        // Lexical flags the items that had a checkbox, in a list of any type.
        const imported = item.getLatest().__checked;
        if (imported !== undefined) {
          $setNoteCheckbox(item, true);
          if (imported) $setNoteCheckedRaw(item, true);
        }
      }
      if (type !== 'bullet') node.setListType('bullet');
    }
    $adoptListTypes(node.getChildren());
  }
}

const $countedNotes = (list: ListNode | null) => (list ? getContentSiblings(list).filter($counts) : []);

export function $getListTypeOfList(list: ListNode): NoteListType {
  return $getListTypeOfNotes(getContentSiblings(list));
}

export function $getListTypeOfNotes(siblings: readonly ListItemNode[]): NoteListType {
  const notes = siblings.filter($counts);
  if (notes.length > 0 && notes.every((note) => $ownListType(note) === 'check')) return 'check';
  return notes[0] && $isNumbered(notes[0]) ? 'number' : 'bullet';
}

/** How a note's children read, or null for a leaf. */
export function $getNestedListType(note: ListItemNode): NoteListType | null {
  return noteHasChildren(note) ? $getListTypeOfList(getNestedList(note)!) : null;
}

/** The list types setting a note's children to would change them; none for a leaf. */
export function $childListTypeChanges(note: ListItemNode): NoteListType[] {
  const children = $countedNotes(getNestedList(note));
  return (['bullet', 'number', 'check'] as const).filter((type) => children.some((child) => $ownListType(child) !== type));
}

/**
 * Sets a note's children other than headings to a list type: a check list gives each a bullet and a
 * checkbox; bullets and numbers take their marker without one. Checked state stays.
 */
export function $setChildListType(note: ListItemNode, type: NoteListType): void {
  $setListType(getNestedList(note), type);
}

export function $setListType(list: ListNode | null, type: NoteListType): void {
  for (const child of $countedNotes(list)) {
    const numbered = type === 'number';
    // A number keeps its start when its list becomes numbered.
    if ($isNumbered(child) !== numbered) $setNoteMarker(child, numbered ? 'number' : 'bullet');
    $setNoteCheckbox(child, type === 'check');
  }
}
