import type { Document, TreeNote } from '../../../../headless/outline-tree/tree';

/** A document's text with its tree and, in document order, each note's first line. */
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

/** Each note's first line, by note, when the tree and its lines list the same notes. */
function linesByNote(reading: Reading): Map<TreeNote, number> {
  const notes = inOrder(reading.tree.children);
  const result = new Map<TreeNote, number>();
  if (notes.length !== reading.lines.length) return result;
  notes.forEach((note, index) => {
    const line = reading.lines[index];
    if (line !== null && line !== undefined) result.set(note, line);
  });
  return result;
}

/** Each note's own lines, from its first line to the next note's, without trailing blank lines. */
function ownLines(byNote: Map<TreeNote, number>, lines: readonly string[]): Map<TreeNote, string> {
  const starts = [...byNote];
  return new Map(starts.map(([note, start], index) => {
    const own = lines.slice(start, starts[index + 1]?.[1] ?? lines.length);
    while (own.length > 1 && own.at(-1)!.trim() === '') own.pop();
    return [note, own.join('\n')];
  }));
}

// Beyond this many changed lines the diff gives up, leaving notes to Apply's content matching.
const MAX_DIFF_CELLS = 4_000_000;

/**
 * For each new line, the old line it continues: lines equal in both, and lines edited in place,
 * paired by position between equal ones when as many were removed as added.
 */
export function mapLines(before: readonly string[], after: readonly string[]): Map<number, number> {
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
    if (index !== null && from !== undefined && from !== null && line.trim() !== '') map.set(index, from);
  }
  return map;
}

/**
 * `next`'s tree for Apply. A note whose first line continues a note's first line in `base` takes
 * that note's cache ID, so Apply updates it in place instead of recreating it; an outline note
 * whose lines are unchanged also takes its `live` content, so a collaborator's typing since `base`
 * survives.
 */
export function carryIdentity(base: Reading, next: Reading, live: Document): Document {
  const tree = structuredClone(next.tree);
  const baseLines = linesByNote(base);
  const baseNotes = new Map<number, TreeNote>();
  for (const [note, line] of baseLines) baseNotes.set(line, note);
  const liveNotes = new Map<string, TreeNote>();
  for (const note of inOrder(live.children)) if (note.cacheId !== null) liveNotes.set(note.cacheId, note);
  const before = base.text.split('\n');
  const after = next.text.split('\n');
  const lineMap = mapLines(before, after);
  const nextLines = linesByNote({ ...next, tree });
  const baseOwn = ownLines(baseLines, before);
  const nextOwn = ownLines(nextLines, after);
  const claimed = new Set<string>();
  for (const note of inOrder(tree.children)) {
    const line = nextLines.get(note);
    const from = line === undefined ? undefined : lineMap.get(line);
    const old = from === undefined ? undefined : baseNotes.get(from);
    if (line === undefined || from === undefined || old?.kind !== note.kind || old.cacheId === null || claimed.has(old.cacheId)) continue;
    claimed.add(old.cacheId);
    note.cacheId = old.cacheId;
    const current = liveNotes.get(old.cacheId);
    if (note.kind !== 'outline' || current?.kind !== 'outline' || baseOwn.get(old) !== nextOwn.get(note)) continue;
    note.marker = current.marker;
    note.checkbox = current.checkbox;
    note.name = current.name;
    note.runs = current.runs;
  }
  return tree;
}

/** Written IDs `base` holds that `next` doesn't, which an edit drops along with every link to them. */
export function droppedIds(base: Document, next: Document): string[] {
  const ids = (document: Document) => [
    document.id,
    ...inOrder(document.children).map((note) => (note.kind === 'outline' ? note.id : null)),
  ].filter((id) => id !== null);
  const kept = new Set(ids(next));
  return ids(base).filter((id) => !kept.has(id));
}
