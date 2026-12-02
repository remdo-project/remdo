import type { Document, TreeNote } from './tree';
import { contentKey } from './apply';

const inOrder = (notes: readonly TreeNote[]): TreeNote[] =>
  notes.flatMap((note) => [note, ...(note.kind === 'outline' ? inOrder(note.children) : [])]);

// Past this many cells, comparing the changed middle would cost too much memory per edit.
const MAX_DIFF_CELLS = 4_000_000;

const range = (start: number, end: number) => Array.from({ length: end - start }, (_, k) => start + k);

function uniqueUnpaired(keys: readonly string[], paired: (index: number) => boolean): Map<string, number | null> {
  const unique = new Map<string, number | null>();
  keys.forEach((key, index) => {
    if (!paired(index)) unique.set(key, unique.has(key) ? null : index);
  });
  return unique;
}

/** For each new note, by position in document order, the old note it continues. */
function pair(before: readonly TreeNote[], after: readonly TreeNote[]): Map<number, number> {
  const oldKeys = before.map(contentKey);
  const newKeys = after.map(contentKey);
  const map = new Map<number, number>();
  let head = 0;
  while (head < oldKeys.length && head < newKeys.length && oldKeys[head] === newKeys[head]) {
    map.set(head, head);
    head++;
  }
  let tail = 0;
  while (
    tail < oldKeys.length - head && tail < newKeys.length - head
    && oldKeys[oldKeys.length - 1 - tail] === newKeys[newKeys.length - 1 - tail]
  ) {
    map.set(newKeys.length - 1 - tail, oldKeys.length - 1 - tail);
    tail++;
  }
  const old = oldKeys.slice(head, oldKeys.length - tail);
  const cur = newKeys.slice(head, newKeys.length - tail);
  const gaps: [oldStart: number, oldEnd: number, newStart: number, newEnd: number][] = [];
  if (old.length > 0 && cur.length > 0 && old.length * cur.length <= MAX_DIFF_CELLS) {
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
      gaps.push([head + previous[0] + 1, head + anchor[0], head + previous[1] + 1, head + anchor[1]]);
      if (anchor[0] < old.length) map.set(head + anchor[1], head + anchor[0]);
      previous = anchor;
    }
  }
  const pairedOld = new Set(map.values());
  const unpairedOld = uniqueUnpaired(oldKeys, (index) => pairedOld.has(index));
  for (const [key, index] of uniqueUnpaired(newKeys, (index) => map.has(index))) {
    const from = unpairedOld.get(key);
    if (index !== null && from !== undefined && from !== null) {
      map.set(index, from);
      pairedOld.add(from);
    }
  }
  // Content matches come first, so a moved note is never displaced by one rewritten in its old place.
  for (const [oldStart, oldEnd, newStart, newEnd] of gaps) {
    for (const kind of ['outline', 'body'] as const) {
      const removed = range(oldStart, oldEnd).filter((i) => !pairedOld.has(i) && before[i]!.kind === kind);
      const added = range(newStart, newEnd).filter((j) => !map.has(j) && after[j]!.kind === kind);
      if (removed.length === added.length) added.forEach((j, k) => map.set(j, removed[k]!));
    }
  }
  return map;
}

/**
 * `next`, read from an edit of the text `base` was written as, with the cache IDs of the notes it
 * continues, as Carry in the architecture's outline tree defines.
 */
export function carryCacheIds(base: Document, next: Document): Document {
  const baseNotes = inOrder(base.children);
  const pairs = pair(baseNotes, inOrder(next.children));
  let index = 0;
  const carry = (note: TreeNote): TreeNote => {
    const from = pairs.get(index++);
    const cacheId = (from === undefined ? null : baseNotes[from]!.cacheId) ?? note.cacheId;
    return note.kind === 'outline' ? { ...note, cacheId, children: note.children.map(carry) } : { ...note, cacheId };
  };
  return { ...next, children: next.children.map(carry) };
}
