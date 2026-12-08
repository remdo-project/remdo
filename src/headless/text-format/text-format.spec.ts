import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { unheld } from '../outline-tree/operations';
import type { Document, Mark, Marker, OutlineNote, Run, TreeNote } from '../outline-tree/tree';
import { readDocument, readText } from './read';
import { textOf } from './write';

const fixture = (name: string) => readFileSync(`tests/fixtures/outline-tree/${name}`, 'utf8');

// A tree note or run as read.yaml gives it, leaving out what most hold.
type GivenRun = Exclude<Run, { kind: 'text' | 'link' }> | { kind: 'text'; text: string; marks?: Mark[] } | { kind: 'link'; href: string; runs: GivenRun[] };
interface GivenNote {
  kind: TreeNote['kind'];
  marker?: Marker;
  checkbox?: OutlineNote['checkbox'];
  name?: string;
  runs?: GivenRun[];
  id?: string;
  children?: GivenNote[];
  blocks?: GivenRun[][];
}

function filled(note: GivenNote): TreeNote {
  if (note.kind === 'body') return { kind: 'body', blocks: (note.blocks ?? []).map((block) => block.map(filledRun)), cacheId: null };
  return {
    kind: 'outline',
    marker: note.marker ?? { kind: 'bullet' },
    checkbox: note.checkbox ?? null,
    name: note.name ?? null,
    runs: (note.runs ?? []).map(filledRun),
    id: note.id ?? null,
    cacheId: null,
    children: (note.children ?? []).map(filled),
  };
}

function filledRun(run: GivenRun): Run {
  if (run.kind === 'text') return { kind: 'text', text: run.text, marks: run.marks ?? [] };
  if (run.kind === 'link') return { kind: 'link', href: run.href, runs: run.runs.map(filledRun) };
  return run;
}

const notesOf = (notes: readonly TreeNote[]): TreeNote[] =>
  notes.flatMap((note) => [note, ...(note.kind === 'outline' ? notesOf(note.children) : [])]);

// The same cases check Python's read (test_text_format.py).
describe('reading a document', () => {
  const cases = parse(fixture('read.yaml')) as Array<{ name: string; source: string; id?: string; children: GivenNote[] }>;

  it.each(cases)('$name', ({ source, id, children }) => {
    expect(readDocument(source)).toEqual({ id: id ?? null, children: children.map(filled) });
  });

  // Python's reader keeps the same notes (test_text_format.py).
  it('keeps every note nested past the parser\'s default depth, and content past its limit as a body', () => {
    const outline = (depth: number) => Array.from({ length: depth }, (_, level) => `${'    '.repeat(level)}- level ${level}\n`).join('');
    const depthOf = (notes: TreeNote[]): number => (notes[0]?.kind === 'outline' ? 1 + depthOf(notes[0].children) : 0);
    expect(depthOf(readDocument(outline(60)).children)).toBe(60);

    let notes = readDocument(outline(260)).children;
    while (notes.at(-1)?.kind === 'outline') notes = (notes.at(-1) as OutlineNote).children;
    expect(JSON.stringify(notes.at(-1))).toContain('level 259');
  });

  it.each(['document', 'test-document'])('reads %s.md as its shared tree', (name) => {
    expect(readDocument(fixture(`${name}.md`))).toEqual(JSON.parse(fixture(`${name}.json`)) as Document);
  });
});

// The same cases check Python's text_of (test_text_format.py).
describe('a note\'s text', () => {
  const cases = parse(fixture('note-text.yaml')) as Array<{ name: string; source: string; texts: string[] }>;

  it.each(cases)('$name', ({ source, texts }) => {
    expect(notesOf(readDocument(source).children).map(textOf)).toEqual(texts);
  });

  it.each(JSON.parse(fixture('runs.json')) as Array<{ normalized: Run[] }>)('reads back as normalized runs $normalized', ({ normalized }) => {
    const note: OutlineNote = { kind: 'outline', marker: { kind: 'bullet' }, checkbox: 'open', name: null, runs: normalized, id: null, cacheId: null, children: [] };
    expect(readText(textOf(note))).toEqual({ name: null, runs: normalized });
  });

  it('reads what would start a marker or checkbox at a line\'s start as text', () => {
    expect(readText('- [x] 1. a')).toEqual({ name: null, runs: [{ kind: 'text', text: '- [x] 1. a', marks: [] }] });
    expect(readText('due:: **soon**')).toEqual({ name: 'due', runs: [{ kind: 'text', text: 'soon', marks: ['bold'] }] });
  });
});

// Python checks the same trees by writing and reading them back (test_text_format.py).
describe('what the text format holds', () => {
  const cases = parse(readFileSync('tests/fixtures/outline-tree/holds.yaml', 'utf8')) as Array<{ name: string; holds: boolean; children: GivenNote[] }>;

  it.each(cases)('$name', ({ holds, children }) => {
    expect(unheld({ id: null, children: children.map(filled) })).toHaveLength(holds ? 0 : 1);
  });

  // Python's reader drops a list item nested 200 levels deep, so an ID line there doesn't read as one.
  it.each([[198, true], [199, false]])('holds an ID on a note %i list levels deep: %s', (depth, holds) => {
    let note: GivenNote = { kind: 'outline', id: 'k3x9' };
    for (let level = 1; level < depth; level += 1) note = { kind: 'outline', children: [note] };
    expect(unheld({ id: null, children: [filled(note)] })).toHaveLength(holds ? 0 : 1);
  });
});
