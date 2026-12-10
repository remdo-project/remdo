import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TestMantineProvider, testNotebookEntry } from '#tests';
import { NotebookDocumentView } from './NotebookDocumentView';

// The editor joins a live room, which this test of the view around it doesn't run.
const editorProps = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('#client/editor/shell/Editor', () => ({
  default: (props: Record<string, unknown>) => {
    editorProps.push(props);
    return null;
  },
}));

vi.mock('#client/app/user-data/user-data', async () => (await import('#tests')).mockUserDataModule());

const notebook = testNotebookEntry('w1', 'Trip');

it('opens the notebook\'s document in the editor, under Home and the notebook\'s name', async () => {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TestMantineProvider>
        <NotebookDocumentView onAccessDenied={vi.fn()} onClose={onClose} onDeleted={vi.fn()} onOpenRef={vi.fn()} onZoomNoteIdChange={vi.fn()} notebook={notebook} notebooks={[notebook]} zoomNoteId={null} />
      </TestMantineProvider>
    </QueryClientProvider>,
  );

  expect(await screen.findByRole('heading', { name: 'Trip', level: 1 })).toBeVisible();
  expect(editorProps.at(-1)).toMatchObject({ docId: 'w1', room: 'notebook:w1', accountId: 'test-user' });

  const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
  expect(breadcrumb).toHaveTextContent('Trip');
  fireEvent.click(screen.getByRole('button', { name: 'Home' }));
  expect(onClose).toHaveBeenCalled();
});
