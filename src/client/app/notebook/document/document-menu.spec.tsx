import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TestMantineProvider, testNotebookEntry } from '#tests';
import { DocumentMenu } from './DocumentMenu';

const notebook = ({ canRename = false, canShareWith = false, canDelete = false } = {}) => ({
  ...testNotebookEntry('ideas', 'Ideas'),
  canRename: () => canRename,
  canShareWith: () => canShareWith,
  canDelete: () => canDelete,
});

const openView = () => ({ zoomOut: vi.fn(), foldToLevel: vi.fn() });

const renderMenu = (props: Partial<Parameters<typeof DocumentMenu>[0]> = {}) => {
  render(
    <TestMantineProvider>
      <DocumentMenu
        label="Ideas"
        note={notebook({ canRename: true, canShareWith: true, canDelete: true })}
        onClone={vi.fn()}
        onDelete={vi.fn()}
        onShare={vi.fn()}
        {...props}
      />
    </TestMantineProvider>
  );
};

const openMenu = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Actions for Ideas' }));
  return screen.findByRole('menu');
};

const itemNames = () => screen.getAllByRole('menuitem').map((item) => item.textContent);

describe('document menu', () => {
  it('offers notebook actions including rename on a Home row', async () => {
    renderMenu({ onRename: vi.fn() });
    await openMenu();

    expect(itemNames()).toEqual(['Rename…', 'Share…', 'Delete…']);
  });

  it('offers Git cloning for a notebook shared with the user', async () => {
    const onClone = vi.fn();
    renderMenu({ note: { ...testNotebookEntry('ideas', 'Ideas', 'shared-with-you'), canDelete: () => false }, onClone });
    await openMenu();

    expect(itemNames()).toEqual(['Clone with Git…']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clone with Git…' }));
    expect(onClone).toHaveBeenCalledTimes(1);
  });

  it('adds the view actions after the document actions when a view is open', async () => {
    renderMenu({ view: openView() });
    await openMenu();

    expect(itemNames()).toEqual(['Share…', 'Delete…', 'Zoom out', 'Fold to level [0-9]']);
  });

  it('omits the header menu until view actions are available for a rename-only notebook', () => {
    renderMenu({ note: notebook({ canRename: true }) });
    expect(screen.queryByRole('button', { name: 'Actions for Ideas' })).toBeNull();
  });

  it('keeps the view actions for a viewer with no document capability', async () => {
    renderMenu({ note: notebook(), view: openView() });
    await openMenu();

    expect(itemNames()).toEqual(['Zoom out', 'Fold to level [0-9]']);
  });

  it('offers only zooming out of the view to a member who can view', async () => {
    const view = openView();
    renderMenu({ note: { ...notebook(), canEdit: () => false }, view });
    const menu = await openMenu();

    expect(itemNames()).toEqual(['Zoom out']);
    fireEvent.keyDown(menu, { key: '5' });
    expect(view.foldToLevel).not.toHaveBeenCalled();
  });

  it('zooms out from its item', async () => {
    const view = openView();
    renderMenu({ view });
    await openMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Zoom out' }));

    expect(view.zoomOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('applies fold level 1 from its item', async () => {
    const view = openView();
    renderMenu({ view });
    await openMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Fold to level [0-9]' }));

    expect(view.foldToLevel).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('runs the view actions from their accelerators and closes the menu', async () => {
    const view = openView();
    renderMenu({ view });
    const menu = await openMenu();

    fireEvent.keyDown(menu, { key: '5' });
    expect(view.foldToLevel).toHaveBeenCalledExactlyOnceWith(5);
    expect(screen.queryByRole('menu')).toBeNull();

    await openMenu();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'O' });
    expect(view.zoomOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('leaves accelerators with modifier keys to the browser', async () => {
    const view = openView();
    renderMenu({ view });
    const menu = await openMenu();

    fireEvent.keyDown(menu, { key: '5', metaKey: true });
    fireEvent.keyDown(menu, { key: 'o', ctrlKey: true });

    expect(view.foldToLevel).not.toHaveBeenCalled();
    expect(view.zoomOut).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('ignores the view accelerators when no view is open', async () => {
    renderMenu();
    const menu = await openMenu();

    fireEvent.keyDown(menu, { key: '5' });

    expect(screen.getByRole('menu')).toBeInTheDocument();
  });
});
