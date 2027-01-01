import { namedSignals } from '@lexical/extension';
import { registerClickableLink } from '@lexical/link';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { useEffect } from 'react';
import { $getSelection, $isRangeSelection, isHTMLAnchorElement, mergeRegister } from 'lexical';
import { ZOOM_TO_NOTE_COMMAND } from '#client/editor/foundation/commands';
import { useCollaborationStatus } from '#client/editor/runtime/collaboration/CollaborationProvider';
import { resolveNoteLinkTarget } from './note-link-url';

function findAnchor(startNode: Node): HTMLAnchorElement | null {
  let node: Node | null = startNode;
  while (node !== null) {
    if (isHTMLAnchorElement(node)) {
      return node;
    }
    node = node.parentNode;
  }
  return null;
}

function isPlainPrimaryClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

export function LinkClickPlugin() {
  const [editor] = useLexicalComposerContext();
  const { docId } = useCollaborationStatus();

  useEffect(() => {
    const clickableLink = namedSignals({ disabled: false, newTab: false });
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }

      const anchor = findAnchor(target);
      const inert = anchor?.getAttribute('href') === 'about:blank';
      // Lexical follows a link node's own URL, which lacks a link view's key. Read-only content
      // leaves following to the browser, which uses the anchor's address.
      clickableLink.disabled.value = inert || !editor.isEditable();
      if (inert) {
        event.preventDefault();
        return;
      }
      if (anchor === null || anchor.href.length === 0) {
        return;
      }

      const selection = editor.getEditorState().read($getSelection);
      if ($isRangeSelection(selection) && !selection.isCollapsed()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      const noteId = isPlainPrimaryClick(event) ? resolveNoteLinkTarget(anchor.href, docId) : null;
      if (noteId === null || !editor.dispatchCommand(ZOOM_TO_NOTE_COMMAND, { noteId, history: 'push' })) {
        if (anchor.target !== '_blank') {
          return;
        }
        globalThis.open(anchor.href, '_blank', 'noopener,noreferrer');
      }
      event.preventDefault();
      event.stopPropagation();
    };

    const onAuxClick = (event: MouseEvent) => {
      if (event.button === 1) {
        onClick(event);
      }
    };

    let currentRootElement: null | HTMLElement = null;
    const unregisterRootListener = editor.registerRootListener((rootElement, prevRootElement) => {
      if (prevRootElement !== null) {
        prevRootElement.removeEventListener('click', onClick, true);
        prevRootElement.removeEventListener('auxclick', onAuxClick, true);
      }
      if (rootElement !== null) {
        // Capture-phase interception is intentional so Lexical's clickable-link plugin
        // never gets a chance to reopen _blank links without noopener.
        // eslint-disable-next-line react/web-api-no-leaked-event-listener
        rootElement.addEventListener('click', onClick, true);
        // eslint-disable-next-line react/web-api-no-leaked-event-listener
        rootElement.addEventListener('auxclick', onAuxClick, true);
      }
      currentRootElement = rootElement;
    });

    return mergeRegister(registerClickableLink(editor, clickableLink), unregisterRootListener, () => {
      if (currentRootElement !== null) {
        currentRootElement.removeEventListener('click', onClick, true);
        currentRootElement.removeEventListener('auxclick', onAuxClick, true);
      }
    });
  }, [docId, editor]);

  return null;
}
