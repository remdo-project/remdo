import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createSearchResult,
  getActiveResultLabel,
  getResultLabels,
  mockDocumentSearch,
  resetDocumentRouteHarness,
} from '../../../../../tests/unit/_support/document-route-harness';
import { TestMantineProvider } from '#tests';
import type { WorkspaceEntry, WorkspaceSharingStatus } from './use-workspaces';
import { WorkspaceDocumentView } from './WorkspaceDocumentView';

const workspaceEntry = (id: string, text: string, sharing: WorkspaceSharingStatus = 'private'): WorkspaceEntry => ({
  kind: 'workspace',
  getId: () => id,
  getText: () => text,
  canRename: () => true,
  canShareWith: () => false,
  canDelete: () => true,
  getSharing: () => sharing,
  getMembers: () => [],
  getSharingSuggestions: () => [],
  rename: async () => {},
  delete: async () => {},
  shareWith: async () => { throw new Error('Not shared in this test.'); },
});

const trip = workspaceEntry('trip', 'Trip');
const workspaces = [
  trip,
  workspaceEntry('road', 'Road trip'),
  workspaceEntry('ideas', 'Ideas'),
  workspaceEntry('planning', 'Trip planning', 'shared-with-you'),
];

afterEach(() => {
  resetDocumentRouteHarness();
});

function renderTrip(listed: readonly WorkspaceEntry[] = workspaces) {
  const onOpenWorkspace = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TestMantineProvider>
        <WorkspaceDocumentView
          onClose={vi.fn()}
          onDeleted={vi.fn()}
          onOpenWorkspace={onOpenWorkspace}
          onZoomNoteIdChange={vi.fn()}
          workspace={trip}
          workspaces={listed}
          zoomNoteId={null}
        />
      </TestMantineProvider>
    </QueryClientProvider>,
  );
  return { onOpenWorkspace, search: screen.getByRole('combobox', { name: 'Search document' }) };
}

async function query(search: HTMLElement, text: string) {
  act(() => search.focus());
  fireEvent.change(search, { target: { value: text } });
  await waitFor(() => expect(mockDocumentSearch('trip')).toHaveBeenLastCalledWith(expect.objectContaining({ query: text })));
}

it('lists the other workspaces whose name matches after the document\'s notes, prefix-first', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [createSearchResult('n1', 'Trip budget')], hasMore: false });
  const { search } = renderTrip();

  await query(search, 'trip');

  await waitFor(() => expect(getResultLabels()).toEqual(['Trip budget', 'Trip planning', 'Road trip']));
  expect(screen.getByText('In Trip')).toBeInTheDocument();
  expect(screen.getByText('Workspaces')).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Trip planning, Workspace · Shared with you' })).toBeInTheDocument();
});

it('moves the highlight from the notes into the workspaces, and Enter opens the highlighted workspace', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [createSearchResult('n1', 'Trip budget')], hasMore: false });
  const { onOpenWorkspace, search } = renderTrip();
  await query(search, 'trip');
  await waitFor(() => expect(getActiveResultLabel()).toBe('Trip budget'));

  fireEvent.keyDown(search, { key: 'ArrowDown' });
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  fireEvent.keyDown(search, { key: 'ArrowDown' });

  expect(getActiveResultLabel()).toBe('Road trip');
  expect(search).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'Road trip, Workspace' }).id);
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(onOpenWorkspace).toHaveBeenCalledWith(workspaces[1]);
});

it('highlights the first workspace, without No matches, when only workspace names match', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  const { search } = renderTrip();

  await query(search, 'idea');

  await waitFor(() => expect(getActiveResultLabel()).toBe('Ideas'));
  expect(screen.queryByText('No matches')).toBeNull();
  expect(screen.queryByText('In Trip')).toBeNull();
});

it('lists no workspaces for an empty query, and says No matches when neither notes nor names match', async () => {
  const { search } = renderTrip();

  act(() => search.focus());
  await waitFor(() => expect(getResultLabels()).toEqual(['note1', 'note2', 'note3', 'note4', 'note5']));
  expect(screen.queryByText('Workspaces')).toBeNull();

  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  await query(search, 'zzz');
  expect(await screen.findByText('No matches')).toBeInTheDocument();
});

it('focuses its search box on Cmd/Ctrl+K', async () => {
  const { search } = renderTrip();
  await screen.findByTestId('editor-probe');

  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });

  expect(search).toHaveFocus();
});

it('lists the first five matching workspaces and says more match', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  const many = Array.from({ length: 6 }, (_unused, index) => workspaceEntry(`w${index + 1}`, `Project ${index + 1}`));
  const { search } = renderTrip([trip, ...many]);

  await query(search, 'project');

  await waitFor(() => expect(getResultLabels()).toEqual(['Project 1', 'Project 2', 'Project 3', 'Project 4', 'Project 5']));
  expect(screen.getByText('Showing the first 5 — refine your search')).toBeInTheDocument();
});

it('opens a workspace result on click', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  const { onOpenWorkspace, search } = renderTrip();
  await query(search, 'idea');

  fireEvent.click(await screen.findByRole('option', { name: 'Ideas, Workspace' }));

  expect(onOpenWorkspace).toHaveBeenCalledWith(workspaces[2]);
});
