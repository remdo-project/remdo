import type { ListItemNode, ListNode } from '@lexical/list';
import { $setNoteCheckedRaw } from '#client/editor/outline/note-state';
import { $createListItemNode, $createListNode } from '@lexical/list';
import { $createTextNode, $setState } from 'lexical';
import type { NewNote, NoteId } from '#note-sdk';
import { createUniqueNoteId } from '#domain/notes/ids';
import { $placeNotes, $setChildListType } from '#client/editor/outline/placement';
import { removeNoteSubtree } from '#client/editor/outline/selection/tree';
import { noteIdState } from '#client/editor/runtime/note-ids/note-id-state';

export function hasLineBreak(notes: readonly NewNote[]): boolean {
  return notes.some((note) => /[\n\r]/.test(note.text) || hasLineBreak(note.children ?? []));
}

// Assigns IDs here rather than relying on the browser's note-ID transform, which
// headless editors do not register. A replaced note goes once the first note lands, so the list never
// empties and placement never reads it as a sibling.
export function $appendNewNotes(list: ListNode, notes: readonly NewNote[], replacing: ListItemNode | null = null): NoteId[] {
  const appended = notes.map((note, index) => {
    const noteId = createUniqueNoteId();
    const item = $createListItemNode();
    $setState(item, noteIdState, noteId);
    if (note.text) item.append($createTextNode(note.text));
    if (note.checked) $setNoteCheckedRaw(item, true);
    list.append(item);
    if (index === 0 && replacing) removeNoteSubtree(replacing);
    const childList = note.children?.length ? $createListNode('bullet') : null;
    if (childList) list.append($createListItemNode().append(childList));
    return { note, noteId, item, childList };
  });
  $placeNotes(appended.map(({ item }) => item));
  for (const { note, item, childList } of appended) {
    if (!childList) continue;
    $appendNewNotes(childList, note.children!);
    if (note.childListType) $setChildListType(item, note.childListType);
  }
  return appended.map(({ noteId }) => noteId);
}
