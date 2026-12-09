import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import type { TextNode } from 'lexical';
import { $createLineBreakNode, $getRoot } from 'lexical';
import { describe, expect, it } from 'vitest';
import { Doc, encodeStateAsUpdate } from 'yjs';
import type { Document } from './outline-tree/tree';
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

  // The text of a one-note document, `ab`, as `change` leaves it.
  function changed(change: (text: TextNode) => void): Uint8Array {
    const doc = new Doc();
    const runs = [{ kind: 'text' as const, text: 'ab', marks: [] }];
    applyTree(doc, { id: null, children: [{ kind: 'outline', marker: { kind: 'bullet' }, checkbox: null, name: null, runs, id: null, cacheId: null, children: [] }] });
    updateDoc(doc, () => change($getRoot().getFirstDescendant() as TextNode));
    return encodeStateAsUpdate(doc);
  }

  it('reads a line break in a note\'s text as a space', () => {
    const exported = exportEditorDocument(changed((text) => text.splitText(1)[0]!.insertAfter($createLineBreakNode())));

    expect(exported.children[0]).toMatchObject({ runs: [{ kind: 'text', text: 'a b', marks: [] }] });
  });

  it('fails on text the format can\'t hold', () => {
    expect(() => exportEditorDocument(changed((text) => text.setStyle('color: red')))).toThrow('An editor document holds an unsupported text node.');
  });
});
