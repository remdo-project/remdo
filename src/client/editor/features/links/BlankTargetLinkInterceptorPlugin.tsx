import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { useEffect } from 'react';
import { $getSelection, $isRangeSelection, isHTMLAnchorElement } from 'lexical';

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

export function BlankTargetLinkInterceptorPlugin() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }

      const anchor = findAnchor(target);
      if (anchor === null) {
        return;
      }
      // Lexical's click handler would navigate this tab to the sanitized `about:blank`.
      if (anchor.getAttribute('href') === 'about:blank') {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (anchor.target !== '_blank' || anchor.href.length === 0) {
        return;
      }

      const selection = editor.getEditorState().read($getSelection);
      if ($isRangeSelection(selection) && !selection.isCollapsed()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      globalThis.open(anchor.href, '_blank', 'noopener,noreferrer');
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

    return () => {
      if (currentRootElement !== null) {
        currentRootElement.removeEventListener('click', onClick, true);
        currentRootElement.removeEventListener('auxclick', onAuxClick, true);
      }
      unregisterRootListener();
    };
  }, [editor]);

  return null;
}
