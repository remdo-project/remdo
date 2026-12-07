import type { ReactNode } from 'react';
import { useEffect } from 'react';
import {
  LexicalCollaboration,
  useCollaborationContext as useLexicalCollaborationContext,
} from '@lexical/react/LexicalCollaborationContext';
import { CollaborationPluginV2__EXPERIMENTAL } from '@lexical/react/LexicalCollaborationPlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import type { Doc, Transaction } from 'yjs';
import type { CollabSession } from '#collaboration/session';
import { registerSyncStop } from '../sync-stop';
import { CollaborationProvider, useCollaborationStatus } from './CollaborationProvider';

export function CollaborationPlugin({
  children,
  docId,
  room,
  accountId,
}: {
  children?: ReactNode;
  docId: string;
  room: string;
  accountId?: string;
}) {
  return (
    <CollaborationProvider docId={docId} room={room} accountId={accountId}>
      {children}
      <CollaborationRuntimePlugin />
    </CollaborationProvider>
  );
}

function CollaborationRuntimePlugin() {
  const { enabled } = useCollaborationStatus();

  if (!enabled) {
    return <HistoryPlugin />;
  }

  return (
    <LexicalCollaboration>
      <CollaborationRuntimeBridge />
    </LexicalCollaboration>
  );
}

function CollaborationRuntimeBridge() {
  const { session, room, enabled } = useCollaborationStatus();
  const { yjsDocMap } = useLexicalCollaborationContext();

  useEffect(() => {
    if (!enabled) {
      return;
    }

    session.attach(yjsDocMap);

    return () => {
      session.detach();
    };
  }, [session, yjsDocMap, enabled]);

  const provider = session.getProvider();
  const doc = yjsDocMap.get(room);
  useSyncStop(session, doc);

  if (!provider || !doc) {
    return null;
  }

  return (
    <CollaborationPluginV2__EXPERIMENTAL
      id={room}
      provider={provider}
      doc={doc}
      __shouldBootstrapUnsafe
    />
  );
}

// Lexical applies a change from another client, or from the local copy, inside the Yjs observer
// calls of the transaction that brought it, which Yjs marks not local.
function useSyncStop(session: CollabSession, doc: Doc | undefined) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    if (!doc) return;
    let applying = false;
    const begin = (transaction: Transaction) => {
      applying = !transaction.local;
    };
    const end = () => {
      applying = false;
    };
    doc.on('beforeObserverCalls', begin);
    doc.on('afterTransaction', end);
    const unregister = registerSyncStop(editor, () => {
      if (applying) session.halt();
      return applying;
    });
    return () => {
      doc.off('beforeObserverCalls', begin);
      doc.off('afterTransaction', end);
      unregister();
    };
  }, [editor, session, doc]);
}
