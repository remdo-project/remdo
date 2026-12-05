import { $createTextNode } from 'lexical';
import { $createNoteLinkNode } from '#client/editor/features/links/note-link-node';
import { $findNoteById } from '#client/editor/outline/note-traversal';

/** Gives the flat fixture's note1 a link to its note2 and one to another document's note. */
export function $linkNotes(docId: string): void {
  const note = $findNoteById('note1')!;
  const sameDocument = $createNoteLinkNode({ docId, noteId: 'note2' }).append($createTextNode('note2'));
  const otherDocument = $createNoteLinkNode({ docId: 'otherDoc', noteId: 'remoteNote' })
    .append($createTextNode('/n/otherDoc_remoteNote'));
  note.clear().append($createTextNode('same '), sameDocument, $createTextNode(' cross '), otherDocument);
}
