import { Notice } from '#client/ui/Notice';
import { Button, Container } from '@mantine/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { Link, useLoaderData } from 'react-router-dom';
import Editor from '#client/editor/shell/Editor';
import { EditorViewProvider, useEditorViewActions, useZoomPath } from '#client/editor/view/EditorViewProvider';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import type { ParsedDocumentRef } from '#document-routes';
import { api, requireData } from '#platform/http/api-client';
import type { components } from '#platform/http/api-schema';
import { isPossibleLinkKey, LINK_KEY_HEADER, notebookRoom } from '#platform/net/notebook-room';
import { DocumentSearchInput, DocumentSearchResults } from './document/DocumentSearch';
import { ZoomBreadcrumbs } from '#client/editor/view/app-surface';
import DocumentToolbar from './document/DocumentToolbar';
import { useFocusEditorInput } from './document/useFocusEditorInput';
import { useNotebookPageTitle } from './document/useNotebookPageTitle';
import { useNoteRouteNavigation, useZoomRequestId } from './note-route-navigation';
import { NotebooksError } from './notebooks/NotebooksError';
import { useDocumentSearchModel } from './useDocumentSearchModel';
import { useDocumentSearchShortcut } from './useDocumentSearchShortcut';

type LinkedNotebook = components['schemas']['LinkedNotebook'];

/** Signing in back to the link, keeping its key meanwhile. */
interface LinkSignIn { href: string; keep: (click: MouseEvent<HTMLAnchorElement>) => void }

const NO_OTHER_NOTEBOOKS = [] as const;
const ignore = () => {};

async function readLinkedNotebook(id: string, key: string, signal: AbortSignal): Promise<LinkedNotebook | null> {
  if (!isPossibleLinkKey(key)) return null;
  const result = await api.GET('/api/linked-notebooks/{notebook_id}', {
    params: { path: { notebook_id: id }, header: { [LINK_KEY_HEADER]: key } },
    signal,
  });
  return result.response.status === 404 ? null : requireData(result);
}

/**
 * A notebook its link opens read-only, to a visitor it isn't shared with. Nothing of it stays on the
 * device, and its account's notebooks, if any, are left as they are. A signed-out visitor, offered
 * `signIn`, has no Home.
 */
export function LinkNotebookRoute({ linkKey, signIn }: { linkKey: string; signIn?: LinkSignIn }) {
  const { docId, noteId } = useLoaderData<ParsedDocumentRef>();
  const [attempt, setAttempt] = useState(0);
  // A signed-out visitor has no query client, which only the account's runtime provides.
  const [linked, setLinked] = useState<LinkedNotebook | 'loading' | 'refused' | 'failed'>('loading');
  useEffect(() => {
    const controller = new AbortController();
    readLinkedNotebook(docId, linkKey, controller.signal).then(
      (data) => setLinked(data ?? 'refused'),
      () => { if (!controller.signal.aborted) setLinked('failed'); },
    );
    return () => controller.abort();
  }, [attempt, docId, linkKey]);
  const zoomRequestId = useZoomRequestId();
  const { navigateToZoomNote } = useNoteRouteNavigation(docId);
  const refuse = useCallback(() => setLinked('refused'), []);

  let content = <p role="status">Opening notebook…</p>;
  if (linked === 'refused') content = <DeadLink signIn={signIn} />;
  else if (linked === 'failed') {
    content = <NotebooksError title="Could not open this notebook" onRetry={() => { setLinked('loading'); setAttempt((count) => count + 1); }} />;
  }
  else if (linked !== 'loading') {
    content = (
      <EditorViewProvider docId={docId} onZoomNoteIdChange={navigateToZoomNote} zoomNoteId={noteId} zoomRequestId={zoomRequestId}>
        <LinkNotebookDocument
          linkKey={linkKey}
          notebook={linked}
          onRefused={refuse}
          signIn={signIn}
          zoomed={noteId !== null}
        />
      </EditorViewProvider>
    );
  }
  return <Container className="document-route-container" component="main" fluid>{content}</Container>;
}

function LinkNotebookDocument({ notebook, linkKey, zoomed, onRefused, signIn }: {
  notebook: LinkedNotebook;
  linkKey: string;
  zoomed: boolean;
  onRefused: () => void;
  signIn?: LinkSignIn;
}) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const { requestZoomNoteId } = useEditorViewActions();
  const zoomPath = useZoomPath();
  const focusEditorInput = useFocusEditorInput(shellRef);
  const { id, name, sharedBy } = notebook;
  const { navigateHome } = useNoteRouteNavigation(id);
  const onHome = signIn === undefined ? navigateHome : undefined;
  const headingName = formatNavigationLabel(name, Number.POSITIVE_INFINITY);
  const label = formatNavigationLabel(name);
  const search = useDocumentSearchModel({
    focusEditorInput,
    setZoomNoteId: requestZoomNoteId,
    notebooks: { entries: NO_OTHER_NOTEBOOKS, current: id, label: headingName, openRef: ignore },
  });
  useDocumentSearchShortcut(search.focusSearch);
  useNotebookPageTitle(label, zoomPath);

  return (
    <div className="document-editor-shell" data-menu-target="note" ref={shellRef}>
      <div className="link-view-banner">
        <Notice title="Viewing with a link" tone="info">
          {signIn === undefined
            ? "Read-only. This notebook isn't added to your notebooks."
            : <>Read-only. <a href={signIn.href} onClick={signIn.keep}>Sign in</a></>}
        </Notice>
      </div>
      <DocumentToolbar
        onStatusHostChange={ignore}
        searchControl={<DocumentSearchInput model={search} />}
      />
      <ZoomBreadcrumbs className="location-breadcrumbs" docLabel={label} path={zoomPath} onSelectHome={onHome} onSelectNoteId={requestZoomNoteId} showCurrent={search.searchModeActive} zoomed={zoomed} />
      {!zoomed && (
        <div className="location-header">
          <div className="location-header-heading link-view-heading">
            <h1 aria-label={headingName} className="location-header-title">{headingName}</h1>
            {sharedBy && <p className="link-view-owner">Shared by {sharedBy}</p>}
          </div>
        </div>
      )}
      <DocumentSearchResults model={search} />
      <div className={search.searchModeActive ? 'document-editor-pane--hidden' : undefined}>
        <div className="document-editor-pane">
          <Editor
            accountId={undefined}
            docId={id}
            editingToolbar={false}
            key={id}
            linkKey={linkKey}
            onAccessDenied={onRefused}
            onSelectHome={onHome ?? ignore}
            readOnly
            room={notebookRoom(id)}
            statusPortalRoot={null}
          />
        </div>
      </div>
    </div>
  );
}

function DeadLink({ signIn }: { signIn?: LinkSignIn }) {
  return (
    <section className="link-view-dead">
      <h1>This link doesn&apos;t open a notebook</h1>
      <p>It may have been reset or turned off, or the notebook may have been deleted. Ask its owner for a new link.</p>
      {signIn === undefined
        ? <Button component={Link} to="/" variant="default">Go to Home</Button>
        : <Button color="violet" component="a" href={signIn.href} onClick={signIn.keep}>Sign in</Button>}
    </section>
  );
}
