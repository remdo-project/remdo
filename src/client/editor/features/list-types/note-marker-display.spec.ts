import { $getNoteByText, getNoteElement, meta, placeCaretAtNote, pressKey, typeText } from '#tests';
import { markerState } from '#client/editor/outline/note-state';
import { $setState } from 'lexical';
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

it('shows checkboxes in a check list', meta({ document: '- [ ] a\n- [x] b' }), async ({ remdo }) => {
  const checkbox = (text: string) => {
    const element = getNoteElement(remdo, text);
    return [element.dataset.checkbox, element.getAttribute('role'), element.getAttribute('aria-checked')];
  };

  expect(checkbox('a')).toEqual(['true', 'checkbox', 'false']);
  expect(checkbox('b')).toEqual(['true', 'checkbox', 'true']);
});

it('shows each note\'s own checkbox, whatever its siblings have', meta({ document: '- [ ] a\n- ~~b~~\n- [x] c' }), async ({ remdo }) => {
  const shown = (text: string) => {
    const element = getNoteElement(remdo, text);
    return [element.dataset.noteChecked, element.dataset.checkbox, element.getAttribute('aria-checked')];
  };

  expect([shown('a'), shown('b'), shown('c')]).toEqual([[undefined, 'true', 'false'], ['true', undefined, null], ['true', 'true', 'true']]);
});

it('numbers a note from 1 when the note before it is not numbered', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await remdo.mutate(() => {
    $setState($getNoteByText('note1'), markerState, 'number:5');
    $setState($getNoteByText('note3'), markerState, 'number');
  });

  expect(shown(remdo).map(({ number }) => number)).toEqual(['5', undefined, '1']);
});

it('shows a checked note in a bulleted list as checked text', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await placeCaretAtNote(remdo, 'note2');
  await pressKey(remdo, { key: 'Enter', ctrlOrMeta: true });

  const note2 = getNoteElement(remdo, 'note2');
  expect([note2.dataset.noteChecked, note2.dataset.checkbox, note2.getAttribute('role')]).toEqual(['true', undefined, null]);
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
