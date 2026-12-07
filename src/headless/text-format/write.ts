// The text format's note-line writer (docs/format.md, under Canonical spelling), as `text_of` and
// `write_runs` in backend/workspaces/text_format.py: a note's text in canonical spelling.

import { isSpace, isStruck, nameOf, sharedMarks, trim, trimEnd, trimStart, withStrike } from '../outline-tree/runs';
import type { Mark, Run, TreeNote } from '../outline-tree/tree';
import { sameJson } from '../outline-tree/apply';
import { asRead, PY_SPACE, readRuns } from './read';

const MARK_ORDER: readonly Mark[] = ['bold', 'italic', 'strike', 'underline'];
const DELIMITED: readonly Mark[] = ['bold', 'italic', 'strike'];
const OPEN: Partial<Record<Mark, string>> = { bold: '**', italic: '*', strike: '~~', underline: '<u>' };
const CLOSE: Partial<Record<Mark, string>> = { bold: '**', italic: '*', strike: '~~', underline: '</u>' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// A link target holding these is written between angle brackets.
const BRACKETED = new RegExp(`[${PY_SPACE}()<>]`);

/**
 * A read note's text (docs/specs/outliner/note-model.md, under Note kinds): an outline note's name
 * and text, a checked note's strikethrough aside, or a body's Markdown, as tools spell them.
 */
export function textOf(note: TreeNote): string {
  if (note.kind === 'body') return bodySource(note.blocks).join('\n');
  const runs = note.checkbox === null && isStruck(note.runs) ? asRead(withStrike(note.runs, false)) : note.runs;
  const text = writeRuns(runs, true);
  if (note.name !== null) return trimEnd(`${note.name}:: ${text}`);
  return nameOf(text) === null ? text : text.replace('::', String.raw`\::`);
}

/** The lines tools write for a body's blocks, a blank line between them. */
export function bodySource(blocks: readonly (readonly Run[])[]): string[] {
  return blocks.flatMap((block, index) => [...(index > 0 ? [''] : []), ...writeRuns(block, true).split('\n')]);
}

/**
 * Runs' text, in the first spelling that reads back as them: marks nested in a fixed order, or
 * else in the orders crossing marks need. Failing that, the first whose letters keep their marks,
 * losing marks only on whitespace, rather than one that reads a delimiter as literal text.
 */
export function writeRuns(runs: readonly Run[], lineStart = false): string {
  const [plain, crowded] = spell(runs, lineStart);
  // Where no two marks change at one place, the spellings are the same.
  if (!crowded) return plain;
  const spellings = [...new Set([
    plain,
    spell(runs, lineStart, { reach: true })[0],
    spell(runs, lineStart, { crossing: true })[0],
    spell(runs, lineStart, { split: true })[0],
  ])];
  if (spellings.length === 1) return plain;
  const reads = spellings.map(readRuns);
  const exact = reads.findIndex((read) => sameJson(read, runs));
  if (exact !== -1) return spellings[exact]!;
  const wanted = markedLetters(runs);
  const kept = reads.findIndex((read) => sameJson(markedLetters(read), wanted));
  return kept === -1 ? plain : spellings[kept]!;
}

function markedLetters(runs: readonly Run[]): unknown[] {
  return runs.flatMap((run): unknown[] => {
    if (run.kind === 'text') return [...run.text].map((char) => [char, isSpace(char) ? null : run.marks]);
    if (run.kind === 'link') return [['link', run.href], ...markedLetters(run.runs)];
    return [run];
  });
}

const carriedMarks = (run: Run | undefined): Set<Mark> =>
  run?.kind === 'text' ? new Set(run.marks) : run?.kind === 'link' ? sharedMarks(run) : new Set();

/** `text` as its leading whitespace, the rest, and its trailing whitespace. */
function edges(text: string): [string, string, string] {
  const core = trim(text);
  const start = text.length - trimStart(text).length;
  return [text.slice(0, start), core, text.slice(start + core.length)];
}

interface Spelling {
  reach?: boolean;
  crossing?: boolean;
  split?: boolean;
}

/**
 * Runs' text with marks nested in MARK_ORDER, underline innermost; or, `reach`, with the delimiter
 * reaching furthest outermost; or, `crossing`, that and underline, a tag that needn't nest, apart
 * from the delimiters; or, `split`, crossing and changing marks around a text's edge whitespace.
 */
function spell(runs: readonly Run[], lineStart: boolean, options: Spelling = {}): [string, boolean] {
  const split = options.split ?? false;
  const crossing = (options.crossing ?? false) || split;
  const reach = (options.reach ?? false) || crossing;
  const out: string[] = [];
  const stack: Mark[] = [];
  let tagged = false;
  let crowded = false;
  let atStart = lineStart;
  let afterBreak = false;

  const extent = (mark: Mark, start: number) => {
    let end = start;
    while (end < runs.length && carriedMarks(runs[end]).has(mark)) end += 1;
    return end;
  };
  const openMarks = () => new Set<Mark>(tagged ? [...stack, 'underline'] : stack);

  // Between the delimiters closing and those opening, the tag is the punctuation that lets each of
  // them close or open next to a letter or whitespace.
  const close = (kept: Set<Mark>) => {
    while (stack.some((mark) => !kept.has(mark))) out.push(CLOSE[stack.pop()!]!);
    if (tagged && !kept.has('underline')) {
      tagged = false;
      out.push(CLOSE.underline!);
    }
  };

  const retarget = (wanted: Set<Mark>, index = 0) => {
    const before = out.length;
    if (stack.length > 0 || tagged) close(wanted);
    if (wanted.size > 0) {
      if (crossing && !tagged && wanted.has('underline')) {
        tagged = true;
        out.push(OPEN.underline!);
      }
      const opening = (crossing ? DELIMITED : MARK_ORDER).filter((mark) => wanted.has(mark) && !stack.includes(mark));
      if (reach) {
        const key = (mark: Mark): [number, number] => [mark === 'underline' ? 1 : 0, -extent(mark, index)];
        opening.sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
      }
      for (const mark of opening) {
        out.push(OPEN[mark]!);
        stack.push(mark);
      }
    }
    crowded ||= out.length - before > 1;
  };

  runs.forEach((run, index) => {
    if (run.kind === 'link') {
      const following = runs[index + 1];
      const continuing = new Set(following?.kind === 'text' ? following.marks : []);
      retarget(new Set([...sharedMarks(run)].filter((mark) => openMarks().has(mark) || continuing.has(mark))), index);
      const href = BRACKETED.test(run.href) ? `<${run.href}>` : run.href;
      const outer = openMarks();
      const label = run.runs.map((inner) => (inner.kind === 'text' ? { ...inner, marks: inner.marks.filter((mark) => !outer.has(mark)) } : inner));
      const [text, labelCrowded] = spell(label, false, { reach, crossing, split });
      crowded ||= labelCrowded;
      out.push(`[${text}](${href})`);
    } else if (run.kind === 'text' && split && !run.marks.includes('code')) {
      const wanted = new Set(run.marks);
      const [lead, core, trail] = edges(run.text);
      if (lead) {
        close(wanted);
        out.push(lead);
      }
      if (core) {
        retarget(wanted, index);
        out.push(escape(core, atStart && !lead, afterBreak && !lead));
      }
      if (trail) {
        const following = runs[index + 1];
        close(new Set([...wanted].filter((mark) => following !== undefined && carriedMarks(following).has(mark))));
        out.push(trail);
      }
    } else if (run.kind === 'text') {
      retarget(new Set(run.marks), index);
      out.push(run.marks.includes('code') ? code(run.text) : escape(run.text, atStart, afterBreak));
    } else if (run.kind === 'break') {
      // A mark can't close at a line's start, so it closes before the break.
      retarget(new Set());
      out.push('\\\n');
      atStart = afterBreak = true;
      return;
    } else {
      retarget(new Set());
      out.push(run.kind === 'verbatim' ? run.text : `[${escape(dateLabel(run.date))}](date:${run.date})`);
    }
    atStart = afterBreak = false;
  });
  retarget(new Set());
  return [out.join(''), crowded];
}

function dateLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

function code(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const padded = longest > 0 || text.startsWith('`') || text.endsWith('`')
    || (text.startsWith(' ') && text.endsWith(' ') && text.replace(/^ +| +$/g, '') !== '');
  return padded ? `${fence} ${text} ${fence}` : `\`${text}\``;
}

function escape(text: string, atLineStart = false, afterBreak = false): string {
  let escaped = text.replace(/([\\`*_[\]<&~])/g, String.raw`\$1`);
  if (atLineStart) {
    escaped = escaped.replace(/^([#>+-])/, String.raw`\$1`);
    // Python's `\d` takes any decimal digit.
    escaped = escaped.replace(/^(\p{Nd}+)([.)])/u, String.raw`$1\$2`);
  }
  // Under a paragraph's line, these would start a setext underline or a table's delimiter row.
  if (afterBreak) escaped = escaped.replace(/^([=|:])/, String.raw`\$1`);
  return escaped;
}
