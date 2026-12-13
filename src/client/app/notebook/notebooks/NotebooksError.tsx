import { Button } from '@mantine/core';
import { Notice } from '#client/ui/Notice';

export function NotebooksError({ onRetry, problem = 'load', title }: {
  onRetry: () => void;
  problem?: 'load' | 'offline' | 'refresh' | 'sharing';
  title?: string;
}) {
  if (problem === 'offline') return (
    <Notice title="Your notebook list isn’t available offline yet" tone="info" role="status">
      It will load here when RemDo reconnects.
    </Notice>
  );
  const titles = { refresh: 'Couldn’t refresh notebooks', sharing: 'Couldn’t refresh sharing details', load: 'Couldn’t load your notebooks' };
  return (
    <Notice tone={problem === 'load' ? 'error' : 'warning'} title={title ?? titles[problem]} role={problem === 'load' ? 'alert' : 'region'}>
      {problem === 'refresh' && <p>Showing the list already on this device.</p>}
      <Button onClick={onRetry}>Retry</Button>
    </Notice>
  );
}
