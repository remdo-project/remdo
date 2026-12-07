// The text format's reader (docs/format.md), as `read` and `read_text` in
// backend/workspaces/text_format.py: Markdown read into the outline tree. The shared cases in
// tests/fixtures/outline-tree pin the two readers to one reading.

import MarkdownIt from 'markdown-it';
import type { Token } from 'markdown-it';
import { nameOf, normalizeRuns, trim, trimRuns } from '../outline-tree/runs';
import type { Document, Mark, Marker, OutlineNote, Run, TreeNote } from '../outline-tree/tree';

// Deep enough for any outline people write; the parser's default of 20 levels drops content
// nested past nine list levels, which would leave part of a document unread.
const MAX_NESTING = 400;
// Python's str.isspace, which its reader's strip, lstrip and `\s` use: the format's whitespace
// with the information separators and NEL.
const PY_SPACE = '\t\n\v\f\r \u001C\u001D\u001E\u001F\u0085\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000';
const PROPERTY = /^id::(?: |$)/;
// A quote line without `>` continues a paragraph lazily, so its indent is not content.
const QUOTE = /^[ \t]*(?:>[ \t]?)?/;
const CHECKBOX = /^\[([ x])\](?:[ \t]+|$)/i;
const MARKS: Record<string, Mark> = { strong: 'bold', em: 'italic', s: 'strike' };
const DATE = /^date:(\d{4})-(\d{2})-(\d{2})$/;
const UNDERLINE = /^<\/?u>$/;
// The note ID alphabet (docs/specs/outliner/note-ids.md): no `-` or `_`, at most 20 characters.
const NOTE_ID = /^[a-z0-9]{1,20}$/i;
const ITEM = new RegExp(`^([${PY_SPACE}]*)([-*+]|\\d+[.)])([${PY_SPACE}]*)([^${PY_SPACE}]?)`);

const markdown = new MarkdownIt('commonmark', { maxNesting: MAX_NESTING }).enable(['strikethrough', 'table']);
// Reading keeps every link target as written: markdown-it's checks and encoding exist for rendering
// HTML, and would turn `file:` links into text and `café.md` into `caf%C3%A9.md`.
markdown.validateLink = () => true;
markdown.normalizeLink = (url) => url;
markdown.normalizeLinkText = (url) => url;

const isPySpace = (char: string) => PY_SPACE.includes(char);

function leadingWidth(line: string): number {
  let width = 0;
  while (width < line.length && isPySpace(line[width]!)) width += 1;
  return width;
}

const isBlank = (line: string) => leadingWidth(line) === line.length;

/** A text's lines, as the reader numbers them. */
const linesOf = (source: string) => source.replaceAll('\r\n', '\n').replaceAll('\r', '\n').replace(/\n$/, '').split('\n');

interface ReadOutline extends Omit<OutlineNote, 'children'> {
  children: ReadNote[];
}

/** A body read as its lines, which become blocks once the whole document is read. */
interface ReadBody {
  kind: 'body';
  lines: string[];
}

type ReadNote = ReadOutline | ReadBody;

interface Owner {
  id: string | null;
  children: ReadNote[];
}

/** The document a Markdown text reads as; any text reads as one. */
export function readDocument(source: string): Document {
  const lines = linesOf(source);
  const document: Owner = { id: null, children: [] };
  let parsed = lines;
  let firstLine = 0;
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (end !== -1) {
    document.children.push({ kind: 'body', lines: lines.slice(0, end + 1) });
    parsed = lines.map((line, index) => (index <= end ? '' : line));
    firstLine = end + 1;
  }
  new Reader(lines, markdown.parse(parsed.join('\n'), {}), firstLine).section(document);
  return { id: document.id, children: document.children.map(treeNote) };
}

function treeNote(note: ReadNote): TreeNote {
  if (note.kind === 'body') return { kind: 'body', blocks: bodyBlocks(note.lines), cacheId: null };
  return { ...note, children: note.children.map(treeNote) };
}

function outline(marker: Marker): ReadOutline {
  return { kind: 'outline', marker, checkbox: null, name: null, runs: [], id: null, cacheId: null, children: [] };
}

function closeOf(tokens: readonly Token[], open: number): number {
  const close = tokens[open]!.type.replace(/_open$/, '_close');
  const { level } = tokens[open]!;
  let index = open + 1;
  while (tokens[index]!.type !== close || tokens[index]!.level !== level) index += 1;
  return index;
}

class Reader {
  private readonly identified = new Set<Owner>();

  private readonly lines: string[];

  constructor(lines: readonly string[], private readonly tokens: Token[], private readonly firstLine: number) {
    this.lines = [...lines];
  }

  section(document: Owner) {
    const sections: Array<[number, Owner]> = [[0, document]];
    const owner = () => sections.at(-1)![1];
    const heading = (index: number) => {
      const level = Number(this.tokens[index]!.tag.slice(1));
      while (sections.length > 1 && sections.at(-1)![0] >= level) sections.pop();
      const inline = this.tokens[index + 1]!;
      const note = { ...outline({ kind: 'heading', level }), ...named(inline.content, inline.children ?? []) };
      owner().children.push(note);
      sections.push([level, note]);
    };
    this.blocks(0, this.tokens.length, owner, 0, heading);
  }

  /**
   * Read tokens[start, end) as an owner's children: a document's or heading's, or a list item's
   * lines `region`. Headings and list items divide them; everything else between, lines no token
   * covers included, is one body.
   */
  private blocks(start: number, end: number, owner: () => Owner, indent: number, onHeading?: (index: number) => void, region?: [number, number]) {
    let [last, tail] = region ?? [this.firstLine, this.lines.length];
    let body: string[] = [];
    let bodyStop = 0;

    const flush = () => {
      if (body.length > 0) {
        owner().children.push({ kind: 'body', lines: body });
        body = [];
      }
    };

    const add = (first: number, stop: number, quoted = false, code = false) => {
      const raw = this.lines.slice(first, stop);
      // Outside a list item, indent short of code means nothing, and kept it would join the body
      // to a list item written before it.
      const lines = quoted ? raw.map((line) => line.replace(QUOTE, '')) : dedent(raw, region || code ? indent : 3);
      const lead = lines.findIndex((line) => !isBlank(line));
      if (lead === -1) return;
      const trail = [...lines].reverse().findIndex((line) => !isBlank(line));
      if (body.length > 0 && first + lead - bodyStop > 0) body.push('');
      body.push(...lines.slice(lead, lines.length - trail));
      bodyStop = stop - trail;
    };

    let index = start;
    while (index < end) {
      const token = this.tokens[index]!;
      if (token.nesting === -1 || !token.map) {
        index += 1;
        continue;
      }
      const [first, stop] = token.map;
      add(last, first);
      last = stop;
      const close = token.nesting === 1 ? closeOf(this.tokens, index) : index;
      if (token.type === 'heading_open' && onHeading) {
        flush();
        onHeading(index);
      } else if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') {
        this.list(index, close, owner(), flush);
      } else {
        // Under a list item, a quote only wraps its body.
        add(first, stop, region !== undefined && token.type === 'blockquote_open', token.type === 'code_block');
      }
      index = close + 1;
    }
    add(last, tail);
    flush();
  }

  /**
   * Read a list's items into `owner`. Property lines aren't children, so the body being gathered
   * ends only at the first note, `beforeNote` closing it.
   */
  private list(open: number, close: number, owner: Owner, beforeNote: () => void) {
    const ordered = this.tokens[open]!.type === 'ordered_list_open';
    const start = this.tokens[open]!.attrGet('start');
    let number = start === null ? 1 : Number(start);
    let first = true;
    for (let index = open + 1; index < close; index += 1) {
      if (this.tokens[index]!.type !== 'list_item_open') continue;
      const itemClose = closeOf(this.tokens, index);
      const inline = this.propertyInline(index, itemClose);
      if (inline) {
        this.property(inline, owner);
      } else {
        beforeNote();
        let marker: Marker = { kind: 'bullet' };
        if (ordered) {
          // A list right after numbered notes starts again, even at 1, as Markdown numbers it.
          const previous = owner.children.at(-1);
          const restarts = previous?.kind === 'outline' && previous.marker.kind === 'number';
          marker = { kind: 'number', start: first && (number !== 1 || restarts) ? number : null };
        }
        this.item(index, itemClose, owner, marker);
        first = false;
      }
      number += 1;
      index = itemClose;
    }
  }

  /** The inline token of the paragraph on a list item's marker line, if any. */
  private inlineOf(open: number): Token | null {
    const after = this.tokens[open + 1]!;
    return after.type === 'paragraph_open' && after.map?.[0] === this.tokens[open]!.map![0] ? this.tokens[open + 2]! : null;
  }

  /** The inline token of a property line: a list item holding only `id:: value` on one line. */
  private propertyInline(open: number, close: number): Token | null {
    const inline = this.inlineOf(open);
    if (!inline || inline.content.includes('\n') || close !== open + 4) return null;
    return PROPERTY.test(inline.content.replace(CHECKBOX, '')) ? inline : null;
  }

  private property(inline: Token, owner: Owner) {
    // A property's first line takes effect even when its value has none; later ones are ignored.
    if (this.identified.has(owner)) return;
    this.identified.add(owner);
    const text = plain(stripPrefix(inline.children ?? [], CHECKBOX));
    const separator = text.indexOf('::');
    const value = trim(separator === -1 ? '' : text.slice(separator + 2));
    if (NOTE_ID.test(value)) owner.id = value;
  }

  private item(open: number, close: number, owner: Owner, marker: Marker) {
    const line = this.tokens[open]!.map![0];
    const after = this.tokens[open + 1]!;
    const inline = this.inlineOf(open);
    let content = inline?.content ?? '';
    const indent = itemIndent(this.lines[line]!);
    let textEnd = open + 1;
    let stop = line + 1;
    if (inline) {
      textEnd = closeOf(this.tokens, open + 1) + 1;
      stop = after.map![1];
    } else if (after.map?.[0] === line) {
      // A block starting on the marker's line is a child; it reads without the marker.
      stop = line;
      this.lines[line] = ' '.repeat(indent) + this.lines[line]!.slice(indent);
    }
    const note = outline(marker);
    const checkbox = CHECKBOX.exec(content);
    if (checkbox) {
      note.checkbox = checkbox[1] === ' ' ? 'open' : 'checked';
      content = content.slice(checkbox[0].length);
    }
    if (inline) Object.assign(note, named(content, checkbox ? stripPrefix(inline.children ?? [], CHECKBOX) : inline.children ?? []));
    owner.children.push(note);
    this.blocks(textEnd, close, () => note, indent, undefined, [stop, this.tokens[open]!.map![1]]);
  }
}

function named(content: string, tokens: readonly Token[]): { name: string | null; runs: Run[] } {
  const name = nameOf(content);
  if (name === null) return { name, runs: runsOf(tokens, content) };
  const prefix = new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}:: ?`);
  const after = name.length + 2;
  return { name, runs: runsOf(stripPrefix(tokens, prefix), content.slice(content[after] === ' ' ? after + 1 : after)) };
}

/** Runs as the format reads them, marks moved off surrounding whitespace (docs/format.md). */
const asRead = (runs: readonly Run[]) => trimRuns(normalizeRuns(runs));

/** A text's runs; a body paragraph's hard breaks are `breaks`, where a note's keep it verbatim. */
function runsOf(tokens: readonly Token[], content: string, breaks = false): Run[] {
  let inLink = false;
  const unmodelled = tokens.some((token) => {
    inLink = token.type === 'link_open' || (inLink && token.type !== 'link_close');
    return token.type === 'image'
      || (token.type === 'hardbreak' && (!breaks || inLink))
      || (token.type === 'html_inline' && !UNDERLINE.test(token.content))
      || (token.type === 'link_open' && token.markup === 'autolink');
  });
  if (unmodelled) {
    // A hard break keeps the text on its lines; other continuation lines join into one.
    const source = tokens.some((token) => token.type === 'hardbreak')
      ? trim(content).split('\n').map((line) => line.replace(/^[ \t]+/, '')).join('\n')
      : trim(content.replace(/\n[ \t]*/g, ' '));
    return [{ kind: 'verbatim', text: source }];
  }
  const top: Run[] = [];
  let target = top;
  const marks: Mark[] = [];
  let inDate = false;

  const push = (text: string, extra: Mark[] = []) => {
    if (!text) return;
    const current = [...new Set([...marks, ...extra])].sort();
    const previous = target.at(-1);
    if (previous?.kind === 'text' && previous.marks.join() === current.join()) previous.text += text;
    else target.push({ kind: 'text', text, marks: current });
  };

  for (const token of tokens) {
    const mark = token.type === 'html_inline' ? 'underline' : MARKS[token.type.replace(/_(?:open|close)$/, '')];
    if (inDate) {
      inDate = token.type !== 'link_close';
    } else if (mark) {
      if (token.nesting === 1 || token.content === '<u>') marks.push(mark);
      else if (marks.includes(mark)) marks.splice(marks.lastIndexOf(mark), 1);
    } else if (token.type === 'text') {
      push(token.content);
    } else if (token.type === 'softbreak') {
      push(' ');
    } else if (token.type === 'hardbreak') {
      // An empty line can't sit inside a paragraph in the editor, so breaks in a row are one.
      while (top.length > 1) {
        const last = top.at(-1)!;
        if (last.kind !== 'text' || trim(last.text) !== '' || top.at(-2)!.kind !== 'break') break;
        top.pop();
      }
      if (top.at(-1)?.kind !== 'break') top.push({ kind: 'break' });
    } else if (token.type === 'code_inline') {
      push(token.content, ['code']);
    } else if (token.type === 'link_open') {
      const href = String(token.attrGet('href') ?? '');
      if (isDate(href)) {
        // A date's label is presentation: it reads as its date.
        top.push({ kind: 'date', date: href.slice(5) });
        inDate = true;
      } else {
        const link = { kind: 'link' as const, href, runs: [] as Run[] };
        top.push(link);
        target = link.runs;
      }
    } else if (token.type === 'link_close') {
      target = top;
    }
  }
  return asRead(top);
}

/** Whether a `date:` link names a real date, from year 1, as Python's datetime.date takes them. */
function isDate(href: string): boolean {
  const found = DATE.exec(href);
  if (!found) return false;
  const [year, month, day] = found.slice(1).map(Number) as [number, number, number];
  // Date.UTC maps years below 100 to 1900 onward, so the year is set apart.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return year >= 1 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * A body's blocks: a paragraph's text with breaks, or the Markdown between paragraphs, front
 * matter included, as one verbatim run of its lines as written.
 */
function bodyBlocks(lines: readonly string[]): Run[][] {
  if (lines.length > 1 && lines[0] === '---' && lines.at(-1) === '---') return [[{ kind: 'verbatim', text: lines.join('\n') }]];
  const tokens = markdown.parse(lines.join('\n'), {});
  const blocks: Run[][] = [];
  let sourceFirst = 0;
  const verbatim = (stop: number) => {
    const text = lines.slice(sourceFirst, stop).join('\n').replace(/^\n+|\n+$/g, '');
    if (trim(text)) blocks.push([{ kind: 'verbatim', text }]);
  };
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    const close = token.nesting === 1 ? closeOf(tokens, index) : index;
    const [first, stop] = token.map!;
    const runs = token.type === 'paragraph_open' ? runsOf(tokens[index + 1]!.children ?? [], tokens[index + 1]!.content, true) : null;
    // Lines no token covers, such as link reference definitions, are source too.
    if (runs && runs.length > 0 && !(runs.length === 1 && runs[0]!.kind === 'verbatim')) {
      verbatim(first);
      blocks.push(runs);
      sourceFirst = stop;
    }
    index = close + 1;
  }
  verbatim(lines.length);
  return blocks;
}

function plain(tokens: readonly Token[]): string {
  return tokens
    .filter((token) => token.type === 'text' || token.type === 'code_inline' || token.type === 'softbreak')
    .map((token) => (token.type === 'softbreak' ? ' ' : token.content))
    .join('');
}

function stripPrefix(tokens: readonly Token[], pattern: RegExp): Token[] {
  const [first, ...rest] = tokens;
  if (first?.type !== 'text') return [...tokens];
  const copy: Token = Object.assign(Object.create(Object.getPrototypeOf(first) as object) as Token, first);
  copy.content = first.content.replace(pattern, '');
  return [copy, ...rest];
}

function itemIndent(line: string): number {
  const match = ITEM.exec(line);
  if (!match) return 0;
  const [, indent, marker, spaces, text] = match as unknown as [string, string, string, string, string];
  // CommonMark: content after a blank marker line, or after an indented code start, sits one
  // column past the marker.
  return indent.length + marker.length + (text && spaces.length <= 4 ? spaces.length : 1);
}

function dedent(lines: readonly string[], limit: number): string[] {
  const width = Math.min(limit, ...lines.filter((line) => !isBlank(line)).map(leadingWidth));
  return lines.map((line) => line.slice(Math.min(width, leadingWidth(line))));
}
