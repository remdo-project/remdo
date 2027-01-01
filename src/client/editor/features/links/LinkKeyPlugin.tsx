import { AutoLinkNode, LinkNode } from '@lexical/link';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { isHTMLAnchorElement, mergeRegister } from 'lexical';
import type { NodeKey, NodeMutation } from 'lexical';
import { useLayoutEffect } from 'react';
import { useCollaborationStatus } from '#client/editor/runtime/collaboration/CollaborationProvider';
import { createLinkFragment } from '#document-routes';
import { NoteLinkNode } from './note-link-node';
import { resolveNoteLinkTarget } from './note-link-url';

/**
 * Adds a link view's key to the rendered addresses of its notebook's notes. Only the anchors hold
 * it: in the nodes, it would reach copied content and the document.
 */
export function LinkKeyPlugin({ linkKey }: { linkKey: string }) {
  const [editor] = useLexicalComposerContext();
  const { docId } = useCollaborationStatus();

  useLayoutEffect(() => {
    const fragment = createLinkFragment(linkKey);
    const addKey = (mutations: Map<NodeKey, NodeMutation>) => {
      for (const key of mutations.keys()) {
        const anchor = editor.getElementByKey(key);
        if (isHTMLAnchorElement(anchor) && resolveNoteLinkTarget(anchor.href, docId) !== null) {
          anchor.hash = fragment;
        }
      }
    };
    return mergeRegister(
      ...[LinkNode, AutoLinkNode, NoteLinkNode].map((klass) => editor.registerMutationListener(klass, addKey)),
    );
  }, [docId, editor, linkKey]);

  return null;
}
