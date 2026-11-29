import type { ListItemNode, ListNode } from '@lexical/list';
import { $getState } from 'lexical';
import type { NoteListType } from '#note-sdk';
import { getContentSiblings } from '#client/editor/outline/list-structure';
import { $hasNoteCheckbox, markerState } from './note-marker';
import { $convertedChildren, $counts } from '#client/editor/outline/placement';

/** The list type notes read as: a check list when every one has a checkbox, numbered when every one is numbered. */
export function $listTypeOf(notes: readonly ListItemNode[]): NoteListType | null {
  if (notes.length === 0) return null;
  if (notes.every($hasNoteCheckbox)) return 'check';
  return notes.every((note) => $getState(note, markerState)?.startsWith('number') === true) ? 'number' : 'bullet';
}

export function $getNestedListType(contentItem: ListItemNode): NoteListType | null {
  return $listTypeOf($convertedChildren(contentItem));
}

export function $getListTypeOfList(list: ListNode): NoteListType {
  return $listTypeOf(getContentSiblings(list).filter($counts)) ?? 'bullet';
}
