// Editor documents as the text format's outline tree, for the move to workspaces (docs/todo.md,
// under Text format migration). It reads documents as the editor shows them today, so it runs
// from the commit that tags it once later steps change how the editor stores notes.
import { $isAutoLinkNode, $isLinkNode } from '@lexical/link';
import type { ListItemNode, ListNode } from '@lexical/list';
import { $isListItemNode, $isListNode } from '@lexical/list';
import type { LexicalNode, TextFormatType } from 'lexical';
import { $getRoot, $isElementNode, $isLineBreakNode, $isTabNode, $isTextNode } from 'lexical';
import type { Doc } from 'yjs';
import { $isDateNode } from '#client/editor/features/date/date-node';
import { $isNoteLinkNode } from '#client/editor/features/links/note-link-node';
import { $getNoteChecked } from '#client/editor/features/list-types/checked-state';
import { $hasNoteCheckbox } from '#client/editor/features/list-types/note-marker';
import { $isNoteFolded } from '#client/editor/outline/fold-state';
import { getContentSiblings } from '#client/editor/outline/list-structure';
import { $isNoteBodyNode, isBodyWrapper } from '#client/editor/outline/note-body-node';
import { $resolveRootContentList } from '#client/editor/outline/schema';
import { getNoteBody } from '#client/editor/outline/selection/body-region';
import { getNestedList } from '#client/editor/outline/selection/tree';
import { $getNoteId } from '#client/editor/runtime/note-ids/note-id-state';
import { $getDocumentTextId } from '#client/editor/runtime/note-ids/text-id-state';
import { $readNote, isNumbered } from './outline-tree/read';
import type { Document, TreeNote } from './outline-tree/tree';
import { readDoc } from './outline-tree/yjs';

export interface ExportedDocument {
  tree: Document;
  /** The cache IDs of the notes folded in the editor. */
  folded: string[];
  /** What the tree can't carry, by kind, each a count; a document exports whole without any. */
  unhandled: Record<string, number>;
  /** What the tree drops by design, by kind, each a count. */
  dropped: Record<string, number>;
}

const UNSUPPORTED_FORMATS: TextFormatType[] = ['highlight', 'subscript', 'superscript', 'lowercase', 'uppercase', 'capitalize'];

export function exportEditorDocument(doc: Doc): ExportedDocument {
  return readDoc(doc, () => new Reader().document());
}

class Reader {
  folded: string[] = [];
  unhandled: Record<string, number> = {};
  dropped: Record<string, number> = {};
  cacheIds = new Set<string>();
  read = 0;
  items = 0;

  document(): ExportedDocument {
    const root = $getRoot();
    const list = $resolveRootContentList();
    if (!list && root.getTextContent().trim()) this.count(this.unhandled, 'content outside the outline');
    this.check(root);
    const tree: Document = { id: $getDocumentTextId(root), children: list ? this.notes(list) : [] };
    if (this.read < this.items) this.count(this.unhandled, 'notes the reader drops', this.items - this.read);
    return { tree, folded: this.folded, unhandled: this.unhandled, dropped: this.dropped };
  }

  notes(list: ListNode): TreeNote[] {
    const notes: TreeNote[] = [];
    for (const item of getContentSiblings(list)) {
      const note = this.note(item, list, isNumbered(notes.at(-1)));
      notes.push(note);
      // A body has no children, so notes nested under one read as the notes after it.
      const nested = note.kind === 'body' ? getNestedList(item) : null;
      if (nested) notes.push(...this.notes(nested));
    }
    return notes;
  }

  note(item: ListItemNode, list: ListNode, afterNumber: boolean): TreeNote {
    const note = $readNote(item, list.getListType(), { children: false, afterNumber });
    this.read += 1;
    const cacheId = $getNoteId(item);
    if (cacheId === null) this.count(this.unhandled, 'notes without a note ID');
    else if (this.cacheIds.has(cacheId)) this.count(this.unhandled, 'notes sharing a note ID');
    else this.cacheIds.add(cacheId);
    if (note.kind === 'body') return note;
    // The editor shows a checkbox wherever a note is checked or sits in a check list.
    note.checkbox = $hasNoteCheckbox(item) ? ($getNoteChecked(item) === true ? 'checked' : 'open') : null;
    if ($isNoteFolded(item) && cacheId !== null) this.folded.push(cacheId);
    const body = getNoteBody(item);
    if (body) {
      const plain = body.getChildren().every((child) => $isTextNode(child) && child.getFormat() === 0);
      if (!plain) this.count(this.unhandled, 'bodies with formatting or links');
      if (body.getTextContent()) note.children.push({ kind: 'body', source: body.getTextContent().split('\n'), cacheId: null });
    }
    const nested = getNestedList(item);
    if (nested) note.children.push(...this.notes(nested));
    return note;
  }

  /** Count what the tree can't carry, or drops by design, anywhere under `node`. */
  check(node: LexicalNode, inNote = false) {
    if ($isListItemNode(node) && !isBodyWrapper(node)) {
      const holdsList = node.getChildren().some((child) => $isListNode(child));
      if (!holdsList) this.items += 1;
      else if (node.getChildren().length > 1) this.count(this.unhandled, 'notes holding a list beside their text');
      // eslint-disable-next-line no-restricted-syntax -- Lexical's own flag, which the editor ignores, is what's checked here.
      if (node.getChecked() === true && $getNoteChecked(node) !== true) this.count(this.unhandled, 'notes checked only by Lexical');
    }
    if ($isTextNode(node) && !$isTabNode(node)) {
      if (UNSUPPORTED_FORMATS.some((format) => node.hasFormat(format))) this.count(this.unhandled, 'unsupported formatting');
      if (node.getStyle()) this.count(this.unhandled, 'inline styles');
    } else if ($isLineBreakNode(node) && inNote) {
      this.count(this.unhandled, 'line breaks in notes');
    } else if ($isNoteLinkNode(node)) {
      this.count(this.unhandled, 'note links');
    } else if ($isLinkNode(node)) {
      if ($isAutoLinkNode(node)) this.count(this.dropped, 'autolinks read as links');
      if (node.getTarget() || node.getRel() || node.getTitle()) this.count(this.dropped, 'link targets, rels and titles');
    } else if ($isElementNode(node) && inNote && !$isListNode(node) && !$isListItemNode(node) && !$isNoteBodyNode(node)) {
      this.count(this.unhandled, `${node.getType()} nodes in notes`);
    } else if (!$isElementNode(node) && !$isTabNode(node) && !$isDateNode(node) && !$isLineBreakNode(node)) {
      this.count(this.unhandled, `${node.getType()} nodes`);
    }
    if ($isElementNode(node)) {
      const inside = inNote || ($isListItemNode(node) && !isBodyWrapper(node)) || $isNoteBodyNode(node);
      for (const child of node.getChildren()) this.check(child, inside && !$isListNode(child));
    }
  }

  count(counts: Record<string, number>, kind: string, by = 1) {
    counts[kind] = (counts[kind] ?? 0) + by;
  }
}
