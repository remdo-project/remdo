import type { Document, TreeNote } from './tree';

/** A document's text with the tree read from it and, in document order, each note's first line. */
export interface Reading {
  text: string;
  tree: Document;
  lines: (number | null)[];
}

function inOrder(notes: readonly TreeNote[], out: TreeNote[] = []): TreeNote[] {
  for (const note of notes) {
    out.push(note);
    if (note.kind === 'outline') inOrder(note.children, out);
  }
  return out;
}

function notesByFirstLine(reading: Reading): Map<number, TreeNote> {
  const notes = inOrder(reading.tree.children);
  const result = new Map<number, TreeNote>();
  if (notes.length !== reading.lines.length) return result;
  notes.forEach((note, index) => {
    const line = reading.lines[index];
    if (line !== null && line !== undefined) result.set(line, note);
  });
  return result;
}

// Beyond this many changed lines the diff gives up, leaving notes to Apply's content matching.
const MAX_DIFF_CELLS = 4_000_000;

/**
 * For each new line, the old line it continues: lines equal in both, and lines edited in place,
 * paired by position between equal ones when as many were removed as added.
 */
function mapLines(before: readonly string[], after: readonly string[]): Map<number, number> {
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
  if (old.length * cur.length > MAX_DIFF_CELLS) return map;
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
  // A moved line is unpaired on both sides; pair it when its text is unique among those.
  const paired = new Set(map.values());
  const unpairedOld = new Map<string, number | null>();
  before.forEach((line, index) => {
    if (!paired.has(index)) unpairedOld.set(line, unpairedOld.has(line) ? null : index);
  });
  const unpairedNew = new Map<string, number | null>();
  after.forEach((line, index) => {
    if (!map.has(index)) unpairedNew.set(line, unpairedNew.has(line) ? null : index);
  });
  for (const [line, index] of unpairedNew) {
    const from = unpairedOld.get(line);
    if (index !== null && from !== undefined && from !== null && line !== '') map.set(index, from);
  }
  return map;
}

// Re-indenting a note shifts every line of its subtree, which mustn't read as a rewrite.
const unindented = (text: string) => text.split('\n').map((line) => line.replace(/^[ \t]+/, '').trimEnd());

/**
 * `next`'s tree with the cache IDs of the notes it continues from `base`, as Carry in the
 * architecture's outline tree defines.
 */
export function carryCacheIds(base: Reading, next: Reading): Document {
  const tree = structuredClone(next.tree);
  const baseNotes = notesByFirstLine(base);
  const lineMap = mapLines(unindented(base.text), unindented(next.text));
  const claimed = new Set<string>();
  for (const [line, note] of notesByFirstLine({ ...next, tree })) {
    const from = lineMap.get(line);
    const old = from === undefined ? undefined : baseNotes.get(from);
    if (old?.kind !== note.kind || old.cacheId === null || claimed.has(old.cacheId)) continue;
    claimed.add(old.cacheId);
    note.cacheId = old.cacheId;
  }
  return tree;
}
