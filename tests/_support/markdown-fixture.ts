import { IS_BOLD, IS_CODE, IS_ITALIC, IS_STRIKETHROUGH, IS_UNDERLINE } from 'lexical';
import type { SerializedEditorState, SerializedLexicalNode } from 'lexical';
import type { Token } from 'markdown-it';

import { transformSerializedEditorState } from '#client/editor/runtime/serialized-editor-state';
import type { SerializedNoteListItemNode } from '#client/editor/runtime/serialized-note-types';
import { normalizeNoteId } from '#domain/notes/ids';
import { parseDocumentRef } from '#document-routes';
import { restoreEditorStateDefaults } from '#tools/editor-state-defaults';
import type { MarkdownItem, MarkdownNote } from './markdown-outline';
import { readBodyBlocks, readMarkdownOutline } from './markdown-outline';
import { assignIds } from './outline';

/** A node as the builder writes it, before restoreEditorStateDefaults fills in Lexical's defaults. */
interface UnfilledNode {
  type: string;
  [key: string]: unknown;
}

export function buildFixtureState(source: string): SerializedEditorState {
  const { notes, items, selection } = readMarkdownOutline(source);
  if (selection) throw new Error('A fixture holds no selection.');
  const ids = assignIds(notes);
  const list = (siblings: MarkdownNote[], depth: number): UnfilledNode => {
    const kind = listKind(siblings, items);
    const children: UnfilledNode[] = [];
    let value = 1;
    for (const note of siblings) {
      const item = items.get(note)!;
      if (note.folded && !note.children) throw new Error(`Only a note with children folds; "${note.text}" has none.`);
      children.push({
        type: 'listitem',
        noteId: ids.get(note)!,
        value,
        indent: depth,
        marker: kind === 'number' ? 'number' : 'bullet',
        ...(item.checkbox && { checkbox: true }),
        ...(note.checked && { checkState: true }),
        ...(note.folded && { folded: true }),
        children: inlineNodes(item.inline ?? []),
      });
      value += 1;
      if (note.children || item.bodySource) {
        const nested = list(note.children ?? [], depth + 1);
        if (item.bodySource) {
          // A body is a `block` item, first among its note's children, holding its Markdown source.
          (nested.children as UnfilledNode[]).unshift({
            type: 'listitem',
            noteId: `${ids.get(note)!.slice(0, 16)}Body`,
            value: 1,
            indent: depth + 1,
            marker: 'block',
            children: readBodyBlocks(item.bodySource).flatMap((block, index) => [
              ...(index > 0 ? [{ type: 'linebreak' }, { type: 'linebreak' }] : []),
              ...('verbatim' in block ? sourceNodes(block.verbatim) : inlineNodes(block.inline)),
            ]),
          });
        }
        children.push({
          type: 'listitem',
          value,
          indent: depth,
          children: [nested],
        });
      }
    }
    return {
      type: 'list',
      listType: 'bullet',
      tag: 'ul',
      children,
    };
  };
  const root = { type: 'root', children: notes.length > 0 ? [list(notes, 0)] : [] };
  return restoreEditorStateDefaults({ root } as unknown as SerializedEditorState);
}

const MARK_FORMATS = new Map([['strong', IS_BOLD], ['em', IS_ITALIC], ['s', IS_STRIKETHROUGH]]);

function inlineNodes(tokens: Token[]): UnfilledNode[] {
  const top: UnfilledNode[] = [];
  let target = top;
  const marks: number[] = [];
  const pushText = (text: string, extra = 0) => {
    if (!text) return;
    const format = marks.reduce((all, mark) => all | mark, extra);
    const previous = target.at(-1);
    // Lexical merges neighbouring text nodes of one format, so the built state does too.
    if (previous?.type === 'text' && (previous.format ?? 0) === format) previous.text += text;
    else target.push({ type: 'text', text, ...(format !== 0 && { format }) });
  };
  for (const token of tokens) {
    const mark = token.type === 'html_inline' ? IS_UNDERLINE : MARK_FORMATS.get(token.type.replace(/_(?:open|close)$/, ''));
    if (mark !== undefined) {
      const opens = token.type === 'html_inline' ? token.content === '<u>' : token.nesting === 1;
      if (opens) marks.push(mark);
      else if (marks.includes(mark)) marks.splice(marks.lastIndexOf(mark), 1);
      else throw new Error('Fixture note text closes </u> before opening it.');
    } else if (token.type === 'code_inline') {
      pushText(token.content, IS_CODE);
    } else if (token.type === 'text') {
      pushText(token.content);
    } else if (token.type === 'softbreak') {
      pushText(' ');
    } else if (token.type === 'hardbreak') {
      target.push({ type: 'linebreak' });
    } else if (token.type === 'link_open') {
      const link = linkNode(String(token.attrGet('href') ?? ''));
      top.push(link);
      // A date's label is derived from its date, so its text goes nowhere.
      target = (link.children as UnfilledNode[] | undefined) ?? [];
    } else if (token.type === 'link_close') {
      target = top;
    } else {
      throw new Error(`Fixture note text can't hold ${token.type} yet.`);
    }
  }
  if (marks.includes(IS_UNDERLINE)) throw new Error('Fixture note text opens <u> without closing it.');
  return top;
}

function sourceNodes(text: string): UnfilledNode[] {
  return text.split('\n').flatMap((line, index) => [...(index > 0 ? [{ type: 'linebreak' }] : []), ...(line ? [{ type: 'body-source', text: line }] : [])]);
}

function linkNode(href: string): UnfilledNode {
  const date = /^date:(\d{4}-\d{2}-\d{2})$/.exec(href);
  if (date) return { type: 'date', isoDate: date[1] };
  const target = /^note:(.+)$/.exec(href)?.[1] ?? '';
  const ref = target.includes('_') ? parseDocumentRef(target) : { docId: null, noteId: normalizeNoteId(target) };
  if (!ref?.noteId) {
    throw new Error(`Fixture links point to note:<id>, note:<documentId>_<id> or date:<YYYY-MM-DD>, not ${href}.`);
  }
  return { type: 'note-link', noteId: ref.noteId, ...(ref.docId !== null && { docId: ref.docId }), children: [] };
}

function listKind(notes: MarkdownNote[], items: Map<MarkdownNote, MarkdownItem>): 'bullet' | 'number' | 'check' {
  const listed = notes.map((note) => items.get(note)!);
  const ordered = listed.every((item) => item.ordered);
  if (!ordered && listed.some((item) => item.ordered)) throw new Error('A fixture list is either numbered or not.');
  if (listed[0]?.start !== undefined) throw new Error(`A fixture's numbered list starts at 1, not ${listed[0].start}.`);
  if (!ordered && listed.every((item) => item.checkbox)) return 'check';
  const open = notes.find((note) => items.get(note)!.checkbox && !note.checked);
  if (open) throw new Error(`An open checkbox only fits a check list, where every note has one; "${open.text}" sits elsewhere.`);
  return ordered ? 'number' : 'bullet';
}

type NoteEdit = (note: SerializedNoteListItemNode) => SerializedLexicalNode | SerializedLexicalNode[];

/**
 * Replaces each named note's list item with what its edit returns, in place among its siblings, then fills in
 * the Lexical defaults the edits leave out.
 */
export function editNotes(state: SerializedEditorState, edits: Record<string, NoteEdit>): SerializedEditorState {
  const edited = new Set<string>();
  const result = transformSerializedEditorState(state, (node) => {
    const { children } = node as { children?: SerializedLexicalNode[] };
    if (!children) return node;
    const withEdits: SerializedLexicalNode & { children: SerializedLexicalNode[] } = {
      ...node,
      children: children.flatMap((child) => {
        const { noteId } = child as SerializedNoteListItemNode;
        if (child.type !== 'listitem' || noteId === undefined || !Object.hasOwn(edits, noteId)) return [child];
        edited.add(noteId);
        return edits[noteId]!(child as SerializedNoteListItemNode);
      }),
    };
    return withEdits;
  });
  const missing = Object.keys(edits).filter((noteId) => !edited.has(noteId));
  if (missing.length > 0) throw new Error(`No note ${missing.join(', ')} to edit.`);
  return restoreEditorStateDefaults(result);
}
