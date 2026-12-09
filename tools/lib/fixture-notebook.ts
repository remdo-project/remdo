import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

export interface FixtureNotebook {
  email: string;
  id?: string;
  name: string;
  readme: string;
  members?: { email: string; role: 'view' | 'edit' }[];
}

/** Create notebooks holding fixture READMEs in one Django process. */
export async function createFixtureNotebooks(notebooks: FixtureNotebook[]): Promise<void> {
  if (notebooks.length === 0) return;
  const creating = execute('./tools/django.sh', ['create_fixture_workspaces']);
  const stdin = creating.child.stdin!;
  // Django failing before it reads would otherwise crash this process with EPIPE; its
  // rejected exit carries the reason instead.
  stdin.on('error', () => {});
  // READMEs together outgrow the size of one command-line argument.
  stdin.end(JSON.stringify(notebooks));
  await creating;
}
