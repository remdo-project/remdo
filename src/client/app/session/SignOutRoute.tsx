import { Notice } from '#client/ui/Notice';
import { Button } from '@mantine/core';
import { Link } from 'react-router-dom';
import CenteredCardPage from '#client/ui/CenteredCardPage';
import { readStoredNotebookList } from '#client/app/user-data/current-user-bootstrap-storage';
import { createDocumentPath } from '#document-routes';
import { normalizeDocumentId } from '#domain/documents/ids';
import { notebookOfRoom } from '#platform/net/notebook-room';
import { isAtRisk, isCoveredBy, isRetryable, isSaving, notebookRiskLabel } from './sign-out-risk';
import { useLogout } from './useLogout';
import { useSignOutRisk } from './useSignOutRisk';

export default function SignOutRoute() {
  const { signOut, userId } = useLogout();
  const { risk, attempts, online, refresh, retry } = useSignOutRisk(userId);
  const atRisk = risk !== null && isAtRisk(risk);
  const names = userId && atRisk ? readStoredNotebookList(userId)?.children : undefined;
  const saving = risk?.notebooks.some(({ room, openElsewhere }) => !openElsewhere && isSaving(attempts.get(room)));
  const retryable = online && risk?.notebooks.some(({ room }) => isRetryable(attempts.get(room)));

  // Work put at risk since the page last showed it shows instead of being discarded unseen.
  const confirm = async () => {
    if (risk !== null && isCoveredBy(await refresh(), risk)) signOut();
  };

  return (
    <CenteredCardPage title="Sign out of RemDo?" description={atRisk ? undefined : "Signing out clears this device's local data."}>
      {atRisk && (
        <Notice tone="warning" role="status" title={saving ? 'Saving changes before you sign out…' : 'Some changes aren\'t saved'}>
          Signing out clears local data, including the changes below.
          <ul>
            {risk.notebooks.map((notebook) => {
              const id = normalizeDocumentId(notebookOfRoom(notebook.room));
              const attempt = attempts.get(notebook.room);
              const name = (id && names?.find(note => note.ref === id)?.text) ?? id ?? notebook.room;
              return (
                <li key={notebook.room}>
                  {id && attempt !== 'unavailable' ? <Link to={createDocumentPath(id)}>{name}</Link> : name}
                  {` · ${notebookRiskLabel(notebook, attempt)}`}
                </li>
              );
            })}
            {risk.otherAccounts && <li>Unsaved changes from another account on this device</li>}
          </ul>
        </Notice>
      )}
      {atRisk ? (
        <Button className="remdo-account-button remdo-account-button-danger" onClick={() => { void confirm(); }}>Discard changes and sign out</Button>
      ) : (
        <Button className="remdo-account-button" disabled={risk === null} onClick={() => { void confirm(); }}>Sign out</Button>
      )}
      {retryable && <Button className="remdo-account-button" onClick={retry}>Try again</Button>}
      <Button className="remdo-account-button" component={Link} to="/">Cancel</Button>
    </CenteredCardPage>
  );
}
