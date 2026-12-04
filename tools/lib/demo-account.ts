import type { components } from '#platform/http/api-schema';

type Config = components['schemas']['Config'];
type WorkspaceSharing = components['schemas']['WorkspaceSharing'];
type CallResult = components['schemas']['CallResult'];
type OperationRequest = components['schemas']['OperationRequest'];

export interface DemoAccount {
  email: string;
  password: string;
}

// Render services, the HTTPS targets, name the account after their public host;
// other instances use the fixed deployment-account domain.
export function demoAccount(origin: string, password: string): DemoAccount {
  const url = new URL(origin);
  const domain = url.protocol === 'https:' ? url.hostname : 'example.test';
  return { email: `user@${domain}`, password };
}

class Session {
  private readonly cookies = new Map<string, string>();
  private csrfToken = '';

  constructor(private readonly origin: string) {}

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    const response = await fetch(new URL(path, this.origin), {
      method,
      headers: {
        Cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
        // Django's HTTPS CSRF check requires a same-origin Origin or Referer.
        Origin: this.origin,
        'X-CSRFToken': this.csrfToken,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ''] = cookie.split(';');
      const separator = pair.indexOf('=');
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    if (!response.ok) {
      throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
    }
    return response;
  }

  async refreshCsrfToken(): Promise<void> {
    this.csrfToken = (await (await this.request('GET', '/api/config')).json() as Config).csrfToken;
  }

  async call(operations: OperationRequest[]): Promise<CallResult> {
    return await (await this.request('POST', '/api/notes', { operations, expected: {}, dryRun: false })).json() as CallResult;
  }
}

export interface DemoReset {
  workspaceId?: string;
  deleted: number;
  sharedRemaining: number;
}

/** Deletes the account's own workspaces, then creates one empty workspace named `emptyWorkspace` unless it is false. */
export async function resetDemoAccount(
  origin: string,
  account: DemoAccount,
  { emptyWorkspace = 'New Document' }: { emptyWorkspace?: string | false } = {},
): Promise<DemoReset> {
  const session = new Session(origin);
  await session.refreshCsrfToken();
  await session.request('POST', '/api/auth/browser/v1/auth/login', account);
  await session.refreshCsrfToken();

  const workspaces = await (await session.request('GET', '/api/workspaces')).json() as WorkspaceSharing[];
  const owned = workspaces.filter((workspace) => workspace.sharedBy === null);
  if (owned.length > 0) {
    await session.call(owned.map((workspace) => ({ op: 'delete', target: workspace.id, withChildren: true })));
  }
  const workspaceId = emptyWorkspace === false
    ? undefined
    : String((await session.call([{ op: 'insert', parent: 'me', kind: 'workspace', text: emptyWorkspace }])).results[0]!.ref);
  return { workspaceId, deleted: owned.length, sharedRemaining: workspaces.length - owned.length };
}
