import { Alert, Button } from '@mantine/core';

export function NotebooksError({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert color="red" title="Could not load notebooks">
      <Button onClick={onRetry}>Retry</Button>
    </Alert>
  );
}
