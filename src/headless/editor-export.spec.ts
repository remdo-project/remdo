import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import type { ListItemNode, ListNode } from '@lexical/list';
import type { TextNode } from 'lexical';
import { $createTextNode, $getRoot } from 'lexical';
import { describe, expect, it } from 'vitest';
import { Doc, encodeStateAsUpdate } from 'yjs';
import { $createNoteLinkNode } from '#client/editor/features/links/note-link-node';
import type { Document, Run } from './outline-tree/tree';
import { applyTree, updateDoc } from './outline-tree/yjs';
import { exportEditorDocument } from './editor-export';

// Stored states the editor wrote before later steps changed how it stores notes.
const cases = JSON.parse(readFileSync('tests/fixtures/editor-export/cases.json', 'utf8')) as Array<{ name: string; state: string; tree?: Document; error?: string }>;

describe('exporting an editor document', () => {
  it.each(cases)('$name', ({ state, tree, error }) => {
    const exported = () => exportEditorDocument(Buffer.from(state, 'base64'));

    if (error) expect(exported).toThrow(error);
    else expect(exported()).toEqual(tree);
  });

  function noteState(runs: Run[], edit?: (item: ListItemNode) => void): Uint8Array {
    const doc = new Doc();
    applyTree(doc, { id: null, children: [{ kind: 'outline', marker: { kind: 'bullet' }, checkbox: null, name: null, runs, id: null, cacheId: null, children: [] }] });
    if (edit) updateDoc(doc, () => edit(($getRoot().getFirstChildOrThrow() as ListNode).getFirstChildOrThrow() as ListItemNode));
    return encodeStateAsUpdate(doc);
  }

  it('reads a line break in a note\'s text as a space', () => {
    const exported = exportEditorDocument(noteState([{ kind: 'text', text: 'a\nb', marks: [] }]));

    expect(exported.children[0]).toMatchObject({ runs: [{ kind: 'text', text: 'a b', marks: [] }] });
  });

  it('fails on text the format can\'t hold', () => {
    const state = noteState([{ kind: 'text', text: 'ab', marks: [] }], (item) => (item.getFirstChildOrThrow() as TextNode).setStyle('color: red'));

    expect(() => exportEditorDocument(state)).toThrow('An editor document holds an unsupported text node.');
  });

  // Editors once left out the document of a link to a note in the same document.
  it('fails on a note link without its document', () => {
    const state = noteState([{ kind: 'text', text: 'ab', marks: [] }], (item) => {
      const link = $createNoteLinkNode({ docId: 'doc', noteId: 'note' }).append($createTextNode('link'));
      item.append(link);
      link.getWritable().__docId = undefined;
    });

    expect(() => exportEditorDocument(state)).toThrow('An editor document holds an unsupported note-link node.');
  });
});
