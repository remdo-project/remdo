import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useEffect } from 'react';
import { Header, Menu, MenuItem, MenuSection } from 'react-aria-components';
import { NoteRefusal } from '#note-sdk';
import type { EditorSession, NoteId, NoteListType } from '#note-sdk';
import { useNoteMenuState } from './useNoteMenuState';
import { handleNoteMenuShortcut } from './note-menu-shortcuts';

const listTypeOptions = [
  { type: 'number' as const, label: 'Numbered list', id: 'list-number' },
  { type: 'check' as const, label: 'Checklist', id: 'list-check' },
  { type: 'bullet' as const, label: 'Bulleted list', id: 'list-bullet' },
];

const ignore = () => {};
// Until the menu shows, its shortcut keys still stop there, or they would type into the note.
const PENDING_ACTIONS = { foldViewToLevel: ignore, toggleFold: ignore, zoom: ignore, zoomOut: ignore };

const renderShortcutLabel = (label: string, shortcut: string) => {
  const lowerLabel = label.toLowerCase();
  const lowerShortcut = shortcut.toLowerCase();
  const index = lowerLabel.indexOf(lowerShortcut);
  if (index === -1) {
    return label;
  }
  return (
    <span className="note-menu-label">
      {label.slice(0, index)}
      <span className="note-menu-shortcut">{label.slice(index, index + 1)}</span>
      {label.slice(index + 1)}
    </span>
  );
};

interface NoteMenuProps {
  noteId: NoteId;
  session: EditorSession;
  editorRoot: HTMLElement | null;
  closeMenu: () => void;
  focusRoot: () => void;
  /** Whether the user can change the document; otherwise the menu offers only zooming. */
  editable: boolean;
}

export function NoteMenu({ noteId, session, editorRoot, closeMenu, focusRoot, editable }: NoteMenuProps) {
  const { view, selection } = session;
  const state = useNoteMenuState(session, noteId);
  const note = session.note(noteId);
  const canToggleFold = !!state?.canToggleFold;

  const runAction = (operation: () => unknown) => {
    focusRoot();
    // A collaborator may change the note after the menu opened; that race is not a failure.
    void Promise.resolve(operation()).catch((error: unknown) => {
      if (!(error instanceof NoteRefusal)) throw error;
    });
    closeMenu();
  };
  const triggerFoldToggle = () => runAction(() => note.setFolded(!state?.folded));
  const triggerToggleChecked = () => runAction(() => {
    // eslint-disable-next-line no-restricted-syntax -- SDK operations, not Lexical's node toggle.
    return selection.includes(noteId) ? selection.toggleChecked() : note.toggleChecked();
  });
  const triggerZoom = () => runAction(note.zoom);
  const triggerZoomOut = () => runAction(view.zoomOut);
  const triggerFoldViewToLevel = (level: number) => runAction(() => view.foldToLevel(level));
  const convertChildList = (listType: NoteListType) =>
    runAction(() => note.setListType(listType));
  const actions = {
    foldViewToLevel: editable ? triggerFoldViewToLevel : undefined,
    toggleFold: canToggleFold ? triggerFoldToggle : undefined,
    zoom: triggerZoom,
    zoomOut: triggerZoomOut,
  };

  useEffect(() => {
    if (state === null) closeMenu();
  }, [closeMenu, state]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (state === null) return;
      const active = document.activeElement;
      if (active instanceof Node && editorRoot?.contains(active)) {
        handleNoteMenuShortcut(event, state ? actions : PENDING_ACTIONS);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  });

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (handleNoteMenuShortcut(event.nativeEvent, actions)) return;
    if (event.key !== 'Tab' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    focusRoot();
  };

  if (!state) return null;
  const foldLabel = state.folded ? 'Unfold' : 'Fold';
  const listActions = listTypeOptions.filter((option) => state.childListTypeChanges.includes(option.type));

  return (
    <div onKeyDown={handleMenuKeyDown}>
      <Menu
        aria-label="Quick action menu"
        autoFocus
        className="remdo-menu"
        data-note-menu
        data-note-menu-note-id={noteId}
      >
        <MenuSection>
          <Header data-note-menu-section="note">Note</Header>
          {editable
            ? (
                <MenuItem data-note-menu-item="toggle-checked" id="toggle-checked" onAction={triggerToggleChecked}>
                  Toggle checked
                </MenuItem>
              )
            : null}
          {canToggleFold
            ? (
                <MenuItem data-note-menu-item="fold" id="fold" onAction={triggerFoldToggle}>
                  {renderShortcutLabel(foldLabel, 'F')}
                </MenuItem>
              )
            : null}
          <MenuItem data-note-menu-item="zoom" id="zoom" onAction={triggerZoom}>
            {renderShortcutLabel('Zoom', 'Z')}
          </MenuItem>
        </MenuSection>
        {listActions.length > 0
          ? (
              <MenuSection>
                <Header data-note-menu-section="children">Children</Header>
                {listActions.map((option) => (
                  <MenuItem
                    data-note-menu-item={option.id}
                    id={option.id}
                    key={option.type}
                    onAction={() => {
                      convertChildList(option.type);
                    }}
                  >
                    {option.label}
                  </MenuItem>
                ))}
              </MenuSection>
            )
          : null}
        <MenuSection>
          <Header data-note-menu-section="view">View</Header>
          <MenuItem data-note-menu-item="zoom-out" id="zoom-out" onAction={triggerZoomOut}>
            <span>Zoom {renderShortcutLabel('out', 'O')}</span>
          </MenuItem>
          {editable
            ? (
                <MenuItem data-note-menu-item="view-fold-to-level" id="view-fold-to-level" onAction={() => triggerFoldViewToLevel(1)}>
                  <span>
                    Fold to level [
                    <span className="note-menu-shortcut">0-9</span>
                    ]
                  </span>
                </MenuItem>
              )
            : null}
        </MenuSection>
      </Menu>
    </div>
  );
}
