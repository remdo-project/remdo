import { vi } from 'vitest';
import type { AppAccess } from '#client/app/notebook/notebooks/use-notebook-access';
import type { LinkRole, MemberRole, NotebookContact, NotebookEntry, NotebookLink, NotebookMember, NotebookSharingStatus } from '#client/app/notebook/notebooks/use-notebooks';

export interface TestNotebook {
  id: string;
  text: string;
  /** The owner when another user owns it; null for the signed-in user's own. */
  sharedBy: NotebookContact | null;
  members: NotebookMember[];
  /** The signed-in user's role in another user's notebook; Can edit unless given. */
  role?: MemberRole;
  /** The signed-in user's own notebook's link; No access unless given. */
  link?: NotebookLink;
}

/** A note a Read with a query matches, under `ancestors` in its notebook's README. */
export interface TestNoteMatch {
  ref: string;
  text: string;
  notebook: { id: string; text: string };
  ancestors?: { ref: string; text: string }[];
}

export type NoteSearchAnswer = (params: URLSearchParams) => Response | Promise<Response>;

/** An outline note as a Read with runs returns it, with a bullet marker. */
export const outlineNote = (ref: string, text: string, fields: object = {}) => ({
  ref, kind: 'outlineNote', text: `- ${text}`, operations: ['read'], version: 'v',
  marker: { kind: 'bullet', number: null, headingLevel: null, checkbox: false },
  checked: false, name: null, runs: [{ kind: 'text', text, marks: [] }], ...fields,
});

/** The account root a Read with a query answers with, each match on its own branch. */
export function noteSearchAnswer(matches: TestNoteMatch[], moreMatches = false) {
  return Response.json({
    ref: 'me', kind: 'account', text: 'alice@example.test', operations: ['read'], moreMatches,
    children: matches.map(({ ref, text, notebook, ancestors = [] }) => {
      let note: object = outlineNote(ref, text, { matched: true, outlineChildCount: 0, children: [] });
      for (const ancestor of ancestors.toReversed()) note = outlineNote(ancestor.ref, ancestor.text, { children: [note] });
      const readme = { ref: `${notebook.id}/README.md`, kind: 'document', text: 'README', operations: ['read'], version: 'v', children: [note] };
      return { ref: notebook.id, kind: 'notebook', text: notebook.text, operations: ['read'], version: 'v', children: [readme] };
    }),
  });
}

const NO_LINK: NotebookLink = { role: 'none', key: null };

/**
 * Serves `notebooks` to the signed-in user, as the notes and notebook sharing APIs
 * list them. `share` answers adding a member; an accepted member joins the notebook's list,
 * and removing one takes them off it.
 * `server.apps` is what apps can do in every notebook, which setting a role changes.
 */
export function serveNotebooks(
  notebooks: TestNotebook[],
  share: (notebookId: string, email: string, role: MemberRole) => Promise<Response> = async () => new Response(null, { status: 404 }),
) {
  const server: { notebooks: TestNotebook[]; search: NoteSearchAnswer; apps: AppAccess } = {
    notebooks,
    search: () => noteSearchAnswer([]),
    apps: { allNotebooks: true, role: 'edit', roles: [], apps: [] },
  };
  let keys = 0;
  const added = vi.fn(async (notebookId: string, email: string, role: MemberRole) => {
    const response = await share(notebookId, email, role);
    if (response.ok) {
      const member = await response.clone().json() as NotebookMember;
      const notebook = server.notebooks.find(({ id }) => id === notebookId)!;
      const index = notebook.members.findIndex(({ memberUserId }) => memberUserId === member.memberUserId);
      notebook.members = index < 0 ? [...notebook.members, member] : notebook.members.with(index, member);
    }
    return response;
  });
  const fetch = vi.fn(async (request: Request) => {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/api/config') return Response.json({ csrfCookieName: 'csrftoken' });
    if (pathname === '/api/notes/me' && searchParams.has('query')) return server.search(searchParams);
    if (pathname === '/api/notes/me') {
      return Response.json({
        ref: 'me', kind: 'account', text: 'alice@example.test', operations: ['read', 'insert'],
        children: server.notebooks.map(({ id, text, role }) => ({
          ref: id, kind: 'notebook', text, operations: role === 'view' ? ['read'] : ['read', 'setText'], version: 'v',
        })),
      });
    }
    if (pathname === '/api/notebooks') {
      return Response.json(server.notebooks.map(({ id, sharedBy, members, role = 'edit', link = NO_LINK }) => ({
        id, sharedBy, members, role: sharedBy ? role : 'owner', link: sharedBy ? null : link,
      })));
    }
    const link = /^\/api\/notebooks\/([^/]+)\/link$/u.exec(pathname);
    if (link) {
      const notebook = server.notebooks.find(({ id }) => id === link[1])!;
      const current = notebook.link ?? NO_LINK;
      const issued = { role: 'view', key: `key-${++keys}` } as const;
      if (request.method === 'POST') notebook.link = issued;
      else {
        const { role } = await request.json() as { role: LinkRole };
        notebook.link = role === 'none' ? NO_LINK : current.key ? current : issued;
      }
      return Response.json(notebook.link);
    }
    const member = /^\/api\/notebooks\/([^/]+)\/members\/([^/]+)$/u.exec(pathname);
    if (member && request.method === 'DELETE') {
      const notebook = server.notebooks.find(({ id }) => id === member[1])!;
      notebook.members = notebook.members.filter(({ memberUserId }) => memberUserId !== member[2]);
      return new Response(null, { status: 204 });
    }
    const access = /^\/api\/notebooks\/([^/]+)\/access$/u.exec(pathname);
    if (access) {
      const { email, role } = await request.json() as { email: string; role: MemberRole };
      return added(access[1]!, email, role);
    }
    if (/^\/api\/notebooks\/[^/]+\/tokens$/u.test(pathname)) return Response.json([]);
    if (/^\/api\/notebooks\/[^/]+\/apps$/u.test(pathname)) {
      if (request.method === 'POST') server.apps = { ...server.apps, ...await request.json() as Pick<AppAccess, 'role'> };
      return Response.json(server.apps);
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  return { server, added, fetch };
}

export const testNotebookEntry = (id: string, text: string, sharing: NotebookSharingStatus | null = null): NotebookEntry => ({
  getId: () => id,
  getText: () => text,
  canRename: () => true,
  canEdit: () => true,
  canShareWith: () => false,
  canDelete: () => true,
  canClone: () => sharing !== null,
  getSharing: () => sharing,
  getRole: () => null,
  getMembers: () => [],
  getSharingSuggestions: () => [],
  rename: async () => {},
  delete: async () => {},
  shareWith: async () => { throw new Error('Not shared in this test.'); },
  removeMember: async () => { throw new Error('Not shared in this test.'); },
  getLink: () => null,
  setLinkRole: async () => { throw new Error('Not linked in this test.'); },
  resetLink: async () => { throw new Error('Not linked in this test.'); },
});
