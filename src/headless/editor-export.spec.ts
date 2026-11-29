import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import type { ExportedDocument } from './editor-export';
import { exportEditorDocument } from './editor-export';

// Stored states the editor wrote before the migration's later steps changed how it stores notes.
const cases = JSON.parse(readFileSync('tests/fixtures/editor-export/cases.json', 'utf8')) as Array<ExportedDocument & { name: string; state: string }>;

describe('exporting an editor document', () => {
  it.each(cases)('$name', ({ state, tree, unhandled, dropped }) => {
    expect(exportEditorDocument(Buffer.from(state, 'base64'))).toEqual({ tree, unhandled, dropped });
  });
});
