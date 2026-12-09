import { vi } from 'vitest';
import type { NotebookContact, NotebookEntry, NotebookMember, NotebookSharingStatus } from '#client/app/notebook/notebooks/use-notebooks';

export interface TestNotebook {
  id: string;
  text: string;
  /** The owner when another user owns it; null for the signed-in user's own. */
  sharedBy: NotebookContact | null;
  members: NotebookMember[];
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

/**
 * Serves `notebooks` to the signed-in user, as the notes and notebook sharing APIs
 * list them. `share` answers adding a member; an accepted member joins the notebook's list.
 */
export function serveNotebooks(
  notebooks: TestNotebook[],
  share: (notebookId: string, email: string) => Promise<Response> = async () => new Response(null, { status: 404 }),
) {
  const server: { notebooks: TestNotebook[]; search: NoteSearchAnswer } = { notebooks, search: () => noteSearchAnswer([]) };
  const added = vi.fn(async (notebookId: string, email: string) => {
    const response = await share(notebookId, email);
    if (response.ok) {
      const member = await response.clone().json() as NotebookMember;
      const notebook = server.notebooks.find(({ id }) => id === notebookId)!;
      if (!notebook.members.some(({ memberUserId }) => memberUserId === member.memberUserId)) notebook.members = [...notebook.members, member];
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
        children: server.notebooks.map(({ id, text }) => ({ ref: id, kind: 'notebook', text, operations: ['read', 'setText'], version: 'v' })),
      });
    }
    if (pathname === '/api/notebooks') {
      return Response.json(server.notebooks.map(({ id, sharedBy, members }) => ({ id, sharedBy, members })));
    }
    const access = /^\/api\/notebooks\/([^/]+)\/access$/u.exec(pathname);
    if (access) return added(access[1]!, ((await request.json()) as { email: string }).email);
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  return { server, added, fetch };
}

export const testNotebookEntry = (id: string, text: string, sharing: NotebookSharingStatus | null = null): NotebookEntry => ({
  getId: () => id,
  getText: () => text,
  canRename: () => true,
  canShareWith: () => false,
  canDelete: () => true,
  canClone: () => sharing !== null,
  getSharing: () => sharing,
  getMembers: () => [],
  getSharingSuggestions: () => [],
  rename: async () => {},
  delete: async () => {},
  shareWith: async () => { throw new Error('Not shared in this test.'); },
});
