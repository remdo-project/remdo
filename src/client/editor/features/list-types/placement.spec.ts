import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { buildClipboardPayload, meta, pastePayload, placeCaretAtNote, pressKey, selectStructuralNotes, typeText } from '#tests';
import { REORDER_NOTES_UP_COMMAND } from '#client/editor/foundation/commands';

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

  it('leaves an open checkbox when a note is unchecked', meta({ document: '- a\n- b' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'a');
    await pressKey(remdo, { key: 'Enter', ctrlOrMeta: true });
    expect(remdo).toMatchDocument('- [x] a\n- b');

    await pressKey(remdo, { key: 'Enter', ctrlOrMeta: true });
    expect(remdo).toMatchDocument('- [ ] a\n- b');
  });

  it('converts children to numbers, keeping their checkboxes', meta({ document: '- p\n    - [ ] a\n    - [x] b' }), async ({ remdo }) => {
    await remdo.openDocument.noteRef('p').setChildListType('number');

    expect(remdo).toMatchDocument('- p\n    1. [ ] a\n    2. [x] b');
  });

  it('removes open checkboxes, keeping checked ones', meta({ document: '- p\n    - [ ] a\n    - [x] b' }), async ({ remdo }) => {
    expect(remdo.openDocument.noteRef('p').getChildConversions()).toEqual(['number', 'removeCheckboxes']);
    await remdo.openDocument.noteRef('p').setChildListType('removeCheckboxes');

    expect(remdo).toMatchDocument('- p\n    - a\n    - [x] b');
  });

  it('places appended notes among the notes that remain after an empty placeholder goes', meta({ document: '-' }), async ({ remdo }) => {
    await remdo.openDocument.root.content.appendChildren([{ text: 'a', checked: true }, { text: 'b' }]);

    expect(remdo).toMatchDocument('- [x] a\n- [ ] b');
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

  it('notifies a parent\'s subscribers when its children\'s conversions change', meta({ document: '- p\n    1. [ ] a\n    2. [ ] b' }), async ({ remdo }) => {
    const parent = remdo.openDocument.noteRef('p');
    expect(parent.getChildConversions()).toEqual(['bullet', 'removeCheckboxes']);
    const listener = vi.fn();
    onTestFinished(parent.subscribe(listener));

    await parent.setChildListType('bullet');

    expect(parent.getChildConversions()).toEqual(['number', 'removeCheckboxes']);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledOnce());
  });
});
