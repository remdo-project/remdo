import { LexicalExtensionComposer } from '@lexical/react/LexicalExtensionComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { useCallback, useEffect, useState } from 'react';
import type { DocumentNote } from '#note-sdk';
import { editorExtension } from '#client/editor/runtime/config';
import { CollaborationPlugin, useDocumentUnavailable } from '#client/editor/runtime/collaboration';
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
import { PendingDocumentImportPlugin } from '#client/editor/runtime/PendingDocumentImportPlugin';
import { DocumentEditAnalyticsPlugin } from '#client/editor/runtime/DocumentEditAnalyticsPlugin';
import { MarkdownSourcePlugin } from '#client/editor/features/markdown-source/MarkdownSourcePlugin';
import type { MarkdownSourcePane } from '#client/editor/features/markdown-source/MarkdownSourcePlugin';
import { useLexicalOpenDocument } from '#client/editor/note-sdk-adapters';
import { useRegisterOpenDocument } from '#client/editor/view/EditorViewProvider';
import './Editor.css';

interface EditorProps {
  docId: string;
  /** The collaboration room holding the document; `docId` by default. */
  room?: string;
  metadataNote?: DocumentNote;
  accountId: string | undefined;
  onSelectHome: () => void;
  statusPortalRoot: HTMLElement | null;
  editingToolbarPortalRoot?: HTMLElement | null;
  onPendingDocumentImportError?: (error: Error) => void;
  /** Shows the document's Markdown beside the outline, kept in step both ways. */
  markdownSource?: MarkdownSourcePane | null;
}

export default function Editor({
  docId,
  room,
  metadataNote,
  accountId,
  statusPortalRoot,
  editingToolbarPortalRoot,
  onPendingDocumentImportError,
  onSelectHome,
  markdownSource,
}: EditorProps) {
  return (
    <div className="editor-container">
      {/* RemDo renders its own ContentEditable under the offline gate. */}
      <LexicalExtensionComposer extension={editorExtension} contentEditable={null}>
        <CollaborationPlugin docId={docId} room={room} accountId={accountId}>
          <EditorRuntime
            docId={docId}
            metadataNote={metadataNote}
            statusPortalRoot={statusPortalRoot}
            editingToolbarPortalRoot={editingToolbarPortalRoot}
            onPendingDocumentImportError={onPendingDocumentImportError}
            onSelectHome={onSelectHome}
            markdownSource={markdownSource}
          />
        </CollaborationPlugin>
      </LexicalExtensionComposer>
    </div>
  );
}

const UNAVAILABLE: Record<DocumentUnavailable, { title: string; lines: string[] }> = {
  'load-refused': { title: 'Can\'t open this document', lines: ['RemDo can\'t load its file.'] },
  offline: {
    title: 'Connection unavailable',
    lines: ['This document isn\'t available offline yet.', 'It will load once the RemDo server can be reached.'],
  },
};

function EditorRuntime({
  docId,
  metadataNote,
  statusPortalRoot,
  editingToolbarPortalRoot = null,
  onPendingDocumentImportError,
  onSelectHome,
  markdownSource,
}: Omit<EditorProps, 'room' | 'accountId'>) {
  const [editor] = useLexicalComposerContext();
  const coarse = useCoarsePointer();
  const [schemaReady, setSchemaReady] = useState(false);
  const openDocument = useLexicalOpenDocument({ editor, docId, metadataNote, ready: schemaReady });
  const registerOpenDocument = useRegisterOpenDocument();
  const unavailable = useDocumentUnavailable();
  const handleSchemaReadyChange = useCallback((ready: boolean) => {
    setSchemaReady(ready);
  }, []);

  useEffect(() => {
    if (!schemaReady) {
      return;
    }
    return registerOpenDocument(openDocument);
  }, [registerOpenDocument, schemaReady, openDocument]);

  return (
    <>
      <StatusIndicators portalRoot={statusPortalRoot} />
      {unavailable ? (
        <section className="editor-offline-empty-state" role="status" aria-live="polite">
          <h2>{UNAVAILABLE[unavailable].title}</h2>
          {UNAVAILABLE[unavailable].lines.map(line => <p key={line}>{line}</p>)}
        </section>
      ) : (
        <>
          {schemaReady && !coarse && <DesktopEditingToolbar openDocument={openDocument} portalRoot={editingToolbarPortalRoot} />}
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
          <RootSchemaPlugin onSchemaReadyChange={handleSchemaReadyChange} />
          {schemaReady ? (
            <>
              <NoteIdPlugin />
              <DocumentEditAnalyticsPlugin />
              <ClipboardPlugin />
              <KeymapPlugin />
              <InlineFormattingPlugin />
              <IndentationPlugin />
              <ReorderingPlugin />
              <NoteBodyPlugin />
              <SelectionPlugin />
              <LinksPlugin />
              <DatePlugin />
              <InsertionPlugin />
              <DeletionPlugin />
              <FoldingPlugin />
              <NoteControlsPlugin />
              <NoteMenuPlugin openDocument={openDocument} />
              <MobileActionToolbarPlugin openDocument={openDocument} />
              <InlineSelectionToolbarPlugin enabled={coarse} />
              <ZoomPlugin onSelectHome={onSelectHome} />
              <ZoomVisibilityPlugin />
              <CheckListPlugin />
              <NoteCheckedDisplayPlugin />
              <NoteMarkerPlugin />
              <ListPlugin hasStrictIndent />
              {onPendingDocumentImportError ? (
                <PendingDocumentImportPlugin onError={onPendingDocumentImportError} />
              ) : null}
              <DevEditorSeam openDocument={openDocument} />
              {markdownSource && <MarkdownSourcePlugin {...markdownSource} />}
            </>
          ) : null}
        </>
      )}
    </>
  );
}
