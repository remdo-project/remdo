import { describe, expect, it } from 'vitest';
import type { Document, OutlineNote, TreeNote } from '../../../../headless/outline-tree/tree';
import type { Reading } from './carry-identity';
import { carryIdentity, droppedIds, mapLines } from './carry-identity';

function note(text: string, cacheId: string | null = null, children: TreeNote[] = [], id: string | null = null): OutlineNote {
  return {
    kind: 'outline',
    marker: { kind: 'bullet' },
    checkbox: null,
    name: null,
    runs: [{ kind: 'text', text, marks: [] }],
    id,
    cacheId,
    children,
  };
}

const doc = (...children: TreeNote[]): Document => ({ id: null, children });
const reading = (text: string, tree: Document, lines: number[]): Reading => ({ text, tree, lines });
const cacheIds = (tree: Document) => tree.children.map((child) => child.cacheId);

describe('mapLines', () => {
  it('pairs equal lines and lines edited in place, but not lines inserted', () => {
    const map = mapLines(['a', 'b', 'c'], ['a', 'x', 'new', 'c']);

    expect(map.get(0)).toBe(0);
    expect(map.get(3)).toBe(2);
    // One line removed and two added: neither is an edit of the other.
    expect(map.has(1)).toBe(false);
    expect(map.has(2)).toBe(false);
  });

  it('pairs a line edited between unchanged ones', () => {
    expect([...mapLines(['a', 'b', 'c'], ['a', 'B!', 'c'])].sort()).toEqual([[0, 0], [1, 1], [2, 2]]);
  });
});

describe('carryIdentity', () => {
  const base = reading('- One\n- Two\n- Three', doc(note('One', 'c1'), note('Two', 'c2'), note('Three', 'c3')), [0, 1, 2]);

  it('keeps an edited note\'s cache ID, so Apply updates it rather than recreating it', () => {
    const next = reading('- One\n- Two, edited\n- Three', doc(note('One'), note('Two, edited'), note('Three')), [0, 1, 2]);

    expect(cacheIds(carryIdentity(base, next, base.tree))).toEqual(['c1', 'c2', 'c3']);
  });

  it('keeps cache IDs of notes after an inserted one, and gives the inserted one none', () => {
    const next = reading('- One\n- New\n- Two\n- Three', doc(note('One'), note('New'), note('Two'), note('Three')), [0, 1, 2, 3]);

    expect(cacheIds(carryIdentity(base, next, base.tree))).toEqual(['c1', null, 'c2', 'c3']);
  });

  it('keeps a moved note\'s cache ID when its line moves unchanged', () => {
    const next = reading('- Two\n- Three\n- One', doc(note('Two'), note('Three'), note('One')), [0, 1, 2]);

    expect(cacheIds(carryIdentity(base, next, base.tree))).toEqual(['c2', 'c3', 'c1']);
  });

  it('takes the live text of notes the source left alone, and the source\'s text of edited ones', () => {
    const before = reading('- One\n- Two', doc(note('One', 'c1'), note('Two', 'c2')), [0, 1]);
    const next = reading('- One\n- Two!', doc(note('One'), note('Two!')), [0, 1]);
    const live = doc(note('One, typed by a collaborator', 'c1'), note('Two', 'c2'));

    const merged = carryIdentity(before, next, live);

    expect(merged.children.map((child) => child.kind === 'outline' && child.runs)).toEqual([
      [{ kind: 'text', text: 'One, typed by a collaborator', marks: [] }],
      [{ kind: 'text', text: 'Two!', marks: [] }],
    ]);
  });

  it('takes the source\'s text of a note edited past its first line', () => {
    const before = reading('- Hello\n  world\n- Two', doc(note('Hello world', 'c1'), note('Two', 'c2')), [0, 2]);
    const next = reading('- Hello\n  earth\n- Two', doc(note('Hello earth'), note('Two')), [0, 2]);

    const merged = carryIdentity(before, next, before.tree);

    expect(merged.children[0]).toMatchObject({ cacheId: 'c1', runs: [{ kind: 'text', text: 'Hello earth', marks: [] }] });
  });
});

describe('droppedIds', () => {
  it('names written IDs the edit removes', () => {
    expect(droppedIds(doc(note('A', null, [], 'k3x9'), note('B', null, [], 'p0q1')), doc(note('B', null, [], 'p0q1')))).toEqual(['k3x9']);
  });

  it('names the document\'s own written ID when the edit removes it', () => {
    expect(droppedIds({ id: 'd0c1', children: [] }, doc())).toEqual(['d0c1']);
  });
});
