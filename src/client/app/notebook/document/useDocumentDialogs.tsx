import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { NotebookEntry } from '../notebooks/use-notebooks';
import { DocumentDeleteDialog } from './DocumentDeleteDialog';
import { DocumentRenameDialog } from './DocumentRenameDialog';
import { NotebookCloneDialog } from '../notebooks/NotebookCloneDialog';
import { NotebookShareDialog } from '../notebooks/NotebookShareDialog';

type DialogKind = 'clone' | 'delete' | 'rename' | 'share';
interface Target {
  kind: DialogKind;
  note: NotebookEntry;
  trigger: HTMLButtonElement | null;
}

export function useDocumentDialogs(fallbackRef: { current: HTMLElement | null }, onDeleted?: () => void) {
  const [target, setTarget] = useState<Target | null>(null);
  const restoredTriggerRef = useRef<HTMLButtonElement | null>(null);

  // A row can leave in a listing update that lands after the dialog restored
  // focus to the row's button, as a deletion's does, dropping focus to the
  // body; docs/specs/outliner/menu.md sends it to the heading instead.
  useEffect(() => {
    const trigger = restoredTriggerRef.current;
    if (!trigger || trigger.isConnected) return;
    restoredTriggerRef.current = null;
    if (document.activeElement === document.body) fallbackRef.current?.focus({ preventScroll: true });
  });

  const close = () => {
    const trigger = target?.trigger;
    // React Aria's modal lifts `inert` from the page in a passive effect but
    // restores focus a frame after unmounting; a close after async work can
    // reach that frame first and leave focus on the body. A synchronous commit
    // runs the passive cleanup first.
    // eslint-disable-next-line react/dom-no-flush-sync -- one small commit per dialog close.
    flushSync(() => { setTarget(null); });
    // The dialog's focus scope restores the invoking button on its own. Only
    // a button that no longer exists needs the heading fallback.
    if (trigger?.isConnected) {
      restoredTriggerRef.current = trigger;
      return;
    }
    requestAnimationFrame(() => fallbackRef.current?.focus({ preventScroll: true }));
  };

  const open = (kind: DialogKind) => (note: NotebookEntry, trigger: HTMLButtonElement | null) => {
    setTarget({ kind, note, trigger });
  };

  return {
    openClone: open('clone'),
    openDelete: open('delete'),
    openRename: open('rename'),
    openShare: open('share'),
    documentDialog: target && {
      clone: <NotebookCloneDialog key={target.note.getId()} note={target.note} onClose={close} />,
      delete: (
        <DocumentDeleteDialog
          key={target.note.getId()}
          note={target.note}
          onClose={close}
          onDeleted={onDeleted}
        />
      ),
      rename: (
        <DocumentRenameDialog
          key={target.note.getId()}
          note={target.note}
          onClose={close}
        />
      ),
      share: (
        <NotebookShareDialog key={target.note.getId()} onClose={close} notebookId={target.note.getId()} />
      ),
    }[target.kind],
  };
}
