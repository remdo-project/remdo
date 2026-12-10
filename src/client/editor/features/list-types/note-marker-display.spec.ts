import { $getNoteByText, copySelectionClipboardData, getNoteElement, meta, pasteText, placeCaretAtNote, selectStructuralNotes, typeText } from '#tests';
import { markerState } from '#client/editor/outline/note-state';
import { $setState } from 'lexical';
import { $applyTree } from '../../../../headless/outline-tree/apply';
import { readDocument } from '../../../../headless/text-format/read';
import { expect, it } from 'vitest';

import type { RemdoTestApi } from '#client/editor/dev';

const NOTES = ['note1', 'note2', 'note3'];

const shown = (remdo: RemdoTestApi) =>
  NOTES.map((text) => {
    const { marker, number, headingLevel, checkbox } = getNoteElement(remdo, text).dataset;
    return { marker, number, headingLevel, checkbox };
  });

it('shows each note its own marker and number', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await remdo.mutate(() => {
    $setState($getNoteByText('note1'), markerState, 'heading:2');
    $setState($getNoteByText('note2'), markerState, 'number:3');
    $setState($getNoteByText('note3'), markerState, 'number');
  });

  expect(shown(remdo)).toEqual([
    { marker: 'heading', number: undefined, headingLevel: '2', checkbox: undefined },
    { marker: 'number', number: '3', headingLevel: undefined, checkbox: undefined },
    { marker: 'number', number: '4', headingLevel: undefined, checkbox: undefined },
  ]);
});

it('shows each note\'s own checkbox, whatever its siblings have', meta({ document: '- [ ] a\n- ~~b~~\n- [x] c' }), async ({ remdo }) => {
  const shown = (text: string) => {
    const element = getNoteElement(remdo, text);
    return [element.dataset.noteChecked, element.dataset.checkbox, element.getAttribute('role'), element.getAttribute('aria-checked')];
  };

  expect(shown('a')).toEqual([undefined, 'true', 'checkbox', 'false']);
  expect(shown('b')).toEqual(['true', undefined, null, null]);
  expect(shown('c')).toEqual(['true', 'true', 'checkbox', 'true']);
});

it('numbers a note from 1 when the note before it is not numbered', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await remdo.mutate(() => {
    $setState($getNoteByText('note1'), markerState, 'number:5');
    $setState($getNoteByText('note3'), markerState, 'number');
  });

  expect(shown(remdo).map(({ number }) => number)).toEqual(['5', undefined, '1']);
});

it('numbers a note from 1 after a body', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await remdo.mutate(() => $applyTree(readDocument('1. a\n\npara\n\n1. b\n')));

  expect(getNoteElement(remdo, 'b').dataset.number).toBe('1');
});

it('keeps a check list its checkbox semantics while a note\'s text is edited', meta({ document: '- [ ] a\n- [x] b' }), async ({ remdo }) => {
  await placeCaretAtNote(remdo, 'b', Number.POSITIVE_INFINITY);
  await typeText(remdo, 'x');

  const note = getNoteElement(remdo, 'bx');
  expect([note.dataset.checkbox, note.getAttribute('role'), note.getAttribute('aria-checked')]).toEqual(['true', 'checkbox', 'true']);
});

it('copies each note\'s own checkbox into HTML', meta({ document: '- ~~a~~\n- b\n    - [ ] c\n    - [x] d' }), async ({ remdo }) => {
  const exported = (text: string) =>
    remdo.validate(() => {
      const { element } = $getNoteByText(text).exportDOM(remdo.editor);
      return element instanceof HTMLElement ? [element.getAttribute('role'), element.getAttribute('aria-checked')] : null;
    });

  expect(exported('a')).toEqual([null, null]);
  expect(exported('c')).toEqual(['checkbox', 'false']);
  expect(exported('d')).toEqual(['checkbox', 'true']);
});

it('copies a list that reads as numbered into HTML as a numbered list', meta({ document: '- p\n    1. a\n    2. b\n- q' }), async ({ remdo }) => {
  await selectStructuralNotes(remdo, 'p', 'b');
  const copied = await copySelectionClipboardData(remdo);
  await placeCaretAtNote(remdo, 'q', Number.POSITIVE_INFINITY);
  await pasteText(remdo, copied.getData('text/plain'), copied.getData('text/html'));

  expect(remdo.editorSession.root.content.getChildren().map((note) => note.getChildListType())).toEqual(['number', null, 'number']);
});

it('keeps the checkboxes of a numbered list copied into HTML', meta({ document: '- p\n    1. [x] a\n    2. [ ] b\n- q' }), async ({ remdo }) => {
  await selectStructuralNotes(remdo, 'p', 'b');
  const copied = await copySelectionClipboardData(remdo);
  await placeCaretAtNote(remdo, 'q', Number.POSITIVE_INFINITY);
  await pasteText(remdo, copied.getData('text/plain'), copied.getData('text/html'));

  expect(remdo).toMatchDocument('- p\n    1. [x] a\n    2. [ ] b\n- q\n- p\n    1. [x] a\n    2. [ ] b');
});

it('copies the notes a selection takes into HTML by their own list type', meta({ document: '1. intro\n- a\n- b' }), async ({ remdo }) => {
  await selectStructuralNotes(remdo, 'a', 'b');
  const html = (await copySelectionClipboardData(remdo)).getData('text/html');

  expect([html.includes('<ul'), html.includes('<ol')]).toEqual([true, false]);
});
