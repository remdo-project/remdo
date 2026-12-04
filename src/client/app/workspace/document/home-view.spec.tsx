import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaces } from '../workspaces/use-workspaces';
import type { WorkspaceEntry } from '../workspaces/use-workspaces';
import { HomeView } from './HomeView';
import type { HomeViewProps } from './HomeView';
import { TestAccountProvider, TestMantineProvider, noteSearchAnswer, serveWorkspaces, setCoarsePointer, testWorkspaceEntry } from '#tests';
import type { TestWorkspace } from '#tests';

const workspaceEntry = (
  { id, title, rename = vi.fn(), remove = vi.fn(), canRename = true, canDelete = false }:
  {
    id: string;
    title: string;
    rename?: (name: string) => Promise<void>;
    remove?: () => Promise<void>;
    canRename?: boolean;
    canDelete?: boolean;
  },
): WorkspaceEntry => ({
  ...testWorkspaceEntry(id, title),
  canRename: () => canRename,
  canDelete: () => canDelete,
  rename,
  delete: remove,
});

const openRenameDialog = async (name: string) => {
  fireEvent.click(screen.getAllByRole('button', { name: `Actions for ${name}` })[0]!);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename…' }));
  return screen.getByLabelText('Document name');
};

const baseProps = (
  makeWorkspace: (workspace: { id: string; title: string }) => WorkspaceEntry = workspaceEntry,
): HomeViewProps => ({
  workspaces: [
    makeWorkspace({ id: 'docA', title: 'Project Roadmap' }),
    makeWorkspace({ id: 'docB', title: 'Ideas' }),
    makeWorkspace({ id: 'docC', title: 'Team notes' }),
  ],
  onSelectWorkspace: vi.fn(),
  onOpenNoteRef: vi.fn(),
  onCreateWorkspace: vi.fn(),
});

/** Home listing `props.workspaces`, with an account whose notes match no query. */
function renderHome(props: HomeViewProps) {
  serveWorkspaces([]);
  return render(
    <TestMantineProvider>
      <HomeView {...props} />
    </TestMantineProvider>
  );
}

function HomeWithWorkspaces(props: HomeViewProps) {
  return <HomeView {...props} workspaces={useWorkspaces().workspaces} />;
}

/** Home listing `workspaces` as the workspaces API serves them. */
async function renderHomeWithWorkspaces(workspaces: TestWorkspace[], props: HomeViewProps = baseProps()) {
  const served = serveWorkspaces(workspaces);
  render(
    <TestAccountProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TestMantineProvider>
        <HomeWithWorkspaces {...props} />
      </TestMantineProvider>
    </TestAccountProvider>,
  );
  await screen.findByRole('button', { name: workspaces.at(-1)!.text });
  await waitFor(() => expect(screen.getAllByRole('button', { name: /^Actions for/u }).length).toBeGreaterThan(0));
  return served;
}

const OLGA = { userId: 'olga', email: 'olga@example.test', name: 'Olga' };
const member = (workspaceId: string, name: string) => ({
  workspaceId, memberUserId: name.toLowerCase(), email: `${name.toLowerCase()}@example.test`, name,
});
const SHARING: TestWorkspace[] = [
  { id: 'w1', text: 'Trip', sharedBy: null, members: [] },
  { id: 'w2', text: 'Garden', sharedBy: null, members: [member('w2', 'Bob')] },
  { id: 'w3', text: 'Book club', sharedBy: OLGA, members: [] },
];

const longName = `${'Quarterly planning '.repeat(4)}appendix`;
const searchProps = (): HomeViewProps => {
  const props = baseProps();
  props.workspaces = [
    workspaceEntry({ id: 'docA', title: 'Project Roadmap' }),
    workspaceEntry({ id: 'docB', title: 'Ideas' }),
    workspaceEntry({ id: 'docC', title: 'Roadmap ideas' }),
    workspaceEntry({ id: 'doc-d', title: longName }),
  ];
  return props;
};

const rowOf = (name: string) => screen.getByRole('button', { name }).closest('li')!;

const searchField = () => screen.getByRole('combobox', { name: 'Search documents' });
const typeQuery = (value: string) => fireEvent.change(searchField(), { target: { value } });
const listedNames = () => [...document.querySelectorAll('.home-doc-label')].map((label) => label.textContent);

describe('home view', () => {
  afterEach(() => {
    setCoarsePointer(false);
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('starts at the first document with available actions', () => {
    const props = baseProps(note => workspaceEntry({ ...note, canRename: note.id === 'docC' }));
    renderHome(props);

    expect(screen.getByRole('button', { name: 'Actions for Team notes' }).closest('li'))
      .toHaveAttribute('data-menu-target', 'true');
    expect(screen.queryByRole('button', { name: 'Actions for Project Roadmap' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for Ideas' })).toBeNull();
  });

  it('falls back to an available document when its target leaves the listing', () => {
    const props = baseProps();
    const view = renderHome(props);
    fireEvent.focus(screen.getByRole('button', { name: 'Actions for Ideas' }));
    expect(screen.getByRole('button', { name: 'Actions for Ideas' }).closest('li')).toHaveAttribute('data-menu-target', 'true');

    props.workspaces = [workspaceEntry({ id: 'docA', title: 'Project Roadmap' })];
    view.rerender(<TestMantineProvider><HomeView {...props} /></TestMantineProvider>);

    expect(screen.getByRole('button', { name: 'Actions for Project Roadmap' }).closest('li'))
      .toHaveAttribute('data-menu-target', 'true');
  });

  describe('active row', () => {
    const highlighted = () => [...document.querySelectorAll('[data-highlighted]')]
      .map((row) => row.querySelector('.home-doc-label')?.textContent);
    const menuTarget = () => document.querySelector('[data-menu-target] .home-doc-label')?.textContent;
    const listOf = () => document.getElementById(searchField().getAttribute('aria-controls')!)!;
    const workspaceList = () => screen.getByRole('list', { name: 'Workspaces' });
    const rowPitch = 60;
    const layoutRows = (scrolled = 0) => document.querySelectorAll('[data-home-row]').forEach((row, index) => {
      vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * rowPitch - scrolled, 1000, 56));
    });
    const atRow = (index: number) => ({ clientX: 10, clientY: index * rowPitch + 10 });
    const outsideRows = { clientX: 10, clientY: 900 };
    afterEach(() => vi.restoreAllMocks());

    it('keeps one highlighted row with the menu button on it through pointer and search keys', () => {
      renderHome(searchProps());

      fireEvent.pointerMove(rowOf('Ideas'));
      expect(highlighted()).toEqual(['Ideas']);
      expect(menuTarget()).toBe('Ideas');
      expect(rowOf('Ideas')).toHaveAttribute('data-highlighted', 'pointer');

      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
      expect(highlighted()).toEqual(['Roadmap ideas']);
      expect(menuTarget()).toBe('Roadmap ideas');
      expect(rowOf('Roadmap ideas')).toHaveAttribute('data-highlighted', 'keyboard');

      fireEvent.pointerMove(rowOf('Project Roadmap'));
      expect(highlighted()).toEqual(['Project Roadmap']);
      expect(menuTarget()).toBe('Project Roadmap');
    });

    it('moves the menu button with keyboard focus and with keys inside another row', () => {
      renderHome(searchProps());

      fireEvent.keyDown(document.body, { key: 'Tab' });
      fireEvent.focus(screen.getByRole('button', { name: 'Actions for Ideas' }));
      expect(rowOf('Ideas')).toHaveAttribute('data-highlighted', 'keyboard');
      expect(menuTarget()).toBe('Ideas');

      fireEvent.keyDown(screen.getByRole('button', { name: 'Roadmap ideas' }), { key: 'ArrowDown' });
      expect(highlighted()).toEqual(['Roadmap ideas']);
      expect(menuTarget()).toBe('Roadmap ideas');
    });

    it('opens the hovered document on Enter and continues the arrow keys from it', () => {
      const props = searchProps();
      renderHome(props);
      fireEvent.pointerMove(rowOf('Ideas'));

      fireEvent.keyDown(searchField(), { key: 'Enter' });
      expect(props.onSelectWorkspace).toHaveBeenCalledExactlyOnceWith(props.workspaces[1]);

      fireEvent.keyDown(searchField(), { key: 'ArrowUp' });
      expect(highlighted()).toEqual(['Project Roadmap']);
    });

    it('clears a pointer tint when the pointer leaves the list and keeps a keyboard tint', () => {
      renderHome(searchProps());
      fireEvent.pointerMove(rowOf('Ideas'));

      fireEvent.pointerLeave(listOf());
      expect(highlighted()).toEqual([]);
      expect(menuTarget()).toBe('Ideas');

      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
      expect(highlighted()).toEqual(['Project Roadmap']);
      fireEvent.pointerLeave(listOf());
      expect(highlighted()).toEqual(['Project Roadmap']);
    });

    it('returns to the first match when the query changes after a pointer tint', () => {
      renderHome(searchProps());
      typeQuery('road');
      fireEvent.pointerMove(rowOf('Project Roadmap'));
      expect(highlighted()).toEqual(['Project Roadmap']);

      typeQuery('roadm');

      expect(highlighted()).toEqual(['Roadmap ideas']);
    });

    it('tints a row without actions without a menu button and keeps one button on an available row at rest', () => {
      renderHome({
        ...baseProps(),
        workspaces: [
          workspaceEntry({ id: 'docA', title: 'Project Roadmap', canRename: false }),
          workspaceEntry({ id: 'docB', title: 'Ideas' }),
        ],
      });

      fireEvent.pointerMove(rowOf('Project Roadmap'));
      expect(highlighted()).toEqual(['Project Roadmap']);
      expect(menuTarget()).toBe('Project Roadmap');
      expect(screen.queryByRole('button', { name: 'Actions for Project Roadmap' })).toBeNull();

      fireEvent.pointerLeave(listOf());
      expect(highlighted()).toEqual([]);
      expect(menuTarget()).toBe('Ideas');
    });

    it('clears a pointer tint when the pointer moves off the rows within the list', () => {
      renderHome(searchProps());
      fireEvent.pointerMove(rowOf('Ideas'));

      fireEvent.pointerMove(workspaceList());

      expect(highlighted()).toEqual([]);
      expect(menuTarget()).toBe('Ideas');
    });

    it('keeps a keyboard-chosen row when the pointer moves off the rows within the list', () => {
      renderHome(searchProps());
      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });

      fireEvent.pointerMove(workspaceList());

      expect(highlighted()).toEqual(['Project Roadmap']);
      expect(rowOf('Project Roadmap')).toHaveAttribute('data-highlighted', 'keyboard');
    });

    it('drops the chosen tint when Escape clears the query', () => {
      renderHome(searchProps());
      typeQuery('ideas');
      fireEvent.pointerMove(rowOf('Roadmap ideas'));
      expect(highlighted()).toEqual(['Roadmap ideas']);

      fireEvent.keyDown(searchField(), { key: 'Escape' });

      expect(searchField()).toHaveValue('');
      expect(highlighted()).toEqual([]);
    });

    it('keeps the tint while a menu is open and clears it once the menu closes with the pointer elsewhere', async () => {
      renderHome(searchProps());
      const list = listOf();
      layoutRows();
      fireEvent.pointerMove(rowOf('Ideas'), atRow(1));
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Ideas' }));
      await screen.findByRole('menu');

      fireEvent.pointerLeave(list);
      fireEvent.pointerMove(screen.getByRole('menu'), outsideRows);
      expect(highlighted()).toEqual(['Ideas']);

      const underlay = document.querySelector('[data-testid="underlay"]')!;
      fireEvent.pointerDown(underlay, outsideRows);
      fireEvent.pointerUp(underlay);
      fireEvent.click(underlay);
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      fireEvent.focus(screen.getByRole('button', { name: 'Actions for Ideas' }));
      expect(highlighted()).toEqual([]);
      expect(menuTarget()).toBe('Ideas');
    });

    it('keeps the menu button on the last chosen row when it loses its actions and returns it when they come back', () => {
      let ideasActions = true;
      const props = searchProps();
      props.workspaces = [
        workspaceEntry({ id: 'docA', title: 'Project Roadmap' }),
        { ...workspaceEntry({ id: 'docB', title: 'Ideas' }), canRename: () => ideasActions },
      ];
      const view = renderHome(props);
      fireEvent.pointerMove(rowOf('Ideas'));
      fireEvent.pointerLeave(listOf());
      expect(menuTarget()).toBe('Ideas');

      ideasActions = false;
      view.rerender(<TestMantineProvider><HomeView {...props} /></TestMantineProvider>);
      expect(menuTarget()).toBe('Project Roadmap');

      ideasActions = true;
      view.rerender(<TestMantineProvider><HomeView {...props} /></TestMantineProvider>);
      expect(menuTarget()).toBe('Ideas');
    });

    it('chooses the row a pointer press lands on even without a prior move', () => {
      renderHome(searchProps());

      layoutRows();
      fireEvent.pointerDown(rowOf('Ideas'), atRow(1));
      fireEvent.focus(screen.getByRole('button', { name: 'Actions for Ideas' }));

      expect(highlighted()).toEqual(['Ideas']);
      expect(rowOf('Ideas')).toHaveAttribute('data-highlighted', 'pointer');
    });

    it('shows the row that receives focus without a key press after pointer input and keeps it through a scroll', async () => {
      renderHome(searchProps());
      layoutRows();
      fireEvent.pointerMove(rowOf('Ideas'), atRow(1));

      fireEvent.pointerDown(document.body, atRow(1));
      fireEvent.focus(screen.getByRole('button', { name: 'Actions for Roadmap ideas' }));

      expect(highlighted()).toEqual(['Roadmap ideas']);
      expect(rowOf('Roadmap ideas')).toHaveAttribute('data-highlighted', 'keyboard');

      layoutRows(rowPitch);
      await act(async () => {
        fireEvent.scroll(document);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      expect(highlighted()).toEqual(['Roadmap ideas']);
    });

    it('keeps a pointer-chosen row pointer-chosen when only a modifier key is pressed inside it', () => {
      renderHome(searchProps());
      fireEvent.pointerMove(rowOf('Ideas'));

      fireEvent.keyDown(screen.getByRole('button', { name: 'Ideas' }), { key: 'Shift' });

      expect(rowOf('Ideas')).toHaveAttribute('data-highlighted', 'pointer');
    });

    it('exposes the pointer-chosen row as the search box active descendant', () => {
      renderHome(searchProps());

      fireEvent.pointerMove(rowOf('Ideas'));

      expect(searchField()).toHaveAttribute('aria-activedescendant', screen.getByRole('button', { name: 'Ideas' }).id);
    });

    it('does not scroll when the pointer leaving hands the highlight back to the first match', () => {
      const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
      try {
        renderHome(searchProps());
        typeQuery('road');
        expect(scrollIntoView).toHaveBeenCalled();
        fireEvent.pointerMove(rowOf('Project Roadmap'));
        scrollIntoView.mockClear();

        fireEvent.pointerLeave(listOf());
        expect(highlighted()).toEqual(['Roadmap ideas']);
        expect(scrollIntoView).not.toHaveBeenCalled();

        fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
      } finally {
        scrollIntoView.mockRestore();
      }
    });

    it('follows a pointer that scrolling moved onto another row or off the rows, but not a keyboard choice or an open menu', async () => {
      renderHome(searchProps());
      layoutRows();
      const scrolled = () => act(async () => {
        fireEvent.scroll(document);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      fireEvent.pointerMove(rowOf('Ideas'), atRow(1));
      layoutRows(rowPitch);
      const unrelated = document.body.appendChild(document.createElement('div'));
      await act(async () => {
        fireEvent.scroll(unrelated);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      unrelated.remove();
      expect(highlighted()).toEqual(['Ideas']);
      await scrolled();
      expect(highlighted()).toEqual(['Roadmap ideas']);
      expect(menuTarget()).toBe('Roadmap ideas');

      fireEvent.keyDown(document.body, { key: 'CapsLock' });
      layoutRows(-rowPitch);
      await scrolled();
      expect(highlighted()).toEqual(['Project Roadmap']);

      layoutRows(1000);
      await scrolled();
      expect(highlighted()).toEqual([]);
      expect(menuTarget()).toBe('Project Roadmap');

      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
      layoutRows();
      await scrolled();
      expect(highlighted()).toEqual(['Project Roadmap']);

      fireEvent.wheel(document.body);
      await scrolled();
      expect(highlighted()).toEqual(['Ideas']);

      fireEvent.pointerMove(rowOf('Ideas'), atRow(1));
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Ideas' }));
      await screen.findByRole('menu');
      layoutRows(rowPitch);
      await scrolled();
      expect(highlighted()).toEqual(['Ideas']);
    });

    it('chooses the row under the pointer when a menu closes over it', async () => {
      renderHome(searchProps());
      layoutRows();
      const closeMenu = async (at: { clientX: number; clientY: number }) => {
        const underlay = document.querySelector('[data-testid="underlay"]')!;
        fireEvent.pointerDown(underlay, at);
        fireEvent.pointerUp(underlay);
        fireEvent.click(underlay);
        await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
        fireEvent.focus(screen.getByRole('button', { name: 'Actions for Ideas' }));
      };

      fireEvent.pointerMove(rowOf('Ideas'), atRow(1));
      fireEvent.click(screen.getByRole('button', { name: 'Actions for Ideas' }));
      await screen.findByRole('menu');
      await closeMenu(atRow(1));
      expect(highlighted()).toEqual(['Ideas']);

      fireEvent.click(screen.getByRole('button', { name: 'Actions for Ideas' }));
      await screen.findByRole('menu');
      await closeMenu(atRow(2));
      expect(highlighted()).toEqual(['Roadmap ideas']);
    });

    it('does not follow a pointer that touch input has replaced as the latest input', async () => {
      renderHome(searchProps());
      layoutRows();
      fireEvent.pointerMove(rowOf('Ideas'), atRow(1));
      fireEvent.pointerDown(document.body, { ...atRow(1), pointerType: 'touch' });

      layoutRows(rowPitch);
      await act(async () => {
        fireEvent.scroll(document);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });

      expect(highlighted()).toEqual(['Ideas']);
    });

    it('ignores touch movement and the focus a tap leaves behind', () => {
      renderHome(searchProps());

      fireEvent.pointerMove(rowOf('Ideas'), { pointerType: 'touch' });
      fireEvent.pointerDown(rowOf('Ideas'), { pointerType: 'touch' });
      fireEvent.focus(screen.getByRole('button', { name: 'Actions for Ideas' }));

      expect(highlighted()).toEqual([]);
      expect(menuTarget()).toBe('Project Roadmap');
    });
  });

  it('lists workspaces in one list without group headings', () => {
    renderHome(baseProps());

    const list = screen.getByRole('list', { name: 'Workspaces' });
    expect(within(list).getAllByRole('listitem').map((row) => row.querySelector('.home-doc-label')?.textContent))
      .toEqual(['Project Roadmap', 'Ideas', 'Team notes']);
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('opens a workspace when its row is activated', () => {
    const props = baseProps();
    renderHome(props);

    fireEvent.click(screen.getByText('Ideas'));

    expect(props.onSelectWorkspace).toHaveBeenCalledWith(props.workspaces[1]);
  });

  it('marks workspaces shared with or by the user as Shared, leaving the accessible name unchanged', async () => {
    await renderHomeWithWorkspaces(SHARING);

    const owned = screen.getByRole('button', { name: 'Trip' });
    const sharedByYou = await screen.findByRole('button', { name: 'Garden', description: 'Shared by you' });
    const sharedWithYou = screen.getByRole('button', { name: 'Book club' });
    expect(owned).toHaveAccessibleDescription('');
    expect(within(owned).queryByText('Shared')).toBeNull();
    expect(sharedByYou).toHaveAccessibleDescription('Shared by you');
    expect(sharedWithYou).toHaveAccessibleDescription('Shared with you');
    expect(within(sharedWithYou).getByText('Shared')).toHaveAttribute('title', 'Shared with you');
    expect(screen.getByRole('button', { name: 'Shared by you, manage sharing for Garden' }))
      .toHaveAttribute('title', 'Shared by you');
  });

  it('opens the sharing surface from the marker of a workspace the user shared, not from a received one', async () => {
    await renderHomeWithWorkspaces(SHARING);

    fireEvent.click(await screen.findByRole('button', { name: 'Shared by you, manage sharing for Garden' }));

    const dialog = await screen.findByRole('dialog', { name: 'Share “Garden”' });
    expect(within(dialog).getByText('Bob')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /manage sharing for Book club/u })).toBeNull();
    expect(screen.queryByRole('button', { name: /manage sharing for Trip/u })).toBeNull();
  });

  it('suggests members of the user\'s workspaces, then owners of received ones, leaving out current members', async () => {
    await renderHomeWithWorkspaces([
      { id: 'w1', text: 'Trip', sharedBy: null, members: [member('w1', 'Zoe')] },
      { id: 'w2', text: 'Garden', sharedBy: null, members: [member('w2', 'Zoe'), member('w2', 'Bob')] },
      { id: 'w3', text: 'Book club', sharedBy: OLGA, members: [] },
      { id: 'w4', text: 'Recipes', sharedBy: { userId: 'bob', email: 'bob@example.test', name: 'Bob' }, members: [] },
    ]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Trip' })[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Share…' }));

    fireEvent.change(await screen.findByRole('combobox', { name: 'Add a person by email' }), { target: { value: 'example' } });

    const options = await screen.findAllByRole('option');
    expect(options.map(option => option.getAttribute('aria-label'))).toEqual(['Bob, bob@example.test', 'Olga, olga@example.test']);
  });

  it('invokes the New workspace action', () => {
    const props = baseProps();
    renderHome(props);

    fireEvent.click(screen.getByRole('button', { name: 'New workspace' }));

    expect(props.onCreateWorkspace).toHaveBeenCalledTimes(1);
  });

  it('submits a trimmed new name through the row menu', async () => {
    const rename = vi.fn().mockResolvedValue(undefined);
    const props = baseProps(note => workspaceEntry({ ...note, rename: note.id === 'docB' ? rename : vi.fn() }));
    renderHome(props);

    const input = await openRenameDialog('Ideas');
    fireEvent.change(input, { target: { value: '  Renamed Ideas  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(rename).toHaveBeenCalledExactlyOnceWith('Renamed Ideas'));
  });

  it('rejects an empty name without calling the source', async () => {
    const rename = vi.fn();
    const props = baseProps(note => workspaceEntry({ ...note, rename }));
    renderHome(props);

    const input = await openRenameDialog('Ideas');
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a document name.');
    expect(rename).not.toHaveBeenCalled();
  });

  it('keeps the draft and shows the failure when the source rejects the rename', async () => {
    const rename = vi.fn().mockRejectedValue(new Error('Document is no longer available.'));
    const props = baseProps(note => workspaceEntry({ ...note, rename }));
    renderHome(props);

    const input = await openRenameDialog('Ideas');
    fireEvent.change(input, { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Document is no longer available.');
    expect(screen.getByLabelText('Document name')).toHaveValue('Renamed');
  });

  it('closes without a write when the opening name is submitted unchanged', async () => {
    const rename = vi.fn();
    const props = baseProps(note => workspaceEntry({ ...note, rename }));
    renderHome(props);

    const input = await openRenameDialog('Ideas');
    fireEvent.change(input, { target: { value: '  Ideas  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(screen.queryByLabelText('Document name')).toBeNull());
    expect(rename).not.toHaveBeenCalled();
  });

  it('closes without a write when a stored name carrying edge whitespace is resubmitted', async () => {
    const rename = vi.fn();
    const props = baseProps(note => workspaceEntry({ ...note, title: note.id === 'docB' ? '  Ideas  ' : note.title, rename }));
    renderHome(props);

    const input = await openRenameDialog('Ideas');
    fireEvent.change(input, { target: { value: 'Ideas' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(screen.queryByLabelText('Document name')).toBeNull());
    expect(rename).not.toHaveBeenCalled();
  });

  it('blocks dismissal and repeat submission while a rename is pending', async () => {
    let settle!: () => void;
    const rename = vi.fn().mockReturnValue(new Promise<void>((resolve) => { settle = resolve; }));
    const props = baseProps(note => workspaceEntry({ ...note, rename }));
    renderHome(props);

    const input = await openRenameDialog('Ideas');
    fireEvent.change(input, { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(rename).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(screen.getByLabelText('Document name')).toBeInTheDocument();
    expect(rename).toHaveBeenCalledTimes(1);

    settle();
    await waitFor(() => expect(screen.queryByLabelText('Document name')).toBeNull());
  });

  it('offers sharing only for a workspace the user owns', async () => {
    await renderHomeWithWorkspaces(SHARING);

    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Trip' })[0]!);
    expect(await screen.findByRole('menuitem', { name: 'Share…' })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.click((await screen.findAllByRole('button', { name: 'Actions for Book club' }))[0]!);
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Share…' })).toBeNull();
  });

  it('omits deletion for a document the user cannot delete', async () => {
    const props = baseProps(note => workspaceEntry({ ...note, canDelete: false }));
    renderHome(props);

    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Ideas' })[0]!);
    expect(await screen.findByRole('menuitem', { name: 'Rename…' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete…' })).toBeNull();
  });

  it('deletes only after confirmation and focuses the heading once the row is gone', async () => {
    const props = baseProps();
    let view: ReturnType<typeof renderHome>;
    // The listing reaches Home after the deletion settles, as a query cache
    // notification does, so the dialog closes while the row still exists.
    const remove = vi.fn().mockImplementation(async () => {
      setTimeout(() => {
        props.workspaces = [workspaceEntry({ id: 'docA', title: 'Project Roadmap' })];
        view.rerender(<TestMantineProvider><HomeView {...props} /></TestMantineProvider>);
      });
    });
    props.workspaces = baseProps(note => workspaceEntry({ ...note, canDelete: true, remove })).workspaces.slice(0, 2);
    view = renderHome(props);

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Ideas' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    expect(screen.getByRole('heading', { name: 'Delete “Ideas”?' })).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(remove).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Ideas')).toBeNull();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Home' })).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Actions for Project Roadmap' }).closest('li'))
      .toHaveAttribute('data-menu-target', 'true');
  });

  it('keeps the document and shows the failure when the source refuses deletion', async () => {
    const remove = vi.fn().mockRejectedValue(new Error('Could not delete the document. Please retry.'));
    const props = baseProps(note => workspaceEntry({ ...note, canDelete: true, remove }));
    renderHome(props);

    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Ideas' })[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete the document. Please retry.');
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();
  });

  it('omits the menu for a document that cannot be renamed', () => {
    const props = baseProps(note => workspaceEntry({ ...note, canRename: false }));
    renderHome(props);

    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });

  describe('document search', () => {
    it('keeps documents whose full name holds every token in any case, names starting with the query first', () => {
      renderHome(searchProps());

      typeQuery('  IDEAS road ');

      expect(listedNames()).toEqual(['Roadmap ideas']);
      typeQuery('road');
      expect(listedNames()).toEqual(['Roadmap ideas', 'Project Roadmap']);
      typeQuery('appendix');
      expect(listedNames()).toEqual([expect.stringMatching(/^Quarterly planning .*\.\.\.$/u)]);
    });

    it('lists every document for a blank query and says so when nothing matches', async () => {
      renderHome(searchProps());

      typeQuery('   ');
      expect(listedNames()).toHaveLength(4);
      expect(screen.queryByText('No documents match')).toBeNull();

      typeQuery('zzz');
      expect(await screen.findByText('No documents match')).toBeInTheDocument();
      expect(screen.queryByRole('group')).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('0 documents');
    });

    it('highlights nothing for an empty query and the first match otherwise', () => {
      renderHome(searchProps());

      expect(document.querySelector('[data-highlighted]')).toBeNull();
      expect(searchField()).not.toHaveAttribute('aria-activedescendant');

      typeQuery('road');
      expect(rowOf('Roadmap ideas')).toHaveAttribute('data-highlighted', 'keyboard');
      expect(rowOf('Project Roadmap')).not.toHaveAttribute('data-highlighted');
      expect(searchField()).toHaveAttribute('aria-activedescendant', screen.getByRole('button', { name: 'Roadmap ideas' }).id);
      expect(screen.getByRole('status')).toHaveTextContent('2 documents');
    });

    it('moves the highlight without wrapping and starts on the first document from none', () => {
      renderHome(searchProps());
      const active = () => document.querySelector('[data-highlighted] .home-doc-label')?.textContent ?? null;

      fireEvent.keyDown(searchField(), { key: 'ArrowUp' });
      expect(active()).toBeNull();
      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
      expect(active()).toBe('Project Roadmap');
      fireEvent.keyDown(searchField(), { key: 'ArrowUp' });
      expect(active()).toBe('Project Roadmap');
      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
      expect(active()).toMatch(/^Quarterly planning/u);
    });

    it('opens the highlighted document on Enter and does nothing without one', () => {
      const props = searchProps();
      renderHome(props);

      fireEvent.keyDown(searchField(), { key: 'Enter' });
      expect(props.onSelectWorkspace).not.toHaveBeenCalled();

      typeQuery('ideas');
      fireEvent.keyDown(searchField(), { key: 'ArrowDown' });
      fireEvent.keyDown(searchField(), { key: 'Enter' });
      expect(props.onSelectWorkspace).toHaveBeenCalledExactlyOnceWith(props.workspaces[2]);
    });

    it('ignores Enter during input-method composition', () => {
      const props = searchProps();
      renderHome(props);
      typeQuery('ideas');

      fireEvent.compositionStart(searchField());
      fireEvent.keyDown(searchField(), { key: 'Enter' });
      expect(props.onSelectWorkspace).not.toHaveBeenCalled();

      fireEvent.compositionEnd(searchField());
      fireEvent.keyDown(searchField(), { key: 'Enter' });
      expect(props.onSelectWorkspace).toHaveBeenCalledExactlyOnceWith(props.workspaces[1]);
    });

    it('clears the query on Escape and keeps focus in the field', () => {
      renderHome(searchProps());
      typeQuery('ideas');
      searchField().focus();

      fireEvent.keyDown(searchField(), { key: 'Escape' });

      expect(searchField()).toHaveValue('');
      expect(searchField()).toHaveFocus();
      expect(listedNames()).toHaveLength(4);
    });

    it('keeps the query through listing updates and omits the field with no documents', () => {
      const props = searchProps();
      const view = renderHome(props);
      typeQuery('ideas');

      props.workspaces = [workspaceEntry({ id: 'docB', title: 'Ideas' })];
      view.rerender(<TestMantineProvider><HomeView {...props} /></TestMantineProvider>);
      expect(searchField()).toHaveValue('ideas');
      expect(listedNames()).toEqual(['Ideas']);

      props.workspaces = [];
      view.rerender(<TestMantineProvider><HomeView {...props} /></TestMantineProvider>);
      expect(screen.queryByRole('combobox')).toBeNull();
    });

    it('uses current note names for filtering and rendering when the same references are read again', async () => {
      let title = 'Draft';
      const draft = { ...workspaceEntry({ id: 'draft', title }), getText: () => title };
      const props = baseProps();
      props.workspaces = [draft];
      const view = renderHome(props);
      typeQuery('final');
      expect(await screen.findByText('No documents match')).toBeInTheDocument();

      title = 'Final notes';
      view.rerender(<TestMantineProvider><HomeView {...props} /></TestMantineProvider>);

      expect(searchField()).toHaveValue('final');
      expect(listedNames()).toEqual(['Final notes']);
      fireEvent.click(screen.getByRole('button', { name: 'Final notes' }));
      expect(props.onSelectWorkspace).toHaveBeenCalledExactlyOnceWith(draft);
    });

    it('moves the menu target to a visible document when filtering hides it', () => {
      renderHome(searchProps());
      const rowOf = (name: string) => screen.getByRole('button', { name: `Actions for ${name}` }).closest('li');
      expect(rowOf('Project Roadmap')).toHaveAttribute('data-menu-target', 'true');

      typeQuery('ideas');

      expect(rowOf('Ideas')).toHaveAttribute('data-menu-target', 'true');
      expect(screen.queryByRole('button', { name: 'Actions for Project Roadmap' })).toBeNull();
    });

    it('takes arrival focus on a fine pointer', () => {
      renderHome(searchProps());
      expect(searchField()).toHaveFocus();
    });

    it('keeps the heading focused on a touch device unless focus is requested', () => {
      setCoarsePointer(true);
      const view = renderHome(searchProps());
      expect(screen.getByRole('heading', { name: 'Home' })).toHaveFocus();
      view.unmount();

      renderHome({ ...searchProps(), focusSearchRequested: true });
      expect(searchField()).toHaveFocus();
    });

    it('takes arrival focus once the listing arrives while focus is still free', () => {
      const props = searchProps();
      const { workspaces } = props;
      props.workspaces = [];
      const view = renderHome(props);
      expect(screen.getByRole('heading', { name: 'Home' })).toHaveFocus();

      props.workspaces = workspaces;
      view.rerender(<TestMantineProvider><HomeView {...props} /></TestMantineProvider>);

      expect(searchField()).toHaveFocus();
    });

    it('leaves focus alone when the listing arrives after the user moved on', () => {
      const props = searchProps();
      const { workspaces } = props;
      props.workspaces = [];
      const view = renderHome(props);
      screen.getByRole('button', { name: 'New workspace' }).focus();

      props.workspaces = workspaces;
      view.rerender(<TestMantineProvider><HomeView {...props} /></TestMantineProvider>);

      expect(screen.getByRole('button', { name: 'New workspace' })).toHaveFocus();
    });

    it('leaves Cmd/Ctrl+K to the browser while there is no search box', () => {
      const props = searchProps();
      props.workspaces = [];
      renderHome(props);

      expect(fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })).toBe(true);
    });

    it('focuses the field on Cmd/Ctrl+K from anywhere on Home, except under a modal dialog', () => {
      renderHome(searchProps());
      screen.getByRole('button', { name: 'New workspace' }).focus();

      fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
      expect(searchField()).toHaveFocus();

      screen.getByRole('button', { name: 'New workspace' }).focus();
      const overlay = document.body.appendChild(document.createElement('div'));
      overlay.className = 'remdo-modal-overlay';
      fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
      expect(screen.getByRole('button', { name: 'New workspace' })).toHaveFocus();
      overlay.remove();
    });
  });
});

describe('home view workspace notes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const GARDEN_MATCH = {
    ref: 'w2_n5',
    text: 'Plant tomatoes',
    workspace: { id: 'w2', text: 'Garden' },
    ancestors: [{ ref: 'w2_n1', text: 'Spring' }],
  };

  it('lists the workspaces\' matching notes after the documents, and Enter opens the highlighted note', async () => {
    const props = { ...baseProps(), onOpenNoteRef: vi.fn() };
    const { server } = await renderHomeWithWorkspaces(SHARING, props);
    server.search = (params) => noteSearchAnswer(params.get('query') === 'tomato' ? [GARDEN_MATCH] : []);
    const search = screen.getByRole('combobox', { name: 'Search documents' });

    fireEvent.change(search, { target: { value: 'tomato' } });

    const notes = await screen.findByRole('group', { name: 'Notes' });
    const row = within(notes).getByRole('button', { name: 'Plant tomatoes, in Garden / Spring' });
    expect(screen.queryByText('No documents match')).toBeNull();
    expect(search).toHaveAttribute('aria-activedescendant', row.id);
    expect(screen.getByRole('status')).toHaveTextContent('0 documents, 1 note');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(props.onOpenNoteRef).toHaveBeenCalledWith('w2_n5');
    fireEvent.click(within(notes).getByRole('button', { name: 'Spring' }));
    expect(props.onOpenNoteRef).toHaveBeenLastCalledWith('w2_n1');
  });

  it('says notes are being searched instead of No documents match, then No documents match once none are found', async () => {
    let answer!: (response: Response) => void;
    const { server } = await renderHomeWithWorkspaces(SHARING);
    server.search = () => new Promise((resolve) => { answer = resolve; });

    fireEvent.change(screen.getByRole('combobox', { name: 'Search documents' }), { target: { value: 'zzz' } });

    expect(await screen.findByText('Searching notes…')).toBeInTheDocument();
    expect(screen.queryByText('No documents match')).toBeNull();
    answer(noteSearchAnswer([]));
    expect(await screen.findByText('No documents match')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Notes' })).toBeNull();
  });

  it('says searching notes needs a connection while offline', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await renderHomeWithWorkspaces(SHARING);

    fireEvent.change(screen.getByRole('combobox', { name: 'Search documents' }), { target: { value: 'zzz' } });

    expect(await screen.findByText('Searching notes needs a connection')).toBeInTheDocument();
    expect(screen.queryByText('No documents match')).toBeNull();
    online.mockRestore();
  });
});
