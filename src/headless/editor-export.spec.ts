import { $createAutoLinkNode, $createLinkNode } from '@lexical/link';
import { $createListItemNode, $createListNode } from '@lexical/list';
import type { ListItemNode, ListType } from '@lexical/list';
import { $createLineBreakNode, $createTextNode, $getRoot, $setState } from 'lexical';
import type { TextNode } from 'lexical';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { $createNoteLinkNode } from '#client/editor/features/links/note-link-node';
import { $setNoteCheckedRaw } from '#client/editor/features/list-types/checked-state';
import { markerState } from '#client/editor/features/list-types/note-marker';
import { $addNoteBody } from '#client/editor/features/note-body/note-body-ops';
import { $setNoteFolded } from '#client/editor/outline/fold-state';
import { $getOrCreateChildList } from '#client/editor/outline/list-structure';
import { noteIdState } from '#client/editor/runtime/note-ids/note-id-state';
import { updateDoc } from './outline-tree/yjs';
import { exportEditorDocument } from './editor-export';

let ids = 0;

function $note(text: string, fields: { checked?: boolean; marker?: string } = {}): ListItemNode {
  const item = $createListItemNode();
  ids += 1;
  $setState(item, noteIdState, `n${ids}`);
  item.append($createTextNode(text));
  if (fields.checked) $setNoteCheckedRaw(item, true);
  if (fields.marker) $setState(item, markerState, fields.marker);
  return item;
}

function editorDocument(build: (list: (type: ListType, ...items: ListItemNode[]) => void) => void): Y.Doc {
  ids = 0;
  const doc = new Y.Doc();
  updateDoc(doc, () => {
    $getRoot().clear();
    build((type, ...items) => $getRoot().append($createListNode(type).append(...items)));
  });
  return doc;
}

const outline = (text: string, fields: Record<string, unknown> = {}) => ({
  kind: 'outline', marker: { kind: 'bullet' }, checkbox: null, name: null,
  runs: [{ kind: 'text', text, marks: [] }], id: null, children: [], ...fields,
});

describe('exporting an editor document', () => {
  it('reads notes without a marker of their own by their list\'s type', () => {
    const doc = editorDocument((list) => list('check', $note('open'), $note('done', { checked: true })));

    const { tree, unhandled } = exportEditorDocument(doc);

    expect(tree.children).toMatchObject([outline('open', { checkbox: 'open' }), outline('done', { checkbox: 'checked' })]);
    expect(unhandled).toEqual({});
  });

  it('numbers the notes of a numbered list', () => {
    const doc = editorDocument((list) => list('number', $note('one'), $note('two')));

    expect(exportEditorDocument(doc).tree.children).toMatchObject([
      outline('one', { marker: { kind: 'number', start: null } }),
      outline('two', { marker: { kind: 'number', start: null } }),
    ]);
  });

  it('gives a checked note the checkbox the editor shows for it', () => {
    const doc = editorDocument((list) => list('bullet', $note('checked', { checked: true }), $note('plain')));

    expect(exportEditorDocument(doc).tree.children).toMatchObject([
      outline('checked', { checkbox: 'checked' }),
      outline('plain', { checkbox: null }),
    ]);
  });

  it('gives a note with its own marker in a check list the checkbox the editor shows', () => {
    const doc = editorDocument((list) => list('check', $note('marked', { marker: 'bullet' })));

    expect(exportEditorDocument(doc).tree.children).toMatchObject([outline('marked', { checkbox: 'open' })]);
  });

  it('reads a note\'s body as plain text before its children', () => {
    const doc = editorDocument((list) => {
      const note = $note('note');
      list('bullet', note);
      $getOrCreateChildList(note).append($note('child'));
      $addNoteBody(note).append($createTextNode('a body'));
    });

    const { tree, unhandled } = exportEditorDocument(doc);

    expect(tree.children).toMatchObject([
      outline('note', { children: [{ kind: 'body', source: ['a body'] }, outline('child')] }),
    ]);
    expect(unhandled).toEqual({});
  });

  it('reads a body\'s line breaks as its lines', () => {
    const doc = editorDocument((list) => {
      const note = $note('note');
      list('bullet', note);
      $addNoteBody(note).append($createTextNode('one'), $createLineBreakNode(), $createTextNode('two'));
    });

    const { tree, unhandled } = exportEditorDocument(doc);

    expect(tree.children).toMatchObject([outline('note', { children: [{ kind: 'body', source: ['one', 'two'] }] })]);
    expect(unhandled).toEqual({});
  });

  it('records the notes the editor folds', () => {
    const doc = editorDocument((list) => {
      const folded = $note('folded');
      list('bullet', folded);
      $getOrCreateChildList(folded).append($note('hidden'));
      $setNoteFolded(folded, true);
    });

    expect(exportEditorDocument(doc).folded).toEqual(['n1']);
  });

  it('counts what the tree can\'t carry', () => {
    const doc = editorDocument((list) => {
      const highlighted = $note('marked');
      (highlighted.getFirstChildOrThrow() as TextNode).toggleFormat('highlight');
      const broken = $note('one');
      broken.append($createLineBreakNode(), $createTextNode('two'));
      const linked = $note('');
      linked.append($createNoteLinkNode({ docId: 'doc', noteId: 'note' }).append($createTextNode('there')));
      list('bullet', highlighted, broken, linked);
    });

    expect(exportEditorDocument(doc).unhandled).toEqual({
      'unsupported formatting': 1,
      'line breaks in notes': 1,
      'note links': 1,
    });
  });

  it('counts link details the tree drops', () => {
    const doc = editorDocument((list) => {
      const linked = $note('');
      linked.append(
        $createLinkNode('https://example.com', { target: '_blank' }).append($createTextNode('site')),
        $createAutoLinkNode('https://example.org').append($createTextNode('https://example.org')),
      );
      list('bullet', linked);
    });

    const { dropped, unhandled } = exportEditorDocument(doc);

    expect(dropped).toEqual({ 'link targets, rels and titles': 1, 'autolinks read as links': 1 });
    expect(unhandled).toEqual({});
  });
});
