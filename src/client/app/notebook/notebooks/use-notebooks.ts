import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { NothingStoredError, NOTES_QUERY_KEY, storedNotebookList, storeNotebookList } from '#client/app/user-data/stored-user-data';
import { useUserDataRuntime } from '#client/app/user-data/user-data';
import { api, requireData } from '#platform/http/api-client';
import type { components } from '#platform/http/api-schema';
import type { NoteRead } from '#note-sdk';
import { accountNotes } from './notes-api';

const ACCOUNT_QUERY = [...NOTES_QUERY_KEY, 'me'] as const;
// Under the notes key, so the account's change notice rereads it with the list.
const SHARING_QUERY = [...NOTES_QUERY_KEY, 'sharing'] as const;
/** Mirrors WORKSPACE_NAME_MAX_LENGTH in backend/workspaces/models.py. */
export const NOTEBOOK_NAME_MAX_LENGTH = 200;

type NotebookSharing = components['schemas']['NotebookSharing'];
export type NotebookMember = components['schemas']['NotebookMember'];
export type NotebookContact = components['schemas']['DocumentContact'];
export type NotebookSharingStatus = 'private' | 'shared-by-you' | 'shared-with-you';
export type MemberRole = components['schemas']['MemberRoleEnum'];
export type NotebookLink = components['schemas']['NotebookLink'];
export type LinkRole = components['schemas']['LinkRoleEnum'];
export type NotebookRole = components['schemas']['NotebookRoleEnum'];

export interface NotebookEntry {
  getId: () => string;
  getText: () => string;
  canRename: () => boolean;
  /** Whether the user can change the notebook's document, as its owner or a member who can edit. */
  canEdit: () => boolean;
  /** Whether the user owns the notebook, so can add members; false until sharing loads. */
  canShareWith: () => boolean;
  canDelete: () => boolean;
  /** Whether Git can clone the notebook, as for every notebook the user can open; false until sharing loads. */
  canClone: () => boolean;
  /** Who else has access, from the user's side; null until sharing loads. */
  getSharing: () => NotebookSharingStatus | null;
  /** The user's own role; null until sharing loads. */
  getRole: () => NotebookRole | null;
  /** The members, in the order they were added; listed for the owner only. */
  getMembers: () => readonly NotebookMember[];
  /** People to suggest as members, from the user's other notebooks. */
  getSharingSuggestions: () => readonly NotebookContact[];
  rename: (name: string) => Promise<void>;
  delete: () => Promise<void>;
  /** Adds the member with `role`, or sets the role of one already added. */
  shareWith: (email: string, role: MemberRole) => Promise<NotebookMember>;
  removeMember: (memberUserId: string) => Promise<void>;
  /** The notebook's link, with its key while it can view; for the owner only, null until sharing loads. */
  getLink: () => NotebookLink | null;
  setLinkRole: (role: LinkRole) => Promise<NotebookLink>;
  /** Issues a new key, so the old link opens nothing. */
  resetLink: () => Promise<NotebookLink>;
}

export class NoAccountError extends Error {
  constructor() { super('No account uses this address.'); }
}

const ADD_FAILED = 'Could not add access. Try again.';

interface Account {
  client: QueryClient;
  userId: string;
  lifetime: AbortSignal;
}

const readAccount = (signal?: AbortSignal) => accountNotes.read('me', { depth: 1, signal });

// Called only for a list that becomes the query's data, so storage never holds an older one.
function keep({ userId, lifetime }: Account, list: NoteRead) {
  if (!lifetime.aborted) storeNotebookList(userId, list);
  return list;
}

function storedAccount(stored: unknown): NoteRead | null {
  const children = (stored as { children?: unknown } | null)?.children;
  const listed = Array.isArray(children) && children.every((notebook: Partial<Record<keyof NoteRead, unknown>> | null) => (
    typeof notebook?.ref === 'string' && typeof notebook.text === 'string' && Array.isArray(notebook.operations)
  ));
  return listed ? stored as NoteRead : null;
}

async function readAccountOrStored(account: Account, signal: AbortSignal) {
  let list: NoteRead;
  try {
    list = await readAccount(signal);
  } catch (error) {
    return storedNotebookList(account.userId, error, storedAccount);
  }
  return keep(account, list);
}

const readSharing = async (signal?: AbortSignal) => requireData(await api.GET('/api/notebooks', { signal }));

// The list is read outside the query, which a notice's reread could cancel and resolve with
// the old list, so a change resolves only once the list reflects it.
async function confirm<T>(
  { client, lifetime }: Account,
  queryKey: readonly unknown[],
  read: (signal: AbortSignal) => Promise<T>,
  kept?: (list: T) => void,
) {
  await client.cancelQueries({ queryKey });
  const landed = () => client.getQueryState(queryKey)?.dataUpdatedAt;
  const before = landed();
  try {
    const list = await read(lifetime);
    // A query read landing meanwhile started after the change, so it is at least as new.
    if (landed() === before && !lifetime.aborted) {
      client.setQueryData(queryKey, list);
      kept?.(list);
    }
  } catch {
    // A failed reread must not turn the change's outcome into a failure.
    if (!lifetime.aborted) void client.invalidateQueries({ queryKey });
  }
}

async function change<T>(account: Account, run: (options: { signal: AbortSignal }) => Promise<T>, alsoSharing = false) {
  try {
    return await run({ signal: account.lifetime });
  } finally {
    await Promise.all([
      confirm(account, ACCOUNT_QUERY, readAccount, (list) => keep(account, list)),
      alsoSharing && confirm(account, SHARING_QUERY, readSharing),
    ]);
  }
}

async function sharingRequest<T extends { response: Response }>(account: Account, request: Promise<T>, failed: string): Promise<T> {
  const result = await request.catch((error: unknown) => {
    if (account.lifetime.aborted) throw error;
    throw new Error(failed);
  });
  if (result.response.status === 404) throw new Error('This notebook is no longer available.');
  return result;
}

async function share(account: Account, notebookId: string, email: string, role: MemberRole): Promise<NotebookMember> {
  const result = await sharingRequest(account, api.POST('/api/notebooks/{notebook_id}/access', {
    params: { path: { notebook_id: notebookId } }, body: { email, role }, signal: account.lifetime,
  }), ADD_FAILED);
  if (result.response.status === 429) throw new Error('Too many attempts. Try again later.');
  if (result.error?.noAccount) throw new NoAccountError();
  if (result.response.status === 400) {
    throw new Error(result.error?.email?.[0] ?? 'That email was rejected. Check the address and try again.');
  }
  if (!result.data) throw new Error(ADD_FAILED);
  await confirm(account, SHARING_QUERY, readSharing);
  return result.data;
}

const REMOVE_FAILED = 'Could not remove access. Try again.';

async function removeMember(account: Account, notebookId: string, memberUserId: string): Promise<void> {
  const result = await sharingRequest(account, api.DELETE('/api/notebooks/{notebook_id}/members/{member_user_id}', {
    params: { path: { notebook_id: notebookId, member_user_id: memberUserId } }, signal: account.lifetime,
  }), REMOVE_FAILED);
  if (!result.response.ok) throw new Error(REMOVE_FAILED);
  await confirm(account, SHARING_QUERY, readSharing);
}

const LINK_FAILED = 'Could not change the link. Try again.';

async function changeLink(account: Account, notebookId: string, role: LinkRole | 'reset'): Promise<NotebookLink> {
  const path = { params: { path: { notebook_id: notebookId } }, signal: account.lifetime };
  const result = await sharingRequest(account, role === 'reset'
    ? api.POST('/api/notebooks/{notebook_id}/link', path)
    : api.PUT('/api/notebooks/{notebook_id}/link', { ...path, body: { role } }), LINK_FAILED);
  // A change made elsewhere meanwhile can refuse this one, so the dialog rereads the link either way.
  await confirm(account, SHARING_QUERY, readSharing);
  if (result.response.status === 400) throw new Error(result.error?.[0] ?? LINK_FAILED);
  if (!result.data) throw new Error(LINK_FAILED);
  return result.data;
}

/** Members of the user's notebooks, then owners of notebooks shared with them, each by name. */
function sharingSuggestions(listed: readonly NotebookSharing[], sharing: NotebookSharing) {
  const excluded = new Set(sharing.members.map(({ memberUserId }) => memberUserId));
  const contacts = new Map<string, { contact: NotebookContact; outgoing: boolean }>();
  for (const { sharedBy, members } of listed) {
    if (sharedBy) {
      if (!contacts.has(sharedBy.userId)) contacts.set(sharedBy.userId, { contact: sharedBy, outgoing: false });
      continue;
    }
    for (const { memberUserId: userId, email, name } of members) {
      contacts.set(userId, { contact: { userId, email, name }, outgoing: true });
    }
  }
  return [...contacts.values()]
    .filter(({ contact }) => !excluded.has(contact.userId))
    .sort((a, b) => (
      Number(b.outgoing) - Number(a.outgoing)
      || (a.contact.name || a.contact.email).localeCompare(b.contact.name || b.contact.email)
      || a.contact.email.localeCompare(b.contact.email)
    ))
    .map(({ contact }) => contact);
}

function sharingStatus(sharing: NotebookSharing | undefined): NotebookSharingStatus | null {
  if (!sharing) return null;
  if (sharing.sharedBy) return 'shared-with-you';
  return sharing.members.length > 0 || sharing.link?.role === 'view' ? 'shared-by-you' : 'private';
}

function notebookEntry(
  account: Account,
  notebook: NoteRead,
  listed: readonly NotebookSharing[],
  sharing: NotebookSharing | undefined,
): NotebookEntry {
  const { ref, text, operations } = notebook;
  const owned = sharing?.sharedBy === null;
  let suggestions: readonly NotebookContact[] | undefined;
  return {
    getId: () => ref,
    getText: () => text,
    canRename: () => operations.includes('setText'),
    // Unlike the sharing list, the notebook list is stored for offline use.
    canEdit: () => operations.some((op) => op !== 'read'),
    canShareWith: () => owned,
    canDelete: () => operations.includes('delete'),
    canClone: () => sharing !== undefined,
    getSharing: () => sharingStatus(sharing),
    getRole: () => sharing?.role ?? null,
    getMembers: () => sharing?.members ?? [],
    getSharingSuggestions: () => sharing && owned ? suggestions ??= sharingSuggestions(listed, sharing) : [],
    rename: async (name) => { await change(account, (options) => accountNotes.note(ref).setText({ text: name }, options)); },
    delete: async () => { await change(account, (options) => accountNotes.note(ref).delete({ withChildren: true }, options)); },
    shareWith: (email, role) => share(account, ref, email, role),
    removeMember: (memberUserId) => removeMember(account, ref, memberUserId),
    getLink: () => sharing?.link ?? null,
    setLinkRole: (role) => changeLink(account, ref, role),
    resetLink: () => changeLink(account, ref, 'reset'),
  };
}

/** The account's notebook `docId`, `gone` once a read since opening finds the account without it. */
export function useAccountNotebook(docId: string) {
  const notebooks = useNotebooks();
  const notebook = notebooks.notebooks.find((entry) => entry.getId() === docId);
  return {
    notebooks,
    notebook,
    // A cached list may predate the notebook, so only the read since opening decides it's gone.
    gone: notebooks.listed && !notebooks.refreshing && !notebook,
  };
}

/** The account's notebooks, which the account's change notice keeps current. */
export function useNotebooks() {
  const client = useQueryClient();
  const { userId, lifetime } = useUserDataRuntime();
  const account = useMemo(() => ({ client, userId, lifetime }), [client, userId, lifetime]);
  const query = useQuery({
    queryKey: ACCOUNT_QUERY,
    queryFn: ({ signal }) => readAccountOrStored(account, signal),
    // Offline, the read runs, so it can fall back to the stored list.
    networkMode: 'always',
    refetchOnReconnect: true,
  });
  const sharing = useQuery({ queryKey: SHARING_QUERY, queryFn: ({ signal }) => readSharing(signal) });
  const notebooks = useMemo(() => {
    const listed = sharing.data ?? [];
    const byId = new Map(listed.map((entry) => [entry.id, entry]));
    return query.data?.children?.map((notebook) => notebookEntry(account, notebook, listed, byId.get(notebook.ref))) ?? [];
  }, [account, query.data, sharing.data]);
  const create = async (name: string) => {
    // The new notebook's sharing names its owner, who can share it.
    const result = await change(account, (options) => accountNotes.note('me').insert({ kind: 'notebook', text: name }, options), true);
    return String(result.ref);
  };
  return {
    notebooks,
    // Whether the account's list is known, even while sharing still loads.
    listed: query.data !== undefined,
    refreshing: query.isFetching,
    refresh: query.refetch,
    // When the account's list last finished a read, with the list or an error.
    readAt: Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
    loading: query.isPending || sharing.isPending,
    // Unlike error, ignores sharing.
    listUnavailable: query.error !== null,
    // Offline with nothing stored, only reconnecting can load the list.
    error: (query.error instanceof NothingStoredError ? null : query.error) ?? sharing.error,
    retry: () => {
      void query.refetch();
      void sharing.refetch();
    },
    create,
  };
}
