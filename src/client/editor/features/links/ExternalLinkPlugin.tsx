import { $createLinkNode, AutoLinkNode, LinkNode } from '@lexical/link';
import { AutoLinkPlugin } from '@lexical/react/LexicalAutoLinkPlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import type { LinkMatcher } from '@lexical/link';
import { LinkifyIt } from 'linkify-it';
import { $getNodeByKey, TextNode, mergeRegister } from 'lexical';
import { useEffect } from 'react';
import tlds from 'tlds';

import { $isNoteLinkNode } from '#client/editor/features/links/note-link-node';
import { linkAttributes, NEW_TAB_ATTRIBUTES } from './link-attributes';

const WWW_PREFIX_PATTERN = /^www\./i;

const linkify = new LinkifyIt()
  .tlds(tlds)
  .set({ fuzzyEmail: false, fuzzyIP: false, fuzzyLink: true, urlAuth: true });

interface MatchResult {
  attributes: typeof NEW_TAB_ATTRIBUTES;
  index: number;
  length: number;
  text: string;
  url: string;
}

interface ExternalLinkifyMatch {
  index: number;
  lastIndex: number;
  raw: string;
  schema: string;
  url: string;
}

function isSupportedExternalMatch(match: ExternalLinkifyMatch) {
  return match.schema === 'http:' || match.schema === 'https:' || match.schema === '//' || WWW_PREFIX_PATTERN.test(match.raw);
}

const externalUrlMatcher: LinkMatcher = (text): MatchResult | null => {
  const match = linkify.match(text)?.find(isSupportedExternalMatch);
  if (!match) {
    return null;
  }

  const url = match.schema ? match.url : `https://${match.raw}`;

  return {
    attributes: NEW_TAB_ATTRIBUTES,
    index: match.index,
    length: match.lastIndex - match.index,
    text: match.raw,
    url,
  };
};

const MATCHERS = [externalUrlMatcher];

function $normalizeExternalLinkNode(node: LinkNode | AutoLinkNode) {
  if ($isNoteLinkNode(node)) {
    return;
  }
  const attributes = linkAttributes(node.getURL());
  // An imported autolink whose text is not itself a URL (e.g. <a href=…>Example</a>) can never be
  // maintained by AutoLinkPlugin, which keys off the text; convert it to a plain link so its URL
  // survives. When the text *does* match a URL the node stays an AutoLinkNode even if the two
  // disagree: that is a link the user is editing, and upstream re-syncs the URL from the new text
  // (or unlinks it). Converting there would freeze the old destination under the new text.
  if (node instanceof AutoLinkNode && !externalUrlMatcher(node.getTextContent())) {
    const replacement = $createLinkNode(node.getURL(), { ...attributes, title: node.getTitle() });
    replacement.append(...node.getChildren());
    node.replace(replacement);
    return;
  }
  // Lexical renders a target a browser would run inert.
  if (!attributes || (node.getTarget() === attributes.target && node.getRel() === attributes.rel)) {
    return;
  }
  node.setTarget(attributes.target).setRel(attributes.rel);
}

function registerExternalLinkMutationListener(
  editor: ReturnType<typeof useLexicalComposerContext>[0],
  klass: typeof LinkNode | typeof AutoLinkNode,
) {
  return editor.registerMutationListener(klass, (mutations) => {
    const keys = [...mutations].flatMap(([key, mutation]) => (mutation === 'destroyed' ? [] : [key]));
    if (keys.length === 0) {
      return;
    }
    queueMicrotask(() => {
      editor.update(() => {
        for (const key of keys) {
          const node = $getNodeByKey(key);
          if (node instanceof LinkNode || node instanceof AutoLinkNode) {
            $normalizeExternalLinkNode(node);
          }
        }
      });
    });
  });
}

function ExternalLinkNormalizationPlugin() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return mergeRegister(
      editor.registerNodeTransform(TextNode, (node) => {
        const parent = node.getParent();
        if (parent instanceof AutoLinkNode) {
          $normalizeExternalLinkNode(parent);
        }
      }),
      editor.registerNodeTransform(LinkNode, $normalizeExternalLinkNode),
      editor.registerNodeTransform(AutoLinkNode, $normalizeExternalLinkNode),
      registerExternalLinkMutationListener(editor, LinkNode),
      registerExternalLinkMutationListener(editor, AutoLinkNode),
    );
  }, [editor]);

  return null;
}

export function ExternalLinkPlugin() {
  return (
    <>
      <ExternalLinkNormalizationPlugin />
      <AutoLinkPlugin matchers={MATCHERS} />
    </>
  );
}
