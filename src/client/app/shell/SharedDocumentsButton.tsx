import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Button, Dialog, DialogTrigger, Heading, Popover, Tooltip, TooltipTrigger } from 'react-aria-components';
import { IconBell, IconUsers } from '@tabler/icons-react';
import { openWorkspaceState } from '#client/app/workspace/workspaces/open-workspace';
import { useWorkspaces } from '#client/app/workspace/workspaces/use-workspaces';
import { Icon } from '#client/ui/Icon';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import './SharedDocumentsButton.css';

export function SharedDocumentsButton({ host }: { host: HTMLElement | null }) {
  if (!host) return null;

  return createPortal(
    <DialogTrigger>
      <TooltipTrigger>
        <Button aria-label="Shared with you" className="shared-documents-button">
          <Icon icon={IconBell} size={20} />
        </Button>
        <Tooltip className="remdo-tooltip" placement="bottom">Shared with you</Tooltip>
      </TooltipTrigger>
      <Popover className="shared-documents-popover" offset={8} placement="bottom end">
        <Dialog className="shared-documents-dialog">
          {({ close }) => <SharedDocumentsPanel close={close} />}
        </Dialog>
      </Popover>
    </DialogTrigger>,
    host,
  );
}

function SharedDocumentsPanel({ close }: { close: () => void }) {
  const { workspaces, loading, error, retry } = useWorkspaces();
  const shared = workspaces.filter(workspace => workspace.getSharing() === 'shared-with-you');
  return (
    <>
      <Heading className="shared-documents-title" slot="title">Shared with you</Heading>
      <p className="shared-documents-description">Workspaces you already have access to.</p>
      {error && (
        <div className="shared-documents-error" role="alert">
          <p>Could not load workspaces.</p>
          <Button onPress={retry}>Retry</Button>
        </div>
      )}
      <ul className="shared-documents-list">
        {shared.map((workspace) => (
          <li key={workspace.getId()}>
            <Link onClick={close} state={openWorkspaceState(workspace.getId())} to="/">
              <Icon icon={IconUsers} size={18} />
              <span>
                <span className="shared-document-name">{formatNavigationLabel(workspace.getText(), Number.POSITIVE_INFINITY)}</span>
                <span className="shared-document-detail">Can edit · Open workspace</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {shared.length === 0 && !error && (
        <p className="shared-documents-empty">{loading ? 'Loading workspaces…' : 'Nothing shared with you yet.'}</p>
      )}
    </>
  );
}
