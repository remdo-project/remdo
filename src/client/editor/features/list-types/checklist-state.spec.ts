import { $getNoteById, $getNoteByText, getNoteElement, meta, placeCaretAtNote, selectNoteRange, setRawNoteCheckedState } from '#tests';
import { $isNoteFolded } from '#client/editor/outline/fold-state';
import { $getNoteChecked } from '#client/editor/outline/note-state';
import { $createTextNode } from 'lexical';
import { expect, it } from 'vitest';

import type { RemdoTestApi } from '#client/editor/dev';
import { $addNoteBody } from '#client/editor/features/note-body/note-body-ops';
import { SET_NOTE_CHECKED_COMMAND } from '#client/editor/foundation/commands';

const checkedStates = (remdo: RemdoTestApi, ...noteIds: string[]) =>
  remdo.editor.getEditorState().read(() => noteIds.map((id) => $getNoteChecked($getNoteById(id))));

it('stores checked state on bullet list items', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await setRawNoteCheckedState(remdo, 'note1', true);

  const checked = remdo.editor.getEditorState().read(() => {
    const item = $getNoteByText('note1');
    return $getNoteChecked(item);
  });

  expect(checked).toBe(true);

  const element = getNoteElement(remdo, 'note1');
  expect(element.dataset.noteChecked).toBe('true');
});

it('toggles checked state for the caret note on non-checklist lists', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await placeCaretAtNote(remdo, 'note1');
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

  const checked = remdo.editor.getEditorState().read(() => {
    const item = $getNoteByText('note1');
    return $getNoteChecked(item);
  });
  expect(checked).toBe(true);

  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

  const unchecked = remdo.editor.getEditorState().read(() => {
    const item = $getNoteByText('note1');
    return $getNoteChecked(item);
  });
  expect(unchecked).toBe(undefined);
});

it('toggles checked state recursively for the caret note subtree', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  // note2 owns note3, so checking both makes the whole subtree checked.
  await setRawNoteCheckedState(remdo, 'note2', true);
  await setRawNoteCheckedState(remdo, 'note3', true);

  await placeCaretAtNote(remdo, 'note2');
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

  const afterCheckedToggle = remdo.editor.getEditorState().read(() => {
    const note2 = $getNoteByText('note2');
    const note3 = $getNoteByText('note3');
    const note4 = $getNoteByText('note4');
    return [$getNoteChecked(note2), $getNoteChecked(note3), $getNoteChecked(note4)];
  });
  expect(afterCheckedToggle).toEqual([undefined, undefined, undefined]);

  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

  const afterUncheckedToggle = remdo.editor.getEditorState().read(() => {
    const note2 = $getNoteByText('note2');
    const note3 = $getNoteByText('note3');
    const note4 = $getNoteByText('note4');
    return [$getNoteChecked(note2), $getNoteChecked(note3), $getNoteChecked(note4)];
  });
  expect(afterUncheckedToggle).toEqual([true, true, undefined]);
});

it('excludes the location heading from selection toggling while its body still targets the owning note', meta({
  fixture: 'tree-complex', viewProps: { zoomNoteId: 'note2' },
}), async ({ remdo }) => {
  await placeCaretAtNote(remdo, 'note2');
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' }, { expect: 'noop' });
  expect(checkedStates(remdo, 'note2', 'note3')).toEqual([undefined, undefined]);

  await remdo.mutate(() => {
    $addNoteBody($getNoteByText('note2')).append($createTextNode('details')).selectStart();
  });
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });
  expect(checkedStates(remdo, 'note2', 'note3')).toEqual([true, true]);
  expect(remdo.editor.read(() => $isNoteFolded($getNoteById('note2')))).toBe(false);
});

it('reverses a range toggle that folded a completed target', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  await selectNoteRange(remdo, 'note2', 'note4');
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });
  expect(checkedStates(remdo, 'note2', 'note3', 'note4')).toEqual([true, true, true]);
  expect(remdo.editor.read(() => $isNoteFolded($getNoteById('note2')))).toBe(true);

  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });
  expect(checkedStates(remdo, 'note2', 'note3', 'note4')).toEqual([undefined, undefined, undefined]);
});

it('completes a partly checked subtree instead of clearing it', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  // note2 is checked while its child note3 is not: the subtree is mixed.
  await setRawNoteCheckedState(remdo, 'note2', true);

  await placeCaretAtNote(remdo, 'note2');
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

  expect(checkedStates(remdo, 'note2', 'note3')).toEqual([true, true]);

  // Only once the whole subtree is checked does toggling clear it.
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

  expect(checkedStates(remdo, 'note2', 'note3')).toEqual([undefined, undefined]);
});

it('computes range toggle polarity from the targets subtrees', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  // The range resolves to two root targets, note2 (which owns note3) and note4.
  // Checking note2 and note4 alone leaves note2's subtree partly checked, so the
  // range is not fully checked and toggling completes it.
  await setRawNoteCheckedState(remdo, 'note2', true);
  await setRawNoteCheckedState(remdo, 'note4', true);

  await selectNoteRange(remdo, 'note2', 'note4');
  expect(remdo).toMatchSelection({ state: 'structural', notes: ['note2', 'note3', 'note4'] });
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

  expect(checkedStates(remdo, 'note2', 'note3', 'note4')).toEqual([true, true, true]);
});

it('keeps a checked note complete while marking its subtree as mixed', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  // note2 owns note3. Checking note2 alone completes note2 and leaves note3 open.
  await setRawNoteCheckedState(remdo, 'note2', true);

  const note2 = getNoteElement(remdo, 'note2');
  expect(note2.dataset.noteChecked).toBe('true');
  expect(note2.dataset.noteSubtree).toBe('mixed');

  // note1 owns note2, so its subtree is mixed too, but note1 is not itself done.
  const note1 = getNoteElement(remdo, 'note1');
  expect(note1.dataset.noteChecked).toBeUndefined();
  expect(note1.dataset.noteSubtree).toBe('mixed');

  // Completing the subtree clears the mixed marking.
  await setRawNoteCheckedState(remdo, 'note3', true);
  expect(getNoteElement(remdo, 'note2').dataset.noteSubtree).toBeUndefined();
});

it('marks the subtree of a checked note as open work', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  // The flag sits on the children-wrapper, the sibling right after the note.
  const wrapperOf = (note: string) => {
    const next = getNoteElement(remdo, note).nextElementSibling;
    return next instanceof HTMLElement && next.classList.contains('list-nested-item') ? next : null;
  };

  await setRawNoteCheckedState(remdo, 'note2', true);
  expect(wrapperOf('note2')?.dataset.noteUnderChecked).toBe('true');

  // note4 is not checked, so nothing under it is marked as open work.
  expect(wrapperOf('note4')?.dataset.noteUnderChecked).toBeUndefined();

  // Unchecking the ancestor clears the marking for its whole subtree.
  await setRawNoteCheckedState(remdo, 'note2', false);
  expect(wrapperOf('note2')?.dataset.noteUnderChecked).toBeUndefined();
});

it('keeps the open-work marking when a checked note also has a body', meta({ fixture: 'body-and-children' }), async ({ remdo }) => {
  // The body sits among note1's children, so syncing it as if it were a note
  // would clear the flag on the children-wrapper.
  await setRawNoteCheckedState(remdo, 'note1', true);
  const childrenWrapper = getNoteElement(remdo, 'note1').nextElementSibling as HTMLElement;
  expect(childrenWrapper.dataset.noteUnderChecked).toBe('true');
});

it('applies one target state to every note in the range when toggling', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  await setRawNoteCheckedState(remdo, 'note2', true);
  await setRawNoteCheckedState(remdo, 'note3', false);
  await setRawNoteCheckedState(remdo, 'note4', false);

  await selectNoteRange(remdo, 'note2', 'note4');
  expect(remdo).toMatchSelection({ state: 'structural', notes: ['note2', 'note3', 'note4'] });
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

  const afterMixedToggle = remdo.editor.getEditorState().read(() => {
    const note2 = $getNoteByText('note2');
    const note3 = $getNoteByText('note3');
    const note4 = $getNoteByText('note4');
    return [$getNoteChecked(note2), $getNoteChecked(note3), $getNoteChecked(note4)];
  });
  expect(afterMixedToggle).toEqual([true, true, true]);

  await selectNoteRange(remdo, 'note2', 'note4');
  expect(remdo).toMatchSelection({ state: 'structural', notes: ['note2', 'note3', 'note4'] });
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

  const afterAllCheckedToggle = remdo.editor.getEditorState().read(() => {
    const note2 = $getNoteByText('note2');
    const note3 = $getNoteByText('note3');
    const note4 = $getNoteByText('note4');
    return [$getNoteChecked(note2), $getNoteChecked(note3), $getNoteChecked(note4)];
  });
  expect(afterAllCheckedToggle).toEqual([undefined, undefined, undefined]);
});

it('targets the selected range when the payload note is inside it', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await selectNoteRange(remdo, 'note1', 'note2');
  const note2Key = remdo.editor.getEditorState().read(() => $getNoteByText('note2').getKey());
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle', noteItemKey: note2Key });

  expect(checkedStates(remdo, 'note1', 'note2', 'note3')).toEqual([true, true, undefined]);
  expect(remdo).toMatchSelection({ state: 'structural', notes: ['note1', 'note2'] });

  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle', noteItemKey: note2Key });
  expect(checkedStates(remdo, 'note1', 'note2', 'note3')).toEqual([undefined, undefined, undefined]);
});

it('targets the whole range when the payload note is a selected descendant', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  await setRawNoteCheckedState(remdo, 'note3', true);
  await selectNoteRange(remdo, 'note2', 'note4');
  const note3Key = remdo.editor.getEditorState().read(() => $getNoteByText('note3').getKey());
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle', noteItemKey: note3Key });

  expect(checkedStates(remdo, 'note1', 'note2', 'note3', 'note4', 'note5')).toEqual([
    undefined, true, true, true, undefined,
  ]);
});

it('targets only the payload subtree when it is outside the selected range', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  await selectNoteRange(remdo, 'note2', 'note4');
  const note6Key = remdo.editor.getEditorState().read(() => $getNoteByText('note6').getKey());
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle', noteItemKey: note6Key });

  expect(checkedStates(remdo, 'note2', 'note3', 'note4', 'note6', 'note7')).toEqual([
    undefined, undefined, undefined, true, true,
  ]);
});

it('sets checked state explicitly for selected notes', meta({ fixture: 'flat' }), async ({ remdo }) => {
  await setRawNoteCheckedState(remdo, 'note1', true);

  await selectNoteRange(remdo, 'note1', 'note2');
  expect(remdo).toMatchSelection({ state: 'structural', notes: ['note1', 'note2'] });
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'unchecked' });

  const afterUnchecked = remdo.editor.getEditorState().read(() => {
    const note1 = $getNoteByText('note1');
    const note2 = $getNoteByText('note2');
    return [$getNoteChecked(note1), $getNoteChecked(note2)];
  });
  expect(afterUnchecked).toEqual([undefined, undefined]);

  await selectNoteRange(remdo, 'note1', 'note2');
  expect(remdo).toMatchSelection({ state: 'structural', notes: ['note1', 'note2'] });
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'checked' });

  const afterChecked = remdo.editor.getEditorState().read(() => {
    const note1 = $getNoteByText('note1');
    const note2 = $getNoteByText('note2');
    return [$getNoteChecked(note1), $getNoteChecked(note2)];
  });
  expect(afterChecked).toEqual([true, true]);
});

it('sets checked state recursively for every note in the range', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
  await setRawNoteCheckedState(remdo, 'note2', true);
  await setRawNoteCheckedState(remdo, 'note3', false);
  await setRawNoteCheckedState(remdo, 'note4', true);

  await selectNoteRange(remdo, 'note2', 'note4');
  expect(remdo).toMatchSelection({ state: 'structural', notes: ['note2', 'note3', 'note4'] });
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'unchecked' });

  const afterUnchecked = remdo.editor.getEditorState().read(() => {
    const note2 = $getNoteByText('note2');
    const note3 = $getNoteByText('note3');
    const note4 = $getNoteByText('note4');
    return [$getNoteChecked(note2), $getNoteChecked(note3), $getNoteChecked(note4)];
  });
  expect(afterUnchecked).toEqual([undefined, undefined, undefined]);

  await selectNoteRange(remdo, 'note2', 'note4');
  expect(remdo).toMatchSelection({ state: 'structural', notes: ['note2', 'note3', 'note4'] });
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'checked' });

  const afterChecked = remdo.editor.getEditorState().read(() => {
    const note2 = $getNoteByText('note2');
    const note3 = $getNoteByText('note3');
    const note4 = $getNoteByText('note4');
    return [$getNoteChecked(note2), $getNoteChecked(note3), $getNoteChecked(note4)];
  });
  expect(afterChecked).toEqual([true, true, true]);
});

it('changes the other targets of a range when one would be checked with no text to strike through', meta({ document: '- a\n- b\n    - x\n- c' }), async ({ remdo }) => {
  await remdo.mutate(() => $getNoteByText('x').clear());

  await selectNoteRange(remdo, 'a', 'c');
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'checked' });
  expect(checkedStates(remdo, 'a', 'b', 'x', 'c')).toEqual([true, undefined, undefined, true]);
  expect(remdo.editor.read(() => $isNoteFolded($getNoteById('b')))).toBe(false);

  await selectNoteRange(remdo, 'a', 'c');
  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });
  expect(checkedStates(remdo, 'a', 'b', 'x', 'c')).toEqual([undefined, undefined, undefined, undefined]);
});

it('toggles nothing when a note would be checked with no text to strike through', meta({ document: '- p\n    - x\n    - y' }), async ({ remdo }) => {
  await remdo.mutate(() => $getNoteByText('y').clear());
  await placeCaretAtNote(remdo, 'p');
  const before = remdo.getEditorState();

  await remdo.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' }, { expect: 'noop' });

  expect(remdo.getEditorState()).toEqual(before);
});
