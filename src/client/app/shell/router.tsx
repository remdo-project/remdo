import { createBrowserRouter, redirect, redirectDocument } from 'react-router-dom';
import AppFrame from './AppFrame';
import AuthenticatedRoute from './AuthenticatedRoute';
import { devRoutes } from './devRoutes';
import {
  hasConfirmedSignOut,
  hasPendingSignOut,
  resolveSessionGateState,
  resolveSignOutSessionGateState,
  unregisterServiceWorkers,
} from '#client/app/session/client';
import type { SessionGateState } from '#client/app/session/client';
import {
  createPostAuthNextSearch,
  createSignInPath,
  resolvePostAuthPath,
} from '#client/app/session/post-auth-path';
import HomeRoute from './HomeRoute';
import SignOutRoute from '#client/app/session/SignOutRoute';
import OnlineGate from '#client/app/session/OnlineGate';
import DocumentRoute from './DocumentRoute';
import { getCachedCurrentUserBootstrap } from '#client/app/user-data/current-user-bootstrap';
import {
  createDocumentPath,
  parseDocumentRef,
} from '#document-routes';

async function requireAuthenticatedRoute(request: Request): Promise<SessionGateState> {
  const sessionState = await resolveSessionGateState();
  if (sessionState.status !== 'unauthenticated') {
    return sessionState;
  }

  throw redirect(`/${createPostAuthNextSearch(new URL(request.url))}`);
}

function withBootstrapAvailability(sessionState: SessionGateState): SessionGateState {
  if (sessionState.status === 'offline-remembered' && !getCachedCurrentUserBootstrap()) {
    return { status: 'offline-unavailable' };
  }
  return sessionState;
}

async function authenticatedSessionLoader({ request }: { request: Request }) {
  const sessionState = await requireAuthenticatedRoute(request);
  return { sessionState: withBootstrapAvailability(sessionState) };
}

async function homeRouteLoader(request: Request): Promise<{ sessionState: SessionGateState }> {
  const sessionState = await resolveSessionGateState();
  if (sessionState.status === 'unauthenticated') {
    if (!hasPendingSignOut()) {
      // A worker left from an earlier session keeps answering `/` with this
      // page; without it, the server shows signed-out visitors the public home.
      const search = new URL(request.url).search;
      throw redirectDocument(await unregisterServiceWorkers() ? `/${search}` : createSignInPath(search));
    }
    // Logout's own removal may not have finished before the app closed.
    if (hasConfirmedSignOut()) void unregisterServiceWorkers();
    return { sessionState };
  }

  const url = new URL(request.url);
  const search = url.search;
  if (sessionState.status === 'offline-unavailable') {
    return { sessionState };
  }
  const availableSessionState = withBootstrapAvailability(sessionState);
  if (availableSessionState.status === 'offline-unavailable') {
    return { sessionState: availableSessionState };
  }
  const target = resolvePostAuthPath(search, url.origin);

  if (target !== '/') {
    throw redirect(target);
  }
  if (search) {
    throw redirect('/');
  }
  return {
    sessionState,
  };
}

// A signed-out visit stays, since only the route sees whether the URL's fragment holds a link key.
async function documentLoader({ request, params }: {
  request: Request;
  params: { docRef?: string };
}) {
  const url = new URL(request.url);
  const sessionState = await resolveSessionGateState();
  if (sessionState.status === 'offline-unavailable') {
    return { sessionState };
  }

  const parsed = parseDocumentRef(params.docRef);
  if (!parsed) {
    throw redirect(`/${url.search}`);
  }

  const availableSessionState = withBootstrapAvailability(sessionState);
  if (availableSessionState.status === 'offline-unavailable') {
    return { sessionState: availableSessionState };
  }
  const canonicalPath = createDocumentPath(parsed.docId, parsed.noteId);
  if (url.pathname !== canonicalPath) {
    // The request omits the fragment, where a link keeps its key; the window holds it only once it
    // shows the requested page, not before a navigation from another one.
    const hash = location.pathname === url.pathname ? location.hash : '';
    throw redirect(`${canonicalPath}${url.search}${hash}`);
  }

  return { ...parsed, sessionState };
}

const hydrateFallbackElement = <div aria-hidden="true" />;

const appRoutes = [
  {
    path: 'sign-out',
    loader: async () => {
      const sessionState = await resolveSignOutSessionGateState();
      if (sessionState.status === 'unauthenticated') throw redirect('/');
      return { sessionState };
    },
    element: <OnlineGate allowOfflineSession><SignOutRoute /></OnlineGate>,
    hydrateFallbackElement,
  },
  {
    path: '/',
    loader: ({ request }: { request: Request }) => homeRouteLoader(request),
    element: <HomeRoute />,
    hydrateFallbackElement,
  },
  {
    // The service worker stores the app page from this address; a visit to it
    // has no app route to show.
    path: 'app-shell',
    loader: () => redirectDocument('/'),
    element: hydrateFallbackElement,
    hydrateFallbackElement,
  },
  {
    path: 'n/:docRef',
    loader: documentLoader,
    element: <DocumentRoute />,
    hydrateFallbackElement,
  },
  {
    element: <AuthenticatedRoute />,
    loader: authenticatedSessionLoader,
    hydrateFallbackElement,
    children: [
      ...devRoutes,
    ],
  },
];

const routes = [{
  element: <AppFrame />,
  children: appRoutes,
}];

export const router = createBrowserRouter(routes);
