import { describe, expect, it } from 'vitest';
import type { Document, OutlineNote, TreeNote } from '../../../../headless/outline-tree/tree';
import { droppedIds } from './dropped-ids';

function note(text: string, id: string | null = null): OutlineNote {
  return {
    kind: 'outline',
    marker: { kind: 'bullet' },
    checkbox: null,
    name: null,
    runs: [{ kind: 'text', text, marks: [] }],
    id,
    cacheId: null,
    children: [],
  };
}

const doc = (...children: TreeNote[]): Document => ({ id: null, children });

describe('droppedIds', () => {
  it('names written IDs the edit removes', () => {
    expect(droppedIds(doc(note('A', 'k3x9'), note('B', 'p0q1')), doc(note('B', 'p0q1')))).toEqual(['k3x9']);
  });

  it('names the document\'s own written ID when the edit removes it', () => {
    expect(droppedIds({ id: 'd0c1', children: [] }, doc())).toEqual(['d0c1']);
  });
});
