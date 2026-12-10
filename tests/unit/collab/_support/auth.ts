import WebSocket from 'ws';
import { config } from '#config';
import { request as playwrightRequest } from 'playwright';
import { resolveApiServerOrigin } from '#platform/net/origins';
import { TEST_AUTH_ACCOUNT } from '#tests-common/auth-account';
import { authenticateDjangoTestUser } from '#tests-common/django-auth';
import { provisionDjangoUser } from '#tools/django-user';

interface CollabTestAuthentication {
  cookie: string;
  csrfToken: string;
}

type AuthAccount = Parameters<typeof provisionDjangoUser>[0];

let authenticationPromise: Promise<CollabTestAuthentication> | null = null;

function toApiUrl(pathname: string): string {
  return `${resolveApiServerOrigin()}${pathname}`;
}

let provisioningPromise: Promise<void> | null = null;

export async function ensureCollabTestUser(): Promise<void> {
  provisioningPromise ??= provisionDjangoUser(TEST_AUTH_ACCOUNT).catch((error: unknown) => {
    provisioningPromise = null;
    throw error;
  });
  return provisioningPromise;
}

async function signInTestUser(account: AuthAccount = TEST_AUTH_ACCOUNT): Promise<CollabTestAuthentication> {
  if (account === TEST_AUTH_ACCOUNT) await ensureCollabTestUser();
  else await provisionDjangoUser(account);
  const request = await playwrightRequest.newContext();
  try {
    const csrfToken = await authenticateDjangoTestUser(request, resolveApiServerOrigin(), account);
    const { cookies } = await request.storageState();
    return { cookie: cookies.map(({ name, value }) => `${name}=${value}`).join('; '), csrfToken };
  } finally {
    await request.dispose();
  }
}

export async function getCollabTestAuthentication(account?: AuthAccount): Promise<CollabTestAuthentication> {
  if (account) return signInTestUser(account);
  authenticationPromise ??= signInTestUser().catch((error: unknown) => {
    authenticationPromise = null;
    throw error;
  });
  return authenticationPromise;
}

export function withTestAuthentication(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  authentication: CollabTestAuthentication,
): Request {
  const request = typeof input === 'string'
    ? new Request(new URL(input, toApiUrl('/')), init)
    : new Request(input, init);
  const url = new URL(request.url);
  const apiOrigin = new URL(toApiUrl('/')).origin;
  // The app's API client calls its page's origin, where the browser gateway would route /api.
  const fromPage = 'location' in globalThis && url.origin === globalThis.location.origin;
  if ((url.origin !== apiOrigin && !fromPage) || !url.pathname.startsWith('/api/')) {
    return request;
  }
  const headers = new Headers(request.headers);
  headers.set('cookie', authentication.cookie);
  headers.set('X-CSRFToken', authentication.csrfToken);
  if (!fromPage) return new Request(request, { headers });
  const forwarded: RequestInit & { duplex: 'half' } = {
    method: request.method, headers, body: request.body, signal: request.signal, duplex: 'half',
  };
  return new Request(toApiUrl(url.pathname + url.search), forwarded);
}

// Sign-ins nest, as a test's own inside the setup's, and the latest one is the account requests use.
const signedIn: CollabTestAuthentication[] = [];
let restoreGlobals: (() => void) | null = null;

function installGlobals(): () => void {
  const current = () => signedIn.at(-1)!;
  const originalWebSocket = globalThis.WebSocket;
  // Built on `ws`: collab tests never sync over the test environment's native WebSocket.
  class AuthenticatedWebSocket extends WebSocket {
    constructor(url: string | URL) {
      super(url, { headers: { Cookie: current().cookie, Origin: config.env.APP_ORIGIN } });
    }
  }
  globalThis.WebSocket = AuthenticatedWebSocket as unknown as typeof globalThis.WebSocket;
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => originalFetch(withTestAuthentication(input, init, current()));
  return () => { globalThis.fetch = originalFetch; globalThis.WebSocket = originalWebSocket; };
}

export async function installAuthenticatedApiFetch(account?: AuthAccount): Promise<() => void> {
  const authentication = await getCollabTestAuthentication(account);
  signedIn.push(authentication);
  restoreGlobals ??= installGlobals();
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    signedIn.splice(signedIn.lastIndexOf(authentication), 1);
    if (signedIn.length === 0) {
      restoreGlobals?.();
      restoreGlobals = null;
    }
  };
}
