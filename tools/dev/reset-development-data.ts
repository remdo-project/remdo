import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { SerializedEditorState } from 'lexical';
import { resetDevelopmentUsers } from '../lib/django-user';
import { createFixtureDocuments } from '../lib/fixture-document';
import STABLE_AUTH_USERS from '../../backend/fixtures/development-users.json';

const execute = promisify(execFile);

interface FixtureWorkspace {
  email: string;
  name: string;
  readme: string;
  members?: string[];
}
/** The fixture Admin shares with User, so a workspace shared with you can be tried. */
const SHARED_FIXTURE = 'tree';

export async function resetDevelopmentData(
  fixtures: ReadonlyMap<string, SerializedEditorState>,
  markdown: ReadonlyMap<string, string>,
) {
  const users = Object.values(STABLE_AUTH_USERS);
  await resetDevelopmentUsers();
  const documents = users.flatMap((user) => Array.from(fixtures, ([name, content]) => ({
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
  if (workspaces.length > 0) {
    const creating = execute('./tools/django.sh', ['create_fixture_workspaces']);
    creating.child.stdin!.end(JSON.stringify(workspaces));
    await creating;
  }
  return { documentCount: documents.length, workspaceCount: workspaces.length, userCount: users.length };
}
