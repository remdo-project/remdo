import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { readDocument } from '../text-format/read';
import { textOf } from '../text-format/write';
import type { NoteOperation } from './operations';
import { applyOperations, withoutCacheIds } from './operations';
import { inOrder } from './track';
import type { Document } from './tree';

const CASES = 'tests/fixtures/note-operations';
const DOCUMENT = 'README.md';
const NEW = '<new>';

interface Case {
  name: string;
  before: string;
  operations: Array<Record<string, unknown>>;
  after?: string;
  refused?: string;
  message?: string;
  results?: Array<Record<string, unknown>>;
}

/** The document `text` reads as, each note with a cache ID, and those IDs by each note's text. */
function seeded(text: string): { tree: Document; refs: Map<string, string> } {
  const tree = readDocument(text);
  const refs = new Map<string, string>();
  inOrder(tree.children).forEach((note, index) => {
    note.cacheId = `t${index}z`;
    refs.set(textOf(note), note.cacheId);
  });
  return { tree, refs };
}

// The shared cases name notes by their text, which can't name a missing one.
it('refuses a sibling no note holds as not found, as Python does', () => {
  const insert: NoteOperation = { op: 'insert', parent: null, markdown: '- b', position: 'after', sibling: 'missing' };
  expect(() => applyOperations(seeded('- a\n').tree, [insert])).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
});

it('gives a moved body that joins the body before it as that body, as Python does', () => {
  const { tree, refs } = seeded('- n\n    > a\n- m\n    > b\n');
  const { results } = applyOperations(tree, [{ op: 'move', target: refs.get('b')!, parent: refs.get('n')! }]);
  expect(results).toEqual([{ ref: refs.get('a') }]);
});

// JSON drops an undefined field, so Python never sees one.
it('takes an undefined through on an operation other than Move as none, as Python does', () => {
  const insert = { op: 'insert', parent: null, markdown: '- b', through: undefined } as unknown as NoteOperation;
  expect(applyOperations(seeded('- a\n').tree, [insert]).results).toHaveLength(1);
});

// Python runs the same cases on notebook files (backend/workspaces/test_operation_cases.py).
// Both compare trees here, so cases about the spelling a file keeps pass on their tree alone.
describe.each(readdirSync(CASES).filter((name) => name.endsWith('.yaml')))('%s', (file) => {
  const cases = parse(readFileSync(`${CASES}/${file}`, 'utf8')) as Case[];

  it.each(cases)('$name', ({ before, operations, after, refused, message, results }) => {
    const { tree, refs } = seeded(before);
    const named = operations.map((operation) => {
      const out: Record<string, unknown> = { ...operation };
      for (const field of ['target', 'parent', 'sibling', 'through']) {
        if (typeof operation[field] === 'string') out[field] = operation[field] === DOCUMENT ? null : refs.get(operation[field]);
      }
      return out as unknown as NoteOperation;
    });

    if (refused !== undefined) {
      expect(() => applyOperations(tree, named)).toThrow(expect.objectContaining({ code: refused, ...(message !== undefined && { message }) }));
      return;
    }
    const applied = applyOperations(tree, named);
    const newId = applied.results.find((result) => result.id !== undefined)?.id;
    const expected = readDocument(newId === undefined ? after! : after!.replaceAll(NEW, newId));
    expect(withoutCacheIds(applied.tree)).toEqual(withoutCacheIds(expected));
    (results ?? []).forEach((wanted, index) => {
      expect(applied.results[index]).toMatchObject(wanted);
    });
  });
});

