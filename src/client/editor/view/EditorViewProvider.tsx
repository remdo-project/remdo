import type { ReactNode } from 'react';
import { createContext, use, useCallback, useMemo, useRef, useState } from 'react';
import type { EditorSession } from '#note-sdk';
import { areNotePathsEqual } from '#client/editor/outline/note-traversal';
import type { NotePathItem } from '#client/editor/outline/note-traversal';

export interface EditorViewBindings {
  zoomNoteId?: string | null;
  zoomRequestId?: number;
  zoomRouteKey?: string;
}

const missingEditorViewContextError = new Error(
  'Editor view context is missing. Wrap the route/editor shell in <EditorViewProvider>.'
);
const EMPTY_PATH: NotePathItem[] = [];

const EditorViewContext = createContext<{
  zoomNoteId: string | null;
  zoomRouteKey: string | undefined;
  zoomPath: NotePathItem[];
  requestZoomNoteId: (noteId: string | null, history?: 'push') => void;
  isCurrentZoomRoute: () => boolean;
  setZoomPath: (path: NotePathItem[]) => void;
  editorSession: EditorSession | null;
  registerEditorSession: (editorSession: EditorSession) => () => void;
} | null>(null);

export function EditorViewProvider({
  children,
  docId,
  zoomNoteId = null,
  zoomRequestId,
  zoomRouteKey,
  onZoomNoteIdChange,
}: EditorViewBindings & {
  children: ReactNode;
  docId: string;
  onZoomNoteIdChange: (noteId: string | null, requestId: number, history?: 'push') => void;
}) {
  const latestZoomRequestIdRef = useRef(zoomRequestId ?? 0);
  // Effects from an older routed render may run after another command. Check
  // the live request counter when the effect runs, not only during rendering.
  const isCurrentZoomRoute = useCallback(
    () => zoomRequestId === undefined || zoomRequestId === latestZoomRequestIdRef.current,
    [zoomRequestId]
  );
  const [zoomPathState, setZoomPathState] = useState({
    sourceDocId: docId,
    path: EMPTY_PATH,
  });
  const zoomPath = zoomPathState.sourceDocId === docId &&
    zoomNoteId !== null &&
    zoomPathState.path.at(-1)?.noteId === zoomNoteId
    ? zoomPathState.path
    : EMPTY_PATH;
  const zoomPathRef = useRef(zoomPath);
  const onZoomNoteIdChangeRef = useRef(onZoomNoteIdChange);
  zoomPathRef.current = zoomPath;
  onZoomNoteIdChangeRef.current = onZoomNoteIdChange;

  const setZoomPath = useCallback((path: NotePathItem[]) => {
    if (areNotePathsEqual(path, zoomPathRef.current)) {
      return;
    }
    zoomPathRef.current = path;
    setZoomPathState({ path, sourceDocId: docId });
  }, [docId]);

  const requestZoomNoteId = useCallback((noteId: string | null, history?: 'push') => {
    latestZoomRequestIdRef.current += 1;
    onZoomNoteIdChangeRef.current(noteId, latestZoomRequestIdRef.current, history);
  }, []);

  const [registeredEditorSession, setRegisteredEditorSession] = useState<EditorSession | null>(null);
  const registerEditorSession = useCallback((editorSession: EditorSession) => {
    setRegisteredEditorSession(editorSession);
    return () => {
      setRegisteredEditorSession((current) => current === editorSession ? null : current);
    };
  }, []);
  const editorSession = registeredEditorSession?.documentId === docId
    ? registeredEditorSession
    : null;

  const value = useMemo(() => ({
    zoomNoteId,
    zoomRouteKey,
    zoomPath,
    requestZoomNoteId,
    isCurrentZoomRoute,
    setZoomPath,
    editorSession,
    registerEditorSession,
  }), [editorSession, isCurrentZoomRoute, registerEditorSession, requestZoomNoteId, setZoomPath, zoomNoteId, zoomPath, zoomRouteKey]);

  return (
    <EditorViewContext value={value}>{children}</EditorViewContext>
  );
}

function useEditorViewContext() {
  const context = use(EditorViewContext);
  if (!context) {
    throw missingEditorViewContextError;
  }
  return context;
}

// eslint-disable-next-line react-refresh/only-export-components -- Safe: hook reads provider-owned editor view state.
export function useZoomNoteId(): string | null {
  const context = useEditorViewContext();
  return context.zoomNoteId;
}

// eslint-disable-next-line react-refresh/only-export-components -- Safe: hook reads provider-owned editor view state.
export function useZoomPath(): NotePathItem[] {
  const context = useEditorViewContext();
  return context.zoomPath;
}

// eslint-disable-next-line react-refresh/only-export-components -- Safe: hook exposes provider-owned editor view state.
export function useEditorViewActions() {
  const context = useEditorViewContext();
  return {
    zoomRouteKey: context.zoomRouteKey,
    requestZoomNoteId: context.requestZoomNoteId,
    isCurrentZoomRoute: context.isCurrentZoomRoute,
    setZoomPath: context.setZoomPath,
  };
}

// eslint-disable-next-line react-refresh/only-export-components -- Safe: hook exposes provider-owned editor view state.
export function useRegisterEditorSession() {
  const context = useEditorViewContext();
  return context.registerEditorSession;
}

// eslint-disable-next-line react-refresh/only-export-components -- Safe: hook reads provider-owned editor view state.
export function useEditorSession(): EditorSession | null {
  const context = useEditorViewContext();
  return context.editorSession;
}
