import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TestMantineProvider } from '#tests';
import type { WorkspaceEntry } from './use-workspaces';
import { WorkspaceDocumentView } from './WorkspaceDocumentView';

// The editor joins a live room, which this test of the view around it doesn't run.
const editorProps = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('#client/editor/shell/Editor', () => ({
  default: (props: Record<string, unknown>) => {
    editorProps.push(props);
    return null;
  },
}));

vi.mock('#client/app/user-data/user-data', async () => (await import('#tests')).mockUserDataModule());

const workspace: WorkspaceEntry = {
  kind: 'workspace',
  getId: () => 'w1',
  getText: () => 'Trip',
  canRename: () => true,
  canShareWith: () => false,
  canDelete: () => true,
  getSharing: () => null,
  getMembers: () => [],
  getSharingSuggestions: () => [],
  rename: async () => {},
  delete: async () => {},
  shareWith: async () => { throw new Error('Not shared in this test.'); },
};

it('opens the workspace\'s document in the editor, under Home and the workspace\'s name', async () => {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TestMantineProvider>
        <WorkspaceDocumentView onClose={onClose} onDeleted={vi.fn()} onOpenWorkspace={vi.fn()} onZoomNoteIdChange={vi.fn()} workspace={workspace} workspaces={[workspace]} zoomNoteId={null} />
      </TestMantineProvider>
    </QueryClientProvider>,
  );

  expect(await screen.findByRole('heading', { name: 'Trip', level: 1 })).toBeVisible();
  expect(editorProps.at(-1)).toMatchObject({ docId: 'w1', room: 'workspace:w1', accountId: 'test-user' });

  const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
  expect(breadcrumb).toHaveTextContent('Trip');
  fireEvent.click(screen.getByRole('button', { name: 'Home' }));
  expect(onClose).toHaveBeenCalled();
});
