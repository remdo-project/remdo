import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { Doc, encodeStateAsUpdate } from 'yjs';
import type { Document, TreeNote } from './outline-tree/tree';
import { applyTree } from './outline-tree/yjs';
import { exportEditorDocument } from './editor-export';

// Stored states the editor wrote before later steps changed how it stores notes.
const cases = JSON.parse(readFileSync('tests/fixtures/editor-export/cases.json', 'utf8')) as Array<{ name: string; state: string; tree?: Document; error?: string }>;

describe('exporting an editor document', () => {
  it.each(cases)('$name', ({ state, tree, error }) => {
    const exported = () => exportEditorDocument(Buffer.from(state, 'base64'));

    if (error) expect(exported).toThrow(error);
    else expect(exported()).toEqual(tree);
  });

  it('names where a refused note sits', () => {
    const note = (text: string, cacheId: string, children: TreeNote[] = []): TreeNote => ({
      kind: 'outline', marker: { kind: 'bullet' }, checkbox: null, name: null,
      runs: [{ kind: 'text', text, marks: [] }], id: null, cacheId, children,
    });
    // applyTree writes a body as a block note, which editor documents never held.
    const body: TreeNote = { kind: 'body', blocks: [[{ kind: 'text', text: 'body', marks: [] }]], cacheId: 'n4' };
    const doc = new Doc();
    applyTree(doc, { id: null, children: [note('a', 'n1'), note('b', 'n2', [note('c', 'n3'), body])] });

    expect(() => exportEditorDocument(encodeStateAsUpdate(doc))).toThrow(
      'An editor document holds a block or verbatim note at note 2.2 (note ID n4).',
    );
  });
});
