import { ExternalLinkPlugin } from './ExternalLinkPlugin';
import { LinkClickPlugin } from './LinkClickPlugin';
import { LinkKeyPlugin } from './LinkKeyPlugin';
import { NoteLinkPlugin } from './NoteLinkPlugin';

export function LinksPlugin({ linkKey }: { linkKey?: string }) {
  // ClipboardPlugin owns plain-text internal note-link paste upgrades.
  return (
    <>
      <NoteLinkPlugin />
      <ExternalLinkPlugin />
      <LinkClickPlugin />
      {linkKey !== undefined && <LinkKeyPlugin linkKey={linkKey} />}
    </>
  );
}
