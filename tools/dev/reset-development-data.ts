import { resetDevelopmentUsers } from '../lib/django-user';
import { createFixtureWorkspaces } from '../lib/fixture-workspace';
import type { FixtureWorkspace } from '../lib/fixture-workspace';
import STABLE_AUTH_USERS from '../../backend/fixtures/development-users.json';

/** The fixture Admin shares with User, so a workspace shared with you can be tried. */
const SHARED_FIXTURE = 'tree';

export async function resetDevelopmentData(markdown: ReadonlyMap<string, string>) {
  const users = Object.values(STABLE_AUTH_USERS);
  await resetDevelopmentUsers();
  const workspaces: FixtureWorkspace[] = users.flatMap((user) => Array.from(markdown, ([name, readme]) => ({
    email: user.email,
    name: `fixture: ${name}`,
    readme,
  })));
  workspaces.push({
    email: STABLE_AUTH_USERS.admin.email,
    name: `shared fixture: ${SHARED_FIXTURE}`,
    readme: markdown.get(SHARED_FIXTURE)!,
    members: [STABLE_AUTH_USERS.user.email],
  });
  await createFixtureWorkspaces(workspaces);
  return { workspaceCount: workspaces.length, userCount: users.length };
}
