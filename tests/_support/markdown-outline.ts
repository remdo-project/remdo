import MarkdownIt from 'markdown-it';
import type { Token } from 'markdown-it';
import { isSpace, trim } from '../../src/headless/outline-tree/runs';

/** A note a test expects, read from Markdown in the RemDo text format. */
export interface MarkdownNote {
  text?: string;
  checked?: true;
  /** The note's body: its `>` lines before any child, as Markdown source joined by line breaks. */
  body?: string;
  id?: string;
  folded?: true;
  children?: MarkdownNote[];
}

/** A note's position: its index under each ancestor, from the top level down. */
export type NotePath = number[];

export interface MarkdownPoint {
  note: NotePath;
  offset: number;
}

/** The selection a document marks with `<selection>` tags. */
export type MarkdownSelection =
  | { state: 'caret'; at: MarkdownPoint }
  | { state: 'inline'; start: MarkdownPoint; end: MarkdownPoint }
  | { state: 'structural'; notes: NotePath[] };

/** How a note's list item is written, which expectations don't compare but fixtures build from. */
export interface MarkdownItem {
  ordered: boolean;
  /** The numbered list's first number, when it isn't 1. */
  start?: number;
  checkbox: boolean;
  /** The number Markdown gives the item: its list's start plus the items before it. */
  number: number;
  /** Whether the item is its list's first note, property lines aside. */
  opensList: boolean;
  /** The text's markdown-it inline tokens, without the checkbox. */
  inline?: Token[];
  /** The marker line's text after the checkbox, trimmed, then without its selection tags. */
  content: string;
  /** The body's lines without their `>` prefixes. */
  bodySource?: string[];
}

export interface MarkdownOutline {
  notes: MarkdownNote[];
  items: Map<MarkdownNote, MarkdownItem>;
  selection: MarkdownSelection | null;
}

const markdown = new MarkdownIt('commonmark').enable(['strikethrough', 'table']);
// As in Python's reader, link targets are kept as written.
markdown.validateLink = () => true;
markdown.normalizeLink = (url) => url;
markdown.normalizeLinkText = (url) => url;
const UNDERLINE_TAG = /^<\/?u>$/;
const TAG = /<selection\s*\/>|<selection>|<\/selection>/g;
const MARKER = /^\s*(?:[-*+]|\d+[.)])(?:\s+\[([ x])\])?(?:\s+|$)/i;
const PROPERTY_LINE = /^(id|folded)::(?: .*)?$/;

// Inline tags become private-use characters so the note's parsed text says where they sat.
const SENTINEL = { caret: '', open: '', close: '' } as const;
type MarkKind = keyof typeof SENTINEL;
const KIND_BY_SENTINEL = new Map<string, MarkKind>(Object.entries(SENTINEL).map(([kind, char]) => [char, kind as MarkKind]));

const stripTags = (text: string) => [...text].filter((char) => !KIND_BY_SENTINEL.has(char)).join('');

interface Mark extends MarkdownPoint {
  kind: MarkKind;
}

interface Located {
  path: NotePath;
  line: number;
}

/**
 * Reads an outline from Markdown, and the selection its `<selection>` tags mark: an empty tag is a
 * caret, a tag wrapping text in one note is a range, and tags on their own lines around whole notes
 * are a note range.
 */
export function readMarkdownOutline(source: string): MarkdownOutline {
  const lines: string[] = [];
  const blockStarts: number[] = [];
  const blockEnds: number[] = [];
  let inlineTags = 0;
  for (const raw of dedent(source).split('\n')) {
    const trimmed = raw.trim();
    if (trimmed === '<selection>') {
      blockStarts.push(lines.length);
    } else if (trimmed === '</selection>') {
      blockEnds.push(lines.length);
    } else {
      lines.push(raw.replace(TAG, (tag) => {
        inlineTags += 1;
        return SENTINEL[tag === '</selection>' ? 'close' : tag === '<selection>' ? 'open' : 'caret'];
      }));
    }
  }

  const located: Located[] = [];
  const marks: Mark[] = [];
  const items = new Map<MarkdownNote, MarkdownItem>();
  const notes = readList(markdown.parse(lines.join('\n'), {}), lines, located, marks, items);
  if (marks.length !== inlineTags) throw new Error('<selection> must sit in a note\'s own text.');
  return { notes, items, selection: readSelection(marks, blockStarts, blockEnds, located) };
}

/**
 * Writes a note's text for a Markdown expectation. Spaces at its edges, which the format doesn't
 * read as text, become character references so the expectation still states them.
 */
export function markdownNoteText(text: string): string {
  return text.replace(/^\s+|\s+$/g, (run) => [...run].map((char) => `&#${char.codePointAt(0)};`).join(''));
}

function dedent(source: string): string {
  const lines = source.replace(/^\n/, '').replace(/\n\s*$/, '').split('\n');
  const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => /^ */.exec(line)![0].length));
  return lines.map((line) => line.slice(indent)).join('\n');
}

interface Frame {
  /** The note this list item holds; null for the document. */
  note: MarkdownNote | null;
  children: MarkdownNote[];
  path: NotePath;
  line?: number;
  item?: MarkdownItem;
  textRead?: boolean;
  /** How much of the text's start its checkbox takes, with the whitespace written after it. */
  box?: number;
  statedProperties?: Set<string>;
}

const STRUCTURE = new Set([
  'bullet_list_open', 'bullet_list_close', 'ordered_list_open', 'ordered_list_close',
  'list_item_open', 'list_item_close', 'paragraph_open', 'paragraph_close', 'inline',
]);

function readList(
  tokens: Token[],
  lines: string[],
  located: Located[],
  marks: Mark[],
  items: Map<MarkdownNote, MarkdownItem>,
): MarkdownNote[] {
  const top: MarkdownNote[] = [];
  const frames: Frame[] = [{ note: null, children: top, path: [] }];
  const lists: Array<Pick<MarkdownItem, 'ordered' | 'start'> & { items: number; notes: number }> = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const frame = frames.at(-1)!;
    if (token.type === 'ordered_list_open' || token.type === 'bullet_list_open') {
      const start = Number(token.attrGet('start') ?? 1);
      lists.push({ ...(token.type === 'ordered_list_open' ? { ordered: true, ...(start !== 1 && { start }) } : { ordered: false }), items: 0, notes: 0 });
    } else if (token.type === 'ordered_list_close' || token.type === 'bullet_list_close') {
      lists.pop();
    } else if (token.type === 'blockquote_open' && frame.note) {
      index = readBody(tokens, index, frame, lines);
    } else if (token.type === 'list_item_open') {
      const list = lists.at(-1)!;
      list.items += 1;
      const line = token.map![0];
      const marker = MARKER.exec(lines[line]!)!;
      const checkbox = marker[1] !== undefined;
      const box = checkbox ? marker[0].length - marker[0].indexOf('[') : 0;
      const content = lines[line]!.slice(marker[0].length).trim();
      const property = PROPERTY_LINE.exec(stripTags(content));
      if (property && tokens[index + 1]!.type === 'paragraph_open') {
        const name = property[1]!;
        const stated = (frame.statedProperties ??= new Set());
        // Expected outlines compare only the IDs they state, so an id:: line that states none is refused.
        if (name === 'id' && !frame.note) throw new Error('A top-level id:: line identifies no note; indent it under its note.');
        if (name === 'id' && stated.has(name)) throw new Error(`A note's later id:: lines state nothing; it already has ${frame.note!.id}.`);
        if (frame.note && !stated.has(name)) {
          const text = plainText(withoutCheckbox(tokens[index + 2]!.children ?? [], box));
          const value = trim(text.slice(text.indexOf('::') + 2));
          if (name === 'id' && (value === '' || [...value].some(isSpace))) throw new Error('An id:: line holds one ID.');
          if (name === 'id') frame.note.id = value;
          if (name === 'folded' && value === 'true') frame.note.folded = true;
        }
        stated.add(name);
        // Nothing else in a property line is read, so a selection tag there fails the tag count.
        index = closeOf(tokens, index);
        continue;
      }
      const note: MarkdownNote = marker[1]?.toLowerCase() === 'x' ? { checked: true } : {};
      const path = [...frame.path, frame.children.length];
      frame.children.push(note);
      located.push({ path, line });
      const { ordered, start } = list;
      const item: MarkdownItem = {
        ordered,
        ...(start !== undefined && { start }),
        checkbox,
        number: (start ?? 1) + list.items - 1,
        opensList: list.notes === 0,
        content: stripTags(content),
      };
      list.notes += 1;
      items.set(note, item);
      frames.push({ note, children: [], path, line, item, box });
    } else if (token.type === 'list_item_close') {
      const closed = frames.pop()!;
      if (closed.note && closed.children.length > 0) closed.note.children = closed.children;
    } else if (token.type === 'heading_open' && frame.note) {
      throw new Error('A note\'s text can\'t be a heading; an empty note right after its parent\'s line needs a blank line before it.');
    } else if (!STRUCTURE.has(token.type)) {
      throw new Error(`An outline holds only list items with plain text; found ${token.type}.`);
    } else if (token.type === 'inline') {
      if (frames.length === 1) throw new Error('Every line of an outline is a list item; found text outside any note.');
      if (frame.textRead) throw new Error('A note holds one paragraph; write a body as > lines before its children.');
      if (token.map![0] !== frame.line) throw new Error('A note\'s text must fit on its marker\'s line.');
      frame.textRead = true;
      const inline = withoutCheckbox(token.children ?? [], frame.box!);
      frame.item!.inline = inline.map(withoutTags);
      const text = takeMarks(plainText(inline), frame.path, marks);
      if (text) frame.note!.text = text;
    }
  }
  return top;
}

// CommonMark keeps a task checkbox in the item's text; the marker already recorded it.
function withoutCheckbox(tokens: Token[], box: number): Token[] {
  const [first, ...rest] = tokens;
  if (box === 0 || first?.type !== 'text') return tokens;
  return [withContent(first, first.content.slice(box)), ...rest];
}

export function withContent(token: Token, content: string): Token {
  const copy = Object.assign(Object.create(Object.getPrototypeOf(token) as object) as Token, token);
  copy.content = content;
  return copy;
}

function closeOf(tokens: Token[], open: number): number {
  const close = tokens[open]!.type.replace(/_open$/, '_close');
  let index = open + 1;
  while (tokens[index]!.type !== close || tokens[index]!.level !== tokens[open]!.level) index += 1;
  return index;
}

/** Reads a body from its source lines and returns the index of the token that closes it. */
function readBody(tokens: Token[], open: number, frame: Frame, lines: string[]): number {
  const note = frame.note!;
  if (note.body !== undefined || frame.children.length > 0) {
    throw new Error('A note\'s body is one > block before its children; Markdown blocks among them aren\'t read yet.');
  }
  const [start, end] = tokens[open]!.map!;
  const source = lines.slice(start, end);
  if (source.some((line) => !/^[ \t]*>/.test(line))) {
    throw new Error('Every body line starts with >, on its own line below the note\'s text.');
  }
  frame.item!.bodySource = source.map((line) => line.replace(/^[ \t]*> ?/, ''));
  note.body = frame.item!.bodySource.join('\n');
  frame.textRead = true;
  return closeOf(tokens, open);
}

function plainText(tokens: Token[]): string {
  return tokens.map((token) => {
    if (token.type === 'softbreak' || token.type === 'hardbreak') throw new Error('A note\'s text must fit on its marker\'s line.');
    if (token.type === 'image' || (token.type === 'html_inline' && !UNDERLINE_TAG.test(token.content))) {
      throw new Error(`A note's text can't hold ${token.type}.`);
    }
    return token.type === 'text' || token.type === 'code_inline' ? token.content : '';
  }).join('');
}

function withoutTags(token: Token): Token {
  return token.type === 'text' || token.type === 'code_inline' ? withContent(token, stripTags(token.content)) : token;
}

function takeMarks(text: string, note: NotePath, marks: Mark[]): string {
  let kept = '';
  for (const char of text) {
    const kind = KIND_BY_SENTINEL.get(char);
    if (kind) marks.push({ kind, note, offset: kept.length });
    else kept += char;
  }
  return kept;
}

function readSelection(
  marks: Mark[],
  blockStarts: number[],
  blockEnds: number[],
  located: Located[],
): MarkdownSelection | null {
  if (blockStarts.length > 0 || blockEnds.length > 0) {
    if (blockStarts.length !== 1 || blockEnds.length !== 1 || marks.length > 0) {
      throw new Error('A note range needs one <selection> line before it, one </selection> line after it, and no other tags.');
    }
    const covered = located.filter((entry) => entry.line >= blockStarts[0]! && entry.line < blockEnds[0]!);
    if (covered.length === 0) throw new Error('A note range must wrap at least one note.');
    return { state: 'structural', notes: covered.map((entry) => entry.path) };
  }
  if (marks.length === 0) return null;
  const point = ({ note, offset }: Mark): MarkdownPoint => ({ note, offset });
  const [first, second] = marks;
  if (marks.length === 1 && first!.kind === 'caret') return { state: 'caret', at: point(first!) };
  if (marks.length === 2 && first!.kind === 'open' && second!.kind === 'close' && first!.note === second!.note) {
    return { state: 'inline', start: point(first!), end: point(second!) };
  }
  throw new Error('Mark a caret with <selection />, a range within one note with <selection>…</selection>, or whole notes with tags on their own lines.');
}

/**
 * A body's blocks as Python's reader divides them (`body_blocks` in text_format.py): a paragraph's
 * inline tokens, or the lines between paragraphs as written, which a paragraph holding text the
 * tree doesn't model is part of.
 */
export function readBodyBlocks(lines: string[]): Array<{ inline: Token[] } | { verbatim: string }> {
  // Front matter, as Python's `_is_front_matter` tells it.
  if (lines.length > 1 && lines[0] === '---' && lines.at(-1) === '---') return [{ verbatim: lines.join('\n') }];
  const tokens = markdown.parse(lines.join('\n'), {});
  const blocks: Array<{ inline: Token[] } | { verbatim: string }> = [];
  let sourceFirst = 0;
  const verbatim = (stop: number) => {
    const text = lines.slice(sourceFirst, stop).join('\n').replace(/^\n+|\n+$/g, '');
    if (trim(text)) blocks.push({ verbatim: text });
  };
  for (let index = 0; index < tokens.length;) {
    const token = tokens[index]!;
    const close = token.nesting === 1 ? closeOf(tokens, index) : index;
    const inline = token.type === 'paragraph_open' ? tokens[index + 1]!.children ?? [] : null;
    // A paragraph reading as no text is source, as Python's reader keeps it.
    if (inline && !inline.some(isUnmodelledInBody) && inline.some((each) => (each.type === 'text' || each.type === 'code_inline') && trim(each.content))) {
      const [first, stop] = token.map!;
      verbatim(first);
      blocks.push({ inline });
      sourceFirst = stop;
    }
    index = close + 1;
  }
  verbatim(lines.length);
  return blocks;
}

function isUnmodelledInBody(token: Token, index: number, tokens: Token[]): boolean {
  const inLink = tokens.slice(0, index).findLast((each) => each.type === 'link_open' || each.type === 'link_close')?.type === 'link_open';
  return token.type === 'image'
    || (token.type === 'hardbreak' && inLink)
    || (token.type === 'html_inline' && !UNDERLINE_TAG.test(token.content))
    || (token.type === 'link_open' && token.markup === 'autolink');
}
