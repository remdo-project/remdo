import { describe, expect, it } from 'vitest';
import { meta, placeCaretAtNote, pressKey, typeText } from '#tests';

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
});
