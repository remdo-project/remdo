import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import type { Document } from './outline-tree/tree';
import { exportEditorDocument } from './editor-export';

// Stored states the editor wrote before later steps changed how it stores notes.
const cases = JSON.parse(readFileSync('tests/fixtures/editor-export/cases.json', 'utf8')) as Array<{ name: string; state: string; tree?: Document; error?: string }>;

describe('exporting an editor document', () => {
  it.each(cases)('$name', ({ state, tree, error }) => {
    const exported = () => exportEditorDocument(Buffer.from(state, 'base64'));

    if (error) expect(exported).toThrow(error);
    else expect(exported()).toEqual(tree);
  });
});
