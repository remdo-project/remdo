import { Alert, Button } from '@mantine/core';

export function WorkspacesError({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert color="red" title="Could not load workspaces">
      <Button onClick={onRetry}>Retry</Button>
    </Alert>
  );
}
