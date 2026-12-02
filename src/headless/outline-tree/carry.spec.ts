import { describe, expect, it } from 'vitest';
import type { Reading } from './carry';
import type { Body, Document, OutlineNote, TreeNote } from './tree';
import { carryCacheIds } from './carry';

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
const reading = (text: string, tree: Document, lines: (number | null)[]): Reading => ({ text, tree, lines });

/** Each note's cache ID in document order, nested notes after their parent. */
function cacheIds(tree: Document): (string | null)[] {
  const visit = (notes: readonly TreeNote[]): (string | null)[] =>
    notes.flatMap((n) => [n.cacheId, ...(n.kind === 'outline' ? visit(n.children) : [])]);
  return visit(tree.children);
}

describe('carryCacheIds', () => {
  const base = reading('- One\n- Two\n- Three', doc(note('One', 'c1'), note('Two', 'c2'), note('Three', 'c3')), [0, 1, 2]);

  it('keeps an edited note\'s cache ID', () => {
    const next = reading('- One\n- Two, edited\n- Three', doc(note('One'), note('Two, edited'), note('Three')), [0, 1, 2]);

    expect(cacheIds(carryCacheIds(base, next))).toEqual(['c1', 'c2', 'c3']);
  });

  it('keeps the cache ID of a note whose line is rewritten in place', () => {
    const next = reading('- One\n- Unrelated\n- Three', doc(note('One'), note('Unrelated'), note('Three')), [0, 1, 2]);

    expect(cacheIds(carryCacheIds(base, next))).toEqual(['c1', 'c2', 'c3']);
  });

  it('gives an inserted note no cache ID and keeps those after it', () => {
    const next = reading('- One\n- New\n- Two\n- Three', doc(note('One'), note('New'), note('Two'), note('Three')), [0, 1, 2, 3]);

    expect(cacheIds(carryCacheIds(base, next))).toEqual(['c1', null, 'c2', 'c3']);
  });

  it('pairs no lines where more were added than removed', () => {
    const next = reading('- One\n- X\n- Y\n- Three', doc(note('One'), note('X'), note('Y'), note('Three')), [0, 1, 2, 3]);

    expect(cacheIds(carryCacheIds(base, next))).toEqual(['c1', null, null, 'c3']);
  });

  it('keeps a moved note\'s cache ID when its line moves unchanged', () => {
    const next = reading('- Two\n- Three\n- One', doc(note('Two'), note('Three'), note('One')), [0, 1, 2]);

    expect(cacheIds(carryCacheIds(base, next))).toEqual(['c2', 'c3', 'c1']);
  });

  it('keeps cache IDs of a note indented under its sibling, and of its children', () => {
    const before = reading(
      '- One\n- Two\n    - Child',
      doc(note('One', 'c1'), note('Two', 'c2', [note('Child', 'c3')])),
      [0, 1, 2],
    );
    const next = reading(
      '- One\n    - New\n    - Two\n        - Child',
      doc(note('One', null, [note('New'), note('Two', null, [note('Child')])])),
      [0, 1, 2, 3],
    );

    expect(cacheIds(carryCacheIds(before, next))).toEqual(['c1', null, 'c2', 'c3']);
  });

  it('keeps the cache ID of a note moved unchanged to another depth', () => {
    const before = reading('- One\n    - Child\n- Two', doc(note('One', 'c1', [note('Child', 'c2')]), note('Two', 'c3')), [0, 1, 2]);
    const next = reading('- One\n- Two\n- Child', doc(note('One'), note('Two'), note('Child')), [0, 1, 2]);

    expect(cacheIds(carryCacheIds(before, next))).toEqual(['c1', 'c3', 'c2']);
  });

  it('keeps the cache ID of a note edited past its first line', () => {
    const before = reading('- Hello\n  world\n- Two', doc(note('Hello world', 'c1'), note('Two', 'c2')), [0, 2]);
    const next = reading('- Hello\n  earth\n- Two', doc(note('Hello earth'), note('Two')), [0, 2]);

    expect(cacheIds(carryCacheIds(before, next))).toEqual(['c1', 'c2']);
  });

  it('carries a cache ID only to a note of the same kind', () => {
    const before = reading('- One\n    > Details', doc(note('One', 'c1', [body('Details', 'c2')])), [0, 1]);
    const next = reading('- One\n    - Details', doc(note('One', null, [note('Details')])), [0, 1]);

    expect(cacheIds(carryCacheIds(before, next))).toEqual(['c1', null]);
  });

  it('gives each cache ID to one note when a line is duplicated', () => {
    const next = reading('- One\n- One\n- Two\n- Three', doc(note('One'), note('One'), note('Two'), note('Three')), [0, 1, 2, 3]);

    const ids = cacheIds(carryCacheIds(base, next));

    expect(ids.filter((id) => id === 'c1')).toHaveLength(1);
    expect(ids.slice(2)).toEqual(['c2', 'c3']);
  });
});
