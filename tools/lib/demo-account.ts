import type { components } from '#platform/http/api-schema';

type Config = components['schemas']['Config'];
type NotebookSharing = components['schemas']['NotebookSharing'];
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
  deleted: number;
  sharedRemaining: number;
}

/** Deletes the account's own notebooks, then creates one empty notebook named `emptyNotebook` unless it is false. */
export async function resetDemoAccount(
  origin: string,
  account: DemoAccount,
  { emptyNotebook = 'New Document' }: { emptyNotebook?: string | false } = {},
): Promise<DemoReset> {
  const session = new Session(origin);
  await session.refreshCsrfToken();
  await session.request('POST', '/api/auth/browser/v1/auth/login', account);
  await session.refreshCsrfToken();

  const notebooks = await (await session.request('GET', '/api/notebooks')).json() as NotebookSharing[];
  const owned = notebooks.filter((notebook) => notebook.sharedBy === null);
  // A call changes one source, and each notebook is its own source, as is the account root.
  for (const notebook of owned) await session.call([{ op: 'delete', target: notebook.id, withChildren: true }]);
  if (emptyNotebook !== false) await session.call([{ op: 'insert', parent: 'me', kind: 'notebook', text: emptyNotebook }]);
  return { deleted: owned.length, sharedRemaining: notebooks.length - owned.length };
}
