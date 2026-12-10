import { useMemo, useSyncExternalStore } from 'react';
import type { EditorSession } from '#note-sdk';

export type ToolbarEditorSession = Pick<EditorSession, 'subscribeCapabilities' | 'focus' | 'selection' | 'history'>;

export interface ToolbarCapabilities {
  canToggleFold: boolean;
  canDelete: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

const UNAVAILABLE: ToolbarCapabilities = {
  canToggleFold: false,
  canDelete: false,
  canUndo: false,
  canRedo: false,
};

/** React snapshot identity stays in the toolbar binding, outside the SDK. */
export function useToolbarCapabilities(
  editorSession: ToolbarEditorSession,
): ToolbarCapabilities {
  const getSnapshot = useMemo(() => {
    let current = UNAVAILABLE;
    return () => {
      try {
        const next = {
          canToggleFold: editorSession.focus.canToggleFold(),
          canDelete: editorSession.selection.canDelete(),
          canUndo: editorSession.history.canUndo(),
          canRedo: editorSession.history.canRedo(),
        };
        if (current.canToggleFold !== next.canToggleFold || current.canDelete !== next.canDelete
          || current.canUndo !== next.canUndo || current.canRedo !== next.canRedo) {
          current = next;
        }
      } catch {
        // Keep conditional actions disabled after an unexpected failure until a later read recovers.
        current = UNAVAILABLE;
      }
      return current;
    };
  }, [editorSession]);
  return useSyncExternalStore(editorSession.subscribeCapabilities, getSnapshot, getSnapshot);
}
