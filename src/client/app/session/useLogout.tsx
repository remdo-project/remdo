import { revokeLocalPersistenceKeys } from '#collaboration/local-persistence';
import { trace } from '#platform/log';
import type { ReactNode } from 'react';
import { createContext, use, useCallback, useEffect, useEffectEvent, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { resetUserData } from '#client/app/user-data/user-data';
import { readStoredNotebookList } from '#client/app/user-data/current-user-bootstrap-storage';
import { notebookOfRoom } from '#platform/net/notebook-room';
import { createDocumentPath } from '#document-routes';
import { normalizeDocumentId } from '#domain/documents/ids';
import { hasSaveRefusals, hasUnsyncedLocalChanges, refusedRooms } from '#collaboration/unsynced-local-changes';
import type { LogoutLoss } from '#client/ui/UnsyncedLogoutDialog';
import { forgetAuthenticatedSession } from './client';
import { logoutCurrentUser } from './logout';
import { subscribeToSignOut } from './logout-broadcast';

export const LOGGED_OUT_STATE_KEY = 'loggedOut';

export interface LogoutController {
  /** The departing route must unmount before session revocation starts. */
  signingOut: boolean;
  /** The local edits the user would discard by signing out. */
  pendingLoss: LogoutLoss | null;
  /** Starts logout, or asks for confirmation when local edits would be lost. */
  requestLogout: () => void;
  confirmLogout: () => void;
  cancelLogout: () => void;
}

const LogoutContext = createContext<LogoutController | null>(null);

/**
 * Logout has one owner. The confirm lives in the controller's state and renders
 * in one place, so a caller cannot reach a confirm that nothing displays.
 */
// eslint-disable-next-line react-refresh/only-export-components -- Safe: hook reads context without holding component state.
export function useLogout(): LogoutController {
  const controller = use(LogoutContext);
  if (!controller) {
    throw new Error('Logout context is missing. Wrap the route tree in <LogoutProvider>.');
  }
  return controller;
}

function localEditsAtRisk(userId: string | null): LogoutLoss | null {
  const unacknowledged = hasUnsyncedLocalChanges();
  const refused = hasSaveRefusals();
  if (!unacknowledged && !refused) return null;
  const rooms = userId ? refusedRooms(userId) : [];
  const list = userId && rooms.length ? readStoredNotebookList(userId)?.children : undefined;
  const notebooks = rooms.flatMap(room => {
    const id = normalizeDocumentId(notebookOfRoom(room));
    return id ? [{ href: createDocumentPath(id), name: list?.find(note => note.ref === id)?.text ?? id }] : [];
  });
  return { unacknowledged, refused, notebooks };
}

function useLogoutController(userId: string | null): LogoutController {
  const navigate = useNavigate();
  const { key: locationKey } = useLocation();
  // Keep the old route unmounted until navigation commits its replacement.
  const [departingLocationKey, setDepartingLocationKey] = useState<string | null>(null);
  const [pendingLoss, setPendingLoss] = useState<LogoutLoss | null>(null);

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

  const requestLogout = useCallback(() => {
    const loss = localEditsAtRisk(userId);
    if (loss) {
      setPendingLoss(loss);
      return;
    }
    void signOut();
  }, [signOut, userId]);

  const confirmLogout = useCallback(() => {
    setPendingLoss(null);
    void signOut();
  }, [signOut]);

  const cancelLogout = useCallback(() => {
    setPendingLoss(null);
  }, []);

  // A notebook may finish saving in another tab while the warning is open.
  const warningOpen = pendingLoss !== null;
  useEffect(() => {
    if (!warningOpen) return;
    const refresh = () => setPendingLoss(localEditsAtRisk(userId));
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [warningOpen, userId]);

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

  return { signingOut: departingLocationKey === locationKey, pendingLoss, requestLogout, confirmLogout, cancelLogout };
}

export function LogoutProvider({ children, userId }: { children: ReactNode; userId: string | null }) {
  const controller = useLogoutController(userId);
  return <LogoutContext value={controller}>{children}</LogoutContext>;
}
