import { $getNoteById, $getNoteByText, getNoteElement,
  collapseDomSelectionAtNode,
  createDataTransfer,
  extendDomSelectionToNode,
  getNoteBodyTextNode,
  meta,
  placeCaretAtNote,
  pressKey,
  selectEntireNote,
  typeText } from '#tests';
import { $createAutoLinkNode, $createLinkNode, $isAutoLinkNode, $isLinkNode } from '@lexical/link';
import { act } from '@testing-library/react';
import { $createTextNode, $isTextNode, CONTROLLED_TEXT_INSERTION_COMMAND, PASTE_COMMAND } from 'lexical';
import { describe, expect, it, vi } from 'vitest';

import { $createNoteLinkNode, $isNoteLinkNode } from '#client/editor/features/links/note-link-node';
import type { RemdoTestApi } from '#client/editor/dev';
import { getNoteBody } from '#client/editor/outline/selection/body-region';

async function pastePlainText(remdo: RemdoTestApi, text: string) {
  const transfer = createDataTransfer();
  transfer.setData('text/plain', text);
  const event = new ClipboardEvent('paste', { clipboardData: transfer });
  await remdo.dispatchCommand(PASTE_COMMAND, event, { expect: 'any' });
}

async function typeAltGraphAt(remdo: RemdoTestApi) {
  const root = remdo.editor.getRootElement();
  expect(root).not.toBeNull();

  const event = new KeyboardEvent('keydown', {
    key: '@',
    bubbles: true,
    cancelable: true,
    altKey: true,
    ctrlKey: true,
  });

  await act(async () => {
    const allowed = root!.dispatchEvent(event);
    if (allowed) {
      remdo.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, '@');
    }
  });

  await remdo.waitForSynced();
}

describe('note links (docs/specs/outliner/links.md)', () => {
  it('inserts a link with Enter and keeps stable note identity in link state', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note2');
    await pressKey(remdo, { key: 'Enter' });

    expect(remdo).toMatchOutline(`
      - note1 note2&#32;
          - id:: note1
      - note2
      - note3
    `);

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe('note2');
      expect($isNoteLinkNode(linkNode)).toBe(true);
      if ($isNoteLinkNode(linkNode)) {
        expect(linkNode.getNoteId()).toBe('note2');
        expect(linkNode.getDocId()).toBe(remdo.getCollabDocId());
      }
      expect(note.getTextContent().endsWith(' ')).toBe(true);
    });
  });

  it('opens link-query mode when @ is entered with AltGr modifiers', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' ');
    await typeAltGraphAt(remdo);

    // Many non-US layouts produce '@' via AltGr (reported as Ctrl+Alt).
    // We enforce this so link-query remains keyboard-accessible on those layouts.
    expect(document.querySelector('[data-note-link-picker]')).not.toBeNull();
    const optionTitles = Array.from(document.querySelectorAll('.note-link-picker__title'), (node) => node.textContent);
    expect(optionTitles).toEqual(['note2', 'note3']);
  });

  it('does not confirm on Tab: closes the picker and leaves the @query as text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Tab is structural in an outliner (indent); the picker must not steal it to
    // commit. Tab closes the picker and the typed @query stays as plain text — no
    // link is inserted.
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note3');
    await pressKey(remdo, { key: 'Tab' });

    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
    remdo.validate(() => {
      const note = $getNoteById('note1');
      expect(note.getChildren().some($isLinkNode)).toBe(false);
      expect(note.getTextContent()).toContain('@note3');
    });
  });

  it('swallows a modifier+Enter while the picker is open (no commit, no editor command)', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // The picker owns the keyboard: a modifier commit combo it does not declare
    // (Cmd/Ctrl+Enter, normally toggle-checked) is a no-op while open — it neither
    // confirms the option nor runs the editor command beneath.
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note3');
    await pressKey(remdo, { key: 'Enter', ctrlOrMeta: true });

    expect(document.querySelector('[data-note-link-picker]')).not.toBeNull();
    remdo.validate(() => {
      const note = $getNoteById('note1');
      expect(note.getChildren().some($isLinkNode)).toBe(false);
    });
  });

  it('pasting the same-document note URL creates a note link with docId', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    const url = `/n/${remdo.getCollabDocId()}_note2`;
    await pastePlainText(remdo, url);

    expect(remdo).toMatchOutline(`
      - note1note2
          - id:: note1
      - note2
      - note3
    `);

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe('note2');
      expect($isNoteLinkNode(linkNode)).toBe(true);
      if ($isNoteLinkNode(linkNode)) {
        expect(linkNode.getNoteId()).toBe('note2');
        expect(linkNode.getDocId()).toBe(remdo.getCollabDocId());
      }
    });
  });

  it('pasting a note URL over selected body text creates a note link in the body', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // A body is rich text and supports note links. Selecting body text and
    // pasting a note URL must replace it with a note-link node, not plain text.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'bodytext');

    // Select the first 4 chars of the body, then paste the note URL over them.
    const bodyTextNode = getNoteBodyTextNode(remdo, 'note1');
    await collapseDomSelectionAtNode(bodyTextNode, 0);
    await extendDomSelectionToNode(bodyTextNode, 4);
    await pastePlainText(remdo, `/n/${remdo.getCollabDocId()}_note2`);

    remdo.validate(() => {
      const body = getNoteBody($getNoteByText('note1'))!;
      const linkNode = body.getChildren().find($isLinkNode)!;
      expect($isNoteLinkNode(linkNode)).toBe(true);
      if ($isNoteLinkNode(linkNode)) {
        expect(linkNode.getNoteId()).toBe('note2');
      }
    });
  });

  it('pasting an absolute same-document note URL still creates a note link', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    const url = new URL(`/n/${remdo.getCollabDocId()}_note2`, globalThis.location.href).toString();
    await pastePlainText(remdo, url);

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe('note2');
      expect($isNoteLinkNode(linkNode)).toBe(true);
      if ($isNoteLinkNode(linkNode)) {
        expect(linkNode.getNoteId()).toBe('note2');
        expect(linkNode.getDocId()).toBe(remdo.getCollabDocId());
      }
    });
  });

  it('pasting a same-origin note URL with query or fragment creates a canonical note link', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    const url = `${new URL(`/n/${remdo.getCollabDocId()}_note2`, globalThis.location.href).toString()}?foo=1#frag`;
    await pastePlainText(remdo, url);

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe('note2');
      expect($isNoteLinkNode(linkNode)).toBe(true);
      if ($isNoteLinkNode(linkNode)) {
        expect(linkNode.getNoteId()).toBe('note2');
        expect(linkNode.getDocId()).toBe(remdo.getCollabDocId());
      }
    });
  });

  it('pasting a cross-document note URL creates a note link with docId', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    const url = new URL('/n/otherDoc_note2', globalThis.location.href).toString();
    await pastePlainText(remdo, url);

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe(url);
      expect($isNoteLinkNode(linkNode)).toBe(true);
      if ($isNoteLinkNode(linkNode)) {
        expect(linkNode.getNoteId()).toBe('note2');
        expect(linkNode.getDocId()).toBe('otherDoc');
      }
    });
  });

  it('pasting an external URL creates a regular link that opens in a new tab', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const url = 'https://example.com/';
    await pastePlainText(remdo, url);

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe(url);
      expect($isNoteLinkNode(linkNode)).toBe(false);
      expect(linkNode.getURL()).toBe(url);
      expect(linkNode.getTarget()).toBe('_blank');
      expect(linkNode.getRel()).toBe('noopener noreferrer');
    });
  });

  for (const { kind, url, expectedUrl } of [
    { kind: 'external', url: 'https://example.com/', expectedUrl: 'https://example.com/' },
    { kind: 'protocol-relative', url: '//example.com/path', expectedUrl: '//example.com/path' },
    { kind: 'www', url: 'www.example.com/path', expectedUrl: 'www.example.com/path' },
    { kind: 'relative', url: '/n/main_note2', expectedUrl: '/n/main_note2' },
  ]) {
    it(`opens imported-style ${kind} LinkNodes in a new tab, keeping their targets`, meta({ fixture: 'flat' }), async ({ remdo }) => {
      await selectEntireNote(remdo, 'note1');
      await act(async () => {
        remdo.editor.update(() => {
          const note = $getNoteByText('note1');
          note.clear();
          const linkNode = $createLinkNode(url);
          linkNode.append($createTextNode('Example'));
          note.append(linkNode);
        });
      });
      await remdo.waitForSynced();

      remdo.validate(() => {
        const note = $getNoteById('note1');
        const linkNode = note.getChildren().find($isLinkNode)!;
        expect(linkNode.getTextContent()).toBe('Example');
        expect($isNoteLinkNode(linkNode)).toBe(false);
        expect(linkNode.getURL()).toBe(expectedUrl);
        expect(linkNode.getTarget()).toBe('_blank');
        expect(linkNode.getRel()).toBe('noopener noreferrer');
      });
    });
  }

  it('normalizes imported-style external AutoLinkNodes to open in a new tab', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const url = 'https://example.com/';
    const state = structuredClone(remdo.getEditorState()) as {
      root: { children?: Array<{ children?: unknown[] }> };
    };
    const rootChildren = state.root.children ?? [];
    const listNode = rootChildren.find((node) => Array.isArray(node.children));
    const listItems = Array.isArray(listNode?.children) ? listNode.children as Array<{ noteId?: string; children?: unknown[] }> : [];
    const note = listItems.find((node) => node.noteId === 'note1')!;
    note.children = [
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: 'normal',
            style: '',
            text: 'Example',
            type: 'text',
            version: 1,
          },
        ],
        direction: null,
        format: '',
        indent: 0,
        isUnlinked: false,
        rel: null,
        target: null,
        title: null,
        type: 'autolink',
        url,
        version: 1,
      },
    ];
    await act(async () => {
      const parsed = remdo.editor.parseEditorState(JSON.stringify(state));
      remdo.editor.setEditorState(parsed);
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe('Example');
      expect($isNoteLinkNode(linkNode)).toBe(false);
      expect(linkNode.getURL()).toBe(url);
      expect(linkNode.getTarget()).toBe('_blank');
      expect(linkNode.getRel()).toBe('noopener noreferrer');
    });
  });

  it('keeps an AutoLinkNode editable when its text is edited into a different URL', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    await act(async () => {
      remdo.editor.update(() => {
        const note = $getNoteByText('note1');
        note.clear();
        const autoLink = $createAutoLinkNode('https://example.com/');
        autoLink.append($createTextNode('https://example.com/'));
        note.append(autoLink);
      });
    });
    await remdo.waitForSynced();

    // Editing the text of an autolink must not freeze the old destination under the new text:
    // the node stays an AutoLinkNode so AutoLinkPlugin can re-sync or unlink it.
    await act(async () => {
      remdo.editor.update(() => {
        const note = $getNoteById('note1');
        const autoLink = note.getChildren().find($isAutoLinkNode)!;
        const linkText = autoLink.getFirstChild();
        if (!$isTextNode(linkText)) {
          throw new TypeError('Expected the autolink to contain a text node');
        }
        linkText.setTextContent('https://changed.example.org/');
      });
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const autoLink = note.getChildren().find($isAutoLinkNode);
      expect(autoLink).toBeDefined();
      expect(autoLink!.getURL()).not.toBe('https://example.com/');
    });
  });

  for (const $createLink of [$createLinkNode, $createAutoLinkNode]) {
    it(`keeps imported-style ${$createLink.name} links with other protocols as written, rendering them inert`, meta({ fixture: 'flat' }), async ({ remdo }) => {
      await selectEntireNote(remdo, 'note1');
      await act(async () => {
        remdo.editor.update(() => {
          const note = $getNoteByText('note1');
          note.clear();
          note.append($createLink('javascript:alert(1)', { target: '_blank' }).append($createTextNode('Example')));
        });
      });
      await remdo.waitForSynced();

      expect(remdo.validate(() => $getNoteById('note1').getChildren().find($isLinkNode)?.getURL())).toBe('javascript:alert(1)');
      const anchor = getNoteElement(remdo, { id: 'note1' }).querySelector('a');
      expect(anchor?.getAttribute('href')).toBe('about:blank');
      expect(anchor?.hasAttribute('target')).toBe(false);
    });
  }

  it('pasting a foreign note-shaped URL keeps it as a regular external link', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const url = 'https://example.com/n/main_note2';
    await pastePlainText(remdo, url);

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe(url);
      expect($isNoteLinkNode(linkNode)).toBe(false);
      expect(linkNode.getURL()).toBe(url);
      expect(linkNode.getTarget()).toBe('_blank');
      expect(linkNode.getRel()).toBe('noopener noreferrer');
    });
  });

  it('typing an external URL creates a regular link that opens in a new tab', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const url = 'https://example.com/';
    await act(async () => {
      remdo.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, url);
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe(url);
      expect($isNoteLinkNode(linkNode)).toBe(false);
      expect(linkNode.getURL()).toBe(url);
      expect(linkNode.getTarget()).toBe('_blank');
      expect(linkNode.getRel()).toBe('noopener noreferrer');
    });
  });

  it('typing a protocol-relative URL creates a regular link that opens in a new tab', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const url = '//example.com/path';
    await act(async () => {
      remdo.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, url);
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe(url);
      expect($isNoteLinkNode(linkNode)).toBe(false);
      expect(linkNode.getURL()).toBe(url);
      expect(linkNode.getTarget()).toBe('_blank');
      expect(linkNode.getRel()).toBe('noopener noreferrer');
    });
  });

  it('typing a long-TLD external URL creates a regular link', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const url = 'https://example.technology/';
    await act(async () => {
      remdo.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, url);
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe(url);
      expect($isNoteLinkNode(linkNode)).toBe(false);
      expect(linkNode.getURL()).toBe(url);
      expect(linkNode.getTarget()).toBe('_blank');
      expect(linkNode.getRel()).toBe('noopener noreferrer');
    });
  });

  it('typing an external URL with credentials links the whole URL', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const url = 'https://user:pass@example.com/path';
    await act(async () => {
      remdo.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, url);
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe(url);
      expect(linkNode.getURL()).toBe(url);
    });
  });

  it('typing a long-TLD www URL creates a regular link', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const text = 'www.example.technology/';
    await act(async () => {
      remdo.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, text);
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe(text);
      expect($isNoteLinkNode(linkNode)).toBe(false);
      expect(linkNode.getURL()).toBe(`https://${text}`);
      expect(linkNode.getTarget()).toBe('_blank');
      expect(linkNode.getRel()).toBe('noopener noreferrer');
    });
  });

  it('typing a bare domain leaves plain text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const text = 'example.com';
    await act(async () => {
      remdo.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, text);
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      expect(note.getTextContent()).toBe(text);
      expect(note.getChildren().find($isLinkNode)).toBeUndefined();
    });
  });

  it('typing a bare long-TLD domain leaves plain text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const text = 'example.technology/';
    await act(async () => {
      remdo.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, text);
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      expect(note.getTextContent()).toBe(text);
      expect(note.getChildren().find($isLinkNode)).toBeUndefined();
    });
  });

  it('typing a same-origin note URL creates a regular link', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await selectEntireNote(remdo, 'note1');
    const url = new URL(`/n/${remdo.getCollabDocId()}_note2`, globalThis.location.href).toString();
    await act(async () => {
      remdo.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, url);
    });
    await remdo.waitForSynced();

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe(url);
      expect($isNoteLinkNode(linkNode)).toBe(false);
      expect(linkNode.getURL()).toBe(url);
      expect(linkNode.getTarget()).toBe('_blank');
      expect(linkNode.getRel()).toBe('noopener noreferrer');
    });
  });

  it('keeps inserted link display text unchanged when the target note is later renamed', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note2');
    await pressKey(remdo, { key: 'Enter' });

    await selectEntireNote(remdo, 'note2');
    await typeText(remdo, 'renamed note2');

    expect(remdo).toMatchOutline(`
      - note1 note2&#32;
          - id:: note1
      - renamed note2
          - id:: note2
      - note3
    `);

    remdo.validate(() => {
      const note = $getNoteById('note1');
      const linkNode = note.getChildren().find($isLinkNode)!;
      expect(linkNode.getTextContent()).toBe('note2');
    });
  });

  it('accepts spaces and punctuation in link query text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note2');
    await typeText(remdo, ' !');

    const picker = document.querySelector('[data-note-link-picker]');
    expect(picker).not.toBeNull();
    expect(document.querySelector('[data-note-link-picker-item]')).toBeNull();
    const emptyRow = document.querySelector('[data-note-link-picker-empty="true"]');
    expect(emptyRow).not.toBeNull();
    expect(emptyRow!.textContent.trim()).toBe('No matching notes');

    await pressKey(remdo, { key: 'Enter' });
    expect(remdo).toMatchOutline(`
      - note1 @note2 !
          - id:: note1
      - note2
      - note3
    `);
  });

  it('keeps filtered results in document order', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note');

    const optionTitles = Array.from(document.querySelectorAll('.note-link-picker__title'), (node) => node.textContent);
    expect(optionTitles).toEqual(['note2', 'note3']);
  });

  it('does not include the current note in picker options', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note');

    const optionTitles = Array.from(document.querySelectorAll('.note-link-picker__title'), (node) => node.textContent);
    expect(optionTitles).toEqual(['note1', 'note3']);
  });

  it('shows the no-results row when the query has no matches', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @missing');

    expect(document.querySelector('[data-note-link-picker-item]')).toBeNull();
    const listbox = document.querySelector('.note-link-picker[role="listbox"]');
    expect(listbox).not.toBeNull();
    expect(listbox!.getAttribute('aria-activedescendant')).toBeNull();
    const emptyRow = document.querySelector('[data-note-link-picker-empty="true"]');
    expect(emptyRow).not.toBeNull();
    expect(emptyRow!.textContent.trim()).toBe('No matching notes');
  });

  it('closes link mode on Enter when there are no results and keeps typed text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @missing');
    await pressKey(remdo, { key: 'Enter' });

    expect(remdo).toMatchOutline(`
      - note1 @missing
          - id:: note1
      - note2
      - note3
    `);
    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
  });

  it('closes link mode on Tab when there are no results and keeps typed text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @missing');
    await pressKey(remdo, { key: 'Tab' });

    expect(remdo).toMatchOutline(`
      - note1 @missing
          - id:: note1
      - note2
      - note3
    `);
    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
  });

  it('tracks active option via aria-activedescendant and aria-selected', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note');

    // WAI-ARIA combobox: the role and aria-activedescendant live on the editor
    // host (focus stays there), and aria-controls points at the listbox's id.
    const host = remdo.editor.getRootElement()!;
    const readPicker = () => {
      const listbox = document.querySelector<HTMLElement>('.note-link-picker[role="listbox"]');
      expect(listbox).not.toBeNull();
      const rows = [...document.querySelectorAll<HTMLElement>('[data-note-link-picker-item]')];
      expect(rows).toHaveLength(2);
      return { listbox: listbox!, rows };
    };

    let picker = readPicker();
    expect(host.getAttribute('role')).toBe('combobox');
    expect(host.getAttribute('aria-controls')).toBe(picker.listbox.id);
    expect(picker.listbox.id).not.toBe('');
    expect(picker.rows[0]!.id).not.toBe('');
    expect(picker.rows[1]!.id).not.toBe('');
    expect(host.getAttribute('aria-activedescendant')).toBe(picker.rows[0]!.id);
    expect(picker.rows[0]!.getAttribute('aria-selected')).toBe('true');
    expect(picker.rows[1]!.getAttribute('aria-selected')).toBe('false');

    await pressKey(remdo, { key: 'ArrowDown' });
    picker = readPicker();
    expect(host.getAttribute('aria-activedescendant')).toBe(picker.rows[1]!.id);
    expect(picker.rows[0]!.getAttribute('aria-selected')).toBe('false');
    expect(picker.rows[1]!.getAttribute('aria-selected')).toBe('true');
  });

  it('closes link mode on editor blur', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note');
    expect(document.querySelector('[data-note-link-picker]')).not.toBeNull();

    const root = remdo.editor.getRootElement();
    expect(root).not.toBeNull();
    root!.dispatchEvent(new FocusEvent('blur'));
    await remdo.waitForSynced();

    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
    expect(remdo).toMatchOutline(`
      - note1 @note
          - id:: note1
      - note2
      - note3
    `);
  });

  it('closes link mode on outside mouse down', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note');
    expect(document.querySelector('[data-note-link-picker]')).not.toBeNull();

    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await remdo.waitForSynced();

    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
    expect(remdo).toMatchOutline(`
      - note1 @note
          - id:: note1
      - note2
      - note3
    `);
  });

  it('clamps ArrowUp and ArrowDown picker navigation at boundaries', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @');

    const activeTitle = () => document.querySelector('[data-note-link-picker-item-active="true"] .note-link-picker__title')?.textContent;
    expect(activeTitle()).toBe('note2');

    await pressKey(remdo, { key: 'ArrowUp' });
    expect(activeTitle()).toBe('note2');

    await pressKey(remdo, { key: 'ArrowDown' });
    expect(activeTitle()).toBe('note3');

    await pressKey(remdo, { key: 'ArrowDown' });
    expect(activeTitle()).toBe('note3');
  });

  it('confirms a picker option with pointer down', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note');

    const rows = [...document.querySelectorAll<HTMLElement>('[data-note-link-picker-item]')];
    expect(rows).toHaveLength(2);

    const option = rows[1]!;
    option.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
    await remdo.waitForSynced();

    expect(remdo).toMatchOutline(`
      - note1 note3&#32;
          - id:: note1
      - note2
      - note3
    `);
    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
  });

  it('shows minimal ancestor context for duplicate titles', meta({ fixture: 'duplicate-titles' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @task');

    const rows = [...document.querySelectorAll('[data-note-link-picker-item]')];
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.querySelector('.note-link-picker__title')?.textContent)).toEqual(['task', 'task']);
    expect(rows.map((row) => row.querySelector('.note-link-picker__context')?.textContent)).toEqual(['note2', 'note4']);
  });

  it(
    'searches the whole document while zoomed',
    meta({ fixture: 'tree', viewProps: { zoomNoteId: 'note2' } }),
    async ({ remdo }) => {
      await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
      await typeText(remdo, ' @note1');
      await pressKey(remdo, { key: 'Enter' });

      expect(remdo).toMatchOutline(`
        - note1
        - note2
            - note3 note1&#32;
                - id:: note3
      `);
    }
  );

  it('closes link mode on Escape and keeps the typed @query', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Escape dismisses the popup without clearing editable text (shared trigger
    // lifecycle, docs/specs/outliner/popups.md). The typed @query stays as text.
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @note2');
    await pressKey(remdo, { key: 'Escape' });

    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
    expect(remdo).toMatchOutline(`
      - note1 @note2
          - id:: note1
      - note2
      - note3
    `);
  });

  it('deletes the bare @ on Backspace and closes', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Backspace on an empty query is plain editing: it removes the trigger
    // character and ends the session (shared trigger lifecycle).
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @');
    await pressKey(remdo, { key: 'Backspace' });

    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
    expect(remdo).toMatchOutline(`
      - note1&#32;
          - id:: note1
      - note2
      - note3
    `);
  });

  it('does not open link mode when @ follows non-whitespace text', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // The trigger is boundary-gated (shared trigger lifecycle): @ after prose
    // (e.g. an email-like a@b) stays plain text and opens no picker.
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, '@note2');

    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
    expect(remdo).toMatchOutline(`
      - note1@note2
          - id:: note1
      - note2
      - note3
    `);
  });

  it('does not reopen link mode when the caret returns beside an existing @', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Once closed, an existing @ is plain text: only a fresh @ keypress reopens,
    // never moving the caret back beside it (shared trigger lifecycle).
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @');
    expect(document.querySelector('[data-note-link-picker]')).not.toBeNull();
    await pressKey(remdo, { key: 'Escape' });
    expect(document.querySelector('[data-note-link-picker]')).toBeNull();

    // Move the caret off the @ and back beside it.
    await pressKey(remdo, { key: 'ArrowLeft' });
    await pressKey(remdo, { key: 'ArrowRight' });
    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
  });

  it('does not reopen link mode after Backspace exits empty query', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await typeText(remdo, ' @');
    await pressKey(remdo, { key: 'Backspace' });
    await typeText(remdo, 'n');

    // The @ was deleted by Backspace; typing 'n' is ordinary text, no reopen.
    expect(remdo).toMatchOutline(`
      - note1 n
          - id:: note1
      - note2
      - note3
    `);
    expect(document.querySelector('[data-note-link-picker]')).toBeNull();
  });

  it('keeps links to notes and files as written', meta({ document: '- [a](note:k3x9), [b](file:notes.md) and [c](../assets/chart.png)' }), async ({ remdo }) => {
    await remdo.waitForSynced();

    expect(remdo).toMatchDocument('- [a](note:k3x9), [b](file:notes.md) and [c](../assets/chart.png)');
  });

  it('clicking an inert link opens nothing and still reaches the editor', meta({ document: '- [a](note:k3x9)' }), async ({ remdo }) => {
    await remdo.waitForSynced();
    const open = vi.spyOn(globalThis, 'open').mockReturnValue(null);
    const root = remdo.editor.getRootElement()!;
    const reachedRoot = vi.fn();
    root.addEventListener('click', reachedRoot);
    try {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
      await act(async () => {
        root.querySelector('a')!.dispatchEvent(event);
      });

      expect(open).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
      expect(reachedRoot).toHaveBeenCalledOnce();
    } finally {
      root.removeEventListener('click', reachedRoot);
      open.mockRestore();
    }
  });

  describe('following links to notes', () => {
    async function startWithLinks(remdo: RemdoTestApi) {
      const docId = remdo.getCollabDocId();
      await remdo.mutate(() => {
        $getNoteById('note1').clear().append(
          $createNoteLinkNode({ docId, noteId: 'note2' }).append($createTextNode('note link')),
          $createLinkNode(`/n/${docId}_note3`).append($createTextNode('generic link')),
          $createLinkNode(`/n/${docId}_gone`).append($createTextNode('missing')),
          $createLinkNode('/n/otherDoc_note2').append($createTextNode('other document')),
        );
      });
      return docId;
    }

    async function clickLink(remdo: RemdoTestApi, label: string, init: MouseEventInit = {}) {
      const open = vi.spyOn(globalThis, 'open').mockReturnValue(null);
      try {
        const link = [...remdo.editor.getRootElement()!.querySelectorAll('a')].find(({ textContent }) => textContent === label)!;
        await act(async () => {
          link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
        });
        return open.mock.calls.map(([url]) => new URL(String(url), location.origin).pathname);
      } finally {
        open.mockRestore();
      }
    }

    it.for([
      ['note link', 'note2'],
      ['generic link', 'note3'],
    ] as const)('a plain click on a %s to a note of the document zooms in place', meta({ fixture: 'flat' }), async ([label, noteId], { remdo }) => {
      await startWithLinks(remdo);

      expect(await clickLink(remdo, label)).toEqual([]);
      await vi.waitFor(() => expect(getNoteElement(remdo, noteId)).toHaveAttribute('data-zoom-root', 'true'));
    });

    it('opens the address for a modified click, another document, or a missing note', meta({ fixture: 'flat' }), async ({ remdo }) => {
      const docId = await startWithLinks(remdo);

      expect(await clickLink(remdo, 'generic link', { ctrlKey: true })).toEqual([`/n/${docId}_note3`]);
      expect(await clickLink(remdo, 'other document')).toEqual(['/n/otherDoc_note2']);
      expect(await clickLink(remdo, 'missing')).toEqual([`/n/${docId}_gone`]);
      expect(remdo.editor.getRootElement()!.querySelector('[data-zoom-root]')).toBeNull();
    });
  });
});
