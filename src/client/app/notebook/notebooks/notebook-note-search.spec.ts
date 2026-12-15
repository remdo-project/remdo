import { expect, it } from 'vitest';
import { formatDateNodeLabel } from '#client/editor/features/date/date-label';
import type { NoteRead } from '#note-sdk';
import { outlineNote } from '#tests';
import { notebookNoteMatches } from './notebook-note-search';

const BULLET = { kind: 'bullet', number: null, headingLevel: null, checkbox: false } as const;
const ops = ['read'];
const run = (text: string) => ({ kind: 'text', text, marks: [] });

// As the server answers `step` over "- plan / - id:: k3x9 / - [x] step [d](date:2026-01-05) / > body line /
// 1. one / 1. two / - step three / - match deep / - other", trimmed to the fields read.
const ROOT = {
  ref: 'me', kind: 'account', text: 'o@example.test', operations: ops, moreMatches: false,
  children: [{
    ref: 'ws', kind: 'notebook', text: 'Personal', operations: ops, version: 'v',
    children: [{
      ref: 'ws/README.md', kind: 'document', text: 'README', operations: ops, version: 'v', outlineChildCount: 2,
      children: [outlineNote('ws_k3x9', 'plan', {
        outlineChildCount: 2,
        children: [outlineNote('ws_step', 'step', {
          checked: true,
          marker: { ...BULLET, checkbox: true },
          runs: [run('step '), { kind: 'date', date: '2026-01-05' }],
          matched: true,
          outlineChildCount: 3,
          children: [
            { ref: 'ws_body', kind: 'body', text: 'body line', operations: ops, version: 'v', blocks: [[run('body line')]] },
            outlineNote('ws_one', 'one', { marker: { ...BULLET, kind: 'number', number: 1 }, hasChildren: false }),
            outlineNote('ws_two', 'two', { marker: { ...BULLET, kind: 'number', number: 2 }, hasChildren: false }),
            outlineNote('ws_three', 'step three', { matched: true, outlineChildCount: 0, children: [] }),
          ],
        })],
      })],
    }],
  }],
} as unknown as NoteRead;

it('gives each match, a match under a match too, with its notebook, ancestors, body and first children', () => {
  const [step, three] = notebookNoteMatches(ROOT);

  const stepText = `step ${formatDateNodeLabel('2026-01-05')}`;
  expect(step!.ref).toBe('ws_step');
  expect(step!.result.path.map(({ id, text }) => [id, text])).toEqual([['ws', 'Personal'], ['ws_k3x9', 'plan'], ['ws_step', stepText]]);
  expect(step!.result.note).toMatchObject({ text: stepText, body: 'body line', checked: true });
  expect(step!.result.childPreview.notes.map(({ text }) => text)).toEqual(['one', 'two']);
  expect(step!.result.childPreview.markers.map(({ kind, number }) => [kind, number])).toEqual([['number', 1], ['number', 2]]);
  expect(step!.result.childPreview.totalCount).toBe(3);
  expect(three!.result.path.map(({ text }) => text)).toEqual(['Personal', 'plan', stepText, 'step three']);
  expect(three!.result.note.body).toBeNull();
});

it('leaves out notebooks matching by name, which the notebook list matches itself', () => {
  const root = {
    ref: 'me', kind: 'account', text: 'o@example.test', operations: ops, moreMatches: false,
    children: [{ ref: 'trip', kind: 'notebook', text: 'Trip', operations: ops, version: 'v', matched: true }],
  } as unknown as NoteRead;

  expect(notebookNoteMatches(root)).toEqual([]);
});
