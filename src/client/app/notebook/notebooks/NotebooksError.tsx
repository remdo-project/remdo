import { Alert, Button } from '@mantine/core';

export function NotebooksError({ onRetry, title = 'Could not load notebooks' }: { onRetry: () => void; title?: string }) {
  return (
    <Alert color="red" title={title}>
      <Button onClick={onRetry}>Retry</Button>
    </Alert>
  );
}
