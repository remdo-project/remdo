import type { Document, TreeNote } from './tree';
import { contentKey } from './apply';

export const inOrder = (notes: readonly TreeNote[]): TreeNote[] =>
  notes.flatMap((note) => [note, ...(note.kind === 'outline' ? inOrder(note.children) : [])]);

// The changed middle is compared as an old-notes × new-notes table; past this many entries only
// notes with unchanged content keep their cache IDs. It must equal MAX_DIFF_CELLS in
// backend/workspaces/outline_tree.py, so both pair the same notes.
const MAX_DIFF_CELLS = 4_000_000;

const range = (start: number, end: number) => Array.from({ length: end - start }, (_, k) => start + k);

// A written ID names a note whatever its content, so it stands for the note in the comparison.
const key = (note: TreeNote) => (note.kind === 'outline' && note.id !== null ? `id:${note.id}` : contentKey(note));

/** For each new note, by position in document order, the old note it continues. */
function pair(before: readonly TreeNote[], after: readonly TreeNote[]): Map<number, number> {
  const oldKeys = before.map(key);
  const newKeys = after.map(key);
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
    const width = cur.length + 1;
    const lcs = new Uint32Array((old.length + 1) * width);
    for (let i = old.length - 1; i >= 0; i--) {
      for (let j = cur.length - 1; j >= 0; j--) {
        lcs[i * width + j] = old[i] === cur[j]
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
      }
    }
    const anchors: [number, number][] = [];
    for (let i = 0, j = 0; i < old.length && j < cur.length;) {
      if (old[i] === cur[j]) anchors.push([i++, j++]);
      else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) i++;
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
  const unpairedOld = new Map<string, { indexes: number[]; next: number }>();
  oldKeys.forEach((oldKey, index) => {
    if (pairedOld.has(index)) return;
    const same = unpairedOld.get(oldKey);
    if (same) same.indexes.push(index);
    else unpairedOld.set(oldKey, { indexes: [index], next: 0 });
  });
  newKeys.forEach((newKey, index) => {
    const same = map.has(index) ? undefined : unpairedOld.get(newKey);
    const from = same?.indexes[same.next++];
    if (from === undefined) return;
    map.set(index, from);
    pairedOld.add(from);
  });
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
 * continues, as Track in the architecture's outline tree defines.
 */
export function trackCacheIds(base: Document, next: Document): Document {
  const baseNotes = inOrder(base.children);
  const pairs = pair(baseNotes, inOrder(next.children));
  let index = 0;
  const track = (note: TreeNote): TreeNote => {
    const from = pairs.get(index++);
    const cacheId = from === undefined ? null : baseNotes[from]!.cacheId;
    return note.kind === 'outline' ? { ...note, cacheId, children: note.children.map(track) } : { ...note, cacheId };
  };
  return { ...next, children: next.children.map(track) };
}

/** Written IDs `base` holds that `next` doesn't, which an edit drops along with every link to them. */
/** The written IDs a document holds, its own first. */
export const idsOf = (document: Document) => [
  document.id,
  ...inOrder(document.children).map((note) => (note.kind === 'outline' ? note.id : null)),
].filter((id) => id !== null);

export function droppedIds(base: Document, next: Document): string[] {
  const kept = new Set(idsOf(next));
  return idsOf(base).filter((id) => !kept.has(id));
}
