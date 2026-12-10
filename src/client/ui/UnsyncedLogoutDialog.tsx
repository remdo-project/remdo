import { Button, Group, Stack, Text } from '@mantine/core';
import { Link } from 'react-router-dom';
import { RemdoDialog } from './RemdoDialog';

export interface LogoutLoss {
  unacknowledged: boolean;
  refused: boolean;
  notebooks: { href: string; name: string }[];
}

interface UnsyncedLogoutDialogProps {
  onCancel: () => void;
  onConfirm: () => void;
  loss: LogoutLoss | null;
}

export default function UnsyncedLogoutDialog({
  onCancel,
  onConfirm,
  loss,
}: UnsyncedLogoutDialogProps) {
  if (!loss) return null;
  return (
    <RemdoDialog onClose={onCancel} title="Sign out and discard unsaved changes?">
      <Stack gap="md">
        {loss.unacknowledged && (
          <Text>Some changes have not reached the server. Signing out erases this device&apos;s local copy, and they cannot be recovered.</Text>
        )}
        {loss.refused && <Text>The server could not save notebook changes. Signing out erases this device&apos;s copy, which may be the only one.</Text>}
        {loss.notebooks.length > 0 && (
          <ul>
            {loss.notebooks.map(({ href, name }) => (
              <li key={href}><Link onClick={onCancel} to={href}>{name}</Link></li>
            ))}
          </ul>
        )}
        <Group gap={8} justify="flex-end">
          <Button onClick={onCancel} variant="default">
            Cancel
          </Button>
          <Button className="remdo-dialog-danger" onClick={onConfirm}>
            Sign out and discard
          </Button>
        </Group>
      </Stack>
    </RemdoDialog>
  );
}
