import type { AddressableNote, CollectionNote } from './notes';
import type { OpenDocumentNote } from './open-document';

export interface DocumentNote extends AddressableNote<'document'> {
  /** Returns this document's source Documents collection; throws when unknown. */
  getParent: () => CollectionNote<DocumentNote>;
  /** The content collection's stable reference; its contents are independently available. */
  getChildren: () => readonly [DocumentNote['content']];
  /** The editor outline, with top-level notes as its structural children. */
  readonly content: CollectionNote<OpenDocumentNote>
    & Pick<OpenDocumentNote, 'getChildListType' | 'appendChildren'>
    & { getParent: () => DocumentNote };
  /** Returns whether this document's name can be changed. */
  canRename: () => boolean;
  /** Changes this document's name through its source server. */
  rename: (title: string) => Promise<DocumentNote>;
  /** Returns whether this document can be deleted. */
  canDelete: () => boolean;
  /** Deletes this document and its content through its source server. */
  delete: () => Promise<void>;
  /** Notifies when metadata, direct children, eligibility, or availability may have changed. */
  subscribe: (listener: () => void) => () => void;
}
