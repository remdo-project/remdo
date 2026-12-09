// Editor documents as the text format's outline tree, for the migration to notebooks (docs/todo.md,
// under Text format migration). It reads documents as the editor shows them today, so what it
// imports stays until the migration goes. It accepts only the shapes it reads and throws on
// anything else, failing the migration rather than losing a note.
import { $isLinkNode } from '@lexical/link';
import { $getNoteChecked, $hasNoteCheckbox, markerState, verbatimState } from '#client/editor/outline/note-state';
import type { ListItemNode, ListNode } from '@lexical/list';
import { $isListItemNode, $isListNode } from '@lexical/list';
import type { LexicalNode } from 'lexical';
import { $getRoot, $getState, $isLineBreakNode, $isParagraphNode, $isTextNode, TEXT_TYPE_TO_FORMAT } from 'lexical';
import { applyUpdate, Doc } from 'yjs';
import { $isDateNode } from '#client/editor/features/date/date-node';
import { $isNoteLinkNode } from '#client/editor/features/links/note-link-node';
import { $isNoteBodyNode, BodyWrapperNode, isBodyWrapper, NoteBodyNode } from './editor-document-nodes';
import { $getNoteId } from '#client/editor/runtime/note-ids/note-id-state';
import { $getDocumentTextId } from '#client/editor/runtime/note-ids/text-id-state';
import { $bodyBlocks, $readNote, FORMAT_MARKS, isNumbered } from './outline-tree/read';
import type { Document, Run, TreeNote } from './outline-tree/tree';
import { trim, trimStart } from './outline-tree/runs';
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
    return readDoc(doc, () => new Reader().document(), [BodyWrapperNode, NoteBodyNode]);
  } finally {
    doc.destroy();
  }
}

// An editor document holds a note's body in a wrapper item right after the note, and its children in
// a wrapper item after that.
function wrappedList(node: LexicalNode | null): ListNode | null {
  const list = $isListItemNode(node) && node.getChildrenSize() === 1 ? node.getFirstChild() : null;
  return $isListNode(list) ? list : null;
}

const getContentSiblings = (list: ListNode): ListItemNode[] =>
  list.getChildren().filter((node: LexicalNode): node is ListItemNode => $isListItemNode(node) && !wrappedList(node) && !isBodyWrapper(node));

const getBodyWrapper = (item: ListItemNode) => {
  const next = item.getNextSibling();
  return isBodyWrapper(next) ? next : null;
};

const getNestedList = (item: ListItemNode) => wrappedList((getBodyWrapper(item) ?? item).getNextSibling());

function getNoteBody(item: ListItemNode) {
  const body = getBodyWrapper(item)?.getFirstChild();
  return $isNoteBodyNode(body) ? body : null;
}

/**
 * An editor document's body, plain text whose lines are hard breaks and blank lines paragraphs. A
 * paragraph drops the whitespace starting its lines, so a body with an indented line exports as a
 * code block, as written.
 */
function $exportBody(body: NoteBodyNode): Run[][] {
  const text = body.getTextContent();
  const lines = text.split('\n');
  const filled = (line: string) => trim(line) !== '';
  if (!lines.some((line) => filled(line) && trimStart(line) !== line)) return $bodyBlocks(body.getChildren());
  const kept = lines.slice(lines.findIndex(filled), lines.findLastIndex(filled) + 1);
  const longest = (text.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return [[{ kind: 'verbatim', text: [fence, ...kept, fence].join('\n') }]];
}

function $unsupported(node: LexicalNode): never {
  throw new Error(`An editor document holds an unsupported ${node.getType()} node${$where(node)}.`);
}

// The note an item's body or children follow.
function $noteBefore(item: ListItemNode): ListItemNode | null {
  const previous = item.getPreviousSibling();
  const note = isBodyWrapper(previous) ? previous.getPreviousSibling() : previous;
  return $isListItemNode(note) && !wrappedList(note) && !isBodyWrapper(note) ? note : null;
}

/**
 * Where a refused node sits, for the operator to find it without the migration logging note text:
 * its note's position among its siblings at each level, and the note ID its editor URL names.
 */
function $where(node: LexicalNode): string {
  let note: ListItemNode | null = null;
  for (let at: LexicalNode | null = node; at && !note; at = at.getParent()) {
    if ($isListItemNode(at)) note = isBodyWrapper(at) || wrappedList(at) ? $noteBefore(at) : at;
  }
  if (!note) return '';
  const id = $getNoteId(note);
  const path: number[] = [];
  for (let at: ListItemNode | null = note; at;) {
    const list = at.getParent() as ListNode;
    path.unshift(getContentSiblings(list).indexOf(at) + 1);
    const wrapper = list.getParent();
    at = $isListItemNode(wrapper) ? $noteBefore(wrapper) : null;
  }
  return ` at note ${path.join('.')}${id ? ` (note ID ${id})` : ''}`;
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
    if (!$isListNode(list)) $unsupported(list);
    if (rest[0]) $unsupported(rest[0]);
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
    // Editor documents kept a list's type on the list: a note without a marker of its own followed
    // it, and every note in a check list, or checked, showed a checkbox.
    const listType = list.getListType();
    const boxed = listType === 'check' || $getNoteChecked(item) === true || $hasNoteCheckbox(item);
    const note = $readNote(item, { children: false, afterNumber, boxed });
    this.notesRead += 1;
    if (note.kind === 'body') return note;
    if ($getState(item, markerState) === undefined) {
      note.marker = listType === 'number' ? { kind: 'number', start: null } : { kind: 'bullet' };
    }
    const body = getNoteBody(item);
    const blocks = body ? $exportBody(body) : [];
    if (blocks.length > 0) {
      this.bodiesRead += 1;
      note.children.push({ kind: 'body', blocks, cacheId: null });
    }
    const nested = getNestedList(item);
    if (nested) note.children.push(...this.read(nested));
    return note;
  }

  /** Count the notes and bodies under `list`, throwing on any node the reader doesn't carry. */
  check(list: ListNode) {
    for (const item of list.getChildren()) {
      if (!$isListItemNode(item)) $unsupported(item);
      const [first, ...rest] = item.getChildren();
      if (isBodyWrapper(item)) {
        for (const body of item.getChildren()) this.checkBody(body);
      } else if ($isListNode(first) && rest.length === 0) {
        this.check(first);
      } else {
        this.notes += 1;
        if ($getState(item, markerState) === 'block' || $getState(item, verbatimState) === true) {
          throw new Error(`An editor document holds a block or verbatim note${$where(item)}.`);
        }
        for (const child of item.getChildren()) this.checkText(child);
      }
    }
  }

  checkBody(body: LexicalNode) {
    if (!$isNoteBodyNode(body)) $unsupported(body);
    for (const child of body.getChildren()) {
      if (!$isLineBreakNode(child) && !($isTextNode(child) && child.getFormat() === 0 && !child.getStyle())) $unsupported(child);
    }
    if ($bodyBlocks(body.getChildren()).length > 0) this.bodies += 1;
  }

  checkText(node: LexicalNode) {
    if ($isNoteLinkNode(node)) $unsupported(node);
    if ($isLinkNode(node)) {
      for (const child of node.getChildren()) this.checkText(child);
    } else if (!$isDateNode(node) && !($isTextNode(node) && !(node.getFormat() & ~SUPPORTED_FORMATS) && !node.getStyle())) {
      $unsupported(node);
    }
  }
}
