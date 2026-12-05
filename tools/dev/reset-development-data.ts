import { resetDevelopmentUsers } from '../lib/django-user';
import { createFixtureNotebooks } from '../lib/fixture-notebook';
import type { FixtureNotebook } from '../lib/fixture-notebook';
import STABLE_AUTH_USERS from '../../backend/fixtures/development-users.json';

/** The fixture Admin shares with User, so a notebook shared with you can be tried. */
const SHARED_FIXTURE = 'tree';

export async function resetDevelopmentData(markdown: ReadonlyMap<string, string>) {
  const users = Object.values(STABLE_AUTH_USERS);
  await resetDevelopmentUsers();
  const notebooks: FixtureNotebook[] = users.flatMap((user) => Array.from(markdown, ([name, readme]) => ({
    email: user.email,
    name: `fixture: ${name}`,
    readme,
  })));
  notebooks.push({
    email: STABLE_AUTH_USERS.admin.email,
    name: `shared fixture: ${SHARED_FIXTURE}`,
    readme: markdown.get(SHARED_FIXTURE)!,
    members: [STABLE_AUTH_USERS.user.email],
  });
  await createFixtureNotebooks(notebooks);
  return { notebookCount: notebooks.length, userCount: users.length };
}
