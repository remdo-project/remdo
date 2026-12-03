import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { getCachedCurrentUserBootstrap } from '#client/app/user-data/current-user-bootstrap';
import { NOTES_QUERY_KEY } from '#client/app/user-data/stored-user-data';
import { api, requireData } from '#platform/http/api-client';
import type { components } from '#platform/http/api-schema';
import { callNotes, readNote } from './notes-api';
import type { NoteOperation, NoteRead } from './notes-api';

const ACCOUNT_QUERY = [...NOTES_QUERY_KEY, 'me'] as const;
// Under the notes key, so the account's change notice rereads it with the list.
const SHARING_QUERY = [...NOTES_QUERY_KEY, 'sharing'] as const;
/** Mirrors WORKSPACE_NAME_MAX_LENGTH in backend/workspaces/models.py. */
export const WORKSPACE_NAME_MAX_LENGTH = 200;

type WorkspaceSharing = components['schemas']['WorkspaceSharing'];
export type WorkspaceMember = components['schemas']['WorkspaceMember'];
export type WorkspaceContact = components['schemas']['DocumentContact'];
export type WorkspaceSharingStatus = 'private' | 'shared-by-you' | 'shared-with-you';

/** A workspace as Home lists it: rows, menus and dialogs treat it like a document. */
export interface WorkspaceEntry {
  readonly kind: 'workspace';
  getId: () => string;
  getText: () => string;
  canRename: () => boolean;
  /** Whether the user owns the workspace, so can add members; false until sharing loads. */
  canShareWith: () => boolean;
  canDelete: () => boolean;
  /** Who else has access, from the user's side; null until sharing loads. */
  getSharing: () => WorkspaceSharingStatus | null;
  /** The members, in the order they were added; listed for the owner only. */
  getMembers: () => readonly WorkspaceMember[];
  /** People to suggest as members, from the user's other workspaces. */
  getSharingSuggestions: () => readonly WorkspaceContact[];
  rename: (name: string) => Promise<void>;
  delete: () => Promise<void>;
  shareWith: (email: string) => Promise<WorkspaceMember>;
}

export function isWorkspaceEntry(entry: object): entry is WorkspaceEntry {
  return 'kind' in entry && entry.kind === 'workspace';
}

const readAccount = (signal?: AbortSignal) => readNote('me', { depth: 1 }, signal);
const readSharing = async (signal?: AbortSignal) => requireData(await api.GET('/api/workspaces', { signal }));

// The list is read outside the query, which a notice's reread could cancel and resolve with
// the old list, so a change resolves only once the list reflects it.
async function confirm(client: QueryClient, queryKey: readonly unknown[], read: () => Promise<unknown>) {
  await client.cancelQueries({ queryKey });
  const landed = () => client.getQueryState(queryKey)?.dataUpdatedAt;
  const before = landed();
  try {
    const list = await read();
    // A query read landing meanwhile started after the change, so it is at least as new.
    if (landed() === before) client.setQueryData(queryKey, list);
  } catch {
    // A failed reread must not turn the change's outcome into a failure.
    void client.invalidateQueries({ queryKey });
  }
}

async function change(client: QueryClient, operation: NoteOperation, alsoSharing = false) {
  try {
    return await callNotes([operation]);
  } finally {
    await Promise.all([
      confirm(client, ACCOUNT_QUERY, readAccount),
      alsoSharing && confirm(client, SHARING_QUERY, readSharing),
    ]);
  }
}

async function share(client: QueryClient, workspaceId: string, email: string): Promise<WorkspaceMember> {
  const result = await api.POST('/api/workspaces/{workspace_id}/access', {
    params: { path: { workspace_id: workspaceId } }, body: { email },
  });
  if (result.response.status === 404) throw new Error('This workspace is no longer available.');
  if (result.response.status === 429) throw new Error('Too many attempts. Try again later.');
  if (result.response.status === 400) {
    throw new Error(result.error?.email?.[0] ?? 'That email was rejected. Check the address and try again.');
  }
  const member = requireData(result);
  await confirm(client, SHARING_QUERY, readSharing);
  return member;
}

/** Members of the user's workspaces, then owners of workspaces shared with them, each by name. */
function sharingSuggestions(listed: readonly WorkspaceSharing[], sharing: WorkspaceSharing) {
  const excluded = new Set(sharing.members.map(({ memberUserId }) => memberUserId));
  const contacts = new Map<string, { contact: WorkspaceContact; outgoing: boolean }>();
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

function sharingStatus(sharing: WorkspaceSharing | undefined): WorkspaceSharingStatus | null {
  if (!sharing) return null;
  if (sharing.sharedBy) return 'shared-with-you';
  return sharing.members.length > 0 ? 'shared-by-you' : 'private';
}

function workspaceEntry(
  client: QueryClient,
  workspace: NoteRead,
  listed: readonly WorkspaceSharing[],
  sharing: WorkspaceSharing | undefined,
): WorkspaceEntry {
  const { ref, text, operations } = workspace;
  const owned = sharing?.sharedBy === null;
  let suggestions: readonly WorkspaceContact[] | undefined;
  return {
    kind: 'workspace',
    getId: () => ref,
    getText: () => text,
    canRename: () => operations.includes('setText'),
    canShareWith: () => owned,
    canDelete: () => operations.includes('delete'),
    getSharing: () => sharingStatus(sharing),
    getMembers: () => sharing?.members ?? [],
    getSharingSuggestions: () => sharing && owned ? suggestions ??= sharingSuggestions(listed, sharing) : [],
    rename: async (name) => { await change(client, { op: 'setText', target: ref, text: name }); },
    delete: async () => { await change(client, { op: 'delete', target: ref, withChildren: true }); },
    shareWith: (email) => share(client, ref, email),
  };
}

/**
 * The account's workspaces, empty for an account without workspace access, which the
 * current-user bootstrap reports. The account's change notice keeps them current.
 */
export function useWorkspaces() {
  const client = useQueryClient();
  // Read each render: the bootstrap that reports access can land after Home mounts.
  const enabled = getCachedCurrentUserBootstrap()?.canUseWorkspaces === true;
  const query = useQuery({ queryKey: ACCOUNT_QUERY, enabled, queryFn: ({ signal }) => readAccount(signal) });
  const sharing = useQuery({ queryKey: SHARING_QUERY, enabled, queryFn: ({ signal }) => readSharing(signal) });
  const workspaces = useMemo(() => {
    const listed = sharing.data ?? [];
    const byId = new Map(listed.map((entry) => [entry.id, entry]));
    return query.data?.children?.map((workspace) => workspaceEntry(client, workspace, listed, byId.get(workspace.ref))) ?? [];
  }, [client, query.data, sharing.data]);
  const create = async (name: string) => {
    // The new workspace's sharing names its owner, who can share it.
    const result = await change(client, { op: 'insert', parent: 'me', kind: 'workspace', text: name }, true);
    return String(result.results[0]?.ref);
  };
  return {
    workspaces,
    enabled,
    loading: enabled && (query.isPending || sharing.isPending),
    error: query.error ?? sharing.error,
    retry: () => { void query.refetch(); void sharing.refetch(); },
    create,
  };
}
