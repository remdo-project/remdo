import { $getNoteByText, collectSerializedNodes, getSerializedRootNodes, meta, placeCaretAtNote, pressKey } from '#tests';
import { checkboxState, markerState, verbatimState } from '#client/editor/outline/note-state';
import type { SerializedEditorState, SerializedLexicalNode } from 'lexical';
import { $setState } from 'lexical';
import { expect, it } from 'vitest';

import { OUTDENT_NOTES_COMMAND, REORDER_NOTES_DOWN_COMMAND } from '#client/editor/foundation/commands';
import type { SerializedNoteListItemNode } from '#client/editor/runtime/serialized-note-types';


const isListItem = (node: SerializedLexicalNode): node is SerializedNoteListItemNode => node.type === 'listitem';

const savedItems = (state: SerializedEditorState) =>
  collectSerializedNodes(getSerializedRootNodes(state), isListItem).map(({ marker, checkbox, verbatim }) => [
    marker,
    checkbox,
    verbatim,
  ]);

it('saves markers, checkboxes and verbatim flags with each note', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await remdo.mutate(() => {
    const note1 = $getNoteByText('note1');
    $setState(note1, markerState, 'heading:2');
    $setState(note1, checkboxState, true);
    $setState($getNoteByText('note2'), verbatimState, true);
    $setState($getNoteByText('note3'), markerState, 'block');
  });

  expect(savedItems(remdo.getEditorState())).toEqual([
    ['heading:2', true, undefined],
    ['bullet', undefined, true],
    ['block', undefined, undefined],
  ]);
});

it('loads only the stored values it holds', meta({ fixture: 'flat' }), async ({ remdo }) => {
  const valid = ['bullet', 'block', 'number', 'number:0', 'number:999999999', 'heading:1', 'heading:6'];
  const invalid = ['number:07', 'number:-1', 'number:1000000000', 'heading:7', 'check', 3];
  const loaded = (stored: Record<string, unknown>) => {
    const state = remdo.getEditorState();
    const [item] = collectSerializedNodes(getSerializedRootNodes(state), isListItem);
    Object.assign(item!, stored);
    return savedItems(remdo.editor.parseEditorState(JSON.stringify(state)).toJSON())[0];
  };

  for (const marker of valid) {
    expect(loaded({ marker, checkbox: true, verbatim: true })).toEqual([marker, true, true]);
  }
  for (const marker of invalid) {
    expect(loaded({ marker, checkbox: false, verbatim: 'yes' })).toEqual([undefined, undefined, undefined]);
  }
});

it('places a note by its new siblings when it indents or outdents, and keeps its own when it reorders', meta({ document: '- [ ] a\n    - [ ] x\n- b\n- c' }), async ({ remdo }) => {
  await placeCaretAtNote(remdo, 'b');
  await pressKey(remdo, { key: 'Tab' });
  expect(remdo).toMatchDocument('- [ ] a\n    - [ ] x\n    - [ ] b\n- c');

  await remdo.dispatchCommand(OUTDENT_NOTES_COMMAND);
  expect(remdo).toMatchDocument('- [ ] a\n    - [ ] x\n- [ ] b\n- c');

  await remdo.dispatchCommand(REORDER_NOTES_DOWN_COMMAND);
  expect(remdo).toMatchDocument('- [ ] a\n    - [ ] x\n- c\n- [ ] b');
});
