import { fireEvent, waitFor, within } from '@testing-library/react';
import { $createTextNode } from 'lexical';
import { expect, it } from 'vitest';
import { $getNoteById, meta } from '#tests';
import { $createNoteLinkNode } from '#client/editor/features/links/note-link-node';
import { createCollabPeer } from './_support/remdo-peers';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

it('shares backlink membership but keeps expansion local to each view', {
  ...meta({ fixture: 'flat' }), timeout: COLLAB_LONG_TIMEOUT_MS,
}, async ({ remdo }) => {
  const peer = await createCollabPeer(remdo);
  const local = within(remdo.editor.getRootElement()!.parentElement!);
  const remote = within(peer.editor.getRootElement()!.parentElement!);
  const toggle = { name: 'Backlinks for note1 (1)' };
  await peer.mutate(() => {
    const link = $createNoteLinkNode({ docId: peer.getCollabDocId(), noteId: 'note1' });
    $getNoteById('note2').append($createTextNode(' '), link.append($createTextNode('reference')));
  });
  fireEvent.click(await local.findByRole('button', toggle));
  expect(local.getByRole('button', { name: 'note2 reference' })).toBeTruthy();
  expect(remote.getByRole('button', toggle).getAttribute('aria-expanded')).toBe('false');

  await peer.mutate(() => { $getNoteById('note2').clear(); });
  await waitFor(() => expect(local.queryByRole('button', toggle)).toBeNull());
});
