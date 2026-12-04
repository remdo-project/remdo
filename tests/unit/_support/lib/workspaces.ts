import { vi } from 'vitest';
import { writeStoredCurrentUserBootstrap } from '#client/app/user-data/current-user-bootstrap-storage';
import type { WorkspaceContact, WorkspaceEntry, WorkspaceMember, WorkspaceSharingStatus } from '#client/app/workspace/workspaces/use-workspaces';

export interface TestWorkspace {
  id: string;
  text: string;
  /** The owner when another user owns it; null for the signed-in user's own. */
  sharedBy: WorkspaceContact | null;
  members: WorkspaceMember[];
}

/**
 * Serves `workspaces` to a user who can use workspaces, as the notes and workspace sharing APIs
 * list them. `share` answers adding a member; an accepted member joins the workspace's list.
 */
export function serveWorkspaces(
  workspaces: TestWorkspace[],
  share: (workspaceId: string, email: string) => Promise<Response> = async () => new Response(null, { status: 404 }),
) {
  const server = { workspaces };
  writeStoredCurrentUserBootstrap(JSON.stringify({ userId: 'alice', canUseWorkspaces: true }));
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
    const { pathname } = new URL(request.url);
    if (pathname === '/api/config') return Response.json({ csrfCookieName: 'csrftoken' });
    if (pathname === '/api/current-user') return Response.json({ userId: 'alice', canUseWorkspaces: true });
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

/** A listed workspace whose actions do nothing, for views that only read it. */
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
