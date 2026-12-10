import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Button, Header, Menu, MenuItem, MenuSection, MenuTrigger, Popover } from 'react-aria-components';
import type { EditorSession } from '#note-sdk';
import type { NotebookEntry } from '../notebooks/use-notebooks';

export function DocumentMenu({
  label,
  note,
  onClone,
  onDelete,
  onRename,
  onShare,
  view,
}: {
  label: string;
  note: NotebookEntry;
  onClone: (note: NotebookEntry, trigger: HTMLButtonElement | null) => void;
  onDelete: (note: NotebookEntry, trigger: HTMLButtonElement | null) => void;
  onRename?: (note: NotebookEntry, trigger: HTMLButtonElement | null) => void;
  onShare: (note: NotebookEntry, trigger: HTMLButtonElement | null) => void;
  view?: Pick<EditorSession['view'], 'zoomOut' | 'foldToLevel'>;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const rename = note.canRename() ? onRename : undefined;
  const canShare = note.canShareWith();
  const canClone = note.canClone();
  const canDelete = note.canDelete();
  const canFold = note.canEdit();
  const hasActions = Boolean(rename) || canShare || canClone || canDelete;
  if (!hasActions && !view) return null;

  const handleViewShortcut = (event: KeyboardEvent<HTMLElement>) => {
    if (!view || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    const isFoldLevel = canFold && key >= '0' && key <= '9';
    if (key !== 'o' && !isFoldLevel) return;
    event.preventDefault();
    event.stopPropagation();
    setIsOpen(false);
    if (isFoldLevel) view.foldToLevel(Number(key));
    else view.zoomOut();
  };

  return (
    <MenuTrigger isOpen={isOpen} onOpenChange={setIsOpen}>
      <Button
        aria-label={`Actions for ${label}`}
        className="document-menu-button"
        ref={triggerRef}
      />
      <Popover offset={4} placement="bottom start">
        <div onKeyDownCapture={handleViewShortcut}>
          <Menu aria-label="Document actions" className="remdo-menu">
            {hasActions && (
              <MenuSection>
                <Header>Note</Header>
                {rename && (
                  <MenuItem onAction={() => rename(note, triggerRef.current)}>
                    Rename…
                  </MenuItem>
                )}
                {canShare && (
                  <MenuItem onAction={() => onShare(note, triggerRef.current)}>
                    Share…
                  </MenuItem>
                )}
                {canClone && (
                  <MenuItem onAction={() => onClone(note, triggerRef.current)}>
                    Clone with Git…
                  </MenuItem>
                )}
                {canDelete && (
                  <MenuItem onAction={() => onDelete(note, triggerRef.current)}>
                    Delete…
                  </MenuItem>
                )}
              </MenuSection>
            )}
            {view && (
              <MenuSection>
                <Header>View</Header>
                <MenuItem onAction={view.zoomOut}>
                  Zoom <span className="note-menu-shortcut">o</span>ut
                </MenuItem>
                {canFold && (
                  <MenuItem onAction={() => { view.foldToLevel(1); }}>
                    Fold to level [<span className="note-menu-shortcut">0-9</span>]
                  </MenuItem>
                )}
              </MenuSection>
            )}
          </Menu>
        </div>
      </Popover>
    </MenuTrigger>
  );
}
