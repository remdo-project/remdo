import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import type { NotebookEntry } from '../notebooks/use-notebooks';
import { RemdoDialog } from '#client/ui/RemdoDialog';

export function DocumentDeleteDialog({
  note,
  onClose,
  onDeleted,
}: {
  note: Pick<NotebookEntry, 'getText' | 'delete'>;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const name = note.getText();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      await note.delete();
      onClose();
      onDeleted?.();
    } catch {
      setError('Couldn’t delete the notebook. Try again.');
      setPending(false);
    }
  };

  return (
    <RemdoDialog isDismissable={!pending} onClose={onClose} title={`Delete “${name}”?`}>
      <Stack gap="md">
        <Text>The notebook and its history are deleted. This can’t be undone.</Text>
        {error && <Alert color="red" role="alert" variant="light">{error}</Alert>}
        {pending && <span role="status">Deleting…</span>}
        <Group gap={8} justify="flex-end">
          <Button disabled={pending} onClick={onClose} variant="default">Cancel</Button>
          <Button className="remdo-dialog-danger" disabled={pending} onClick={() => { void confirm(); }}>Delete</Button>
        </Group>
      </Stack>
    </RemdoDialog>
  );
}
