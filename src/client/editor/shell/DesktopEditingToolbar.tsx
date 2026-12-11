import { createPortal } from 'react-dom';
import type { EditorSession } from '#note-sdk';
import { DesktopEditingToolbarPlugin } from '#client/editor/desktop-toolbar/DesktopEditingToolbarPlugin';

export function DesktopEditingToolbar({ editorSession, portalRoot }: {
  editorSession: EditorSession;
  portalRoot: HTMLElement | null;
}) {
  return portalRoot ? createPortal(<DesktopEditingToolbarPlugin editorSession={editorSession} />, portalRoot) : null;
}
