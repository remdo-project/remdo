import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { readDocument } from '../text-format/read';
import { textOf } from '../text-format/write';
import { cacheIdOf, readNotes } from './read-notes';
import { inOrder } from './track';
import type { Document } from './tree';

const NOTEBOOK = 'nb';

interface Case {
  name: string;
  source: string;
  target: string;
  depth: number;
  runs?: boolean;
  read: unknown;
}

/** The document `source` reads as, each note with the cache ID an editor gives it: its ID when it's the first to hold it. */
function seeded(source: string): Document {
  const tree = readDocument(source);
  const taken = new Set(tree.id === null ? [] : [tree.id]);
  inOrder(tree.children).forEach((note, index) => {
    const id = note.kind === 'outline' ? note.id : null;
    note.cacheId = id !== null && !taken.has(id) ? id : `t${index}z`;
    taken.add(note.cacheId);
  });
  return tree;
}

/** `node` as the cases show it: references by README.md, a written ID or cache. */
function shown(node: unknown, ids: Set<string>): unknown {
  const { ref, children, ...rest } = node as { ref: string; children?: unknown[] };
  const local = ref.slice(NOTEBOOK.length);
  return {
    ...rest,
    ref: local === '/README.md' ? 'README.md' : ids.has(local.slice(1)) ? local.slice(1) : 'cache',
    ...(children === undefined ? {} : { children: children.map((child) => shown(child, ids)) }),
  };
}

// Python reads the same cases from notebook files (backend/workspaces/test_read_cases.py).
describe('read', () => {
  const cases = parse(readFileSync('tests/fixtures/note-read/cases.yaml', 'utf8')) as Case[];

  it.each(cases)('$name', ({ source, target, depth, runs, read }) => {
    const tree = seeded(source);
    const cacheId = target === 'README.md' ? null : inOrder(tree.children).find((note) => textOf(note) === target)!.cacheId;
    const ids = new Set([...source.matchAll(/id:: (\w+)/g)].map((match) => match[1]!));
    expect(shown(readNotes(tree, NOTEBOOK, cacheId, { depth, runs }), ids)).toEqual(read);
  });

  it('offers a viewer only Read', () => {
    const read = readNotes(seeded('- a\n'), NOTEBOOK, null, { depth: 1, viewing: true });
    expect([read!.operations, (read as { children: Array<{ operations: string[] }> }).children[0]!.operations]).toEqual([['read'], ['read']]);
  });

  it('resolves a reference to the note with that ID, else the one holding it as its cache ID', () => {
    const tree = seeded('- id:: d0c1\n- a\n    - id:: k3x9\n- b\n    - id:: s5h7\n- c\n    - id:: s5h7\n');
    const [a, b] = inOrder(tree.children);
    expect([cacheIdOf(tree, 'd0c1'), cacheIdOf(tree, 'k3x9'), cacheIdOf(tree, 's5h7'), cacheIdOf(tree, 'none')]).toEqual([null, a!.cacheId, b!.cacheId, undefined]);
  });
});
