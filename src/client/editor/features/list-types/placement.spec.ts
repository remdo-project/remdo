import { describe, expect, it } from 'vitest';
import { $getNoteByText, buildClipboardPayload, meta, pastePayload, pasteText, placeCaretAtNote, pressKey, selectEntireNote, selectNoteRange, selectStructuralNotes, typeText } from '#tests';
import { $setState } from 'lexical';
import { REORDER_NOTES_UP_COMMAND } from '#client/editor/foundation/commands';
import { $getNoteChecked, markerState } from '#client/editor/outline/note-state';

// docs/specs/outliner/list-types.md: Placement, Type conversion and Checked state.
describe('list types per note', () => {
  it('gives a note made by Enter in a check list an open checkbox', meta({ document: '- [ ] a\n- [x] b' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'b', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter' });
    await typeText(remdo, 'c');

    expect(remdo).toMatchDocument('- [ ] a\n- [x] b\n- [ ] c');
  });

  it('numbers a note made by Enter among numbered notes', meta({ document: '1. a\n2. b' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'b', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter' });
    await typeText(remdo, 'c');

    expect(remdo).toMatchDocument('1. a\n2. b\n3. c');
  });

  it('keeps an indented task its checkbox under a task', meta({ document: '- [ ] a\n- [ ] b' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'b');
    await pressKey(remdo, { key: 'Tab' });

    expect(remdo).toMatchDocument('- [ ] a\n    - [ ] b');
  });

  it('checks and unchecks a note with bulleted children, leaving them bullets', meta({ document: '- a\n    - x\n    - y\n- b' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'a');
    await pressKey(remdo, { key: 'Enter', ctrlOrMeta: true });
    expect(remdo).toMatchDocument('- ~~a~~\n    - folded:: true\n    - ~~x~~\n    - ~~y~~\n- b');

    await pressKey(remdo, { key: 'Enter', ctrlOrMeta: true });
    expect(remdo).toMatchDocument('- a\n    - folded:: true\n    - x\n    - y\n- b');
  });

  it('leaves an open checkbox when a note in a check list is unchecked', meta({ document: '- [ ] a\n- [x] b' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'b');
    await pressKey(remdo, { key: 'Enter', ctrlOrMeta: true });

    expect(remdo).toMatchDocument('- [ ] a\n- [ ] b');
  });

  it('numbers a check list\'s notes, keeping checked ones checked', meta({ document: '- p\n    - [ ] a\n    - [x] b' }), async ({ remdo }) => {
    await remdo.note('p').setListType('number');

    expect(remdo).toMatchDocument('- p\n    1. a\n    2. ~~b~~');
  });

  it('turns a check list into bullets, keeping checked ones checked', meta({ document: '- p\n    - [ ] a\n    - [x] b' }), async ({ remdo }) => {
    await remdo.note('p').setListType('bullet');

    expect(remdo).toMatchDocument('- p\n    - a\n    - ~~b~~');
  });

  it('turns numbered notes into a check list of bullets', meta({ document: '- p\n    1. a\n    2. [x] b' }), async ({ remdo }) => {
    await remdo.note('p').setListType('check');

    expect(remdo).toMatchDocument('- p\n    - [ ] a\n    - [x] b');
  });

  it('converts children that are all headings to the list type set', meta({ document: '- p\n    - h' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      $setState($getNoteByText('h'), markerState, 'heading:2');
    });

    await remdo.note('p').setListType('number');
    expect(remdo).toMatchDocument('- p\n    1. h');
  });

  it('places a pasted note among the notes that remain after the selection it replaces', meta({ document: '1. a\n- b\n- c' }), async ({ remdo }) => {
    const payload = buildClipboardPayload(remdo, ['c']);
    await selectStructuralNotes(remdo, 'b');
    await pastePayload(remdo, payload);

    expect(remdo).toMatchDocument('1. a\n2. c\n- c');
  });

  it('places children a merge lifts among the notes that remain after it', meta({ document: '- [ ] t\n    - c\n        - [ ] x\n    - [ ] d' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'c', 0);
    await pressKey(remdo, { key: 'Backspace' });

    expect(remdo).toMatchDocument('- [ ] t c\n    - [ ] x\n    - [ ] d');
  });

  it('places a note moved up out of its parent', meta({ document: '1. p\n    - [ ] c\n2. q' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'c');
    await remdo.dispatchCommand(REORDER_NOTES_UP_COMMAND);

    expect(remdo).toMatchDocument('1. c\n2. p\n3. q');
  });

  for (const [document, indented] of [
    ['- a\n- [ ] b\n- c', '- a\n    - [ ] b\n    - c'],
    ['- a\n- b\n- [ ] c', '- a\n    - b\n    - [ ] c'],
  ]) {
    it(`keeps the markers of notes indented together with no siblings to take: ${JSON.stringify(document)}`, meta({ document }), async ({ remdo }) => {
      await selectNoteRange(remdo, 'b', 'c');
      await pressKey(remdo, { key: 'Tab' });

      expect(remdo).toMatchDocument(indented!);
    });
  }

  it('places the notes a paste over a selection adds as first children', meta({ document: '- p\n    1. a\n    2. b' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'p');
    await pasteText(remdo, 'x\ny');

    expect(remdo).toMatchDocument('- x\n    1. y\n    2. a\n    3. b');
  });

  it('keeps the checked states and numbers of pasted HTML lists', meta({ document: '- n' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'n', Number.POSITIVE_INFINITY);
    await pasteText(
      remdo,
      'p\ndone\nopen\nq\none',
      '<ul><li>p<ul><li role="checkbox" aria-checked="true">done</li><li role="checkbox" aria-checked="false">open</li></ul></li><li>q<ol><li>one</li></ol></li></ul>',
    );

    expect(remdo).toMatchDocument('- n\n- p\n    - [x] done\n    - [ ] open\n- q\n    1. one');
  });

  it('boxes only the pasted HTML list items that had a checkbox', meta({ document: '- n' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'n', Number.POSITIVE_INFINITY);
    await pasteText(remdo, 'p\na\nb', '<ul><li>p<ul><li>a</li><li role="checkbox" aria-checked="false">b</li></ul></li></ul>');

    expect(remdo).toMatchDocument('- n\n- p\n    - a\n    - [ ] b');
  });

  it('keeps the checked state of a pasted HTML checklist nested at its start', meta({ document: '- n' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'n', Number.POSITIVE_INFINITY);
    await pasteText(remdo, 'done\nx', '<ul><li><ul><li role="checkbox" aria-checked="true">done</li></ul></li><li>x</li></ul>');

    expect(remdo.validate(() => $getNoteChecked($getNoteByText('done')))).toBe(true);
  });

  it('reads a note without a checkbox as checked when its text is all struck through, dates aside', meta({
    document: '- ~~a~~\n- ~~b~~ c\n- ~~d~~ [1 Nov 2026](date:2026-11-01)\n- [x] e',
  }), async ({ remdo }) => {
    const { children } = await remdo.editorSession.document.read();
    expect(children).toMatchObject([{ checked: true }, { checked: false }, { checked: true }, { checked: true }]);
    expect(remdo).toMatchDocument('- ~~a~~\n- ~~b~~ c\n- ~~d~~ [1 Nov 2026](date:2026-11-01)\n- [x] e');
  });
});

