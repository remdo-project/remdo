import { describe, expect, it } from 'vitest';
import type { Body, Document, OutlineNote, TreeNote } from './tree';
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

function body(text: string, cacheId: string | null = null): Body {
  return { kind: 'body', blocks: [[{ kind: 'text', text, marks: [] }]], cacheId };
}

const doc = (...children: TreeNote[]): Document => ({ id: null, children });

function cacheIds(tree: Document): (string | null)[] {
  const visit = (notes: readonly TreeNote[]): (string | null)[] =>
    notes.flatMap((n) => [n.cacheId, ...(n.kind === 'outline' ? visit(n.children) : [])]);
  return visit(tree.children);
}

describe('trackCacheIds', () => {
  const base = doc(note('One', 'c1'), note('Two', 'c2'), note('Three', 'c3'));

  it('keeps an edited note\'s cache ID', () => {
    expect(cacheIds(trackCacheIds(base, doc(note('One'), note('Two, edited'), note('Three'))))).toEqual(['c1', 'c2', 'c3']);
  });

  it('keeps the cache ID of a note rewritten in place', () => {
    expect(cacheIds(trackCacheIds(base, doc(note('One'), note('Unrelated'), note('Three'))))).toEqual(['c1', 'c2', 'c3']);
  });

  it('gives an inserted note no cache ID and keeps those after it', () => {
    const next = doc(note('One'), note('New'), note('Two'), note('Three'));

    expect(cacheIds(trackCacheIds(base, next))).toEqual(['c1', null, 'c2', 'c3']);
  });

  it('pairs no notes where more were added than removed', () => {
    const next = doc(note('One'), note('X'), note('Y'), note('Three'));

    expect(cacheIds(trackCacheIds(base, next))).toEqual(['c1', null, null, 'c3']);
  });

  it('keeps a moved note\'s cache ID when it moves unchanged', () => {
    expect(cacheIds(trackCacheIds(base, doc(note('Two'), note('Three'), note('One'))))).toEqual(['c2', 'c3', 'c1']);
  });

  it('keeps the cache IDs of notes swapped unchanged', () => {
    const before = doc(note('A', 'c1'), note('B', 'c2'), note('C', 'c3'), note('D', 'c4'));
    const next = doc(note('D'), note('B'), note('C'), note('A'));

    expect(cacheIds(trackCacheIds(before, next))).toEqual(['c4', 'c2', 'c3', 'c1']);
  });

  it('gives a moved note its own cache ID rather than to a note inserted in its place', () => {
    const before = doc(note('One', 'c1'), note('Two', 'c2'), note('Three', 'c3'), note('Four', 'c4'));
    const next = doc(note('One'), note('New'), note('Three'), note('Four'), note('Two'));

    expect(cacheIds(trackCacheIds(before, next))).toEqual(['c1', null, 'c3', 'c4', 'c2']);
  });

  it('pairs notes rewritten in place by kind', () => {
    const before = doc(note('One', 'c1', [note('Two', 'c2'), body('Details', 'c3')]), note('Four', 'c4'));
    const next = doc(note('One', null, [body('Details, edited'), note('Two, edited')]), note('Four'));

    expect(cacheIds(trackCacheIds(before, next))).toEqual(['c1', 'c3', 'c2', 'c4']);
  });

  it('keeps cache IDs of a note indented under its sibling, and of its children', () => {
    const before = doc(note('One', 'c1'), note('Two', 'c2', [note('Child', 'c3')]));
    const next = doc(note('One', null, [note('New'), note('Two', null, [note('Child')])]));

    expect(cacheIds(trackCacheIds(before, next))).toEqual(['c1', null, 'c2', 'c3']);
  });

  it('keeps the cache ID of a note moved unchanged to another parent', () => {
    const before = doc(note('One', 'c1', [note('Child', 'c2')]), note('Two', 'c3'));
    const next = doc(note('One'), note('Two', null, [note('Child')]));

    expect(cacheIds(trackCacheIds(before, next))).toEqual(['c1', 'c3', 'c2']);
  });

  it('pairs notes by written ID whatever their content', () => {
    const before = doc(note('P', 'p'), { ...note('A', 'foo'), id: 'foo' }, note('B', 'bar'), note('Q', 'q'));
    const next = doc(note('P'), note('B, edited'), { ...note('A, edited'), id: 'foo' }, note('Q'));

    expect(cacheIds(trackCacheIds(before, next))).toEqual(['p', null, 'foo', 'q']);
  });

  it('gives a cache ID only to a note of the same kind', () => {
    const before = doc(note('One', 'c1', [body('Details', 'c2')]));
    const next = doc(note('One', null, [note('Details')]));

    expect(cacheIds(trackCacheIds(before, next))).toEqual(['c1', null]);
  });

  it('gives each cache ID to one note when a note is duplicated', () => {
    const ids = cacheIds(trackCacheIds(base, doc(note('One'), note('One'), note('Two'), note('Three'))));

    expect(ids.filter((id) => id === 'c1')).toHaveLength(1);
    expect(ids.slice(2)).toEqual(['c2', 'c3']);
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
