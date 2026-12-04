import { vi } from 'vitest';
import type { WorkspaceContact, WorkspaceEntry, WorkspaceMember, WorkspaceSharingStatus } from '#client/app/workspace/workspaces/use-workspaces';

export interface TestWorkspace {
  id: string;
  text: string;
  /** The owner when another user owns it; null for the signed-in user's own. */
  sharedBy: WorkspaceContact | null;
  members: WorkspaceMember[];
}

/** A note a Read with a query matches, under `ancestors` in its workspace's README. */
export interface TestNoteMatch {
  ref: string;
  text: string;
  workspace: { id: string; text: string };
  ancestors?: { ref: string; text: string }[];
}

type NoteSearchAnswer = (params: URLSearchParams) => Response | Promise<Response>;

const outlineNote = (ref: string, text: string, fields: object = {}) => ({
  ref, kind: 'outlineNote', text: `- ${text}`, operations: ['read'], version: 'v',
  marker: { kind: 'bullet', number: null, headingLevel: null, checkbox: false },
  checked: false, name: null, runs: [{ kind: 'text', text, marks: [] }], ...fields,
});

/** The account root a Read with a query answers with, each match on its own branch. */
export function noteSearchAnswer(matches: TestNoteMatch[], moreMatches = false) {
  return Response.json({
    ref: 'me', kind: 'account', text: 'alice@example.test', operations: ['read'], moreMatches,
    children: matches.map(({ ref, text, workspace, ancestors = [] }) => {
      let note: object = outlineNote(ref, text, { matched: true, outlineChildCount: 0, children: [] });
      for (const ancestor of ancestors.toReversed()) note = outlineNote(ancestor.ref, ancestor.text, { children: [note] });
      const readme = { ref: `${workspace.id}/README.md`, kind: 'document', text: 'README', operations: ['read'], version: 'v', children: [note] };
      return { ref: workspace.id, kind: 'workspace', text: workspace.text, operations: ['read'], version: 'v', children: [readme] };
    }),
  });
}

/** Answers each Read with a query, and nothing else, with `answer`. */
export function stubNoteSearch(answer: NoteSearchAnswer) {
  const fetch = vi.fn(async (request: Request) => {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/api/notes/me' && searchParams.has('query')) return answer(searchParams);
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

/**
 * Serves `workspaces` to the signed-in user, as the notes and workspace sharing APIs
 * list them. `share` answers adding a member; an accepted member joins the workspace's list.
 */
export function serveWorkspaces(
  workspaces: TestWorkspace[],
  share: (workspaceId: string, email: string) => Promise<Response> = async () => new Response(null, { status: 404 }),
) {
  const server: { workspaces: TestWorkspace[]; search: NoteSearchAnswer } = { workspaces, search: () => noteSearchAnswer([]) };
  const added = vi.fn(async (workspaceId: string, email: string) => {
    const response = await share(workspaceId, email);
    if (response.ok) {
      const member = await response.clone().json() as WorkspaceMember;
      const workspace = server.workspaces.find(({ id }) => id === workspaceId)!;
      if (!workspace.members.some(({ memberUserId }) => memberUserId === member.memberUserId)) workspace.members = [...workspace.members, member];
    }
    return response;
  });
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/api/config') return Response.json({ csrfCookieName: 'csrftoken' });
    if (pathname === '/api/notes/me' && searchParams.has('query')) return server.search(searchParams);
    if (pathname === '/api/notes/me') {
      return Response.json({
        ref: 'me', kind: 'account', text: 'alice@example.test', operations: ['read', 'insert'],
        children: server.workspaces.map(({ id, text }) => ({ ref: id, kind: 'workspace', text, operations: ['read', 'setText'], version: 'v' })),
      });
    }
    if (pathname === '/api/workspaces') {
      return Response.json(server.workspaces.map(({ id, sharedBy, members }) => ({ id, sharedBy, members })));
    }
    const access = /^\/api\/workspaces\/([^/]+)\/access$/u.exec(pathname);
    if (access) return added(access[1]!, ((await request.json()) as { email: string }).email);
    return new Response(null, { status: 404 });
  }));
  return { server, added };
}

export const testWorkspaceEntry = (id: string, text: string, sharing: WorkspaceSharingStatus | null = null): WorkspaceEntry => ({
  kind: 'workspace',
  getId: () => id,
  getText: () => text,
  canRename: () => true,
  canShareWith: () => false,
  canDelete: () => true,
  getSharing: () => sharing,
  getMembers: () => [],
  getSharingSuggestions: () => [],
  rename: async () => {},
  delete: async () => {},
  shareWith: async () => { throw new Error('Not shared in this test.'); },
});
