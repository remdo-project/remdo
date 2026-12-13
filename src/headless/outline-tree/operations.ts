// Note operations (docs/specs/outliner/note-operations.md) on a document's outline tree, as
// backend/workspaces/source.py applies them to its file. tests/fixtures/note-operations pins the two.

import { createNoteIdAvoiding, createUniqueNoteId } from '#domain/notes/ids';
import { asRead, bodyBlocks, linesOf, readDocument, readText } from '../text-format/read';
import { bodySource, textOf } from '../text-format/write';
import { $applyTree, sameJson } from './apply';
import { $readTree, isNumbered } from './read';
import { idsOf, inOrder, trackCacheIds } from './track';
import { isChecked, isStruck, withStrike } from './runs';
import type { Body, Document, Marker, OutlineNote, TreeNote } from './tree';

type ListType = 'bullet' | 'number' | 'check' | 'heading';
type Position = 'first' | 'last' | 'before' | 'after';

/** A note by its cache ID, or the document as null. */
type Ref = string | null;

export type NoteOperation =
  | { op: 'insert'; parent: Ref; text?: string; markdown?: string; position?: Position; sibling?: string }
  | { op: 'move'; target: Ref; parent: Ref; position?: Position; sibling?: string; through?: string }
  | { op: 'delete'; target: Ref; withChildren?: boolean }
  | { op: 'setText'; target: Ref; text?: string; replacements?: ReadonlyArray<{ old: string; new: string }> }
  | { op: 'setListType'; target: Ref; listType: ListType }
  | { op: 'setChecked'; target: Ref; checked: boolean }
  // Replacements need the file's text, which only Python's route has.
  | { op: 'setContent'; target: null; content: string }
  | { op: 'ensureId'; target: Ref };

export interface OperationResult {
  ref?: string | null;
  refs?: string[];
  id?: string;
}

export class Refusal extends Error {
  constructor(readonly code: 'INVALID_ARGUMENT' | 'FAILED_PRECONDITION' | 'NOT_FOUND', message: string, readonly index: number) {
    super(message);
  }
}

/** Whether `change` runs without a Refusal. */
export function applies(change: () => unknown): boolean {
  try {
    change();
    return true;
  } catch (error) {
    if (error instanceof Refusal) return false;
    throw error;
  }
}

const CANT_HOLD = 'the text format can\'t hold the notes that way, such as a heading under a list item, or two bodies side by side.';
const NO_STRIKE = 'a note here would have neither a checkbox nor text to strike through, so it can\'t read as checked.';
const CHANGES_OTHERS = 'it would also add, remove or move notes, or change their kinds, texts or IDs; Set text changes only this note\'s own text.';
const NO_ID_PLACE = 'target: its text has no place for an ID.';
const THROUGH = 'through: it isn\'t target or a later sibling of it.';

const OFFERED: Record<'document' | 'outline' | 'body', ReadonlyArray<NoteOperation['op']>> = {
  document: ['insert', 'setListType', 'setContent', 'ensureId'],
  outline: ['insert', 'move', 'delete', 'setText', 'setListType', 'setChecked', 'ensureId'],
  body: ['move', 'delete', 'setText'],
};

// The kinds as Read gives them.
const KIND_NAMES = { document: 'a document', outline: 'an outlineNote', body: 'a body' };

type Owner = Document | OutlineNote;
type Heading = OutlineNote & { marker: { kind: 'heading'; level: number } };

const isDocument = (owner: Owner) => !('kind' in owner);
const isHeading = (note: Owner | TreeNote | undefined): note is Heading =>
  note !== undefined && 'kind' in note && note.kind === 'outline' && note.marker.kind === 'heading';
const startOf = (note: TreeNote | undefined) => (note?.kind === 'outline' && note.marker.kind === 'number' ? note.marker.start : null);
const starting = (note: TreeNote, start: number | null): TreeNote => ({ ...(note as OutlineNote), marker: { kind: 'number', start } });
/** Whether `note` has a start of 1 heading a list, which the file reads as no start. */
const unreadStart = (note: TreeNote | undefined, previous: TreeNote | undefined) => startOf(note) === 1 && !isNumbered(previous);

function freshId(live: Set<string>): string {
  const id = createNoteIdAvoiding(live);
  live.add(id);
  return id;
}

export const withoutCacheIds = (tree: Document): unknown => JSON.parse(JSON.stringify(tree, (key, value: unknown) => (key === 'cacheId' ? undefined : value)));

/**
 * The document after `operations`, applied in order as one call, with each one's result, or a
 * Refusal naming the first that can't apply. `tree` is left as it was.
 */
export function applyOperations(tree: Document, operations: readonly NoteOperation[]): { tree: Document; results: OperationResult[] } {
  const call = new Call(tree);
  const results = operations.map((operation, index) => {
    call.index = index;
    return call.apply(operation);
  });
  return { tree: call.tree, results };
}

/** Apply `operations` to the editor's document as one change, with each one's result. */
export function $applyNoteOperations(operations: readonly NoteOperation[]): OperationResult[] {
  const base = $readTree();
  const { tree, results } = applyOperations(base, operations);
  $applyTree(tree, base);
  return results;
}

class Call {
  index = 0;

  constructor(public tree: Document) {}

  refuse(message: string, code: Refusal['code'] = 'INVALID_ARGUMENT'): never {
    throw new Refusal(code, message, this.index);
  }

  apply(operation: NoteOperation): OperationResult {
    if (operation.op !== 'move' && (operation as { through?: string }).through !== undefined) this.refuse('through: only move takes it.');
    if (operation.op === 'setText' && operation.replacements && operation.text !== undefined) this.refuse('Give text or replacements, not both.');
    if (operation.op === 'insert' && (operation.text === undefined) === (operation.markdown === undefined)) {
      this.refuse(`Give text or markdown, ${operation.text === undefined ? 'one of them' : 'not both'}.`);
    }
    const field = operation.op === 'insert' ? 'parent' : 'target';
    const ref = operation.op === 'insert' ? operation.parent : operation.target;
    const note = this.note(ref, field);
    const kind = note === null ? 'document' : note.kind;
    if (!OFFERED[kind].includes(operation.op)) this.refuse(`${field}: ${KIND_NAMES[kind]} doesn't offer ${operation.op}.`);
    switch (operation.op) {
      case 'insert': return this.insert(ref, operation);
      case 'move': return this.move(note!, operation);
      case 'delete': return this.delete(note!, operation.withChildren ?? false);
      case 'setText': return this.setText(note!, operation);
      case 'setListType': return this.setListType(ref, operation.listType);
      case 'setChecked': return this.check(note as OutlineNote, operation.checked);
      case 'setContent': return this.setContent(operation.content);
      case 'ensureId': return this.ensureId(note as OutlineNote | null);
    }
  }

  note(ref: Ref, field: string): TreeNote | null {
    if (ref === null) return null;
    return noteAt(this.tree, pathTo(this.tree.children, ref) ?? this.refuse(`${field}: no note has cache ID '${ref}'.`, 'NOT_FOUND'));
  }

  /** Inserts an outline note with the operation's text, or the notes of its Markdown fragment. */
  insert(parentRef: Ref, operation: Extract<NoteOperation, { op: 'insert' }>): OperationResult {
    for (const field of ['kind', 'content']) {
      if (field in operation) this.refuse(`${field}: notes in a document take theirs from their text.`);
    }
    if (operation.markdown !== undefined) {
      const [tree, refs] = this.inserted(parentRef, operation.markdown, 'markdown', operation);
      this.change(tree, `markdown: ${CANT_HOLD}`);
      return { refs };
    }
    if (/[\r\n]/.test(operation.text!)) this.refuse('text: it holds one note\'s text, on one line; give notes as markdown.');
    // The note lands empty first, so it takes its marker and checkbox as any inserted note does.
    const [tree, [ref]] = this.inserted(parentRef, '-\n', 'text', operation);
    const note = noteAt(tree, pathTo(tree.children, ref!)!) as OutlineNote;
    Object.assign(note, this.outlineText(note, operation.text!, 'text: all of it struck through would insert the note checked; insert it, then use Set checked.'));
    this.change(tree, `text: ${CANT_HOLD}`);
    return { ref };
  }

  /** The tree with the notes of `markdown` under `parentRef` as `operation` places them, and their cache IDs. */
  inserted(parentRef: Ref, markdown: string, field: string, operation: { position?: Position; sibling?: string }): [Document, string[]] {
    const fragment = readDocument(markdown);
    if (fragment.children.length === 0) this.refuse(`${field}: it holds no note.`);
    if (fragment.id !== null || inOrder(fragment.children).some((note) => note.kind === 'outline' && note.id !== null)) {
      this.refuse(`${field}: an inserted note can't carry an ID.`);
    }
    const live = new Set(inOrder(this.tree.children).flatMap((note) => note.cacheId ?? []));
    for (const note of inOrder(fragment.children)) note.cacheId = freshId(live);
    const [tree, parent] = edited(this.tree, parentRef);
    parent.children = this.placed(parent, fragment.children, operation);
    return [tree, inOrder(fragment.children).map((note) => note.cacheId!)];
  }

  /** `parent`'s children with `nodes` at the operation's position, landing there unless they come from among them. */
  placed(parent: Owner, nodes: readonly TreeNote[], operation: { position?: Position; sibling?: string }, landing = true): TreeNote[] {
    const { children } = parent;
    const position = operation.position ?? 'last';
    const { sibling } = operation;
    if ((sibling === undefined) !== (position === 'first' || position === 'last')) {
      this.refuse('sibling: give one for position before or after, and only then.');
    }
    let at: number;
    if (position === 'first' || position === 'last') {
      // A note's leading bodies read as its own text, so its first child comes after them.
      at = position === 'first' ? children.findIndex((child) => child.kind !== 'body') : -1;
      if (at === -1) at = children.length;
    } else {
      this.note(sibling!, 'sibling');
      at = children.findIndex((child) => child.cacheId === sibling);
      if (at === -1) this.refuse('sibling: it isn\'t another child of parent.');
      if (position === 'after') at += 1;
    }
    let placed = [...children.slice(0, at), ...nodes, ...children.slice(at)];
    if (landing) {
      placed = adopted(placed, at, at + nodes.length, childLevel(parent));
      if (nodes.some((node, index) => dropsCheck(node, placed[at + index]!))) this.refuse(`parent: ${NO_STRIKE}`);
    }
    return landed(placed, at, at + nodes.length);
  }

  move(note: TreeNote, operation: Extract<NoteOperation, { op: 'move' }>): OperationResult {
    const parent = this.note(operation.parent, 'parent');
    if (parent?.kind === 'body') this.refuse('parent: a note moves under its document or one of the document\'s outline notes.');
    const held = parent ?? this.tree;
    const at = held.children.indexOf(note);
    const landing = at === -1;
    if (operation.through !== undefined) this.note(operation.through, 'through');
    const [detachedTree, nodes, from] = detached(this.tree, note.cacheId!, operation.through);
    if (nodes.length === 0) this.refuse(THROUGH);
    if (inOrder(nodes).some((each) => each.cacheId === operation.parent)) this.refuse('parent: a note can\'t move under itself.');
    const [placedTree, newParent] = edited(detachedTree, operation.parent);
    newParent.children = this.placed(newParent, nodes, operation, landing);
    // Detaching reads a restart after the notes as its list's start, so a move that keeps them in place changes nothing.
    if (newParent.children[at]?.cacheId === note.cacheId) return { ref: note.cacheId };
    const joinedInto = new Map<string, string>();
    const tree = bodiesJoined(bodiesJoined(placedTree, operation.parent, joinedInto), from, joinedInto);
    this.change(tree, `parent: ${CANT_HOLD}`);
    return { ref: joinedInto.get(note.cacheId!) ?? note.cacheId };
  }

  delete(note: TreeNote, withChildren: boolean): OperationResult {
    if (note.kind === 'outline' && note.children.length > 0 && !withChildren) {
      this.refuse('target: it has children; set withChildren to delete them too.');
    }
    const [tree, , from] = detached(this.tree, note.cacheId!);
    this.change(bodiesJoined(tree, from), `target: ${CANT_HOLD}`);
    return { ref: note.cacheId };
  }

  setText(note: TreeNote, operation: Extract<NoteOperation, { op: 'setText' }>): OperationResult {
    const current = textOf(note);
    const text = this.replaced(current, operation);
    if (text === current) return { ref: note.cacheId };
    const [tree, node] = edited(this.tree, note.cacheId!);
    const before = { ...node };
    if (node.kind === 'body') {
      const lines = text ? linesOf(text) : [];
      // A body keeps its text as given, which its lines must spell exactly.
      if (lines.join('\n') !== text) this.refuse('text: it wouldn\'t read back as given.');
      node.blocks = bodyBlocks(lines);
    } else {
      Object.assign(node, this.outlineText(node, text, 'text: all of it struck through would check the note; use Set checked.'));
    }
    if (sameJson(node, before)) return { ref: note.cacheId };
    this.change(tree, `text: ${CHANGES_OTHERS}`);
    return { ref: note.cacheId };
  }

  /** Outline note `node`'s name and runs for `text`, refused with `wouldCheck` when its strikethrough would check the note. */
  outlineText(node: OutlineNote, text: string, wouldCheck: string) {
    const read = readText(text);
    // Strikethrough over all of an unboxed note's text is its checked state, not text.
    if (node.checkbox === null) {
      const checked = isChecked(node);
      if (checked) read.runs = asRead(withStrike(read.runs, true));
      if (isStruck(read.runs) !== checked) {
        this.refuse(checked ? 'text: with no text to strike through, it would uncheck the note; use Set checked.' : wouldCheck);
      }
    }
    return read;
  }

  replaced(value: string, operation: Extract<NoteOperation, { op: 'setText' }>): string {
    if (!operation.replacements) return operation.text ?? this.refuse('Give text or replacements.');
    return operation.replacements.reduce((current, replacement, number) => {
      const count = replacement.old ? current.split(replacement.old).length - 1 : 0;
      if (count !== 1) this.refuse(`replacements.${number}: the old text matches ${count} times, not once.`);
      return current.replace(replacement.old, () => replacement.new);
    }, value);
  }

  setListType(ref: Ref, listType: ListType): OperationResult {
    const [tree, parent] = edited(this.tree, ref);
    const level = childLevel(parent);
    const children = parent.children.map((child) => (child.kind === 'outline' ? listed(child, listType, level) : child));
    if (sameJson(children, parent.children)) return { ref };
    if (parent.children.some((child, index) => dropsCheck(child, children[index]!))) this.refuse(`listType: ${NO_STRIKE}`);
    parent.children = children;
    this.change(tree, `listType: ${CANT_HOLD}`);
    return { ref };
  }

  check(note: OutlineNote, checked: boolean): OperationResult {
    const [tree, node] = edited(this.tree, note.cacheId!) as [Document, OutlineNote];
    const changed = checkedAs(node, checked) as OutlineNote;
    if (inOrder([changed]).some((each) => each.kind === 'outline' && isChecked(each) !== checked)) this.refuse(`checked: ${NO_STRIKE}`);
    if (sameJson(changed, node)) return { ref: note.cacheId };
    Object.assign(node, changed);
    this.change(tree, `checked: ${CANT_HOLD}`);
    return { ref: note.cacheId };
  }

  setContent(content: string): OperationResult {
    const next = trackCacheIds(this.tree, readDocument(content));
    if (sameJson(withoutCacheIds(next), withoutCacheIds(this.tree))) return { ref: null };
    if (idsOf(next).sort().join() !== idsOf(this.tree).sort().join()) this.refuse('content: Set content can\'t add or remove IDs.');
    const live = new Set(inOrder(next.children).flatMap((note) => note.cacheId ?? []));
    for (const note of inOrder(next.children)) {
      if (note.cacheId === null) note.cacheId = freshId(live);
    }
    this.change(next, 'content: the text format can\'t hold it.');
    return { ref: null };
  }

  ensureId(note: OutlineNote | null): OperationResult {
    const owner = note ?? this.tree;
    const ids = idsOf(this.tree);
    if (owner.id !== null && ids.filter((id) => id === owner.id).length === 1) return { ref: note?.cacheId ?? null, id: owner.id };
    const id = note && !ids.includes(note.cacheId!) ? note.cacheId! : createUniqueNoteId();
    const [tree, node] = edited(this.tree, note?.cacheId ?? null);
    node.id = id;
    if (note) (node as OutlineNote).cacheId = id;
    this.change(tree, NO_ID_PLACE, 'FAILED_PRECONDITION');
    return { ref: id, id };
  }

  /** Take `tree` as the document, refusing with `reason` when it holds a shape the text format can't that the document didn't. */
  change(tree: Document, reason: string, code: Refusal['code'] = 'INVALID_ARGUMENT') {
    const before = new Set(unheldOf(this.tree));
    if (unheldOf(tree).some((key) => !before.has(key))) this.refuse(reason, code);
    this.tree = tree;
  }
}

/** The indexes leading to the note holding `cacheId` among `notes` and their children. */
function pathTo(notes: readonly TreeNote[], cacheId: string): number[] | null {
  for (const [index, note] of notes.entries()) {
    if (note.cacheId === cacheId) return [index];
    const below = note.kind === 'outline' ? pathTo(note.children, cacheId) : null;
    if (below) return [index, ...below];
  }
  return null;
}

function noteAt(tree: Document, path: readonly number[]): TreeNote {
  return path.slice(1).reduce((note, index) => (note as OutlineNote).children[index]!, tree.children[path[0]!]!);
}

/** A copy of `tree` sharing all but the notes along `path`, and the last of them. */
function copied(tree: Document, path: readonly number[]): [Document, Owner | TreeNote] {
  const copy: Document = { ...tree, children: [...tree.children] };
  let holder: Owner | TreeNote = copy;
  for (const index of path) {
    const children: TreeNote[] = [...(holder as Owner).children];
    (holder as Owner).children = children;
    holder = children[index] = { ...children[index]! };
  }
  if ('children' in holder) holder.children = [...holder.children];
  return [copy, holder];
}

/** A copy of `tree` to change, and its own copy of the note holding `cacheId`, or of the document for null. */
function edited(tree: Document, cacheId: string): [Document, TreeNote];
function edited(tree: Document, cacheId: Ref): [Document, Owner];
function edited(tree: Document, cacheId: Ref): [Document, Owner | TreeNote] {
  return copied(tree, cacheId === null ? [] : pathTo(tree.children, cacheId)!);
}

/**
 * A copy of `tree` without its note holding `cacheId` and the siblings after it through the one
 * holding `through`, those notes, none when no later sibling holds `through`, and the cache ID of
 * the note they leave, null for the document; a numbered list they started keeps its start, the
 * last one given among the numbered notes they end with.
 */
function detached(tree: Document, cacheId: string, through = cacheId): [Document, TreeNote[], Ref] {
  const path = pathTo(tree.children, cacheId)!;
  const at = path.pop()!;
  const [copy, parent] = copied(tree, path) as [Document, Owner];
  const rest = parent.children;
  const nodes = rest.splice(at, rest.findIndex((note) => note.cacheId === through) + 1 - at);
  let run = nodes.length;
  while (run > 0 && isNumbered(nodes[run - 1])) run -= 1;
  const start = nodes.slice(run).map(startOf).findLast((each) => each !== null) ?? null;
  if (start !== null && isNumbered(rest[at]) && startOf(rest[at]) === null) rest[at] = starting(rest[at]!, start);
  unrestart(rest);
  return [copy, nodes, path.length === 0 ? null : (parent as OutlineNote).cacheId];
}

const isFrontMatter = (note: TreeNote | undefined) =>
  note?.kind === 'body' && note.blocks.length === 1 && note.blocks[0]![0]?.kind === 'verbatim' && /^---\n(?:[\s\S]*\n)?---$/.test(note.blocks[0]![0].text);

/** Whether `note`, at `index` among its owner's children, is a body joining the body before it; a document's front matter stays apart. */
const joins = (previous: TreeNote | undefined, note: TreeNote, index: number, atDocument: boolean): previous is Body =>
  previous?.kind === 'body' && note.kind === 'body' && !(index === 1 && atDocument && isFrontMatter(previous));

/**
 * `tree` with the bodies sitting next to each other under the note holding `ref` joined into the
 * first, each later one's text following as a new paragraph (body.md, under Core behavior), and
 * each joined body's cache ID mapped in `joinedInto` to the one it joined.
 */
function bodiesJoined(tree: Document, ref: Ref, joinedInto = new Map<string, string>()): Document {
  const owner = ref === null ? tree : noteAt(tree, pathTo(tree.children, ref)!) as OutlineNote;
  const children: TreeNote[] = [];
  for (const note of owner.children) {
    const first = children.at(-1);
    if (!joins(first, note, children.length, owner === tree)) {
      children.push(note);
      continue;
    }
    const lines = [first.blocks, (note as Body).blocks].map(bodySource).filter((each) => each.length > 0);
    joinedInto.set(note.cacheId!, first.cacheId!);
    children[children.length - 1] = { ...first, blocks: bodyBlocks(lines.flatMap((each, index) => (index > 0 ? ['', ...each] : each))) };
  }
  if (children.length === owner.children.length) return tree;
  const [copy, held] = edited(tree, ref);
  held.children = children;
  return copy;
}

function unrestart(children: TreeNote[]) {
  for (let at = 0; at < children.length; at += 1) {
    if (unreadStart(children[at], children[at - 1])) children[at] = starting(children[at]!, null);
  }
}

/** `children` with the notes landed at [first, end) numbered as part of a numbered list they join (list-types.md, under Placement). */
function landed(children: TreeNote[], first: number, end: number): TreeNote[] {
  const joined = first > 0 && isNumbered(children[first - 1]) && isNumbered(children[first]);
  if (joined) children[first] = starting(children[first]!, null);
  let run = end;
  while (run > first && isNumbered(children[run - 1])) run -= 1;
  const start = startOf(children[end]);
  if (run < end && end < children.length && start !== null && !(joined && run === first)) {
    children[run] = starting(children[run]!, start);
    children[end] = starting(children[end]!, null);
  }
  unrestart(children);
  return children;
}

/** The level a heading takes under `parent`; null under a list item, which holds none. */
function childLevel(parent: Owner): number | null {
  if (isDocument(parent)) return 1;
  return isHeading(parent) ? parent.marker.level + 1 : null;
}

/** A heading at `level`, with the headings under it at the levels their places give. */
function leveled(note: OutlineNote, level: number): OutlineNote {
  return {
    ...note,
    marker: { kind: 'heading', level },
    children: note.children.map((child) => (isHeading(child) ? leveled(child, level + 1) : child)),
  };
}

/** An outline note with `marker`, a checkbox when `boxed`, and its checked state kept. */
function restyled(note: OutlineNote, marker: Marker, boxed: boolean): OutlineNote {
  const checked = isChecked(note);
  let { runs } = note;
  if (boxed) {
    if (checked && note.checkbox === null) runs = asRead(withStrike(runs, false));
  } else if (isStruck(runs) !== checked) {
    runs = asRead(withStrike(runs, checked));
  }
  return { ...note, marker, checkbox: boxed ? (checked ? 'checked' : 'open') : null, runs };
}

/** An outline note as a child of a list of `listType` (list-types.md, under Type conversion). */
function listed(note: OutlineNote, listType: ListType, level: number | null): OutlineNote {
  if (listType === 'heading') return leveled(restyled(note, { kind: 'heading', level: 0 }, false), level ?? 1);
  if (listType === 'number') return restyled(note, note.marker.kind === 'number' ? note.marker : { kind: 'number', start: null }, false);
  return restyled(note, { kind: 'bullet' }, listType === 'check');
}

/**
 * `children` with the outline notes landing at [first, end) taking the marker and checkbox of the
 * sibling before them, otherwise after them, and landing headings the level their place gives
 * (list-types.md, under Placement).
 */
function adopted(children: TreeNote[], first: number, end: number, level: number | null): TreeNote[] {
  const siblings = [...children.slice(0, first).reverse(), ...children.slice(end)];
  const source = siblings.find((child) => child.kind === 'outline');
  for (let at = first; at < end; at += 1) {
    const note = children[at]!;
    if (note.kind !== 'outline') continue;
    if (!source) {
      if (isHeading(note)) children[at] = leveled(note, level ?? note.marker.level);
    } else if (isHeading(source)) {
      children[at] = listed(note, 'heading', level);
    } else {
      children[at] = restyled(note, isNumbered(source) ? { kind: 'number', start: null } : { kind: 'bullet' }, source.checkbox !== null);
    }
  }
  return children;
}

/** Whether a checked note reads unchecked after a change that left it neither a checkbox nor text to strike through. */
function dropsCheck(before: TreeNote, after: TreeNote): boolean {
  return before.kind === 'outline' && after.kind === 'outline' && isChecked(before) && !isChecked(after);
}

/** A note and its descendants checked or unchecked, as far as the text format holds it. */
function checkedAs(note: TreeNote, checked: boolean): TreeNote {
  if (note.kind !== 'outline') return note;
  const out = { ...note, children: note.children.map((child) => checkedAs(child, checked)) };
  if (out.checkbox !== null) out.checkbox = checked ? 'checked' : 'open';
  else if (isStruck(out.runs) !== checked) out.runs = asRead(withStrike(out.runs, checked));
  return out;
}

// Read trees give each body new blocks, so readings are kept by the blocks' JSON.
const sectionReadings = new Map<string, [alone: boolean, followed: boolean]>();

/** Whether a body's Markdown, outside a list, reads back as that body, alone or `followed` by a note. */
function readsAsSection(body: Body, followed: boolean): boolean {
  const key = JSON.stringify(body.blocks);
  let reads = sectionReadings.get(key);
  if (reads === undefined) {
    const source = bodySource(body.blocks).join('\n');
    const readsAs = (text: string, after: number) => {
      const [read, ...rest] = readDocument(text).children;
      return rest.length === after && read?.kind === 'body' && sameJson(read.blocks, body.blocks);
    };
    reads = [readsAs(source, 0), readsAs(`${source}\n\n- x`, 1)];
    if (sectionReadings.size >= 1000) sectionReadings.clear();
    sectionReadings.set(key, reads);
  }
  return reads[followed ? 1 : 0];
}

/** The column a list item's text starts at, which indented text after it continues. */
const contentColumn = (note: OutlineNote, number: number) => (note.marker.kind === 'number' ? `${number}. `.length : 2);

/** The column a line's leading spaces and tabs reach, a tab advancing to Markdown's next tab stop of 4. */
function indentWidth(line: string): number {
  let width = 0;
  for (const char of line) {
    if (char === ' ') width += 1;
    else if (char === '\t') width += 4 - (width % 4);
    else break;
  }
  return width;
}

// A call's next operation, and the menu's dry runs, start from a tree already checked.
const unheldTrees = new WeakMap<Document, string[]>();

function unheldOf(tree: Document): string[] {
  let found = unheldTrees.get(tree);
  if (!found) unheldTrees.set(tree, found = unheld(tree));
  return found;
}

/**
 * Each note of `tree` placed where the text format can't hold it, as the rule and the note's cache
 * ID: Python's writer would write the tree as text that reads differently.
 */
export function unheld(tree: Document): string[] {
  const found: string[] = [];
  let last = tree.children.at(-1);
  while (last?.kind === 'outline' && last.children.length > 0) last = last.children.at(-1);
  const visit = (owner: Owner, depth: number) => {
    const underItem = !isDocument(owner) && !isHeading(owner);
    let heading: Heading | null = null;
    // The column text after the list item before a note continues it from: the owner's ID line, if any.
    let column = owner.id !== null && !underItem ? 2 : Infinity;
    let number = 0;
    owner.children.forEach((note, index) => {
      const previous = owner.children[index - 1];
      const key = (rule: string) => found.push(`${rule}:${note.cacheId ?? index}`);
      if (note.kind === 'body') {
        if (note.blocks.length === 0) key('body');
        if (!underItem) {
          // Only a document's start reads as front matter, which reading the body alone would.
          const atStart = index === 0 && isDocument(owner);
          if (!readsAsSection(note, note !== last) || (isFrontMatter(note) && !atStart)) key('body');
          const indent = indentWidth(bodySource(note.blocks)[0] ?? '');
          if (indent >= column && !(atStart && isFrontMatter(note))) key('continues');
        }
        if (joins(previous, note, index, isDocument(owner))) key('joined');
        if (heading) key('after-heading');
        column = Infinity;
        return;
      }
      number = note.marker.kind === 'number' ? (note.marker.start ?? (isNumbered(previous) ? number + 1 : 1)) : 0;
      column = isHeading(note) ? Infinity : contentColumn(note, number);
      if (isHeading(note)) {
        if (underItem) key('heading-under-item');
        if (note.marker.level > 6 || (heading && note.marker.level > heading.marker.level) || (isHeading(owner) && note.marker.level <= owner.marker.level)) key('level');
        if (note.checkbox !== null || note.runs.some((run) => run.kind === 'break' || (run.kind === 'verbatim' && run.text.includes('\n')))) key('heading-line');
        heading = note;
      } else if (heading) {
        key('after-heading');
      }
      // The writer escapes a list item's name of `id`, which would otherwise read as an ID line.
      if (note.name === 'id' && !isHeading(note)) key('id-name');
      if (number > 999_999_999 || unreadStart(note, previous)) key('number');
      const nested = isHeading(note) ? depth : depth + 1;
      // A note's ID line is a list item nested one deeper.
      if (nested + (note.id === null ? 0 : 1) >= 200) key('depth');
      visit(note, nested);
    });
  };
  visit(tree, 0);
  return found;
}
