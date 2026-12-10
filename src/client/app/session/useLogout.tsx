import { revokeLocalPersistenceKeys } from '#collaboration/local-persistence';
import { trace } from '#platform/log';
import type { ReactNode } from 'react';
import { createContext, use, useCallback, useEffect, useEffectEvent, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { resetUserData } from '#client/app/user-data/user-data';
import { forgetAuthenticatedSession } from './client';
import { logoutCurrentUser } from './logout';
import { subscribeToSignOut } from './logout-broadcast';

export const LOGGED_OUT_STATE_KEY = 'loggedOut';

export interface LogoutController {
  /** The departing route must unmount before session revocation starts. */
  signingOut: boolean;
  /** The signed-in account, whose notebooks the sign-out confirmation can name. */
  userId: string | null;
  signOut: () => void;
}

const LogoutContext = createContext<LogoutController | null>(null);

// eslint-disable-next-line react-refresh/only-export-components -- Safe: hook reads context without holding component state.
export function useLogout(): LogoutController {
  const controller = use(LogoutContext);
  if (!controller) {
    throw new Error('Logout context is missing. Wrap the route tree in <LogoutProvider>.');
  }
  return controller;
}

function useLogoutController(userId: string | null): LogoutController {
  const navigate = useNavigate();
  const { key: locationKey } = useLocation();
  // Keep the old route unmounted until navigation commits its replacement.
  const [departingLocationKey, setDepartingLocationKey] = useState<string | null>(null);

  const leaveCurrentRoute = useCallback(() => {
    // eslint-disable-next-line react/dom-no-flush-sync -- Editor cleanup must finish before session revocation starts.
    flushSync(() => setDepartingLocationKey(locationKey));
  }, [locationKey]);

  const signOut = useCallback(async () => {
    leaveCurrentRoute();
    // `logoutCurrentUser` writes the pending-sign-out marker first, so peers
    // tear down while this tab is still healthy.
    await logoutCurrentUser();
    await navigate('/', { replace: true, state: { [LOGGED_OUT_STATE_KEY]: true } });
  }, [leaveCurrentRoute, navigate]);

  const onPeerSignOut = useEffectEvent(() => {
    // Another tab is clearing this origin's storage. Tear the runtime down
    // before a further edit hits a provider whose database is already going away.
    leaveCurrentRoute();
    void revokeLocalPersistenceKeys().catch(() => trace('collab', 'peer offline cache cleanup failed'));
    resetUserData();
    forgetAuthenticatedSession();
    void navigate('/', { replace: true, state: { [LOGGED_OUT_STATE_KEY]: true } });
  });
  useEffect(() => subscribeToSignOut(onPeerSignOut), []);

  return { signingOut: departingLocationKey === locationKey, userId, signOut: () => { void signOut(); } };
}

export function LogoutProvider({ children, userId }: { children: ReactNode; userId: string | null }) {
  const controller = useLogoutController(userId);
  return <LogoutContext value={controller}>{children}</LogoutContext>;
}
