import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCoarsePointer } from '#tests';
import { createDocumentPath } from '#document-routes';
import { FOCUS_DOCUMENT_SEARCH_STATE } from './useDocumentSearchShortcut';
import {
  renderDocumentRoute,
  renderDocumentRouteWithResult,
  resetDocumentRouteHarness,
  serveRouteWorkspaces,
  setMockZoomPath,
} from '../../../../tests/unit/_support/document-route-harness';

describe('document route', () => {
  beforeEach(() => {
    resetDocumentRouteHarness();
  });

  afterEach(() => {
    setCoarsePointer(false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('titles the page with the workspace\'s name at the root', async () => {
    serveRouteWorkspaces([{ id: 'project', text: '  Project\nNotes  ' }]);
    renderDocumentRoute(createDocumentPath('project'));

    await waitFor(() => {
      expect(document.title).toBe('Project Notes · RemDo');
    });
  });

  it('opens a workspace listed on Home at its URL', async () => {
    serveRouteWorkspaces([{ id: 'routeDoc', text: 'Route' }, { id: 'testDoc', text: 'Test Document' }]);
    const router = renderDocumentRoute();

    fireEvent.click(await screen.findByRole('button', { name: 'Home' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Test Document' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(createDocumentPath('testDoc'));
      expect(screen.getByTestId('editor-probe')).toHaveAttribute('data-doc-id', 'testDoc');
    });
  });

  it('sets the page title from the current zoom note when zoomed', async () => {
    setMockZoomPath('routeDoc', 'note3', [
      { noteId: 'note1', label: 'Parent' },
      { noteId: 'note3', label: '  Current\nNote  ' },
    ]);

    renderDocumentRoute(createDocumentPath('routeDoc', 'note3'));

    await waitFor(() => {
      expect(document.title).toBe('Current Note · routeDoc · RemDo');
    });
  });

  it('heads the document-root view with the full document name and hides the heading when zoomed', async () => {
    const name = `Quarterly ${'planning '.repeat(8)}notes`;
    serveRouteWorkspaces([{ id: 'quarterly', text: name }]);
    renderDocumentRoute(createDocumentPath('quarterly'));

    expect(await screen.findByRole('heading', { level: 1, name })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom note' }));

    await waitFor(() => {
      expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    });
  });

  it('starts each opened document with the header as the menu target', async () => {
    serveRouteWorkspaces([{ id: 'testDoc', text: 'Test Document' }, { id: 'second', text: 'Second Document' }]);
    renderDocumentRoute(createDocumentPath('testDoc'));

    fireEvent.focus(await screen.findByTestId('editor-input-probe'));
    expect(document.querySelector('.document-editor-shell')).toHaveAttribute('data-menu-target', 'note');

    fireEvent.click(await screen.findByRole('button', { name: 'Home' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Second Document' }));

    await waitFor(() => {
      expect(screen.getByTestId('editor-probe')).toHaveAttribute('data-doc-id', 'second');
    });
    expect(document.querySelector('.document-editor-shell')).toHaveAttribute('data-menu-target', 'header');
  });

  it('targets the header while search hides the editor', async () => {
    renderDocumentRoute(createDocumentPath('testDoc'));

    fireEvent.focus(await screen.findByTestId('editor-input-probe'));
    expect(document.querySelector('.document-editor-shell')).toHaveAttribute('data-menu-target', 'note');

    const searchInput = await screen.findByRole('combobox', { name: 'Search document' });
    act(() => searchInput.focus());
    fireEvent.change(searchInput, { target: { value: 'note' } });

    await waitFor(() => {
      expect(document.querySelector('.document-editor-pane--hidden')).not.toBeNull();
    });
    expect(document.querySelector('.document-editor-shell')).toHaveAttribute('data-menu-target', 'header');
  });

  it('does not pull focus into the search again when history returns to Home on a touch device', async () => {
    setCoarsePointer(true);
    const router = renderDocumentRoute(createDocumentPath('testDoc'));
    await screen.findByTestId('editor-probe');

    await act(async () => router.navigate('/', { state: FOCUS_DOCUMENT_SEARCH_STATE }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
      expect(screen.getByRole('combobox', { name: 'Search documents' })).toHaveFocus();
    });

    await act(async () => router.navigate(-1));
    await act(async () => router.navigate(1));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Home' })).toHaveFocus());
  });

  it('returns to the document URL when zoom is cleared', async () => {
    const router = renderDocumentRoute(createDocumentPath('testDoc'));

    fireEvent.click(await screen.findByRole('button', { name: 'Zoom note' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(createDocumentPath('testDoc', 'note3'));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear zoom' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(createDocumentPath('testDoc'));
    });
  });

  it('resets the page title when the route unmounts', async () => {
    const { result } = renderDocumentRouteWithResult();

    await waitFor(() => {
      expect(document.title).toBe('routeDoc · RemDo');
    });
    result.unmount();

    expect(document.title).toBe('RemDo');
  });

  it('remounts editor when document id changes via route params', async () => {
    const router = renderDocumentRoute();

    const first = await screen.findByTestId('editor-probe');
    const firstInstanceId = first.dataset.instanceId;
    expect(first.dataset.docId).toBe('routeDoc');

    await router.navigate(createDocumentPath('other'));

    await waitFor(() => {
      expect(screen.getByTestId('editor-probe').dataset.docId).toBe('other');
    });

    const second = screen.getByTestId('editor-probe');
    expect(second.dataset.instanceId).not.toBe(firstInstanceId);
  });
});
