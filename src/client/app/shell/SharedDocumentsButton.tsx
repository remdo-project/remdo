import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Button, Dialog, DialogTrigger, Heading, Popover, Tooltip, TooltipTrigger } from 'react-aria-components';
import { IconBell, IconUsers } from '@tabler/icons-react';
import { createDocumentPath } from '#document-routes';
import { useNotebooks } from '#client/app/notebook/notebooks/use-notebooks';
import { Notice } from '#client/ui/Notice';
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
  const { notebooks, loading, problem, retry } = useNotebooks();
  const shared = notebooks.filter(notebook => notebook.getSharing() === 'shared-with-you');
  const cached = shared.length > 0;
  return (
    <>
      <Heading className="shared-documents-title" slot="title">Shared with you</Heading>
      <p className="shared-documents-description">Notebooks you already have access to.</p>
      {problem && (
        <Notice title={cached ? 'Couldn’t refresh shared notebooks' : 'Couldn’t load shared notebooks'} tone={cached ? 'warning' : 'error'} role={cached ? 'status' : 'alert'}>
          {cached && <p>Showing the list already on this device.</p>}
          <Button onPress={retry}>Retry</Button>
        </Notice>
      )}
      <ul className="shared-documents-list">
        {shared.map((notebook) => (
          <li key={notebook.getId()}>
            <Link onClick={close} to={createDocumentPath(notebook.getId())}>
              <Icon icon={IconUsers} size={18} />
              <span>
                <span className="shared-document-name">{formatNavigationLabel(notebook.getText(), Number.POSITIVE_INFINITY)}</span>
                <span className="shared-document-detail">Can {notebook.getRole() === 'view' ? 'view' : 'edit'} · Open notebook</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {!cached && !problem && (
        <p className="shared-documents-empty">{loading ? 'Loading notebooks…' : 'Nothing shared with you yet.'}</p>
      )}
    </>
  );
}
