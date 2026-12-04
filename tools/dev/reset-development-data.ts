import { buildFixtureState } from '#tests-common/markdown-fixture';
import { resetDevelopmentUsers } from '../lib/django-user';
import { createFixtureDocuments } from '../lib/fixture-document';
import { createFixtureWorkspaces } from '../lib/fixture-workspace';
import type { FixtureWorkspace } from '../lib/fixture-workspace';
import STABLE_AUTH_USERS from '../../backend/fixtures/development-users.json';

/** The fixture Admin shares with User, so a workspace shared with you can be tried. */
const SHARED_FIXTURE = 'tree';

export async function resetDevelopmentData(markdown: ReadonlyMap<string, string>) {
  const users = Object.values(STABLE_AUTH_USERS);
  await resetDevelopmentUsers();
  const states = Array.from(markdown, ([name, text]) => [name, buildFixtureState(text)] as const);
  const documents = users.flatMap((user) => states.map(([name, content]) => ({
    email: user.email,
    title: `fixture: ${name}`,
    content,
  })));
  await createFixtureDocuments(documents);
  const workspaces: FixtureWorkspace[] = users.flatMap((user) => Array.from(markdown, ([name, readme]) => ({
    email: user.email,
    name: `fixture: ${name}`,
    readme,
  })));
  const shared = markdown.get(SHARED_FIXTURE);
  if (shared !== undefined) {
    workspaces.push({
      email: STABLE_AUTH_USERS.admin.email,
      name: `shared fixture: ${SHARED_FIXTURE}`,
      readme: shared,
      members: [STABLE_AUTH_USERS.user.email],
    });
  }
  await createFixtureWorkspaces(workspaces);
  return { documentCount: documents.length, workspaceCount: workspaces.length, userCount: users.length };
}
