import type { Document, TreeNote } from './tree';
import { contentKey } from './apply';

const inOrder = (notes: readonly TreeNote[]): TreeNote[] =>
  notes.flatMap((note) => [note, ...(note.kind === 'outline' ? inOrder(note.children) : [])]);

// Past this many cells, comparing the changed middle would cost too much memory per edit.
const MAX_DIFF_CELLS = 4_000_000;

function uniqueUnpaired(keys: readonly string[], paired: (index: number) => boolean): Map<string, number | null> {
  const unique = new Map<string, number | null>();
  keys.forEach((key, index) => {
    if (!paired(index)) unique.set(key, unique.has(key) ? null : index);
  });
  return unique;
}

/** For each new note, by position in document order, the old note it continues. */
function pair(before: readonly string[], after: readonly string[]): Map<number, number> {
  const map = new Map<number, number>();
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) {
    map.set(head, head);
    head++;
  }
  let tail = 0;
  while (
    tail < before.length - head && tail < after.length - head
    && before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    map.set(after.length - 1 - tail, before.length - 1 - tail);
    tail++;
  }
  const old = before.slice(head, before.length - tail);
  const cur = after.slice(head, after.length - tail);
  if (old.length * cur.length <= MAX_DIFF_CELLS) {
    const lcs = Array.from({ length: old.length + 1 }, () => new Uint32Array(cur.length + 1));
    for (let i = old.length - 1; i >= 0; i--) {
      for (let j = cur.length - 1; j >= 0; j--) {
        lcs[i]![j] = old[i] === cur[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
      }
    }
    const anchors: [number, number][] = [];
    for (let i = 0, j = 0; i < old.length && j < cur.length;) {
      if (old[i] === cur[j]) anchors.push([i++, j++]);
      else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
      else j++;
    }
    let previous: [number, number] = [-1, -1];
    for (const anchor of [...anchors, [old.length, cur.length] as [number, number]]) {
      const removed = anchor[0] - previous[0] - 1;
      const added = anchor[1] - previous[1] - 1;
      if (removed === added) {
        for (let k = 1; k <= added; k++) map.set(head + previous[1] + k, head + previous[0] + k);
      }
      if (anchor[0] < old.length) map.set(head + anchor[1], head + anchor[0]);
      previous = anchor;
    }
  }
  const paired = new Set(map.values());
  const unpairedOld = uniqueUnpaired(before, (index) => paired.has(index));
  for (const [key, index] of uniqueUnpaired(after, (index) => map.has(index))) {
    const from = unpairedOld.get(key);
    if (index !== null && from !== undefined && from !== null) map.set(index, from);
  }
  return map;
}

/**
 * `next`, read from an edit of the text `base` was written as, with the cache IDs of the notes it
 * continues, as Carry in the architecture's outline tree defines.
 */
export function carryCacheIds(base: Document, next: Document): Document {
  const baseNotes = inOrder(base.children);
  const pairs = pair(baseNotes.map(contentKey), inOrder(next.children).map(contentKey));
  let index = 0;
  const carry = (note: TreeNote): TreeNote => {
    const from = pairs.get(index++);
    const old = from === undefined ? undefined : baseNotes[from];
    const cacheId = old?.kind === note.kind && old.cacheId !== null ? old.cacheId : note.cacheId;
    return note.kind === 'outline' ? { ...note, cacheId, children: note.children.map(carry) } : { ...note, cacheId };
  };
  return { ...next, children: next.children.map(carry) };
}
