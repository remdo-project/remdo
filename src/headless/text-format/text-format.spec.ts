import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { Document, Mark, Marker, OutlineNote, Run, TreeNote } from '../outline-tree/tree';
import { readDocument } from './read';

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
