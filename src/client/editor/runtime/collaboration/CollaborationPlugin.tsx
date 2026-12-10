import type { ReactNode } from 'react';
import { useEffect } from 'react';
import {
  LexicalCollaboration,
  useCollaborationContext as useLexicalCollaborationContext,
} from '@lexical/react/LexicalCollaborationContext';
import { CollaborationPluginV2__EXPERIMENTAL } from '@lexical/react/LexicalCollaborationPlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { UndoManager } from 'yjs';
import type { Doc, Transaction } from 'yjs';
import type { CollabSession } from '#collaboration/session';
import { registerSyncStop } from '../sync-stop';
import { CollaborationProvider, useCollaborationStatus } from './CollaborationProvider';

export function CollaborationPlugin({
  children,
  docId,
  room,
  accountId,
  linkKey,
}: {
  children?: ReactNode;
  docId: string;
  room: string;
  accountId?: string;
  linkKey?: string;
}) {
  return (
    <CollaborationProvider docId={docId} room={room} accountId={accountId} linkKey={linkKey}>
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

// Lexical applies every Yjs change it didn't make itself, from another client or the local copy, inside
// the observer calls of the transaction that brought it. Its undo history's changes run inside the undo
// or redo command's own update, which applies them only after the transaction, and the transactions
// Lexical runs meanwhile, end.
function useSyncStop(session: CollabSession, doc: Doc | undefined) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    if (!doc) return;
    let observing = false;
    let undoing = false;
    const begin = () => {
      observing = true;
    };
    const end = (transaction: Transaction) => {
      observing = false;
      if (transaction.origin instanceof UndoManager) {
        undoing = true;
        queueMicrotask(() => {
          undoing = false;
        });
      }
    };
    doc.on('beforeObserverCalls', begin);
    doc.on('afterTransaction', end);
    const unregister = registerSyncStop(editor, () => (observing || undoing) && session.halt());
    return () => {
      doc.off('beforeObserverCalls', begin);
      doc.off('afterTransaction', end);
      unregister();
    };
  }, [editor, session, doc]);
}
