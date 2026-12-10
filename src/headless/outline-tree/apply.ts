import { $getNoteChecked, $setNoteCheckbox, $setNoteCheckedRaw, $setNoteMarker, verbatimState } from '#client/editor/outline/note-state';
import { $createLinkNode, $isLinkNode } from '@lexical/link';
import type { LinkNode } from '@lexical/link';
import type { ListItemNode, ListNode } from '@lexical/list';
import { $createListItemNode, $isListNode } from '@lexical/list';
import type { LexicalNode, NodeKey, TextNode } from 'lexical';
import { $createLineBreakNode, $createTextNode, $getRoot, $getState, $isLineBreakNode, $isTextNode, $setState, TEXT_TYPE_TO_FORMAT } from 'lexical';
import { $createDateNode, $isDateNode } from '#client/editor/features/date/date-node';
import { $createBodySourceNode, $isBodySourceNode } from '#client/editor/outline/body-source-node';
import { linkAttributes } from '#client/editor/features/links/link-attributes';
import {
  $getOrCreateChildList, getChildItems, getNodesForNote, insertAfter, insertBefore, maybeRemoveEmptyWrapper,
} from '#client/editor/outline/list-structure';
import { $normalizeOutlineRoot, $shouldNormalizeOutlineRoot } from '#client/editor/outline/normalization';
import { $requireRootContentList } from '#client/editor/outline/schema';
import { getNestedList, removeNoteSubtree } from '#client/editor/outline/selection/tree';
import { $getNoteId, noteIdState } from '#client/editor/runtime/note-ids/note-id-state';
import { $getDocumentTextId, $hasTextId, $setDocumentTextId, $setHasTextId } from '#client/editor/runtime/note-ids/text-id-state';
import { createUniqueNoteId } from '#domain/notes/ids';
import { $readNote, FORMAT_MARKS, isNumbered } from './read';
import { isPlainText, isSpace, isStruck, joinName, withStrike } from './runs';
import type { Document, OutlineNote, Run, TreeNote } from './tree';

/**
 * Change the editor to hold `document`, matching notes by cache ID, then notes without one by
 * identical content among siblings. Notes already as the tree says, and their unchanged text, are
 * left unwritten. `base`, the tree read from the editor earlier in this update, lets the notes
 * `document` shares with it go unread, as an edit of it shares the notes it leaves. Call inside an
 * editor update.
 */
export function $applyTree(document: Document, base?: Document): void {
  const root = $getRoot();
  if ($getDocumentTextId(root) !== document.id) $setDocumentTextId(root, document.id);
  const normalized = $shouldNormalizeOutlineRoot(root);
  if (normalized) $normalizeOutlineRoot(root);
  const list = $requireRootContentList();
  const live = new Map<string, ListItemNode>();
  const items: ListItemNode[] = [];
  const duplicates: ListItemNode[] = [];
  $forEachNoteAndBody(list, (item) => {
    items.push(item);
    const cacheId = $getNoteId(item);
    if (cacheId === null) return;
    if (live.has(cacheId)) duplicates.push(item);
    else live.set(cacheId, item);
  });
  for (const item of duplicates) $setCacheId(item, createUniqueNoteId(), live);
  const holder = document.id === null ? undefined : live.get(document.id);
  if (holder) $setCacheId(holder, createUniqueNoteId(), live);
  const shared = base && !normalized && duplicates.length === 0 && !holder ? previousSiblings(base.children) : null;
  const matching = $matchByIds(document.children, live, document.id, shared);
  $applyChildren(list, document.children, matching);
  for (const item of items) {
    if (!matching.kept.has(item.getKey()) && item.isAttached()) removeNoteSubtree(item);
  }
}

/**
 * Each note of `notes` and their descendants, with the note before it among its siblings; none
 * when a note has no cache ID, as an unread note couldn't be matched to its item.
 */
function previousSiblings(notes: readonly TreeNote[], found = new Map<TreeNote, TreeNote | undefined>()): Map<TreeNote, TreeNote | undefined> | null {
  for (const [index, note] of notes.entries()) {
    if (note.cacheId === null) return null;
    found.set(note, notes[index - 1]);
    if (note.kind === 'outline' && !previousSiblings(note.children, found)) return null;
  }
  return found;
}

// In document order, so the first of two items holding one cache ID keeps it.
function $forEachNoteAndBody(list: ListNode, visit: (item: ListItemNode) => void) {
  for (const item of getChildItems(list)) {
    visit(item);
    const nested = getNestedList(item);
    if (nested) $forEachNoteAndBody(nested, visit);
  }
}

interface Matching {
  live: Map<string, ListItemNode>;
  /** The document's ID, which counts as its cache ID, so no note holds or claims it. */
  documentId: string | null;
  // Node keys, since a node written during the update is a different object afterwards.
  kept: Set<NodeKey>;
  /** The live note each tree note updates, found by its cache ID or written ID. */
  targets: Map<TreeNote, ListItemNode>;
  /** The tree note each written ID belongs to: the first, in document order, to give it. */
  owners: Map<string, TreeNote>;
  /** The notes the editor already holds as read, each with the note it followed. */
  shared: ReadonlyMap<TreeNote, TreeNote | undefined> | null;
}

/**
 * Match tree notes to the live notes holding their written IDs, then to those holding their cache
 * IDs, each in document order, so a written ID keeps its note and the first tree note giving it
 * takes it.
 */
function $matchByIds(
  notes: readonly TreeNote[], live: Map<string, ListItemNode>, documentId: string | null, shared: Matching['shared'],
): Matching {
  const matching: Matching = { live, documentId, kept: new Set(), targets: new Map(), owners: new Map(), shared };
  const claim = (note: TreeNote, item: ListItemNode | undefined) => {
    if (!item || matching.kept.has(item.getKey()) || matching.targets.has(note)) return;
    matching.kept.add(item.getKey());
    matching.targets.set(note, item);
  };
  const visit = (siblings: readonly TreeNote[], match: (note: TreeNote) => void) => siblings.forEach((note) => {
    match(note);
    if (note.kind === 'outline') visit(note.children, match);
  });
  visit(notes, (note) => {
    if (note.kind !== 'outline' || note.id === null || note.id === documentId || matching.owners.has(note.id)) return;
    matching.owners.set(note.id, note);
    const holder = live.get(note.id);
    if (holder && $hasTextId(holder)) claim(note, holder);
  });
  visit(notes, (note) => claim(note, note.cacheId === null ? undefined : live.get(note.cacheId)));
  return matching;
}

function $setCacheId(item: ListItemNode, cacheId: string, live: Map<string, ListItemNode>) {
  const previous = $getNoteId(item);
  if (previous !== null && live.get(previous)?.is(item)) live.delete(previous);
  $setState(item, noteIdState, cacheId);
  live.set(cacheId, item);
}

/** A written ID claims its value, even from a note holding it only as its cache ID. */
function $claimWrittenId(item: ListItemNode, note: OutlineNote, { live, owners }: Matching) {
  const claims = note.id !== null && owners.get(note.id) === note;
  if (claims && $getNoteId(item) !== note.id) {
    const holder = live.get(note.id!);
    if (holder && !holder.is(item)) $setCacheId(holder, createUniqueNoteId(), live);
    $setCacheId(item, note.id!, live);
  }
  if ($hasTextId(item) !== claims) $setHasTextId(item, claims);
}

function $applyChildren(list: ListNode, notes: readonly TreeNote[], matching: Matching) {
  const { live, documentId, kept, targets } = matching;
  const current = getChildItems(list);
  const position = new Map(current.map((item, index) => [item.getKey(), index]));
  const matched = notes.map((note) => targets.get(note) ?? null);
  $matchByContent(current, position, notes, matched, kept);
  const stay = inPlace(position, matched);
  let previous: ListItemNode | null = null;
  notes.forEach((note, index) => {
    let item = matched[index];
    if (!item) {
      item = $createListItemNode();
      // A cache ID another note holds would duplicate it, so the created note gets a fresh one.
      const free = note.cacheId !== null && note.cacheId !== documentId && !live.has(note.cacheId);
      $setCacheId(item, free ? note.cacheId! : createUniqueNoteId(), live);
      $setNoteMarker(item, markerOf(note));
      kept.add(item.getKey());
      $place(list, previous, [item]);
    } else if (!stay.has(item.getKey())) {
      const from = item.getParent();
      $place(list, previous, getNodesForNote(item));
      if ($isListNode(from)) maybeRemoveEmptyWrapper(from);
    }
    const afterNumber = isNumbered(notes[index - 1]);
    const read = matching.shared?.has(note) === true;
    // A numbered note's marker reads by the note before it.
    if (!read || isNumbered(matching.shared!.get(note)) !== afterNumber) $updateNote(item, note, afterNumber);
    if (note.kind === 'outline' && !read) {
      $claimWrittenId(item, note, matching);
      if (note.children.length > 0) $applyChildren($getOrCreateChildList(item), note.children, matching);
    }
    previous = item;
  });
}

/** What a note says: its kind, name and text, not its marker, checkbox or ID. */
export const contentKey = (note: TreeNote) =>
  JSON.stringify(note.kind === 'body' ? ['body', note.blocks.map((block) => block.map(runKey))] : ['outline', note.name, note.runs.map(runKey)]);

// Fields in a fixed order, so trees built by Python and TypeScript compare alike.
function runKey(run: Run): unknown[] {
  switch (run.kind) {
    case 'text': return ['text', run.text, [...run.marks].sort()];
    case 'link': return ['link', run.href, run.runs.map(runKey)];
    case 'date': return ['date', run.date];
    case 'break': return ['break'];
    case 'verbatim': return ['verbatim', run.text];
    default: return [];
  }
}

/**
 * Give notes without a cache ID, as a tree read from a file has, an unclaimed sibling with the same
 * content, in order. Never by position alone: a note replaced in place must not inherit an ID.
 */
function $matchByContent(
  current: readonly ListItemNode[],
  position: ReadonlyMap<NodeKey, number>,
  notes: readonly TreeNote[],
  matched: (ListItemNode | null)[],
  kept: Set<NodeKey>,
) {
  if (matched.every(Boolean)) return;
  const unclaimed = new Map<string, ListItemNode[]>();
  for (const item of current) {
    if (kept.has(item.getKey())) continue;
    const key = contentKey($readNote(item, { children: false }));
    const same = unclaimed.get(key);
    if (same) same.push(item);
    else unclaimed.set(key, [item]);
  }
  let after = -1;
  notes.forEach((note, index) => {
    const target = matched[index];
    if (target) {
      after = Math.max(after, position.get(target.getKey()) ?? after);
      return;
    }
    const candidates = unclaimed.get(contentKey(note));
    if (!candidates?.length) return;
    const next = candidates.findIndex((item) => position.get(item.getKey())! > after);
    const [match] = candidates.splice(next === -1 ? 0 : next, 1);
    matched[index] = match!;
    kept.add(match!.getKey());
    after = Math.max(after, position.get(match!.getKey())!);
  });
}

/**
 * The targets already in order among a list's items, which needn't move: the longest increasing run
 * of their current positions, since each item is targeted at most once.
 */
function inPlace(position: ReadonlyMap<NodeKey, number>, targets: readonly (ListItemNode | null)[]): Set<NodeKey> {
  const present = targets.filter((item): item is ListItemNode => item !== null && position.has(item.getKey()));
  const tails: number[] = [];
  const previous: number[] = [];
  present.forEach((item, index) => {
    const at = position.get(item.getKey())!;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (position.get(present[tails[middle]!]!.getKey())! < at) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? tails[low - 1]! : -1;
    tails[low] = index;
  });
  const stay = new Set<NodeKey>();
  for (let index = tails.at(-1) ?? -1; index !== -1; index = previous[index]!) stay.add(present[index]!.getKey());
  return stay;
}

function $place(list: ListNode, previous: ListItemNode | null, nodes: LexicalNode[]) {
  const first = list.getFirstChild();
  if (previous) insertAfter(getNodesForNote(previous).at(-1)!, nodes);
  else if (first) insertBefore(first, nodes);
  else list.append(...nodes);
}

export function sameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((key) => Object.hasOwn(b, key) && sameJson((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

// A note's IDs are claimed apart from its content.
const own = (note: TreeNote) => (note.kind === 'outline' ? { ...note, cacheId: null, id: null, children: [] } : { ...note, cacheId: null });

function $updateNote(item: ListItemNode, note: TreeNote, afterNumber: boolean) {
  const current = $readNote(item, { children: false, afterNumber });
  if (sameJson(own(current), own(note))) return;
  $setNoteMarker(item, markerOf(note));
  const outline = note.kind === 'outline' ? note : null;
  // A note without a checkbox whose text is all struck through is checked, its text kept unstruck.
  const struck = outline?.checkbox === null && isStruck(outline.runs);
  $setNoteCheckbox(item, outline !== null && outline.checkbox !== null);
  const checked = outline?.checkbox === 'checked' || struck;
  if (($getNoteChecked(item) === true) !== checked) $setNoteCheckedRaw(item, checked);
  const verbatim = outline?.runs[0]?.kind === 'verbatim';
  if (($getState(item, verbatimState) === true) !== verbatim) $setState(item, verbatimState, verbatim ? true : undefined);
  $spliceContent(item, atomsOf(struck ? { ...outline, runs: withStrike(outline.runs, false) } : note), outline !== null);
}

function markerOf(note: TreeNote): string {
  if (note.kind === 'body') return 'block';
  const { marker } = note;
  if (marker.kind === 'heading') return `heading:${marker.level}`;
  if (marker.kind === 'number') return marker.start === null ? 'number' : `number:${marker.start}`;
  return 'bullet';
}

/** A character of text, or of a body's source text. */
interface Char { kind: 'char'; char: string; format: number; link: string | null; source: boolean }
/** A character of live content, with where it sits. */
interface LiveChar extends Char { node: TextNode; offset: number }
type Atom = Char | LiveChar | { kind: 'break' } | { kind: 'date'; date: string } | { kind: 'other' };

const isLive = (atom: Atom | undefined): atom is LiveChar => atom?.kind === 'char' && 'node' in atom;

const sameStyle = (a: Char, b: Char) => a.format === b.format && a.link === b.link && a.source === b.source;

const FORMAT_BITS = new Map(FORMAT_MARKS.map(([format, mark]) => [mark, TEXT_TYPE_TO_FORMAT[format]]));

function textAtoms(text: string, format = 0, link: string | null = null, source = false): Atom[] {
  return [...text].map((char) => (char === '\n' ? { kind: 'break' } : { kind: 'char', char, format, link, source }));
}

/** The editor content a tree note holds, one atom per character, break or date. */
function atomsOf(note: TreeNote): Atom[] {
  return note.kind === 'body' ? bodyAtoms(note.blocks) : outlineAtoms(note.name, note.runs);
}

function bodyAtoms(blocks: readonly (readonly Run[])[]): Atom[] {
  return blocks.flatMap((block, index) => [
    ...(index > 0 ? [{ kind: 'break' } as const, { kind: 'break' } as const] : []),
    ...(block.length === 1 && block[0]!.kind === 'verbatim' ? textAtoms(block[0]!.text, 0, null, true) : runAtoms(block, null)),
  ]);
}

function outlineAtoms(name: string | null, noteRuns: readonly Run[]): Atom[] {
  const [first] = noteRuns;
  if (first?.kind === 'verbatim') return textAtoms(joinName(name, first.text));
  const runs = [...noteRuns];
  const lead = isPlainText(first) ? first.text : null;
  if (name !== null) {
    if (lead !== null) runs[0] = { kind: 'text', text: `${name}:: ${lead}`, marks: [] };
    else runs.unshift({ kind: 'text', text: runs.length > 0 ? `${name}:: ` : `${name}::`, marks: [] });
  } else if (lead !== null) {
    runs[0] = { kind: 'text', text: joinName(null, lead), marks: [] };
  }
  return runAtoms(runs, null);
}

/**
 * The text the editor shows for an outline note's name and runs, a date as `dateLabel` writes it;
 * backend/workspaces/text_format.py `editor_text` reads notes the same way for search.
 */
export function noteText(name: string | null, runs: readonly Run[], dateLabel: (date: string) => string): string {
  return atomText(outlineAtoms(name, runs), dateLabel);
}

/** The text the editor shows for a body's blocks, as `noteText` does for an outline note. */
export function bodyText(blocks: readonly (readonly Run[])[], dateLabel: (date: string) => string): string {
  return atomText(bodyAtoms(blocks), dateLabel);
}

function atomText(atoms: readonly Atom[], dateLabel: (date: string) => string): string {
  return atoms.map((atom) => {
    switch (atom.kind) {
      case 'char': return atom.char;
      case 'break': return '\n';
      case 'date': return dateLabel(atom.date);
      default: return '';
    }
  }).join('');
}

function runAtoms(runs: readonly Run[], link: string | null): Atom[] {
  return runs.flatMap((run): Atom[] => {
    switch (run.kind) {
      case 'text': return textAtoms(run.text, run.marks.reduce((bits, mark) => bits | FORMAT_BITS.get(mark)!, 0), link);
      case 'link': return runAtoms(run.runs, run.href);
      case 'date': return [{ kind: 'date', date: run.date }];
      case 'break': return [{ kind: 'break' }];
      case 'verbatim': return textAtoms(run.text, 0, link);
      default: return [];
    }
  });
}

/** The atoms of an item's content, each top-level child spanning a contiguous range of them. */
function $liveAtoms(item: ListItemNode): { atoms: Atom[]; owners: number[] } {
  const atoms: Atom[] = [];
  const owners: number[] = [];
  const add = (atom: Atom, owner: number) => {
    atoms.push(atom);
    owners.push(owner);
  };
  const addText = (node: TextNode, owner: number, link: string | null) => {
    let offset = 0;
    for (const char of node.getTextContent()) {
      add({ kind: 'char', char, format: node.getFormat(), link, source: $isBodySourceNode(node), node, offset }, owner);
      offset += char.length;
    }
  };
  item.getChildren().forEach((child, owner) => {
    if ($isTextNode(child)) addText(child, owner, null);
    else if ($isLineBreakNode(child)) add({ kind: 'break' }, owner);
    else if ($isDateNode(child)) add({ kind: 'date', date: child.getIsoDate() }, owner);
    else if ($isLinkNode(child)) {
      for (const inner of child.getChildren()) {
        if ($isTextNode(inner)) addText(inner, owner, child.getURL());
        else add({ kind: 'other' }, owner);
      }
    } else add({ kind: 'other' }, owner);
  });
  return { atoms, owners };
}

function sameAtom(a: Atom, b: Atom): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'char' && b.kind === 'char') return a.char === b.char && sameStyle(a, b);
  if (a.kind === 'date' && b.kind === 'date') return a.date === b.date;
  return a.kind === 'break';
}

// A link's own spaces are its text, as reading keeps them.
const isEdgeSpace = (atom: Atom | undefined) =>
  atom?.kind === 'char' && atom.link === null && isSpace(atom.char) && (atom.format & FORMAT_BITS.get('code')!) === 0;

/**
 * Replace only the atoms that differ. Whitespace at an outline note's edges isn't its text, so the
 * live edges stay as they are around the new text.
 */
function $spliceContent(item: ListItemNode, wanted: Atom[], keepEdges: boolean) {
  const { atoms, owners } = $liveAtoms(item);
  let target = wanted;
  if (keepEdges) {
    let lead = 0;
    while (isEdgeSpace(atoms[lead])) lead += 1;
    let tail = 0;
    while (tail < atoms.length - lead && isEdgeSpace(atoms[atoms.length - 1 - tail])) tail += 1;
    target = [...atoms.slice(0, lead), ...wanted, ...atoms.slice(atoms.length - tail)];
  }
  let start = 0;
  while (start < atoms.length && start < target.length && sameAtom(atoms[start]!, target[start]!)) start += 1;
  let end = 0;
  while (end < atoms.length - start && end < target.length - start
    && sameAtom(atoms[atoms.length - 1 - end]!, target[target.length - 1 - end]!)) end += 1;
  const removed = atoms.slice(start, atoms.length - end);
  const inserted = target.slice(start, target.length - end);
  if (removed.length === 0 && inserted.length === 0) return;
  if ($spliceOneText(atoms, start, removed, inserted)) return;

  // Children holding no atoms, such as an empty link, own no range to replace.
  if (atoms.length === 0) {
    item.clear().append(...$nodesOf(target));
    return;
  }
  const children = item.getChildren();
  let low = start;
  let high = atoms.length - end;
  if (low === high) {
    if (low > 0) low -= 1;
    else high += 1;
  }
  const first = owners[low]!;
  const last = owners[high - 1]!;
  const firstAtom = owners.indexOf(first);
  const afterLast = owners.lastIndexOf(last) + 1;
  const replacement = $nodesOf(target.slice(firstAtom, target.length - (atoms.length - afterLast)));
  const anchor = children[first]!;
  for (const node of replacement) anchor.insertBefore(node);
  for (const child of children.slice(first, last + 1)) child.remove();
}

/** Edit one text node in place when the change sits inside it and keeps its format and link. */
function $spliceOneText(atoms: Atom[], start: number, removed: Atom[], inserted: Atom[]): boolean {
  const before = atoms[start - 1];
  const host = removed[0] ?? (before?.kind === 'char' ? before : atoms[start]);
  if (!isLive(host)) return false;
  const fits = (atom: Atom): atom is Char => atom.kind === 'char' && sameStyle(atom, host);
  if (!removed.every((atom) => isLive(atom) && fits(atom) && atom.node === host.node)) return false;
  if (!inserted.every(fits)) return false;
  const offset = removed.length === 0 && host === before ? host.offset + host.char.length : host.offset;
  const length = (removed as Char[]).reduce((sum, atom) => sum + atom.char.length, 0);
  host.node.spliceText(offset, length, inserted.map((atom) => atom.char).join(''), false);
  return true;
}

function $nodesOf(atoms: readonly Atom[]): LexicalNode[] {
  const nodes: LexicalNode[] = [];
  let link: LinkNode | null = null;
  for (let index = 0; index < atoms.length;) {
    const atom = atoms[index]!;
    index += 1;
    if (atom.kind !== 'char') {
      link = null;
      if (atom.kind === 'break') nodes.push($createLineBreakNode());
      else if (atom.kind === 'date') nodes.push($createDateNode(atom.date));
      continue;
    }
    let text = atom.char;
    while (index < atoms.length) {
      const next = atoms[index]!;
      if (next.kind !== 'char' || !sameStyle(next, atom)) break;
      text += next.char;
      index += 1;
    }
    if (atom.link !== (link?.getURL() ?? null)) link = null;
    if (atom.link !== null && link === null) {
      link = $createLinkNode(atom.link, { ...linkAttributes(atom.link) });
      nodes.push(link);
    }
    const node = (atom.source ? $createBodySourceNode(text) : $createTextNode(text)).setFormat(atom.format);
    if (link) link.append(node);
    else nodes.push(node);
  }
  return nodes;
}
