import { ExternalLinkPlugin } from './ExternalLinkPlugin';
import { LinkClickPlugin } from './LinkClickPlugin';
import { NoteLinkPlugin } from './NoteLinkPlugin';

export function LinksPlugin() {
  // ClipboardPlugin owns plain-text internal note-link paste upgrades.
  return (
    <>
      <NoteLinkPlugin />
      <ExternalLinkPlugin />
      <LinkClickPlugin />
    </>
  );
}
