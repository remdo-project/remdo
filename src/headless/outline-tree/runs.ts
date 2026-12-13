import type { Mark, OutlineNote, Run } from './tree';

// Python's reader (text_format.py) reads these rules from Markdown; Node applies them to editor
// text so a tree read from the editor matches what its written text reads back as.

/** The format's whitespace (docs/format.md), as WHITESPACE in backend/workspaces/text_format.py. */
export const WHITESPACE = '\t\n\v\f\r \u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000';
export const isSpace = (char: string) => char.length === 1 && WHITESPACE.includes(char);

// JavaScript's trim strips exactly the format's whitespace and U+FEFF (outline-tree.spec.ts), so
// only text holding U+FEFF needs the slower scan.
const hasBom = (text: string) => text.includes('\uFEFF');

export function trimStart(text: string): string {
  if (!hasBom(text)) return text.trimStart();
  let start = 0;
  while (start < text.length && isSpace(text[start]!)) start += 1;
  return text.slice(start);
}

export function trimEnd(text: string): string {
  if (!hasBom(text)) return text.trimEnd();
  let end = text.length;
  while (end > 0 && isSpace(text[end - 1]!)) end -= 1;
  return text.slice(0, end);
}

export const trim = (text: string) => (hasBom(text) ? trimEnd(trimStart(text)) : text.trim());

// As NAME and _is_name in backend/workspaces/text_format.py.
const NAME = /^([\p{L}\p{M}\p{N}]+(?: +[\p{L}\p{M}\p{N}]+)*)::(?: |\n?$)/u;
const EDGE_MARKS: readonly Mark[] = ['bold', 'italic', 'strike', 'underline'];
const PROPERTIES = new Set(['id']);

/** The name `text` starts with, when it reads as `name:: text`. */
export function nameOf(text: string): string | null {
  return NAME.exec(text)?.[1] ?? null;
}

/**
 * Editor text split into its name and the text after `name:: `. The editor keeps a backslash
 * before the `::` of text that would otherwise read as named; that text has no name, and the
 * backslash isn't part of it.
 */
export function splitName(text: string): { name: string | null; rest: string } {
  const escape = text.indexOf(String.raw`\::`);
  if (escape !== -1) {
    const unescaped = text.slice(0, escape) + text.slice(escape + 1);
    const name = nameOf(unescaped);
    if (name !== null && name.length === escape) return { name: null, rest: unescaped };
  }
  const name = nameOf(text);
  // A property's name would make the note a property line, which isn't a note.
  if (name === null || PROPERTIES.has(name)) return { name: null, rest: text };
  return { name, rest: text.slice(name.length + 2).replace(/^ /, '') };
}

/** The editor text holding a name and the text after it. */
export function joinName(name: string | null, text: string): string {
  if (name !== null) return trimEnd(`${name}:: ${text}`);
  const looksNamed = nameOf(text);
  return looksNamed === null ? text : `${looksNamed}\\${text.slice(looksNamed.length)}`;
}

export const isPlainText = (run: Run | undefined): run is Extract<Run, { kind: 'text' }> =>
  run?.kind === 'text' && run.marks.length === 0;

export function sharedMarks(link: Extract<Run, { kind: 'link' }>): Set<Mark> {
  const texts = link.runs.filter((run) => run.kind === 'text');
  if (texts.length === 0) return new Set();
  const shared = new Set(texts[0]!.marks);
  for (const run of texts.slice(1)) {
    for (const mark of shared) if (!run.marks.includes(mark)) shared.delete(mark);
  }
  shared.delete('code');
  return shared;
}

type Piece = { char: string; marks: Set<Mark> } | { link: Extract<Run, { kind: 'link' }>; marks: Set<Mark> };

/** Whether normalizeRuns would leave runs as they are, which most runs are, as _is_normal in Python. */
function isNormal(runs: readonly Run[]): boolean {
  let previous: Extract<Run, { kind: 'text' }> | null = null;
  for (const run of runs) {
    if (run.kind !== 'text') {
      previous = null;
      continue;
    }
    const marks = run.marks.join();
    if (!run.text || previous?.marks.join() === marks || [...run.marks].sort().join() !== marks) return false;
    if (run.marks.some((mark) => EDGE_MARKS.includes(mark)) && trim(run.text) !== run.text) return false;
    previous = run;
  }
  return true;
}

/** Whitespace at the edge of a marked span carries no mark, and neighbours with equal marks merge. */
export function normalizeRuns(runs: readonly Run[]): Run[] {
  const linked = runs.map((run) => (run.kind === 'link' ? { ...run, runs: normalizeRuns(run.runs) } : run));
  if (isNormal(linked)) return linked;
  const out: Run[] = [];
  let segment: Piece[] = [];
  const flush = () => {
    for (const mark of EDGE_MARKS) {
      let index = 0;
      while (index < segment.length) {
        if (!segment[index]!.marks.has(mark)) {
          index += 1;
          continue;
        }
        let end = index;
        while (end < segment.length && segment[end]!.marks.has(mark)) end += 1;
        for (const [from, step] of [[index, 1], [end - 1, -1]] as const) {
          for (let i = from; i >= index && i < end; i += step) {
            const piece = segment[i]!;
            if (!('char' in piece) || !isSpace(piece.char)) break;
            piece.marks.delete(mark);
          }
        }
        index = end;
      }
    }
    for (const piece of segment) {
      if (!('char' in piece)) {
        out.push(piece.link);
        continue;
      }
      const marks = [...piece.marks].sort();
      const previous = out.at(-1);
      if (previous?.kind === 'text' && previous.marks.join() === marks.join()) previous.text += piece.char;
      else out.push({ kind: 'text', text: piece.char, marks });
    }
    segment = [];
  };
  for (const run of linked) {
    if (run.kind === 'text') {
      for (const char of run.text) segment.push({ char, marks: new Set(run.marks) });
    } else if (run.kind === 'link') {
      segment.push({ link: run, marks: sharedMarks(run) });
    } else {
      flush();
      out.push(run);
    }
  }
  flush();
  return out;
}

/** Whitespace at a text's edges isn't text, but a code span's own spaces are its content. */
export function trimRuns(runs: readonly Run[]): Run[] {
  const copy = runs.map((run) => ({ ...run }));
  const first = copy[0];
  if (first?.kind === 'text' && !first.marks.includes('code')) first.text = trimStart(first.text);
  const last = copy.at(-1);
  if (last?.kind === 'text' && !last.marks.includes('code')) last.text = trimEnd(last.text);
  return copy.filter((run) => run.kind !== 'text' || run.text !== '');
}

const textsOf = (runs: readonly Run[]): Array<Extract<Run, { kind: 'text' }>> =>
  runs.flatMap((run) => (run.kind === 'text' ? [run] : run.kind === 'link' ? textsOf(run.runs) : []));

/** Whether a note's text is all struck through, its dates and the spaces around them aside. */
export function isStruck(runs: readonly Run[]): boolean {
  const texts = textsOf(runs).filter((run) => trim(run.text) !== '');
  return texts.length > 0 && texts.every((run) => run.marks.includes('strike'));
}

/** Whether `note` reads as checked: by its checkbox, or without one by its text all struck through. */
export const isChecked = (note: OutlineNote) => (note.checkbox === null ? isStruck(note.runs) : note.checkbox === 'checked');

/** Runs with all their text struck through, or none of it. */
export function withStrike(runs: readonly Run[], struck: boolean): Run[] {
  return runs.map((run) => {
    if (run.kind === 'link') return { ...run, runs: withStrike(run.runs, struck) };
    if (run.kind !== 'text') return run;
    const marks = run.marks.filter((mark) => mark !== 'strike');
    return { ...run, marks: struck ? [...marks, 'strike'] : marks };
  });
}

// Two spaces, or a backslash not itself escaped, ending a line before another.
const HARD_BREAK = /(?: {2}|(?<!\\)(?:\\\\)*\\)\n/;

/**
 * Verbatim source as the reader keeps it: on its lines, each starting at its text, when one ends
 * in a hard break, and otherwise joined into one line.
 */
export function trimVerbatim(source: string): string {
  const text = trim(source);
  if (!HARD_BREAK.test(text)) return trim(text.replace(/\n[ \t]*/g, ' '));
  return text.split('\n').map((line) => line.replace(/^[ \t]+/, '')).join('\n');
}
