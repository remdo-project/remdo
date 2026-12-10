import { $getNoteByText,
  $insertBodyAfter,
  collapseDomSelectionAtNode,
  copySelection,
  copySelectionClipboardData,
  extendDomSelectionToNode,
  getNoteBodyTextNode,
  getNoteTextNode,
  pastePayload,
  placeCaretAtNote,
  pressKey,
  readCaretNoteId,
  readOutline,
  selectEntireNote,
  selectNoteRange,
  selectStructuralNotes,
  typeText,
  meta } from '#tests';
import { describe, expect, it } from 'vitest';
import { act } from '@testing-library/react';
import { $createListItemNode, $createListNode } from '@lexical/list';
import { REDO_COMMAND, UNDO_COMMAND, $createLineBreakNode, $createTextNode, $getRoot, $getSelection, $isLineBreakNode, $isRangeSelection, $isTextNode, $setState  } from 'lexical';
import { REORDER_NOTES_DOWN_COMMAND } from '#client/editor/foundation/commands';
import { $createBodySourceNode } from '#client/editor/outline/body-source-node';
import type { TextNode } from 'lexical';
import { $readTree } from '../../../../headless/outline-tree/read';
import type { OutlineNote } from '../../../../headless/outline-tree/tree';
import { $readInlineFormatTarget } from '#client/editor/features/inline-formatting/selection';
import { $normalizeOutlineRoot } from '#client/editor/outline/normalization';
import type { RemdoTestApi } from '#client/editor/dev';
import { getChildItems, isBodyItem } from '#client/editor/outline/list-structure';
import { $setNoteMarker } from '#client/editor/outline/note-state';
import { getNoteOwnText } from '#client/editor/outline/selection/note-body';
import { getNestedList, getSubtreeTail, removeNoteSubtree } from '#client/editor/outline/selection/tree';
import { $setNoteFolded } from '#client/editor/outline/fold-state';
import { noteIdState } from '#client/editor/runtime/note-ids/note-id-state';
import { $normalizeNoteIdsOnLoad } from '#client/editor/runtime/note-ids/note-id-normalization';
import { $skipBodyForNav } from './note-body-ops';
import { getNoteBodies, getNoteBody } from '#client/editor/outline/selection/body-region';
import { $resolveLinkPickerOptions } from '#client/editor/features/links/picker/options';

describe('note body (docs/specs/outliner/body.md)', () => {
  it('normalization merges a duplicate child-wrapper into the one holding a body', meta({
    expectedConsoleIssues: ['runtime.invariant orphan-wrapper-merged-into-previous'],
  }), async ({ remdo }) => {
    // Malformed shape: note1, children-wrapper(body, note2), then an orphan
    // duplicate children-wrapper(note3). The repair must merge note3 into note1's
    // children, not hoist it as a sibling note.
    await remdo.mutate(() => {
      const root = $getRoot();
      root.clear();

      const $buildChildWrapper = (noteId: string, text: string, body?: string) => {
        const wrapper = $createListItemNode();
        const innerList = $createListNode('bullet');
        if (body !== undefined) {
          const bodyItem = $createListItemNode();
          $setNoteMarker(bodyItem, 'block');
          innerList.append(bodyItem.append($createTextNode(body)));
        }
        const note = $createListItemNode();
        note.append($createTextNode(text));
        $setState(note, noteIdState, noteId);
        innerList.append(note);
        wrapper.append(innerList);
        return wrapper;
      };

      const list = $createListNode('bullet');
      const note1 = $createListItemNode();
      note1.append($createTextNode('note1'));
      $setState(note1, noteIdState, 'note1');

      list.append(note1, $buildChildWrapper('note2', 'child2', 'thebody'), $buildChildWrapper('note3', 'child3'));
      root.append(list);

      $normalizeOutlineRoot(root);
    });

    // note3 merged in as a sibling of note2 under note1 (not hoisted to root).
    expect(remdo).toMatchOutline(`
      - note1
          > thebody
          - child2
              - id:: note2
          - child3
              - id:: note3
    `);
  });

  it('shift+Enter on a note adds a body and moves the caret into it', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'a body');

    expect(remdo).toMatchOutline(`
      - note1
          > a body
      - note2
      - note3
    `);
  });

  it('shift+Enter on a note that already has a body appends at the end of it', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'first');

    // Move the caret back to the note, then Shift+Enter again.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'X');

    // The gesture means "add to this note's body", so typing continues the
    // existing text rather than fusing onto its front.
    expect(remdo).toMatchOutline(`
      - note1
          > firstX
      - note2
      - note3
    `);
  });

  it('the body is not a note: it carries no noteId and is not a separate outline note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'body text');

    // The body content attaches to note1 as its body, never as its own note.
    expect(remdo).toMatchOutline(`
      - note1
          > body text
      - note2
      - note3
    `);
  });

  it('backspace on an empty body removes it and returns the caret to the note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // A freshly created body is empty; Backspace on it removes the body.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await pressKey(remdo, { key: 'Backspace' });

    expect(remdo).toMatchOutline(`
      - note1<selection />
      - note2
      - note3
    `);
  });

  it('delete on an empty body removes it and returns the caret to the note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await pressKey(remdo, { key: 'Delete' });

    expect(remdo).toMatchOutline(`
      - note1<selection />
      - note2
      - note3
    `);
  });

  it('select-all + Delete inside a non-empty body removes the body in one step', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'some body text');

    await pressKey(remdo, { key: 'a', ctrlOrMeta: true });
    await pressKey(remdo, { key: 'Delete' });

    expect(remdo).toMatchOutline(`
      - note1<selection />
      - note2
      - note3
    `);
  });

  it('select-all + Delete inside a multi-line body removes the whole body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // A body with hard line breaks: the whole-body-emptied check must count the
    // selection and the body identically (line breaks included), so select-all
    // then Delete removes the wrapper rather than leaving an empty body behind.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'one');
    await pressKey(remdo, { key: 'Enter' });
    await typeText(remdo, 'two');

    await pressKey(remdo, { key: 'a', ctrlOrMeta: true });
    await pressKey(remdo, { key: 'Delete' });

    expect(remdo).toMatchOutline(`
      - note1<selection />
      - note2
      - note3
    `);
  });

  it('delete on an empty label whose note has a non-empty body keeps the body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // note2 gets a body, then its label is emptied. Pressing Delete at the end of
    // the empty label must not drop the note as an empty leaf (that would remove
    // the body and lose the text). Instead it merges with the next note
    // per the body merge contract (docs/specs/outliner/body.md "Note merge", case 2):
    // the survivor keeps the single body.
    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'keepme');

    await remdo.mutate(() => {
      const note = $getNoteByText('note2');
      for (const child of note.getChildren()) {
        if ($isTextNode(child)) {
          child.remove();
        }
      }
      note.selectEnd();
    });
    await pressKey(remdo, { key: 'Delete' });

    // note2 (empty label, one body) merges into note3; the body survives on the
    // surviving note rather than being silently deleted.
    expect(remdo).toMatchOutline(`
      - note1
      - note3
          > keepme
          - id:: note3
    `);
  });

  it('backspace at the start of a non-empty body is a no-op and never merges into the note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'bodytext');

    // Caret at the very start of the body, then Backspace.
    await remdo.mutate(() => {
      getNoteBody($getNoteByText('note1'))!.selectStart();
    });
    await pressKey(remdo, { key: 'Backspace' });

    // Body and note both intact — no merge.
    expect(remdo).toMatchOutline(`
      - note1
          > bodytext
      - note2
      - note3
    `);
  });

  it('pasting a copied note inside a body inserts its text, never list nodes', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // A body is rich text. Pasting a RemDo-copied note while the caret is in a
    // body must drop the note's plain text into the body, not insert list items
    // (which would break the outline). Regression: the inline-paste detection
    // ignored body selections and fell through to the structural insert.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'body');

    await selectStructuralNotes(remdo, 'note2');
    const clipboardPayload = await copySelection(remdo);

    await remdo.mutate(() => {
      getNoteBody($getNoteByText('note1'))!.selectEnd();
    });
    await pastePayload(remdo, clipboardPayload);

    // Outline stays valid: note2's text landed in note1's body; no extra note.
    expect(remdo).toMatchOutline(`
      - note1
          > bodynote2
      - note2
      - note3
    `);
  });

  it('delete at a trailing blank body line is a no-op and never pulls in the next note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // A trailing Enter leaves the caret on the body element (offset === child
    // count), not on a text descendant. Delete there must stay a no-op and not
    // merge note2 into the body.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'one');
    await pressKey(remdo, { key: 'Enter' });
    await pressKey(remdo, { key: 'Delete' });

    expect(remdo).toMatchOutline(`
      - note1
          > one
          >
      - note2
      - note3
    `);
  });

  it('backspace at the start of a child whose parent has a body merges into the parent, not the body', meta({ fixture: 'tree' }), async ({ remdo }) => {
    // tree: note1; note2 > note3. Give note2 (the parent) a body.
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'pbody');

    // Backspace at the start of the child note3 must merge it into note2 (its
    // real parent), leaving note2's body intact — never into the body.
    await placeCaretAtNote(remdo, 'note3', 0);
    await pressKey(remdo, { key: 'Backspace' });

    expect(remdo).toMatchOutline(`
      - note1
      - note2 note3
          > pbody
          - id:: note2
    `);
  });

  it('the subtree tail of a note skips a trailing body on its deepest last child', meta({ fixture: 'tree' }), async ({ remdo }) => {
    // tree: note1; note2 > note3. Give note3 (note2's deepest last child) a body.
    // getSubtreeTail(note2) must return note3 (the deepest content note), not its
    // body — otherwise document-order merges target the body and corrupt the
    // outline.
    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'cbody');

    const tail = remdo.validate(() => {
      const note2 = $getNoteByText('note2');
      const tailItem = getSubtreeTail(note2);
      return { hasBody: getNoteBody(tailItem) !== null, isBody: isBodyItem(tailItem), text: getNoteOwnText(tailItem) };
    });
    // The tail is note3's content item (it has a body), never the body.
    expect(tail.isBody).toBe(false);
    expect(tail.hasBody).toBe(true);
    expect(tail.text).toBe('note3');
  });

  it('load-time note-id normalization accepts a body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'bodytext');

    // Simulate a fresh document load: the normalizer reports no invariant (which
    // the harness would surface as a console error → failure). Run via
    // editor.update directly since a correct normalize is a no-op here.
    await act(async () => {
      remdo.editor.update(() => {
        $normalizeNoteIdsOnLoad($getRoot(), remdo.getCollabDocId());
      });
    });

    expect(remdo).toMatchOutline(`
      - note1
          > bodytext
      - note2
      - note3
    `);
  });

  // Note-merge body contract (docs/specs/outliner/body.md "Note merge"). Backspace at
  // note2's start merges note2 into note1.
  it('merging two notes with no bodies works as usual', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Backspace' });

    expect(remdo).toMatchOutline(`
      - note1 note2
          - id:: note1
      - note3
    `);
  });

  it('merging carries the body when only the merged-away note has one', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Body on note2 (the note that gets merged away).
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');

    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Backspace' });

    // note2 merges into note1; its body survives on the result note1.
    expect(remdo).toMatchOutline(`
      - note1 note2
          > note2 body
          - id:: note1
      - note3
    `);
  });

  it('merging keeps the body when only the surviving note has one', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Body on note1 (the surviving note).
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note1 body');

    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Backspace' });

    expect(remdo).toMatchOutline(`
      - note1 note2
          > note1 body
          - id:: note1
      - note3
    `);
  });

  it('merging two notes that both have a body joins the bodies as paragraphs', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note1 body');
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');

    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Backspace' });

    // The merge proceeds rather than silently doing nothing: the labels join as
    // usual and the survivor keeps both bodies' text.
    expect(remdo).toMatchOutline(`
      - note1 note2
          > note1 body
          >
          > note2 body
          - id:: note1
      - note3
    `);
  });

  it('merging an empty-label note that has a body keeps its body text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // An empty *label* routes through the empty-leaf branch, which removes the
    // note outright. Its body still carries content, so the text must move to
    // the survivor rather than being dropped with the note.
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note1 body');

    await selectEntireNote(remdo, 'note2');
    await pressKey(remdo, { key: 'Backspace' });
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'orphan body');

    await placeCaretAtNote(remdo, { id: 'note2' }, 0);
    await pressKey(remdo, { key: 'Backspace' });

    expect(remdo).toMatchOutline(`
      - note1
          > note1 body
          >
          > orphan body
          - id:: note1
      - note3
    `);
  });

  it('keeps document order when the removed empty-label note precedes the survivor', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // An empty preceding label makes the *earlier* note the one removed, so its
    // body text must come first in the survivor's body.
    await selectEntireNote(remdo, 'note1');
    await pressKey(remdo, { key: 'Backspace' });
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'first body');
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'second body');

    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Backspace' });

    expect(remdo).toMatchOutline(`
      - note2
          > first body
          >
          > second body
          - id:: note2
      - note3
    `);
  });

  it('merging into a note with an empty body keeps the removed note body text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');

    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Backspace' });

    // No leading blank line: an empty surviving body contributes no separator.
    expect(remdo).toMatchOutline(`
      - note1 note2
          > note2 body
          - id:: note1
      - note3
    `);
  });

  it('indenting a note carries its body under the new parent', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');

    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Tab' });

    // note2 indents under note1 with its body intact (not left behind at root).
    expect(remdo).toMatchOutline(`
      - note1
          - note2
              > note2 body
      - note3
    `);
  });

  it('indent with the caret inside a body indents the owning note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // The body travels with its note through indent (docs/specs/outliner/body.md), so a
    // note-level command invoked from within the body acts on the owner note —
    // not a no-op just because the caret sits in the body.
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');

    // Caret stays inside note2's body, then Tab.
    await remdo.mutate(() => {
      getNoteBody($getNoteByText('note2'))!.selectEnd();
    });
    await pressKey(remdo, { key: 'Tab' });

    expect(remdo).toMatchOutline(`
      - note1
          - note2
              > note2 body
      - note3
    `);
  });

  it('outdenting a note carries its body back to the outer level', meta({ fixture: 'tree' }), async ({ remdo }) => {
    // tree: note1; note2 > note3. Body on the child note3, then outdent it.
    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note3 body');

    await placeCaretAtNote(remdo, 'note3', 0);
    await pressKey(remdo, { key: 'Tab', shift: true });

    expect(remdo).toMatchOutline(`
      - note1
      - note2
      - note3
          > note3 body
    `);
  });

  it('undo restores a deleted body and its text as one step; redo removes it again', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'body text');
    await remdo.waitForSynced();

    // Separate creating the body from deleting it past the collab undo capture
    // window (Yjs UndoManager coalesces create+delete within ~500ms into a
    // no-op step), so this exercises the real "create, later delete, undo" flow.
    await new Promise((resolve) => setTimeout(resolve, 600));

    await pressKey(remdo, { key: 'a', ctrlOrMeta: true });
    await pressKey(remdo, { key: 'Delete' });
    await remdo.waitForSynced();

    const withBody = `
      - note1
          > body text
      - note2
      - note3
    `;
    const withoutBody = `
      - note1
      - note2
      - note3
    `;
    expect(remdo).toMatchOutline(withoutBody);

    // One undo brings the body and its text back (selection is not asserted:
    // undo restores structure/content, not the caret).
    await remdo.dispatchCommand(UNDO_COMMAND);
    await remdo.waitForSynced();
    expect(remdo).toMatchOutline(withBody);

    await remdo.dispatchCommand(REDO_COMMAND);
    await remdo.waitForSynced();
    expect(remdo).toMatchOutline(withoutBody);
  });

  it('a body travels with its note: structural delete removes the note and its body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');

    // Structurally select note2 (which now carries a body) and delete it.
    await selectStructuralNotes(remdo, 'note2', 'note2');
    await pressKey(remdo, { key: 'Delete' });

    expect(remdo).toMatchOutline(`
      - note1
      - note3
    `);
  });

  it('a note range never selects the body as a note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'body');

    // Selecting note1 + note2 structurally must yield exactly those two notes;
    // the body is not an additional structural note.
    await selectStructuralNotes(remdo, 'note1', 'note2');
    expect(remdo).toMatchSelection({ state: 'structural', notes: ['note1', 'note2'] });
  });

  it('copy/paste of a note with a body reproduces the body and never leaks it as a standalone note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');

    await selectStructuralNotes(remdo, 'note2', 'note2');
    const payload = await copySelection(remdo);

    await selectStructuralNotes(remdo, 'note3', 'note3');
    await pastePayload(remdo, payload);

    // The body is content the note owns, so the pasted copy carries it — and the
    // body never appears as its own standalone note (it stays attached as a body).
    expect(remdo).toMatchOutline(`
      - note1
      - note2
          > note2 body
          - id:: note2
      - note2
          > note2 body
    `);
  });

  it('copying a multi-note structural range carries each note with its own body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Give note1 and note2 each a body, select both, copy, paste after note3.
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'b1');
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'b2');

    await selectStructuralNotes(remdo, 'note1', 'note2');
    const payload = await copySelection(remdo);

    // Paste over a note range replaces it, so the two pasted copies
    // take note3's place. Both carry their own bodies.
    await selectStructuralNotes(remdo, 'note3', 'note3');
    await pastePayload(remdo, payload);

    expect(remdo).toMatchOutline(`
      - note1
          > b1
          - id:: note1
      - note2
          > b2
          - id:: note2
      - note1
          > b1
      - note2
          > b2
    `);
  });

  it('copying a note with a body includes the body text in the plain-text flavor (paste outside RemDo)', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');

    await selectStructuralNotes(remdo, 'note2', 'note2');
    const clipboard = await copySelectionClipboardData(remdo);

    // Plain text = the note line, then the body line — what the user sees.
    expect(clipboard.getData('text/plain')).toBe('note2\nnote2 body');
  });

  it('inline copy of body text is plain text only and creates no note structure', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'bodytext');

    // Select a few characters inside the body (an inline, non-structural range).
    await remdo.mutate(() => {
      getNoteBody($getNoteByText('note1'))!.select(0, 0);
    });
    const bodyTextNode = getNoteBodyTextNode(remdo, 'note1');
    await collapseDomSelectionAtNode(bodyTextNode, 0);
    await extendDomSelectionToNode(bodyTextNode, 4);

    const clipboard = await copySelectionClipboardData(remdo);
    // Inline copy is just text — the rich payload is Lexical's default text copy,
    // not a whole-note structure; plain text is the selected characters.
    expect(clipboard.getData('text/plain')).toBe('body');
  });

  it('a body\'s whole text, copied, pastes as text into another body and into a note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'first');
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'second');

    const bodyTextNode = getNoteBodyTextNode(remdo, 'note1');
    await collapseDomSelectionAtNode(bodyTextNode, 0);
    await extendDomSelectionToNode(bodyTextNode, 'first'.length);
    const payload = await copySelection(remdo);

    await remdo.mutate(() => {
      getNoteBody($getNoteByText('note2'))!.selectEnd();
    });
    await pastePayload(remdo, payload);
    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await pastePayload(remdo, payload);

    expect(remdo).toMatchOutline(`
      - note1
          > first
      - note2
          > secondfirst
      - note3first
    `);
  });

  it('copying a whole note carries its body to the pasted copy', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // A clean whole-note structural copy (not spanning into the body) must carry
    // the body in the lexical payload, so an internal paste recreates the note
    // with its body — matching the plain-text flavor.
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'thebody');

    await selectStructuralNotes(remdo, 'note1');
    const payload = await copySelection(remdo);

    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await selectStructuralNotes(remdo, 'note3');
    await pastePayload(remdo, payload);

    // Both note1 and its pasted copy carry the body.
    const copies = readOutline(remdo).filter((note) => note.text === 'note1');
    expect(copies).toHaveLength(2);
    expect(copies.every((note) => note.body === 'thebody')).toBe(true);
  });

  it('structural copy spanning into part of a body copies the whole body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Drag from note1's label into the middle of its body: the selection crosses
    // the content↔body boundary, so it is structural (whole notes). The internal
    // clipboard payload must carry note1's FULL body, not just the selected
    // prefix, so an internal paste recreates the note with the complete body.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'body');

    // Anchor in the label, extend into the body after 2 chars ("bo").
    const labelTextNode = getNoteTextNode(remdo, 'note1');
    await collapseDomSelectionAtNode(labelTextNode, 0);
    await extendDomSelectionToNode(getNoteBodyTextNode(remdo, 'note1'), 2);

    const payload = await copySelection(remdo);

    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await selectStructuralNotes(remdo, 'note3');
    await pastePayload(remdo, payload);

    // Both the original note1 and its pasted copy carry the full body 'body',
    // not the selected prefix 'bo'. The paste regenerates the copy's noteId.
    const copies = readOutline(remdo).filter((note) => note.text === 'note1');
    expect(copies).toHaveLength(2);
    expect(copies.every((note) => note.body === 'body')).toBe(true);
  });

  it('structural copy starting mid-label into a body copies the whole note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Drag from the MIDDLE of note1's label into its body: still a structural
    // note range. The internal payload must carry the full label
    // ('note1'), not the selected suffix ('te1'), so an internal paste recreates
    // the complete note — matching the plain-text flavor.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'body');

    // Anchor at label offset 2 ("no|te1"), extend into the body.
    await collapseDomSelectionAtNode(getNoteTextNode(remdo, 'note1'), 2);
    await extendDomSelectionToNode(getNoteBodyTextNode(remdo, 'note1'), 2);

    const payload = await copySelection(remdo);

    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await selectStructuralNotes(remdo, 'note3');
    await pastePayload(remdo, payload);

    // The pasted copy carries the full label and body, not 'te1' / 'bo'.
    const copies = readOutline(remdo).filter((note) => note.text === 'note1');
    expect(copies).toHaveLength(2);
    expect(copies.every((note) => note.body === 'body')).toBe(true);
  });

  it('pasting a copied body-note over an inline selection keeps the body text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');

    await selectStructuralNotes(remdo, 'note2', 'note2');
    const payload = await copySelection(remdo);

    // Paste over an inline selection of note3: the note text replaces note3's
    // text and the body text follows as a child note — the body is not dropped.
    await selectEntireNote(remdo, 'note3');
    await pastePayload(remdo, payload);

    expect(remdo).toMatchOutline(`
      - note1
      - note2
          > note2 body
      - note2
          - id:: note3
          - note2 body
    `);
  });

  it('enter inside a body inserts a line break instead of creating a note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'one');
    await pressKey(remdo, { key: 'Enter' });
    await typeText(remdo, 'two');

    // No new note was created; the body holds a line break (read as '\n')
    // between the two typed segments.
    expect(remdo).toMatchOutline(`
      - note1
          > one
          > two
      - note2
      - note3
    `);
  });

  it('enter confirms an @ note-link inside a body instead of inserting a line break', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'see @note2');
    await pressKey(remdo, { key: 'Enter' });

    // The picker confirmed the link (body shows the linked title and a trailing
    // space), and Enter did not insert a line break.
    expect(remdo).toMatchOutline(`
      - note1
          > see note2${' '}
      - note2
      - note3
    `);
    expect(JSON.stringify(remdo.getEditorState())).not.toContain('"linebreak"');
  });

  it('tab does not confirm an @ note-link inside a body: closes and keeps the text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Tab no longer commits (docs/specs/outliner/popups.md); inside a body it closes the
    // picker and leaves the typed @query as text, inserting no link.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'see @note3');
    await pressKey(remdo, { key: 'Tab' });

    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
    remdo.validate(() => {
      // No link was inserted: the literal @query text remains in the body.
      const body = getNoteBody($getNoteByText('note1'))!;
      expect(body.getTextContent()).toContain('@note3');
    });
  });

  it('the @ link picker inside a body excludes the body\'s own note (no self-link)', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'x');

    // With the caret in note1's body, the picker's note context is note1, so
    // note1 is filtered out of the candidates — a body link behaves like a
    // note-content link, and self-links are out of scope.
    const noteIds = remdo.validate(() => {
      const anchor = $getSelection()!.getNodes().find($isTextNode)!;
      return $resolveLinkPickerOptions('', anchor).map((option) => option.noteId);
    });
    expect(noteIds).not.toContain('note1');
    expect(noteIds).toContain('note2');
  });

  it('enter at the end of a note that has a body inserts the new sibling after the body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'b');

    // Caret at the end of note1, then Enter: the new note must land after the
    // body, never between note1 and its body.
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter' });
    await typeText(remdo, 'X');

    expect(remdo).toMatchOutline(`
      - note1
          > b
      - X
      - note2
      - note3
    `);
  });

  it('escape in a body returns the caret to the end of its note', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'body text');

    await pressKey(remdo, { key: 'Escape' });
    // Typing proves where the caret landed: appended to the note, not the body.
    await typeText(remdo, '!');

    expect(remdo).toMatchOutline(`
      - note1!
          > body text
          - id:: note1
      - note2
      - note3
    `);
  });
});

// Vertical arrow navigation is transparent to a body: it lands where it would if
// the body were not there. jsdom does not move the caret on arrow keys, so these
// exercise the model-level skip directly (placing the caret, then invoking the
// redirect the arrow command performs).
describe('note body vertical navigation (docs/specs/outliner/body.md)', () => {
  async function addBodyTo(remdo: RemdoTestApi, note: string, text: string) {
    await placeCaretAtNote(remdo, note, Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, text);
  }

  it('down from a flat note with a body lands on the next sibling, skipping the body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await addBodyTo(remdo, 'note1', 'body');
    await placeCaretAtNote(remdo, 'note1', 0);

    let handled = false;
    await remdo.mutate(() => {
      handled = $skipBodyForNav(remdo.editor, 'down', null);
    });
    expect(handled).toBe(true);
    expect(readCaretNoteId(remdo)).toBe('note2');
  });

  it('down from a note with a body and children lands on the first child, skipping the body', meta({ fixture: 'tree' }), async ({ remdo }) => {
    // tree: note1; note2 > note3. Body on note2 (which has child note3).
    await addBodyTo(remdo, 'note2', 'body');
    await placeCaretAtNote(remdo, 'note2', 0);

    let handled = false;
    await remdo.mutate(() => {
      handled = $skipBodyForNav(remdo.editor, 'down', null);
    });
    expect(handled).toBe(true);
    expect(readCaretNoteId(remdo)).toBe('note3');
  });

  it('up into a nested body redirects to the body owner, not the body', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    // note2 > note3 (leaf); note4 is note2's sibling. Body on note3 renders just
    // above note4, so Up from note4 must reach note3, not its body.
    await addBodyTo(remdo, 'note3', 'body');
    await placeCaretAtNote(remdo, 'note4', 0);

    let handled = false;
    await remdo.mutate(() => {
      handled = $skipBodyForNav(remdo.editor, 'up', null);
    });
    expect(handled).toBe(true);
    expect(readCaretNoteId(remdo)).toBe('note3');
  });

  it('up past a folded note\'s body lands on that note, not its hidden children', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    // note1 > note2 > note3; note5 follows note1. With note4 gone, note2 is
    // note1's last child; folded with a body, that body renders just above note5.
    await addBodyTo(remdo, 'note2', 'body');
    await remdo.mutate(() => {
      removeNoteSubtree($getNoteByText('note4'));
      $setNoteFolded($getNoteByText('note2'), true);
    });
    await placeCaretAtNote(remdo, 'note5', 0);

    let handled = false;
    await remdo.mutate(() => {
      handled = $skipBodyForNav(remdo.editor, 'up', null);
    });
    expect(handled).toBe(true);
    expect(readCaretNoteId(remdo)).toBe('note2');
  });

  it('up from a note not below any body is left to native movement', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await addBodyTo(remdo, 'note1', 'body');
    await placeCaretAtNote(remdo, 'note3', 0);

    // note3 sits below note2 (no body), so the body skip does not apply.
    const handled = remdo.validate(() => $skipBodyForNav(remdo.editor, 'up', null));
    expect(handled).toBe(false);
  });

  it('down from a zoomed leaf with a body stays inside the zoom boundary', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Zoom into note1 (a leaf with a body). Its next document-order note (note2)
    // is outside the zoom subtree and hidden, so Down must not escape there — it
    // stays on note1 (the event is still consumed so native nav can't enter the
    // body).
    await addBodyTo(remdo, 'note1', 'body');
    await placeCaretAtNote(remdo, 'note1', 0);

    let handled = false;
    await remdo.mutate(() => {
      const boundaryRoot = $getNoteByText('note1');
      handled = $skipBodyForNav(remdo.editor, 'down', boundaryRoot);
    });
    expect(handled).toBe(true);
    expect(readCaretNoteId(remdo)).toBe('note1');
  });

  it('merging keeps body texts in document order when the survivor\'s body follows the merged note', meta({ fixture: 'tree' }), async ({ remdo }) => {
    // tree: note1; note2 > [note3 > body b3, body b2]. Backspace at note3's start merges it into note2.
    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'b3');
    await remdo.mutate(() => $insertBodyAfter($getNoteByText('note3'), 'b2'));

    await placeCaretAtNote(remdo, 'note3', 0);
    await pressKey(remdo, { key: 'Backspace' });

    expect(remdo.validate(() => getNoteBody($getNoteByText('note2 note3'))?.getTextContent())).toBe('b3\n\nb2');
  });

  it('up from the first note stays out of a document-level body above it', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      const body = $createListItemNode();
      $setNoteMarker(body, 'block');
      $getNoteByText('note1').insertBefore(body.append($createTextNode('intro')));
    });
    await placeCaretAtNote(remdo, 'note1', 0);

    let handled = false;
    await remdo.mutate(() => {
      handled = $skipBodyForNav(remdo.editor, 'up', null);
    });
    expect(handled).toBe(true);
    expect(readCaretNoteId(remdo)).toBe('note1');
  });

  it('a structural paste takes the replaced note\'s place, before a body that follows it', meta({ document: '- p\n    - a\n    - b' }), async ({ remdo }) => {
    await remdo.mutate(() => $insertBodyAfter($getNoteByText('a'), 'pbody'));
    await selectStructuralNotes(remdo, 'b');
    const payload = await copySelection(remdo);
    await selectStructuralNotes(remdo, 'a');
    await pastePayload(remdo, payload);

    const children = remdo.validate(() => {
      const nested = getNestedList($getNoteByText('p'))!;
      return getChildItems(nested).map((item) => item.getTextContent());
    });
    expect(children).toEqual(['b', 'pbody', 'b']);
  });

  it('merging joins every body of both notes into the survivor\'s first body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'A1');
    await remdo.mutate(() => $insertBodyAfter(getNoteBody($getNoteByText('note1'))!, 'A2'));
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'B');

    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Backspace' });

    expect(remdo.validate(() => getNoteBodies($getNoteByText('note1 note2')).map((body) => body.getTextContent())))
      .toEqual(['A1\n\nA2\n\nB']);
  });

  it('keeps a body\'s paragraphs as text and its other blocks as written', meta({ document: '- n\n    > a **b**\\\n    > c\n    >\n    > | x |\n    > |---|' }), ({ remdo }) => {
    expect(remdo).toMatchDocument('- n\n    > a **b**\\\n    > c\n    >\n    > | x |\n    > |---|');
  });

  it('enter in a body writes a hard break', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'a');
    await pressKey(remdo, { key: 'Enter' });
    await typeText(remdo, 'b');

    expect(remdo).toMatchDocument('- note1\n    > a\\\n    > b\n- note2\n- note3');
  });

  it('offers no formatting in a body\'s source text', meta({ document: '- n\n    > | x |\n    > |---|' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      const source = getNoteBody($getNoteByText('n'))!.getFirstChild() as TextNode;
      source.select(0, 3);
    });
    expect(remdo.validate(() => $readInlineFormatTarget(remdo.editor))).toBeNull();
  });

  it('keeps the source between paragraphs as one block, blank lines included', meta({ document: '- n\n    > ```\n    > x\n    >\n    >\n    > y\n    > ```\n    >\n    > p' }), ({ remdo }) => {
    expect(remdo).toMatchDocument('- n\n    > ```\n    > x\n    >\n    >\n    > y\n    > ```\n    >\n    > p');
  });

  it('reads a paragraph run into source text as its own block, keeping its formatting', meta({ document: '- n\n    > | x |\n    > |---|\n    >\n    > **p**' }), async ({ remdo }) => {
    // Remove the blank line between the table and the paragraph.
    await remdo.mutate(() => {
      const body = getNoteBody($getNoteByText('n'))!;
      const breaks = body.getChildren().filter($isLineBreakNode);
      breaks.at(-1)!.remove();
    });

    expect(remdo.validate(() => ($readTree().children[0] as OutlineNote).children[0]))
      .toEqual({ kind: 'body', blocks: [[{ kind: 'verbatim', text: '| x |\n|---|' }], [{ kind: 'text', text: 'p', marks: ['bold'] }]], cacheId: expect.any(String) });
  });

  it('keeps a line typed inside a code fence as its source', meta({ document: '- n\n    > ```\n    > x\n    > ```' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      const line = getNoteBody($getNoteByText('n'))!.getChildren().find((node) => node.getTextContent() === 'x') as TextNode;
      line.select(1, 1);
    });
    await pressKey(remdo, { key: 'Enter' });
    await typeText(remdo, 'yz');

    expect(remdo).toMatchDocument('- n\n    > ```\n    > x\n    > yz\n    > ```');
  });

  it('joins two bodies as paragraphs when the note between them moves away', meta({ document: '- n\n    > a\n    - c\n    - d' }), async ({ remdo }) => {
    await remdo.mutate(() => $insertBodyAfter($getNoteByText('c'), 'b'));
    await placeCaretAtNote(remdo, 'c');
    await remdo.dispatchCommand(REORDER_NOTES_DOWN_COMMAND);

    expect(remdo).toMatchDocument('- n\n    > a\n    >\n    > b\n    - d\n    - c');
  });

  // A note's notes and bodies in order, a body as `> ` and its text.
  const childrenOf = (remdo: RemdoTestApi, text: string) => remdo.validate(() =>
    getChildItems(getNestedList($getNoteByText(text))!).map((item) => (isBodyItem(item) ? `> ${item.getTextContent()}` : getNoteOwnText(item))));

  it('leaves a parent\'s body between indented notes with its parent', meta({ document: '- p\n    - a\n    - b\n    - c' }), async ({ remdo }) => {
    await remdo.mutate(() => $insertBodyAfter($getNoteByText('b'), 'q'));
    await selectNoteRange(remdo, 'b', 'c');
    await pressKey(remdo, { key: 'Tab' });

    expect(childrenOf(remdo, 'p')).toEqual(['a', '> q']);
    expect(childrenOf(remdo, 'a')).toEqual(['b', 'c']);
  });

  it('lands notes around a parent\'s body together, judged by the siblings that stay', meta({ document: '- p\n    - a\n    - [ ] b\n    - c' }), async ({ remdo }) => {
    await remdo.mutate(() => $insertBodyAfter($getNoteByText('b'), 'q'));
    await selectNoteRange(remdo, 'b', 'c');
    await pressKey(remdo, { key: 'Tab' });

    const a = remdo.validate(() => (($readTree().children[0] as OutlineNote).children[0] as OutlineNote));
    expect(a.children.map((note) => (note as OutlineNote).checkbox)).toEqual(['open', null]);
    expect(childrenOf(remdo, 'p')).toEqual(['a', '> q']);
  });

  it('leaves a parent\'s body between reordered notes with its parent', meta({ document: '- p\n    - b\n    - c\n    - d' }), async ({ remdo }) => {
    await remdo.mutate(() => $insertBodyAfter($getNoteByText('b'), 'q'));
    await selectNoteRange(remdo, 'b', 'c');
    await remdo.dispatchCommand(REORDER_NOTES_DOWN_COMMAND);

    expect(childrenOf(remdo, 'p')).toEqual(['> q', 'd', 'b', 'c']);
  });

  it('joins two bodies when the note between them is outdented', meta({ document: '- n\n    > | x |\n    > |---|\n    - c' }), async ({ remdo }) => {
    await remdo.mutate(() => $insertBodyAfter($getNoteByText('c'), 'b'));
    await placeCaretAtNote(remdo, 'c');
    await pressKey(remdo, { key: 'Tab', shift: true });

    expect(remdo).toMatchDocument('- n\n    > | x |\n    > |---|\n    >\n    > b\n- c');
  });

  it('joins two bodies\' source into one block, keeping the caret, when the note between them is deleted', meta({ document: '- n\n    > | x |\n    > |---|\n    - c' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      const line = $createBodySourceNode('| y |');
      $insertBodyAfter($getNoteByText('c'), [line, $createLineBreakNode(), $createBodySourceNode('|---|')]);
      line.select(1, 1);
      removeNoteSubtree($getNoteByText('c'));
    });

    expect(remdo).toMatchDocument('- n\n    > | x |\n    > |---|\n    >\n    > | y |\n    > |---|');
    expect(remdo.validate(() => {
      const selection = $getSelection();
      return $isRangeSelection(selection) && getNoteBody($getNoteByText('n'))!.isParentOf(selection.anchor.getNode()) ? selection.anchor.offset : null;
    })).toBe(1);
  });

  it('joins two bodies across one blank line when the first ends in a line break', meta({ document: '- n\n    > a\n    - c\n    - d' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      getNoteBody($getNoteByText('n'))!.append($createLineBreakNode());
      $insertBodyAfter($getNoteByText('c'), [$createLineBreakNode(), $createTextNode('b')]);
      removeNoteSubtree($getNoteByText('c'));
    });

    expect(remdo.validate(() => getNoteBodies($getNoteByText('n')).map((body) => body.getTextContent()))).toEqual(['a\n\nb']);
  });

  it('joins two bodies across one blank line when the first ends in a blank line', meta({ document: '- n\n    > a\n    - c\n    - d' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      getNoteBody($getNoteByText('n'))!.append($createLineBreakNode(), $createTextNode('  '));
      $insertBodyAfter($getNoteByText('c'), 'b');
      removeNoteSubtree($getNoteByText('c'));
    });

    expect(remdo.validate(() => getNoteBodies($getNoteByText('n')).map((body) => body.getTextContent()))).toEqual(['a\n\nb']);
  });

  it('a blank first body adds nothing when the next body joins it', meta({ document: '- n\n    > a\n    - c\n    - d' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      getNoteBody($getNoteByText('n'))!.clear().append($createTextNode('  '));
      $insertBodyAfter($getNoteByText('c'), 'b');
      removeNoteSubtree($getNoteByText('c'));
    });

    expect(remdo.validate(() => getNoteBodies($getNoteByText('n')).map((body) => body.getTextContent()))).toEqual(['b']);
  });

  // The format's whitespace (docs/format.md) holds no U+FEFF, so the tree reads it as text.
  it('a first body holding only U+FEFF is not blank, and its line beside source is source', meta({ document: '- n\n    > a\n    - c\n    - d' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      getNoteBody($getNoteByText('n'))!.clear().append($createBodySourceNode('| x |'), $createLineBreakNode(), $createTextNode('\uFEFF'));
      $insertBodyAfter($getNoteByText('c'), 'b');
      removeNoteSubtree($getNoteByText('c'));
    });

    expect(remdo.validate(() => getNoteBodies($getNoteByText('n')).map((body) => body.getTextContent()))).toEqual(['| x |\n\uFEFF\n\nb']);
    expect(remdo.validate(() => $readTree().children[0]!.kind === 'outline' && ($readTree().children[0] as OutlineNote).children[0])).toMatchObject({
      blocks: [[{ kind: 'verbatim', text: '| x |\n\uFEFF' }], [{ kind: 'text', text: 'b', marks: [] }]],
    });
  });

  it('keeps a document\'s front matter apart from a body that comes to follow it', meta({ document: '- c' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      const frontMatter = $createListItemNode();
      $setNoteMarker(frontMatter, 'block');
      $getNoteByText('c').insertBefore(frontMatter.append(...['---', 'x: 1', '---'].flatMap((line, index) => [...(index > 0 ? [$createLineBreakNode()] : []), $createBodySourceNode(line)])));
      $insertBodyAfter($getNoteByText('c'), 'intro');
      removeNoteSubtree($getNoteByText('c'));
    });

    expect(remdo.validate(() => $readTree().children.map((child) => child.kind === 'body' ? child.blocks : child.kind)))
      .toEqual([[[{ kind: 'verbatim', text: '---\nx: 1\n---' }]], [[{ kind: 'text', text: 'intro', marks: [] }]]]);
  });

  it('undo brings back the note between two joined bodies and both bodies', meta({ document: '- n\n    > a\n    - c\n    - d' }), async ({ remdo }) => {
    await remdo.mutate(() => $insertBodyAfter($getNoteByText('c'), 'b'));
    await remdo.waitForSynced();
    // Past the collab undo capture window, so undo doesn't also take back the inserted body.
    await new Promise((resolve) => setTimeout(resolve, 600));
    await selectStructuralNotes(remdo, 'c');
    await pressKey(remdo, { key: 'Delete' });
    expect(remdo).toMatchDocument('- n\n    > a\n    >\n    > b\n    - d');

    await remdo.dispatchCommand(UNDO_COMMAND);

    expect(remdo.validate(() => getChildItems(getNestedList($getNoteByText('n'))!).map((item) => item.getTextContent())))
      .toEqual(['a', 'c', 'b', 'd']);
  });
});
