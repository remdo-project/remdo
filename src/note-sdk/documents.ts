import type { AddressableNote, CollectionNote } from './notes';
import type { OpenDocumentNote } from './open-document';

export interface UserDataNote extends AddressableNote<'user-data'> {
  /** Returns a live document reference without checking list membership or loading content. */
  documentRef: (documentId: string) => DocumentNote;
  /** Source notes, each owning its Documents collection. */
  readonly sources: DocumentSourcesNote;
  /** All available source documents as members, without changing their parents. */
  readonly documents: UserDocumentsNote;
}

export interface UserDocumentsNote extends CollectionNote<DocumentNote> {
  /** Creates a user document. */
  create: (text: string) => Promise<DocumentNote>;
}

export type DocumentSourcesNote = CollectionNote<DocumentSourceNote>;

export interface DocumentSourceNote extends AddressableNote<'document-source'> {
  /** Returns the source server origin, when the source is remote. */
  getBaseUrl: () => string | null;
  /** The collection structurally containing this source's documents. */
  readonly documents: CollectionNote<DocumentNote>;
  /** Returns whether this source is the current/home server. */
  getLocal: () => boolean;
}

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
