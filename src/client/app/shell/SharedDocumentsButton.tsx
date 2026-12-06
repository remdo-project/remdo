import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Button, Dialog, DialogTrigger, Heading, Popover, Tooltip, TooltipTrigger } from 'react-aria-components';
import { IconBell, IconUsers } from '@tabler/icons-react';
import { createDocumentPath } from '#document-routes';
import { useNotebooks } from '#client/app/notebook/notebooks/use-notebooks';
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
  const { notebooks, loading, error, retry } = useNotebooks();
  const shared = notebooks.filter(notebook => notebook.getSharing() === 'shared-with-you');
  return (
    <>
      <Heading className="shared-documents-title" slot="title">Shared with you</Heading>
      <p className="shared-documents-description">Notebooks you already have access to.</p>
      {error && (
        <div className="shared-documents-error" role="alert">
          <p>Could not load notebooks.</p>
          <Button onPress={retry}>Retry</Button>
        </div>
      )}
      <ul className="shared-documents-list">
        {shared.map((notebook) => (
          <li key={notebook.getId()}>
            <Link onClick={close} to={createDocumentPath(notebook.getId())}>
              <Icon icon={IconUsers} size={18} />
              <span>
                <span className="shared-document-name">{formatNavigationLabel(notebook.getText(), Number.POSITIVE_INFINITY)}</span>
                <span className="shared-document-detail">Can edit · Open notebook</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {shared.length === 0 && !error && (
        <p className="shared-documents-empty">{loading ? 'Loading notebooks…' : 'Nothing shared with you yet.'}</p>
      )}
    </>
  );
}
