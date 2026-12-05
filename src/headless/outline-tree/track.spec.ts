import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { readTestDocument } from '#tests-common/test-document';
import type { Document, OutlineNote, TreeNote } from './tree';
import { droppedIds, trackCacheIds } from './track';

function note(text: string, cacheId: string | null = null, children: TreeNote[] = []): OutlineNote {
  return {
    kind: 'outline',
    marker: { kind: 'bullet' },
    checkbox: null,
    name: null,
    runs: [{ kind: 'text', text, marks: [] }],
    id: null,
    cacheId,
    children,
  };
}

const doc = (...children: TreeNote[]): Document => ({ id: null, children });

const inOrder = (notes: readonly TreeNote[]): TreeNote[] =>
  notes.flatMap((n) => [n, ...(n.kind === 'outline' ? inOrder(n.children) : [])]);

const cacheIds = (tree: Document) => inOrder(tree.children).map((n) => n.cacheId);

// The same cases check Python's tracking (test_outline_tree.py).
describe('trackCacheIds', () => {
  interface TrackCase { name: string; base: string; read: string; takes: (number | null)[] }
  const cases = parse(readFileSync('tests/fixtures/outline-tree/track.yaml', 'utf8')) as TrackCase[];

  it.each(cases)('$name', ({ base, read, takes }) => {
    const before = readTestDocument(base).document;
    inOrder(before.children).forEach((child, index) => {
      child.cacheId = (child.kind === 'outline' && child.id) || `n${index}`;
    });
    const ids = cacheIds(before);

    const taken = cacheIds(trackCacheIds(before, readTestDocument(read).document));

    expect(taken.map((id) => (id === null ? null : ids.indexOf(id)))).toEqual(takes);
  });

  it('keeps unchanged notes\' cache IDs between edits too far apart to compare', () => {
    const count = 2100;
    // Every tenth note is empty, so unchanged notes share content too.
    const text = (i: number) => (i % 10 === 5 ? '' : `n${i}`);
    const before = doc(...Array.from({ length: count }, (_, i) => note(text(i), `c${i}`)));
    const next = doc(note('first, edited'), ...Array.from({ length: count - 2 }, (_, i) => note(text(i + 1))), note('last, edited'));

    expect(cacheIds(trackCacheIds(before, next)).slice(1, -1)).toEqual(Array.from({ length: count - 2 }, (_, i) => `c${i + 1}`));
  });
});

describe('droppedIds', () => {
  it('names written IDs the edit removes', () => {
    const written = (text: string, id: string) => ({ ...note(text), id });
    expect(droppedIds(doc(written('A', 'k3x9'), written('B', 'p0q1')), doc(written('B', 'p0q1')))).toEqual(['k3x9']);
  });

  it('names the document\'s own written ID when the edit removes it', () => {
    expect(droppedIds({ id: 'd0c1', children: [] }, doc())).toEqual(['d0c1']);
  });
});
