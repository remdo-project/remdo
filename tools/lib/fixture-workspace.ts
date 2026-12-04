import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

export interface FixtureWorkspace {
  email: string;
  name: string;
  readme: string;
  members?: string[];
}

/** Create workspaces holding fixture READMEs in one Django process. */
export async function createFixtureWorkspaces(workspaces: FixtureWorkspace[]): Promise<void> {
  if (workspaces.length === 0) return;
  const creating = execute('./tools/django.sh', ['create_fixture_workspaces']);
  // READMEs together outgrow the size of one command-line argument.
  creating.child.stdin!.end(JSON.stringify(workspaces));
  await creating;
}
