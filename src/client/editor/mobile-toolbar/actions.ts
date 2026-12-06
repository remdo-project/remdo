import type { ToolbarEditorSession } from './useToolbarCapabilities';

// The toolbar's inventory and display order are surface concerns
// (docs/specs/outliner/mobile-toolbar.md). Execution delegates to named SDK
// operations; opening the menu remains a host/surface binding.
export type MobileActionId =
  | 'indent'
  | 'outdent'
  | 'moveUp'
  | 'moveDown'
  | 'done'
  | 'fold'
  | 'delete'
  | 'undo'
  | 'redo'
  | 'menu';

export function runMobileAction(
  editorSession: Omit<ToolbarEditorSession, 'subscribeCapabilities'>,
  id: MobileActionId,
  openNoteMenu: () => void,
): void {
  switch (id) {
    case 'indent':
      editorSession.selection.indent();
      return;
    case 'outdent':
      editorSession.selection.outdent();
      return;
    case 'moveUp':
      editorSession.selection.moveUp();
      return;
    case 'moveDown':
      editorSession.selection.moveDown();
      return;
    case 'done':
      // This is the SDK's semantic operation, not Lexical ListItemNode.toggleChecked().
      // eslint-disable-next-line no-restricted-syntax
      editorSession.selection.toggleChecked();
      return;
    case 'fold':
      editorSession.focus.toggleFold();
      return;
    case 'delete':
      editorSession.selection.delete();
      return;
    case 'undo':
      editorSession.history.undo();
      return;
    case 'redo':
      editorSession.history.redo();
      return;
    case 'menu':
      openNoteMenu();
  }
}
