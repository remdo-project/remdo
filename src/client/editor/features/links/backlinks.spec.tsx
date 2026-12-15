import { $createLinkNode } from '@lexical/link';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { $createTextNode } from 'lexical';
import { describe, expect, it } from 'vitest';
import { $getNoteById, $insertBodyAfter, copySelectionClipboardData, getNoteKey, meta, selectNoteSubtree } from '#tests';
import { SET_NOTE_FOLD_COMMAND, ZOOM_TO_NOTE_COMMAND } from '#client/editor/foundation/commands';

function $link(url: string, label: string) {
  return $createLinkNode(url).append($createTextNode(label));
}

describe('backlinks', () => {
  it('reveals old link labels after the owner is renamed', meta({ fixture: 'links' }), async ({ remdo }) => {
    fireEvent.click(await screen.findByRole('button', { name: 'Backlinks for note1 (3)' }));
    expect(screen.getByRole('button', { name: 'note3' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'note6' })).toBeTruthy();

    await remdo.mutate(() => { $getNoteById('note1').getAllTextNodes()[0]!.setTextContent('Renamed'); });
    expect(await screen.findAllByRole('button', { name: 'note1' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'note3' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'note6' })).toBeNull();
  });

  it('uses the parent path for a link-only child and keeps the link for a top-level source', meta({
    document: `
      - Target
          - id:: target
      - Project
          - Tasks
              - [Target](note:target)&#32;
      - [Target](note:target)
    `,
  }), async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Backlinks for Target (2)' }));
    expect(screen.getByRole('button', { name: 'Project › Tasks' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Target' })).toBeTruthy();
  });

  it('keeps the body passage when the source has no distinct title', meta({ fixture: 'links' }), async ({ remdo }) => {
    await remdo.mutate(() => { $getNoteById('note3').clear(); });
    fireEvent.click(await screen.findByRole('button', { name: 'Backlinks for note1 (3)' }));
    expect(screen.getByText('Untitled', { selector: '.backlink-path' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'note1' })).toBeTruthy();

    await remdo.mutate(() => { $getNoteById('note3').append($createTextNode('note1')); });
    expect(await screen.findByText('note1', { selector: '.backlink-path' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'note1' })).toBeTruthy();
  });

  it('counts both lines from note4 once and excludes the link to another notebook’s note2', meta({ fixture: 'links' }), async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Backlinks for note2 (1)' }));
    expect(screen.getByRole('button', { name: 'note2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'See the original' })).toBeTruthy();
  });

  it('refreshes the path and passage as a hidden source changes', meta({ fixture: 'links' }), async ({ remdo }) => {
    await remdo.dispatchCommand(ZOOM_TO_NOTE_COMMAND, { noteId: 'note1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Backlinks for note1 (3)' }));
    await remdo.mutate(() => {
      $getNoteById('note4').getAllTextNodes()[0]!.setTextContent('New parent');
      $getNoteById('note5').getAllTextNodes()[0]!.setTextContent('Review ');
    });
    expect(await screen.findByText('New parent', { selector: '.backlink-path' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review note1 with note2 in another notebook' })).toBeTruthy();
  });

  it('groups matching passages by referring note in outline order, including later bodies', meta({ fixture: 'basic' }), async ({ remdo }) => {
    const docId = remdo.getCollabDocId();
    await remdo.mutate(() => {
      $getNoteById('note2').append($link(`/n/${docId}_note3`, ' alias'));
      $getNoteById('note1').append(
        $link('note:note3', ' first'), $createTextNode(' and '), $link(`note:${docId}_note3`, 'second')
      );
      $insertBodyAfter($getNoteById('note2'), [
        $createTextNode('Later '), $link(`${location.origin}/n/${docId}_note3?q=1`, 'mention'),
      ]);
      $getNoteById('note3').append($link(`https://example.org/n/${docId}_note3`, ' external'));
    });

    const toggle = await screen.findByRole('button', { name: /Backlinks for note3.*\(2\)/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    const passages = () => screen.getAllByRole('button', { name: /first|Later|alias/ }).map(button => button.textContent);
    expect(passages()).toEqual(['note1 first and second', 'Later mention', 'note2 alias']);
    expect(screen.getByText('note1 first and second', { selector: '.backlink-path' })).toBeTruthy();

    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'folded', noteItemKey: getNoteKey(remdo, { id: 'note1' }) });
    await remdo.dispatchCommand(ZOOM_TO_NOTE_COMMAND, { noteId: 'note3' });
    await waitFor(() => expect(passages()).toEqual(['note1 first and second', 'Later mention', 'note2 alias']));
  });

  it('allows one open collection and follows owner folds and zoom', meta({ fixture: 'links' }), async ({ remdo }) => {
    const owner = () => screen.queryByRole('button', { name: 'Backlinks for note1 (3)' });
    const child = () => screen.queryByRole('button', { name: 'Backlinks for note2 (1)' });
    fireEvent.click(await screen.findByRole('button', { name: 'Backlinks for note1 (3)' }));
    expect(owner()!.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(child()!);
    expect(owner()!.getAttribute('aria-expanded')).toBe('false');
    expect(child()!.getAttribute('aria-expanded')).toBe('true');
    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'folded', noteItemKey: getNoteKey(remdo, { id: 'note1' }) });
    await waitFor(() => {
      expect(owner()).toBeNull();
      expect(child()).toBeNull();
    });
    await remdo.dispatchCommand(ZOOM_TO_NOTE_COMMAND, { noteId: 'note1' });
    await waitFor(() => {
      expect(owner()).toBeTruthy();
      expect(child()).toBeTruthy();
    });
  });

  it('keeps expanded backlinks out of structural copies in every format', meta({ fixture: 'links' }), async ({ remdo }) => {
    fireEvent.click(await screen.findByRole('button', { name: 'Backlinks for note1 (3)' }));
    await selectNoteSubtree(remdo, { id: 'note1' });
    const data = await copySelectionClipboardData(remdo);
    for (const format of ['text/plain', 'text/html', 'application/x-lexical-editor']) {
      expect(data.getData(format)).toContain('note2');
      expect(data.getData(format)).not.toMatch(/Backlinks|note3|Compare|note6/);
    }
  });
});
