import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import {
  createSearchResult,
  mockDocumentSearch,
  renderDocumentRoute,
  resetDocumentRouteHarness,
} from '../../../../../tests/unit/_support/document-route-harness';

let track: Mock<(event: string) => void>;

beforeEach(() => {
  resetDocumentRouteHarness();
  track = vi.fn<(event: string) => void>();
  window.umami = { identify: vi.fn(), track };
});

afterEach(() => {
  vi.restoreAllMocks();
  delete window.umami;
});

describe('product analytics events', () => {
  it('reports one search per search session', async () => {
    renderDocumentRoute();
    const input = await screen.findByRole('combobox', { name: 'Search document' });
    act(() => input.focus());

    fireEvent.change(input, { target: { value: 'first query' } });
    fireEvent.change(input, { target: { value: 'first query, refined' } });

    expect(track).toHaveBeenCalledExactlyOnceWith('search-used');
  });

  it('counts the next search after a result was accepted', async () => {
    mockDocumentSearch('routeDoc').mockResolvedValue({ flatResults: [createSearchResult('note1', 'note1')], hasMore: false });
    renderDocumentRoute();
    const input = await screen.findByRole('combobox', { name: 'Search document' });
    act(() => input.focus());

    fireEvent.change(input, { target: { value: 'note' } });
    await screen.findByRole('option', { name: 'note1' });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: 'another' } });

    expect(track.mock.calls.map(([event]) => event)).toEqual(['search-used', 'search-used']);
  });
});
