/**
 * Shared unit-test-only user-data backend.
 *
 * This keeps an isolated in-memory UserDataNote implementation out of app
 * runtime code while still letting unit tests exercise the real user-data
 * note handles and route hook shape without booting the stored/collab runtime.
 */
import { queryOptions } from '@tanstack/react-query';
import { createUniqueNoteId } from '#domain/notes/ids';
import { createUserDataRootNote } from '#note-sdk';
import type { CollectionSource, UserDataNote, UserDocument } from '#note-sdk';

export const TEST_USER_DATA_DOCUMENT = { id: 'testDoc', title: 'Test Document' } as const;

const documents: UserDocument[] = [TEST_USER_DATA_DOCUMENT];

const userData = createUserDataRootNote(documents, {
  createDocument: async (title) => {
    const document = { id: createUniqueNoteId(), title };
    documents.push(document);
    return document;
  },
});

export function resetTestUserData(): void {
  documents.splice(0, documents.length, TEST_USER_DATA_DOCUMENT);
}

export function getTestUserData(): UserDataNote {
  return userData;
}

export function mockUserDataModule() {
  const runtime = {
    userId: 'test-user',
    lifetime: new AbortController().signal,
    bootstrapQuery: queryOptions({
      queryKey: ['test-user', 'current-user'],
      queryFn: async () => ({ userId: 'test-user' }),
    }),
  };
  const getUserDataRuntime = () => runtime;
  return {
    useUserDataRuntime: getUserDataRuntime,
  };
}

/** A document list source whose replacement notifies every subscriber, as the live query cache does. */
export function createObservableDocumentList(initial: readonly UserDocument[]) {
  let items = [...initial];
  const subscribers = new Set<() => void>();
  const source: CollectionSource<UserDocument> = {
    getChildren: () => items,
    getById: (id) => items.find((item) => item.id === id) ?? null,
    subscribe: (listener) => {
      const subscriber = () => listener();
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },
  };
  return {
    source,
    replace: (next: readonly UserDocument[]) => {
      items = [...next];
      for (const subscriber of subscribers) subscriber();
    },
  };
}
