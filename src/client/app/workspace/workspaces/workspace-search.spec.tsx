import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createSearchResult,
  getActiveResultLabel,
  getResultLabels,
  mockDocumentSearch,
  resetDocumentRouteHarness,
} from '../../../../../tests/unit/_support/document-route-harness';
import { TestMantineProvider, noteSearchAnswer, serveWorkspaces, testWorkspaceEntry } from '#tests';
import type { NoteSearchAnswer, TestNoteMatch } from '#tests';
import type { WorkspaceEntry } from './use-workspaces';
import { WorkspaceDocumentView } from './WorkspaceDocumentView';

const trip = testWorkspaceEntry('trip', 'Trip');
const workspaces = [
  trip,
  testWorkspaceEntry('road', 'Road trip'),
  testWorkspaceEntry('ideas', 'Ideas'),
  testWorkspaceEntry('planning', 'Trip planning', 'shared-with-you'),
];

afterEach(() => {
  resetDocumentRouteHarness();
  vi.unstubAllGlobals();
});

function renderTrip(listed: readonly WorkspaceEntry[] = workspaces, answer?: NoteSearchAnswer) {
  const { fetch: notes, server } = serveWorkspaces([]);
  if (answer) server.search = answer;
  const onOpenRef = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TestMantineProvider>
        <WorkspaceDocumentView
          onClose={vi.fn()}
          onDeleted={vi.fn()}
          onOpenRef={onOpenRef}
          onZoomNoteIdChange={vi.fn()}
          workspace={trip}
          workspaces={listed}
          zoomNoteId={null}
        />
      </TestMantineProvider>
    </QueryClientProvider>,
  );
  const isSearch = ([request]: [Request]) => new URL(request.url).searchParams.has('query');
  const searchRequests = () => notes.mock.calls.filter(isSearch);
  const lastSearchAnswer = () => notes.mock.results[notes.mock.calls.findLastIndex(isSearch)]!.value as Promise<Response>;
  return { lastSearchAnswer, onOpenRef, search: screen.getByRole('combobox', { name: 'Search document' }), searchRequests };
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
  expect(within(screen.getByRole('group', { name: 'In Trip' })).getAllByRole('option').map((option) => option.dataset.searchResultLabel))
    .toEqual(['Trip budget']);
  expect(within(screen.getByRole('group', { name: 'Workspaces' })).getAllByRole('option').map((option) => option.getAttribute('aria-label')))
    .toEqual(['Trip planning, Workspace · Shared with you', 'Road trip, Workspace']);
});

it('moves the highlight from the notes into the workspaces, and Enter opens the highlighted workspace', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [createSearchResult('n1', 'Trip budget')], hasMore: false });
  const { onOpenRef, search } = renderTrip();
  await query(search, 'trip');
  await waitFor(() => expect(getActiveResultLabel()).toBe('Trip budget'));

  fireEvent.keyDown(search, { key: 'ArrowDown' });
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  fireEvent.keyDown(search, { key: 'ArrowDown' });

  expect(getActiveResultLabel()).toBe('Road trip');
  expect(search).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'Road trip, Workspace' }).id);
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(onOpenRef).toHaveBeenCalledWith('road');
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
  const many = Array.from({ length: 6 }, (_unused, index) => testWorkspaceEntry(`w${index + 1}`, `Project ${index + 1}`));
  const { search } = renderTrip([trip, ...many]);

  await query(search, 'project');

  await waitFor(() => expect(getResultLabels()).toEqual(['Project 1', 'Project 2', 'Project 3', 'Project 4', 'Project 5']));
  expect(screen.getByText('Showing the first 5 — refine your search')).toBeInTheDocument();
});

it('opens a workspace result on click', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  const { onOpenRef, search } = renderTrip();
  await query(search, 'idea');

  fireEvent.click(await screen.findByRole('option', { name: 'Ideas, Workspace' }));

  expect(onOpenRef).toHaveBeenCalledWith('ideas');
});

const ROAD_MATCH: TestNoteMatch = {
  ref: 'road_n7',
  text: 'Trip packing list',
  workspace: { id: 'road', text: 'Road trip' },
  ancestors: [{ ref: 'road_n2', text: 'Preparation' }],
};

it('lists other workspaces\' notes last, each under its workspace and ancestors, and Enter opens one', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [createSearchResult('n1', 'Trip budget')], hasMore: false });
  const { onOpenRef, search, searchRequests } = renderTrip(workspaces, () => noteSearchAnswer([ROAD_MATCH]));

  await query(search, ' Trip ');

  await waitFor(() => expect(getResultLabels()).toEqual(['Trip budget', 'Trip planning', 'Road trip', 'Trip packing list']));
  const group = screen.getByRole('group', { name: 'Other workspaces' });
  expect(within(group).getByRole('option', { name: 'Trip packing list, in Road trip / Preparation' })).toBeInTheDocument();
  const [request] = searchRequests().at(-1)!;
  expect(Object.fromEntries(new URL(request.url).searchParams)).toEqual({ query: 'trip', exclude: 'trip', limit: '5', childLimit: '2' });
  for (let step = 0; step < 3; step += 1) fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(getActiveResultLabel()).toBe('Trip packing list');
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(onOpenRef).toHaveBeenCalledWith('road_n7');
});

it('opens another workspace\'s note ancestor, or the workspace, from its crumbs', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  const { onOpenRef, search } = renderTrip(workspaces, () => noteSearchAnswer([ROAD_MATCH]));
  await query(search, 'packing');
  const row = await screen.findByRole('option', { name: 'Trip packing list, in Road trip / Preparation' });

  fireEvent.click(within(row).getByRole('button', { name: 'Preparation' }));
  expect(onOpenRef).toHaveBeenLastCalledWith('road_n2');
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('says other workspaces are being searched, not No matches, and keeps the highlight when their notes join', async () => {
  let answer!: (response: Response) => void;
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [createSearchResult('n1', 'Trip budget')], hasMore: false });
  const { search } = renderTrip(workspaces, () => new Promise((resolve) => { answer = resolve; }));
  await query(search, 'trip');
  await waitFor(() => expect(getActiveResultLabel()).toBe('Trip budget'));
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(screen.getByText('Searching other workspaces…')).toBeInTheDocument();

  answer(noteSearchAnswer([ROAD_MATCH], true));

  await waitFor(() => expect(getResultLabels()).toContain('Trip packing list'));
  expect(getActiveResultLabel()).toBe('Trip planning');
  expect(screen.queryByText('Searching other workspaces…')).toBeNull();
  expect(within(screen.getByRole('group', { name: 'Other workspaces' })).getByText('Showing the first 1 — refine your search')).toBeInTheDocument();
});

it('says other workspaces need a connection while offline, and never No matches', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const { search, searchRequests } = renderTrip();
  await query(search, 'zzz');

  expect(await screen.findByText('Other workspaces need a connection')).toBeInTheDocument();
  expect(screen.queryByText('No matches')).toBeNull();
  expect(searchRequests()).toEqual([]);

  online.mockReturnValue(true);
  act(() => { globalThis.dispatchEvent(new Event('online')); });
  expect(await screen.findByText('No matches')).toBeInTheDocument();
  online.mockRestore();
});

it('searches other workspaces again, and says so, once back online after a read the connection dropped', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  let reply: NoteSearchAnswer = () => Promise.reject(new TypeError('Failed to fetch'));
  const { search } = renderTrip(workspaces, (params) => reply(params));
  await query(search, 'zzz');
  expect(await screen.findByText('Other workspaces need a connection')).toBeInTheDocument();

  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  act(() => { globalThis.dispatchEvent(new Event('offline')); });
  reply = () => new Promise(() => {});
  online.mockReturnValue(true);
  act(() => { globalThis.dispatchEvent(new Event('online')); });

  expect(await screen.findByText('Searching other workspaces…')).toBeInTheDocument();
  online.mockRestore();
});

it('says other workspaces could not be searched when the server refuses', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  const { search } = renderTrip(workspaces, () => new Response(null, { status: 500 }));
  await query(search, 'zzz');

  expect(await screen.findByText('Could not search other workspaces')).toBeInTheDocument();
  expect(screen.queryByText('No matches')).toBeNull();
});

it('asks for no other workspaces\' notes when the account has none', async () => {
  mockDocumentSearch('trip').mockResolvedValue({ flatResults: [], hasMore: false });
  const { search, searchRequests } = renderTrip([trip]);
  await query(search, 'zzz');

  expect(await screen.findByText('No matches')).toBeInTheDocument();
  expect(searchRequests()).toEqual([]);
});

it('holds other workspaces\' notes until the document answers, so its first note keeps the highlight', async () => {
  let local!: (results: { flatResults: ReturnType<typeof createSearchResult>[]; hasMore: boolean }) => void;
  mockDocumentSearch('trip').mockReturnValue(new Promise((resolve) => { local = resolve; }));
  const { lastSearchAnswer, search, searchRequests } = renderTrip(workspaces, () => noteSearchAnswer([ROAD_MATCH]));
  await query(search, 'trip');
  await waitFor(() => expect(searchRequests()).not.toEqual([]));
  await act(async () => {
    await lastSearchAnswer();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  });
  expect(screen.queryByText('Trip packing list')).toBeNull();

  act(() => local({ flatResults: [createSearchResult('n1', 'Trip budget')], hasMore: false }));

  await waitFor(() => expect(getResultLabels()).toContain('Trip packing list'));
  expect(getActiveResultLabel()).toBe('Trip budget');
});
