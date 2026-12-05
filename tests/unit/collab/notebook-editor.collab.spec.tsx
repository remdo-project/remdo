import { $getRoot, $isTextNode } from 'lexical';
import { describe, expect, it, onTestFinished } from 'vitest';
import { renderRemdoEditor } from './_support/render-editor';
import { createNotebook, readme } from './_support/notebooks';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

describe('a notebook document in the editor', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it('saves what is typed to the notebook\'s file', async () => {
    const notebook = await createNotebook('- Flights\n');
    const { api: remdo, unmount } = await renderRemdoEditor(notebook);
    onTestFinished(unmount);
    await expect.poll(() => remdo.validate(() => $getRoot().getTextContent())).toContain('Flights');

    await remdo.mutate(() => {
      const text = $getRoot().getAllTextNodes().find((node) => node.getTextContent() === 'Flights');
      if ($isTextNode(text)) text.setTextContent('Flights booked');
    });

    await expect.poll(async () => (await readme(notebook)).content, { timeout: 15_000 }).toBe('- Flights booked\n');
  });
});
