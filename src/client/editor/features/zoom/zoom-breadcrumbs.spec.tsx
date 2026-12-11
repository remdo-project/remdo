import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ZoomBreadcrumbs } from './ZoomBreadcrumbs';
import { NAVIGATION_LABEL_MAX_LENGTH, UNTITLED_LABEL } from '#client/ui/navigation-label';

const truncateLabel = (label: string) => {
  if (label.length <= NAVIGATION_LABEL_MAX_LENGTH) {
    return label;
  }
  return `${label.slice(0, NAVIGATION_LABEL_MAX_LENGTH)}...`;
};

const renderBreadcrumbs = (props: Omit<Parameters<typeof ZoomBreadcrumbs>[0], 'zoomed'> & { zoomed?: boolean }) =>
  render(<ZoomBreadcrumbs zoomed={props.path.length > 0} {...props} />);

describe('zoom breadcrumbs', () => {
  it('renders a Home crumb that opens Home when provided', () => {
    const onSelect = vi.fn();
    const onSelectHome = vi.fn();
    renderBreadcrumbs({
      docLabel: 'project',
      onSelectHome,
      path: [],
      onSelectNoteId: onSelect,
    });

    const homeCrumb = screen.getByRole('button', { name: 'Home' });
    homeCrumb.click();

    expect(onSelectHome).toHaveBeenCalledTimes(1);
  });

  it('omits the Home crumb when no handler is provided', () => {
    const onSelect = vi.fn();
    renderBreadcrumbs({
      docLabel: 'project',
      path: [],
      onSelectNoteId: onSelect,
    });

    expect(screen.queryByRole('button', { name: 'Home' })).toBeNull();
  });

  it('renders nothing at the root without a Home crumb', () => {
    const { container } = renderBreadcrumbs({
      docLabel: 'project',
      path: [],
      onSelectNoteId: vi.fn(),
    });

    expect(container).toBeEmptyDOMElement();
  });

  it('leads to Home alone at the root, leaving the document to its heading', () => {
    renderBreadcrumbs({
      docLabel: 'project',
      onSelectHome: vi.fn(),
      path: [],
      onSelectNoteId: vi.fn(),
    });

    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'project' })).toBeNull();
  });

  it('lists the document and ancestors, keeping the current note for assistive technology', () => {
    const onSelect = vi.fn();
    const ancestorLabel = 'abcdefghijklmnopqrstuvwxyz';
    const currentLabel = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    renderBreadcrumbs({
      docLabel: '1234567890123456789012345',
      path: [
        { noteId: 'note1', label: ancestorLabel },
        { noteId: 'note2', label: currentLabel },
      ],
      onSelectNoteId: onSelect,
    });

    const current = screen.getByText(truncateLabel(currentLabel));
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: truncateLabel(currentLabel) })).toBeNull();
    screen.getByRole('button', { name: truncateLabel('1234567890123456789012345') }).click();
    screen.getByRole('button', { name: truncateLabel(ancestorLabel) }).click();

    expect(onSelect).toHaveBeenNthCalledWith(1, null);
    expect(onSelect).toHaveBeenNthCalledWith(2, 'note1');
  });

  it('lists only the document above a top-level zoom root', () => {
    renderBreadcrumbs({
      docLabel: 'project',
      path: [{ noteId: 'note1', label: 'note1' }],
      onSelectNoteId: vi.fn(),
    });

    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getAllByRole('button').map(button => button.textContent)).toEqual(['project']);
  });

  it('keeps the document crumb while a zoom route waits for its note', () => {
    const onSelect = vi.fn();
    renderBreadcrumbs({
      docLabel: 'project',
      path: [],
      zoomed: true,
      onSelectNoteId: onSelect,
    });

    screen.getByRole('button', { name: 'project' }).click();
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it('hides the current note visually unless its heading is hidden', () => {
    const props = {
      docLabel: 'project',
      path: [{ noteId: 'note1', label: 'note1' }],
      onSelectNoteId: vi.fn(),
    };
    const { rerender } = renderBreadcrumbs(props);
    const hiddenItem = screen.getByText('note1').closest('li')!;
    expect(hiddenItem.className).not.toBe('');

    rerender(<ZoomBreadcrumbs {...props} showCurrent zoomed />);
    expect(screen.getByText('note1').closest('li')!.className).toBe('');
  });

  it('uses shared fallback labels for empty ancestor crumbs', () => {
    const onSelect = vi.fn();
    renderBreadcrumbs({
      docLabel: 'project',
      path: [
        { noteId: 'note1', label: '  \n ' },
        { noteId: 'note2', label: 'child' },
      ],
      onSelectNoteId: onSelect,
    });

    expect(screen.getByText(UNTITLED_LABEL)).toBeInTheDocument();
  });
});
