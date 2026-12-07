import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { readDocument } from '../text-format/read';
import { textOf } from '../text-format/write';
import type { NoteOperation } from './operations';
import { applyOperations, Refusal } from './operations';
import type { Document, TreeNote } from './tree';

const CASES = 'tests/fixtures/note-operations';
const DOCUMENT = 'README.md';
const NEW = '<new>';

interface Case {
  name: string;
  before: string;
  operations: Array<Record<string, unknown>>;
  after?: string;
  refused?: string;
  results?: Array<Record<string, unknown>>;
}

const inOrder = (notes: readonly TreeNote[]): TreeNote[] =>
  notes.flatMap((note) => [note, ...(note.kind === 'outline' ? inOrder(note.children) : [])]);

const withoutCacheIds = (tree: Document) => JSON.parse(JSON.stringify(tree, (key, value: unknown) => (key === 'cacheId' ? undefined : value))) as unknown;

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

// Python runs the same cases on notebook files (backend/workspaces/test_operation_cases.py).
// Both compare trees here, so cases about the spelling a file keeps pass on their tree alone.
describe.each(readdirSync(CASES).filter((name) => name.endsWith('.yaml')))('%s', (file) => {
  const cases = parse(readFileSync(`${CASES}/${file}`, 'utf8')) as Case[];

  it.each(cases)('$name', ({ before, operations, after, refused, results }) => {
    const { tree, refs } = seeded(before);
    const named = operations.map((operation) => {
      const out: Record<string, unknown> = { ...operation };
      for (const field of ['target', 'parent', 'sibling']) {
        if (typeof operation[field] === 'string') out[field] = operation[field] === DOCUMENT ? null : refs.get(operation[field]);
      }
      return out as unknown as NoteOperation;
    });

    if (refused !== undefined) {
      let refusal: unknown;
      try {
        applyOperations(tree, named);
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(Refusal);
      expect((refusal as Refusal).code).toBe(refused);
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
