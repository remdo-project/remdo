import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { registerSW } from 'virtual:pwa-register';
import { config } from '#config';
import { useQuery } from '@tanstack/react-query';
import { apiConfiguration } from '#platform/http/api-client';
import { endAnalyticsIdentity, identifyAnalyticsUser, trackAnalyticsEvent } from '#platform/analytics';
import { getCachedCurrentUserBootstrap } from '#client/app/user-data/current-user-bootstrap';
import { Link, Outlet, useLocation, useMatches } from 'react-router-dom';
import type { UIMatch } from 'react-router-dom';
import type { SessionGateState } from '#client/app/session/client';
import { LogoutProvider, useLogout } from '#client/app/session/useLogout';
import { createSignInPath } from '#client/app/session/post-auth-path';
import { linkSignIn } from './link-key-sign-in';
import BuildStatus from '#client/ui/BuildStatus';
import UnsyncedLogoutDialog from '#client/ui/UnsyncedLogoutDialog';
import { DevToolbarLinksSeam } from './DevToolbarSeam';

interface SessionRouteData {
  sessionState: SessionGateState;
}

function hasSessionState(
  match: UIMatch,
): match is UIMatch & { loaderData: SessionRouteData } {
  const { loaderData } = match;
  return typeof loaderData === 'object'
    && loaderData !== null
    && 'sessionState' in loaderData;
}

function pageElement(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector)!;
}

export default function AppFrame() {
  const sessionState = useMatches().findLast(hasSessionState)?.loaderData.sessionState ?? null;
  const userId = sessionState?.status === 'authenticated'
    ? String(sessionState.session.user.id)
    : sessionState?.status === 'offline-remembered'
      ? getCachedCurrentUserBootstrap()?.userId ?? null
      : null;
  return (
    <LogoutProvider userId={userId}>
      <AppFrameContent sessionState={sessionState} userId={userId} />
    </LogoutProvider>
  );
}

function AppFrameContent({ sessionState, userId }: { sessionState: SessionGateState | null; userId: string | null }) {
  const [sharedDocumentsHost, setSharedDocumentsHost] = useState<HTMLElement | null>(null);
  const { data: configuration } = useQuery(apiConfiguration.query, apiConfiguration.client);
  const location = useLocation();
  const signedIn = sessionState?.status === 'authenticated' || sessionState?.status === 'offline-remembered';
  const signedOut = sessionState?.status === 'unauthenticated';
  const connectionUnavailable = sessionState?.status === 'offline-unavailable';
  const logout = useLogout();
  const authenticated = sessionState?.status === 'authenticated';
  const appOpenedReportedRef = useRef(false);

  // Offline entry is only for a device with a signed-in account; confirmed
  // logout removes it again.
  useEffect(() => {
    if (authenticated && config.isProd) {
      registerSW({ immediate: true });
    }
  }, [authenticated]);

  useEffect(() => {
    if (!userId) {
      return;
    }
    identifyAnalyticsUser(userId);
    return endAnalyticsIdentity;
  }, [userId]);

  useEffect(() => {
    if (signedIn && !appOpenedReportedRef.current) {
      appOpenedReportedRef.current = true;
      trackAnalyticsEvent('app-opened');
    }
  }, [signedIn]);
  const linkExit = linkSignIn(location);
  const headerLinks = connectionUnavailable ? null : (
    <>
      <a href="/blog/">Blog</a>
      <a className="site-about" href="/about/">About</a>
      {signedIn && <span className="shared-documents-host" ref={setSharedDocumentsHost} />}
      {signedIn && <Link to="/sign-out">Logout</Link>}
      {signedOut && <a href={linkExit?.href ?? createSignInPath(location.search)} onClick={linkExit?.keep}>Sign in</a>}
      <DevToolbarLinksSeam />
    </>
  );

  return (
    <>
      {createPortal(headerLinks, pageElement('[data-slot="header-links"]'))}
      {createPortal(
        <BuildStatus serverRevision={configuration?.buildRevision ?? ''} />,
        pageElement('[data-slot="footer-status"]'),
      )}
      <UnsyncedLogoutDialog
        onCancel={logout.cancelLogout}
        onConfirm={logout.confirmLogout}
        loss={logout.pendingLoss}
      />
      {logout.signingOut ? <div role="status">Signing out…</div> : <Outlet context={sharedDocumentsHost} />}
    </>
  );
}
