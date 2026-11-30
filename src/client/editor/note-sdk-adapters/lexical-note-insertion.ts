import type { ListItemNode, ListNode } from '@lexical/list';
import { $setNoteCheckedRaw } from '#client/editor/outline/note-state';
import { $createListItemNode, $createListNode } from '@lexical/list';
import { $createTextNode, $setState } from 'lexical';
import type { NewNote, NoteId } from '#note-sdk';
import { createUniqueNoteId } from '#domain/notes/ids';
import { $convertChildren, $placeNote } from '#client/editor/outline/placement';
import { removeNoteSubtree } from '#client/editor/outline/selection/tree';
import { noteIdState } from '#client/editor/runtime/note-ids/note-id-state';

export function hasLineBreak(notes: readonly NewNote[]): boolean {
  return notes.some((note) => /[\n\r]/.test(note.text) || hasLineBreak(note.children ?? []));
}

// Assigns IDs here rather than relying on the browser's note-ID transform, which
// headless editors do not register. A replaced note goes once the first note lands, so the list never
// empties and placement never reads it as a sibling.
export function $appendNewNotes(list: ListNode, notes: readonly NewNote[], replacing: ListItemNode | null = null): NoteId[] {
  return notes.map((note, index) => {
    const noteId = createUniqueNoteId();
    const item = $createListItemNode();
    $setState(item, noteIdState, noteId);
    if (note.text) item.append($createTextNode(note.text));
    if (note.checked) $setNoteCheckedRaw(item, true);
    list.append(item);
    if (index === 0 && replacing) removeNoteSubtree(replacing);
    $placeNote(item);

    if (note.children?.length) {
      const childList = $createListNode('bullet');
      list.append($createListItemNode().append(childList));
      $appendNewNotes(childList, note.children);
      if (note.childListType) $convertChildren(item, note.childListType);
      // A stated bullet or number list holds no open checkboxes, whatever placement gave its notes.
      if (note.childListType && note.childListType !== 'check') $convertChildren(item, 'removeCheckboxes');
    }
    return noteId;
  });
}
