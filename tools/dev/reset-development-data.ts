import { resetDevelopmentUsers } from '../lib/django-user';
import { createFixtureNotebooks } from '../lib/fixture-notebook';
import type { FixtureNotebook } from '../lib/fixture-notebook';
import STABLE_AUTH_USERS from '../../backend/fixtures/development-users.json';

const SHARED_FIXTURE = 'tree';
const { admin, user, guest } = STABLE_AUTH_USERS;

/** One notebook per sharing case, named for it, so each can be tried at once. */
const SHARED_NOTEBOOKS: Omit<FixtureNotebook, 'readme'>[] = [
  {
    email: admin.email,
    name: 'shared: user can edit, guest can view',
    members: [{ email: user.email, role: 'edit' }, { email: guest.email, role: 'view' }],
  },
  { email: admin.email, name: 'shared: user can view', members: [{ email: user.email, role: 'view' }] },
  { email: user.email, name: 'shared: admin can view', members: [{ email: admin.email, role: 'view' }] },
];

export async function resetDevelopmentData(markdown: ReadonlyMap<string, string>) {
  const users = Object.values(STABLE_AUTH_USERS);
  await resetDevelopmentUsers();
  const notebooks: FixtureNotebook[] = users.flatMap((user) => Array.from(markdown, ([name, readme]) => ({
    email: user.email,
    name: `fixture: ${name}`,
    readme,
  })));
  notebooks.push(...SHARED_NOTEBOOKS.map((shared) => ({ ...shared, readme: markdown.get(SHARED_FIXTURE)! })));
  await createFixtureNotebooks(notebooks);
  return { notebookCount: notebooks.length, userCount: users.length };
}
