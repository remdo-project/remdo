import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { isShiftPressed } from '#client/editor/view/app-surface';
import type { DocumentTitleAction, EnterOutline } from '#client/editor/view/app-surface';
import { NOTEBOOK_NAME_MAX_LENGTH } from './use-notebooks';

export function NotebookNameField({ openingSelection, enterOutline, openingName, rename, onClose }: {
  openingSelection?: [number, number];
  enterOutline?: EnterOutline;
  openingName: string;
  rename: (name: string) => Promise<void>;
  onClose: (restoreFocus: boolean) => void;
}) {
  const [draft, setDraft] = useState(openingName);
  const [status, setStatus] = useState<'editing' | 'blank' | 'pending' | 'failed' | 'saved'>('editing');
  const inputRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const outlineActionRef = useRef<DocumentTitleAction | undefined>(undefined);
  const errorId = useId();
  const title = draft.trim();
  const changed = title !== openingName.trim();
  const blocker = useBlocker(changed);

  useEffect(() => {
    const input = inputRef.current!;
    input.focus();
    if (openingSelection) {
      const anchor = Math.min(openingSelection[0], input.value.length);
      const focus = Math.min(openingSelection[1], input.value.length);
      input.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), anchor > focus ? 'backward' : 'forward');
    } else input.select();
  }, [openingSelection]);

  const close = () => onClose(fieldRef.current?.contains(document.activeElement) ?? false);
  const discard = () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    close();
  };
  const submit = async (action?: DocumentTitleAction) => {
    if (submittingRef.current) return;
    outlineActionRef.current = action;
    if (!title) {
      setStatus('blank');
      return;
    }
    submittingRef.current = true;
    if (changed) {
      setStatus('pending');
      try {
        await rename(title);
      } catch {
        submittingRef.current = false;
        setStatus('failed');
        return;
      }
    }
    setStatus('saved');
  };

  // A click on a breadcrumb can blur the field and start navigation during
  // the same rename. Keep the draft available if that request fails.
  const finish = useEffectEvent(() => {
    if (blocker.state !== 'blocked' && outlineActionRef.current && enterOutline && fieldRef.current?.contains(document.activeElement)) {
      onClose(false);
      enterOutline(outlineActionRef.current);
    } else close();
  });
  const submitBeforeLeaving = useEffectEvent(submit);
  useEffect(() => {
    if (status === 'saved') {
      if (blocker.state === 'blocked') blocker.proceed();
      finish();
    } else if (blocker.state === 'blocked') {
      if (status === 'editing') void submitBeforeLeaving();
      else if (status !== 'pending') blocker.reset();
    }
  }, [blocker, status]);

  const invalid = status === 'blank';
  const failed = status === 'failed';
  return (
    <div className="notebook-name-field" ref={fieldRef}>
      <input
        aria-describedby={invalid || failed ? errorId : undefined}
        aria-invalid={invalid || undefined}
        aria-label="Notebook name"
        maxLength={NOTEBOOK_NAME_MAX_LENGTH}
        onBlur={() => { if (status === 'editing') void submit(); }}
        onChange={(event) => { setDraft(event.currentTarget.value); setStatus('editing'); }}
        onKeyDown={(event) => {
          // Safari sends the key that commits a composition after compositionend, marked only by keyCode 229.
          // eslint-disable-next-line ts/no-deprecated -- no standard property identifies that key.
          const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
          if (composing) return;
          const down = event.key === 'ArrowDown' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
          if (down && enterOutline) {
            event.preventDefault();
            void submit('focus');
            return;
          }
          if (event.key !== 'Escape' && event.key !== 'Enter') return;
          event.preventDefault();
          if (event.key === 'Enter' && isShiftPressed(event.nativeEvent) && enterOutline) {
            void submit('body');
          } else if (event.key === 'Enter') {
            const input = event.currentTarget;
            const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
            void submit(atEnd ? 'insert' : undefined);
          } else discard();
        }}
        readOnly={status === 'pending'}
        ref={inputRef}
        value={draft}
      />
      {(invalid || failed) && (
        <div className="notebook-name-error">
          <span id={errorId} role="alert">{invalid ? 'Enter a notebook name.' : 'Name wasn’t saved.'}</span>
          {failed && (
            <button onClick={() => { inputRef.current?.focus(); void submit(outlineActionRef.current); }} type="button">Retry</button>
          )}
          <button onClick={discard} type="button">Discard</button>
        </div>
      )}
    </div>
  );
}
