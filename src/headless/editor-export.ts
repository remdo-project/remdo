// Editor documents as the text format's outline tree, for the migration to workspaces (docs/todo.md,
// under Text format migration). It reads documents as the editor shows them today, so what it
// imports stays until the migration goes. It accepts only the shapes it reads and throws on
// anything else, failing the migration rather than losing a note.
import { $isAutoLinkNode, $isLinkNode } from '@lexical/link';
import type { ListItemNode, ListNode } from '@lexical/list';
import { $isListItemNode, $isListNode } from '@lexical/list';
import type { LexicalNode } from 'lexical';
import { $getRoot, $getState, $isLineBreakNode, $isParagraphNode, $isTextNode, TEXT_TYPE_TO_FORMAT } from 'lexical';
import { applyUpdate, Doc } from 'yjs';
import { $isDateNode } from '#client/editor/features/date/date-node';
import { $isNoteLinkNode } from '#client/editor/features/links/note-link-node';
import { $getNoteChecked } from '#client/editor/features/list-types/checked-state';
import { checkboxState, markerState, verbatimState } from '#client/editor/features/list-types/note-marker';
import { $isNoteBodyNode, isBodyWrapper } from '#client/editor/outline/note-body-node';
import { getContentSiblings } from '#client/editor/outline/list-structure';
import { getNoteBody } from '#client/editor/outline/selection/body-region';
import { getNestedList } from '#client/editor/outline/selection/tree';
import { $getDocumentTextId } from '#client/editor/runtime/note-ids/text-id-state';
import { $readNote, FORMAT_MARKS, isNumbered } from './outline-tree/read';
import type { Document, TreeNote } from './outline-tree/tree';
import { readDoc } from './outline-tree/yjs';

const V2_ROOT = 'root-v2';

const SUPPORTED_FORMATS = FORMAT_MARKS.reduce((bits, [format]) => bits | TEXT_TYPE_TO_FORMAT[format]!, 0);

/** The tree of an editor document's stored Yjs state. */
export function exportEditorDocument(state: Uint8Array): Document {
  const doc = new Doc();
  try {
    applyUpdate(doc, state);
    if (doc.store.pendingStructs || doc.store.pendingDs) throw new Error('An editor document\'s state lacks updates it builds on.');
    for (const [name, type] of doc.share) {
      // Only Lexical's V2 binding root is read; notes stored anywhere else would be lost.
      if (name !== V2_ROOT && (type._length > 0 || [...type._map.values()].some((item) => !item.deleted))) {
        throw new Error('An editor document holds content outside the editor\'s root.');
      }
    }
    return readDoc(doc, () => new Reader().document());
  } finally {
    doc.destroy();
  }
}

function unsupported(node: LexicalNode): never {
  throw new Error(`An editor document holds an unsupported ${node.getType()} node.`);
}

class Reader {
  notes = 0;
  bodies = 0;
  notesRead = 0;
  bodiesRead = 0;

  document(): Document {
    const root = $getRoot();
    // Lexical's Yjs binding leaves an empty paragraph in a document emptied of its notes.
    const [list, ...rest] = root.getChildren().filter((child) => !($isParagraphNode(child) && child.isEmpty()));
    if (list === undefined) return { id: $getDocumentTextId(root), children: [] };
    if (!$isListNode(list)) unsupported(list);
    if (rest[0]) unsupported(rest[0]);
    this.check(list);
    const tree: Document = { id: $getDocumentTextId(root), children: this.read(list) };
    if (this.notesRead < this.notes || this.bodiesRead < this.bodies) {
      throw new Error('An editor document holds a note or body out of place.');
    }
    return tree;
  }

  read(list: ListNode): TreeNote[] {
    const notes: TreeNote[] = [];
    for (const item of getContentSiblings(list)) notes.push(this.note(item, list, isNumbered(notes.at(-1))));
    return notes;
  }

  note(item: ListItemNode, list: ListNode, afterNumber: boolean): TreeNote {
    const note = $readNote(item, list.getListType(), { children: false, afterNumber });
    this.notesRead += 1;
    if (note.kind === 'body') return note;
    // Editor documents kept a list's type on the list: a note without a marker of its own followed
    // it, and every note in a check list, or checked, showed a checkbox.
    const listType = list.getListType();
    if ($getState(item, markerState) === undefined) {
      note.marker = listType === 'number' ? { kind: 'number', start: null } : { kind: 'bullet' };
    }
    const checked = $getNoteChecked(item) === true;
    const boxed = $getState(item, checkboxState) === true || checked || listType === 'check';
    note.checkbox = boxed ? (checked ? 'checked' : 'open') : null;
    const body = getNoteBody(item)?.getTextContent();
    if (body) {
      this.bodiesRead += 1;
      note.children.push({ kind: 'body', source: body.split('\n'), cacheId: null });
    }
    const nested = getNestedList(item);
    if (nested) note.children.push(...this.read(nested));
    return note;
  }

  /** Count the notes and bodies under `list`, throwing on any node the reader doesn't carry. */
  check(list: ListNode) {
    for (const item of list.getChildren()) {
      if (!$isListItemNode(item)) unsupported(item);
      const [first, ...rest] = item.getChildren();
      if (isBodyWrapper(item)) {
        for (const body of item.getChildren()) this.checkBody(body);
      } else if ($isListNode(first) && rest.length === 0) {
        this.check(first);
      } else {
        this.notes += 1;
        if ($getState(item, markerState) === 'block' || $getState(item, verbatimState) === true) {
          throw new Error('An editor document holds a block or verbatim note.');
        }
        // The tree reader takes `::` as a name or its escape, where the editor shows it as typed.
        if (item.getTextContent().includes('::')) throw new Error('An editor document holds a note whose text reads as a name.');
        for (const child of item.getChildren()) this.checkText(child);
      }
    }
  }

  checkBody(body: LexicalNode) {
    if (!$isNoteBodyNode(body)) unsupported(body);
    for (const child of body.getChildren()) {
      if (!$isLineBreakNode(child) && !($isTextNode(child) && child.getFormat() === 0 && !child.getStyle())) unsupported(child);
    }
    if (body.getTextContent()) this.bodies += 1;
  }

  checkText(node: LexicalNode) {
    if ($isNoteLinkNode(node) || $isAutoLinkNode(node)) unsupported(node);
    if ($isLinkNode(node)) {
      for (const child of node.getChildren()) this.checkText(child);
    } else if (!$isDateNode(node) && !($isTextNode(node) && !(node.getFormat() & ~SUPPORTED_FORMATS) && !node.getStyle())) {
      unsupported(node);
    }
  }
}
