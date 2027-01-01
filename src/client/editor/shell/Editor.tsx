import type { NotesRoute } from '#note-sdk';
import { LexicalExtensionComposer } from '@lexical/react/LexicalExtensionComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { editorExtension } from '#client/editor/runtime/config';
import { CollaborationPlugin, useCollaborationStatus, useDocumentUnavailable } from '#client/editor/runtime/collaboration';
import type { DocumentUnavailable } from '#client/editor/runtime/collaboration';
import { CheckListPlugin } from '#client/editor/features/list-types/CheckListPlugin';
import { NoteCheckedDisplayPlugin } from '#client/editor/features/list-types/NoteCheckedDisplayPlugin';
import { NoteMarkerPlugin } from '#client/editor/features/list-types/NoteMarkerPlugin';
import { IndentationPlugin } from '#client/editor/editing/indentation/IndentationPlugin';
import { DevEditorSeam } from './DevEditorSeam';
import { SelectionPlugin } from '#client/editor/outline/selection/SelectionPlugin';
import { InsertionPlugin } from '#client/editor/editing/insertion/InsertionPlugin';
import { DeletionPlugin } from '#client/editor/editing/deletion/DeletionPlugin';
import { DatePlugin } from '#client/editor/features/date/DatePlugin';
import { NoteBodyPlugin } from '#client/editor/features/note-body/NoteBodyPlugin';
import { BacklinksPlugin } from '#client/editor/features/links/BacklinksPlugin';
import { LinksPlugin } from '#client/editor/features/links/LinksPlugin';
import { RootSchemaPlugin } from '#client/editor/runtime/RootSchemaPlugin';
import { NoteIdPlugin } from '#client/editor/runtime/note-ids/NoteIdPlugin';
import { ClipboardPlugin } from '#client/editor/editing/clipboard/ClipboardPlugin';
import { ReorderingPlugin } from '#client/editor/editing/reordering/ReorderingPlugin';
import { KeymapPlugin } from '#client/editor/keymap/KeymapPlugin';
import { StatusIndicators } from './StatusIndicators';
import { ZoomPlugin } from '#client/editor/features/zoom/ZoomPlugin';
import { ZoomVisibilityPlugin } from '#client/editor/features/zoom/ZoomVisibilityPlugin';
import { FoldingPlugin } from '#client/editor/features/folding/FoldingPlugin';
import { NoteControlsPlugin } from '#client/editor/menu/NoteControlsPlugin';
import { NoteMenuPlugin } from '#client/editor/menu/NoteMenuPlugin';
import { MobileActionToolbarPlugin } from '#client/editor/mobile-toolbar/MobileActionToolbarPlugin';
import { InlineSelectionToolbarPlugin } from '#client/editor/features/inline-formatting/InlineSelectionToolbarPlugin';
import { InlineFormattingPlugin } from '#client/editor/features/inline-formatting/InlineFormattingPlugin';
import { DesktopEditingToolbar } from './DesktopEditingToolbar';
import { useCoarsePointer } from '#client/browser/useCoarsePointer';
import { DocumentEditAnalyticsPlugin } from '#client/editor/runtime/DocumentEditAnalyticsPlugin';
import { MarkdownSourcePlugin } from '#client/editor/features/markdown-source/MarkdownSourcePlugin';
import type { MarkdownSourcePane } from '#client/editor/features/markdown-source/MarkdownSourcePlugin';
import { useLexicalEditorSession } from '#client/editor/note-sdk-adapters';
import { useRegisterEditorSession } from '#client/editor/view/EditorViewProvider';
import { DocumentTitlePlugin } from '#client/editor/features/zoom/DocumentTitlePlugin';
import type { DocumentTitleBindings } from '#client/editor/features/zoom/DocumentTitlePlugin';
import './Editor.css';

interface EditorProps {
  docId: string;
  room: string;
  accountId: string | undefined;
  /** A notebook link's key, which opens the document read-only when the session grants nothing. */
  linkKey?: string;
  /** Called once the server refuses the document, as when the link that opened it is reset. The editor then renders nothing, so the host replaces it. */
  onAccessDenied: () => void;
  onSelectHome: () => void;
  statusPortalRoot: HTMLElement | null;
  notices?: { host: HTMLElement | null; additional?: ReactNode };
  editingToolbarPortalRoot?: HTMLElement | null;
  editingToolbar?: boolean;
  /** Shows the document's Markdown beside the outline, kept in step both ways. */
  markdownSource?: MarkdownSourcePane | null;
  documentTitle?: DocumentTitleBindings;
  readOnly?: boolean;
  /** Where the editor's notes API sends what this document can't apply itself. */
  notesServer?: NotesRoute;
}

export default function Editor({
  docId,
  room,
  accountId,
  linkKey,
  onAccessDenied,
  statusPortalRoot,
  notices,
  editingToolbarPortalRoot,
  editingToolbar = true,
  onSelectHome,
  markdownSource,
  documentTitle,
  readOnly = false,
  notesServer,
}: EditorProps) {
  return (
    <div className="editor-container">
      {/* RemDo renders its own ContentEditable under the offline gate. */}
      <LexicalExtensionComposer extension={editorExtension} contentEditable={null}>
        <CollaborationPlugin docId={docId} room={room} accountId={accountId} linkKey={linkKey}>
          <EditorRuntime
            docId={docId}
            linkKey={linkKey}
            onAccessDenied={onAccessDenied}
            statusPortalRoot={statusPortalRoot}
            notices={notices}
            editingToolbarPortalRoot={editingToolbarPortalRoot}
            editingToolbar={editingToolbar}
            onSelectHome={onSelectHome}
            documentTitle={documentTitle}
            markdownSource={markdownSource}
            readOnly={readOnly}
            notesServer={notesServer}
          />
        </CollaborationPlugin>
      </LexicalExtensionComposer>
    </div>
  );
}

const UNAVAILABLE: Record<Exclude<DocumentUnavailable, 'access'>, { title: string; lines: string[] }> = {
  'load-refused': { title: 'Can’t open this notebook', lines: ['RemDo can’t load its file.'] },
  'state-refused': {
    title: 'Can’t open this notebook',
    lines: ['This version of RemDo can’t read it.'],
  },
  'sync-failed': {
    title: 'This tab stopped updating',
    lines: ['Reload the page to continue.'],
  },
  offline: {
    title: 'This document isn’t available offline yet.',
    lines: ['It will open here when RemDo reconnects.'],
  },
};

function EditorRuntime({
  docId,
  linkKey,
  statusPortalRoot,
  notices,
  editingToolbarPortalRoot = null,
  editingToolbar,
  onSelectHome,
  markdownSource,
  documentTitle,
  readOnly,
  onAccessDenied,
  notesServer,
}: Omit<EditorProps, 'room' | 'accountId'>) {
  const [editor] = useLexicalComposerContext();
  const coarse = useCoarsePointer();
  const [schemaReady, setSchemaReady] = useState(false);
  const { session } = useCollaborationStatus();
  const persist = useCallback(() => session.persist(), [session]);
  const editorSession = useLexicalEditorSession({ editor, docId, server: notesServer, persist, ready: schemaReady });
  const registerEditorSession = useRegisterEditorSession();
  const unavailable = useDocumentUnavailable();
  useEffect(() => {
    if (unavailable === 'access') onAccessDenied();
  }, [unavailable, onAccessDenied]);
  useLayoutEffect(() => {
    session.setReadOnly(readOnly === true);
  }, [session, readOnly]);
  const handleSchemaReadyChange = useCallback((ready: boolean) => {
    setSchemaReady(ready);
  }, []);

  useEffect(() => {
    if (!schemaReady) {
      return;
    }
    return registerEditorSession(editorSession);
  }, [registerEditorSession, schemaReady, editorSession]);

  if (unavailable === 'access') return null;

  return (
    <>
      <StatusIndicators blocked={unavailable !== null} notices={notices} portalRoot={statusPortalRoot} />
      {unavailable ? (
        <section className="editor-offline-empty-state" role="status" aria-live="polite">
          <h2>{UNAVAILABLE[unavailable].title}</h2>
          {UNAVAILABLE[unavailable].lines.map(line => <p key={line}>{line}</p>)}
        </section>
      ) : (
        <>
          {schemaReady && !coarse && editingToolbar && <DesktopEditingToolbar editorSession={editorSession} portalRoot={editingToolbarPortalRoot} />}
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label="Outline"
                className="editor-input"
                autoCapitalize="sentences"
                autoCorrect="on"
                inputMode="text"
              />
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          <RootSchemaPlugin editable={!readOnly} onSchemaReadyChange={handleSchemaReadyChange} />
          {schemaReady ? (
            <>
              <NoteIdPlugin />
              <DocumentEditAnalyticsPlugin />
              <ClipboardPlugin />
              <KeymapPlugin />
              <InlineFormattingPlugin />
              <IndentationPlugin />
              <ReorderingPlugin />
              {documentTitle && <DocumentTitlePlugin {...documentTitle} />}
              <NoteBodyPlugin />
              <SelectionPlugin />
              <LinksPlugin linkKey={linkKey} />
              <DatePlugin />
              <InsertionPlugin />
              <DeletionPlugin />
              <FoldingPlugin />
              <NoteControlsPlugin />
              <NoteMenuPlugin editorSession={editorSession} />
              <MobileActionToolbarPlugin editorSession={editorSession} />
              <InlineSelectionToolbarPlugin enabled={coarse} />
              <ZoomPlugin onSelectHome={onSelectHome} />
              <ZoomVisibilityPlugin />
              <BacklinksPlugin docId={docId} />
              <CheckListPlugin />
              <NoteCheckedDisplayPlugin />
              <NoteMarkerPlugin />
              <ListPlugin hasStrictIndent />
              <DevEditorSeam editorSession={editorSession} />
              {markdownSource && <MarkdownSourcePlugin {...markdownSource} />}
            </>
          ) : null}
        </>
      )}
    </>
  );
}
