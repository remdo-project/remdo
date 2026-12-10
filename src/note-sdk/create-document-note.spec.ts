import { expect, it, vi } from 'vitest';
import type { DocumentNote } from './documents';
import type { CollectionNote } from './notes';
import { createCollectionNote } from './create-note';
import { createDocumentNote } from './create-document-note';
import { NoteUnavailableError } from './note-unavailable-error';

function createContent() {
  const listeners = new Set<() => void>();
  return {
    listeners,
    source: {
      getChildren: () => [],
      getChildListType: () => 'bullet' as const,
      appendChildren: vi.fn(async () => ['child']),
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    },
  };
}

/** A document's metadata as its source lists it; `rename` resolves once `acknowledgment` does. */
function createMetadata(acknowledgment: Promise<void> = Promise.resolve()) {
  const listeners = new Set<() => void>();
  let title = 'Before';
  const parent = createCollectionNote<CollectionNote<DocumentNote>>('documents', {
    getText: () => 'Documents',
    getParent: () => null,
    getChildren: () => [],
    subscribe: () => () => {},
  }, {});
  const metadata = {
    getParent: () => parent,
    getText: () => title,
    canRename: () => true,
    rename: vi.fn(async (next: string) => {
      await acknowledgment;
      title = next;
      for (const listener of listeners) listener();
    }),
    canDelete: () => true,
    delete: async () => {},
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  return { listeners, metadata };
}

it('exposes document identity while missing sources stay unavailable', async () => {
  const document = createDocumentNote('document');

  expect(document.getId()).toBe('document');
  expect(document.getKind()).toBe('document');
  expect(document.as('document')).toBe(document);
  expect(document.getParent).toThrow(NoteUnavailableError);
  expect(document.getChildren()).toEqual([document.content]);
  expect(document.content.getKind()).toBe('collection');
  expect(document.content.getParent()).toBe(document);
  for (const read of [document.getText, document.content.getChildren, document.content.getChildListType]) {
    expect(read).toThrow(NoteUnavailableError);
  }
  expect(document.canRename()).toBe(false);
  expect(document.canDelete()).toBe(false);
  await expect(document.rename('Title')).rejects.toBeInstanceOf(NoteUnavailableError);
  await expect(document.delete()).rejects.toBeInstanceOf(NoteUnavailableError);
  await expect(document.content.appendChildren([{ text: 'Child' }])).rejects.toBeInstanceOf(NoteUnavailableError);
});

it('keeps opened content available independently of metadata', async () => {
  const { source } = createContent();
  const document = createDocumentNote('document', { content: source });

  expect(document.getText).toThrow(NoteUnavailableError);
  expect(document.getParent).toThrow(NoteUnavailableError);
  expect(document.canRename()).toBe(false);
  expect(document.content.getChildListType()).toBe('bullet');
  await expect(document.content.appendChildren([{ text: 'Child' }])).resolves.toEqual(['child']);
  expect(source.appendChildren).toHaveBeenCalledWith([{ text: 'Child' }]);
});

it('returns the composed document after an acknowledged metadata rename', async () => {
  const { metadata } = createMetadata();
  const { source } = createContent();
  const document = createDocumentNote('document', { metadata, content: source });

  const renamed = await document.rename('After');

  expect(renamed).toBe(document);
  expect(renamed.as('document')).toBe(document);
  expect(renamed.getText()).toBe('After');
  expect(metadata.getText()).toBe('After');
  expect(renamed.getParent()).toBe(metadata.getParent());
  expect(renamed.content.getChildListType()).toBe('bullet');
});

it('observes both sources independently and notifies unavailability before releasing a closed host', () => {
  const { listeners: metadataListeners, metadata } = createMetadata();
  const content = createContent();
  const controller = new AbortController();
  const document = createDocumentNote('document', { metadata, content: content.source, signal: controller.signal });
  const first = vi.fn();
  const second = vi.fn(() => {
    if (controller.signal.aborted) {
      expect(document.getText).toThrow(NoteUnavailableError);
      expect(document.getChildren).toThrow(NoteUnavailableError);
    }
  });
  const stopFirst = document.subscribe(first);
  const stopSecond = document.subscribe(second);

  for (const listener of metadataListeners) listener();
  for (const listener of content.listeners) listener();
  expect(first).toHaveBeenCalledTimes(2);
  expect(second).toHaveBeenCalledTimes(2);

  stopFirst();
  stopFirst();
  expect(metadataListeners.size).toBe(1);
  expect(content.listeners.size).toBe(1);
  controller.abort();
  expect(first).toHaveBeenCalledTimes(2);
  expect(second).toHaveBeenCalledTimes(3);
  expect(metadataListeners.size).toBe(0);
  expect(content.listeners.size).toBe(0);
  stopSecond();
  stopSecond();
  document.subscribe(vi.fn())();
  expect(metadataListeners.size).toBe(0);
  expect(content.listeners.size).toBe(0);
  expect(document.getId()).toBe('document');
  expect(document.as('document')).toBe(document);
});

it('keeps repeated subscriptions by the same listener independent', () => {
  const content = createContent();
  const document = createDocumentNote('document', { content: content.source });
  const listener = vi.fn();
  const stopFirst = document.subscribe(listener);
  const stopSecond = document.subscribe(listener);
  const queuedFirst = [...content.listeners][0]!;

  for (const notify of content.listeners) notify();
  expect(listener).toHaveBeenCalledTimes(2);
  stopFirst();
  queuedFirst();
  expect(listener).toHaveBeenCalledTimes(2);
  for (const notify of content.listeners) notify();
  expect(listener).toHaveBeenCalledTimes(3);
  stopSecond();
  expect(content.listeners.size).toBe(0);
});

it('observes Content independently and expires it with its host', () => {
  const { listeners: metadataListeners, metadata } = createMetadata();
  const content = createContent();
  const controller = new AbortController();
  const document = createDocumentNote('document', { metadata, content: content.source, signal: controller.signal });
  const documentChanged = vi.fn();
  const contentChanged = vi.fn();
  document.subscribe(documentChanged);
  document.content.subscribe(contentChanged);

  for (const listener of metadataListeners) listener();
  expect(documentChanged).toHaveBeenCalledTimes(1);
  expect(contentChanged).not.toHaveBeenCalled();
  for (const listener of content.listeners) listener();
  expect(documentChanged).toHaveBeenCalledTimes(2);
  expect(contentChanged).toHaveBeenCalledTimes(1);

  controller.abort();
  expect(documentChanged).toHaveBeenCalledTimes(3);
  expect(contentChanged).toHaveBeenCalledTimes(2);
  expect(document.content.getParent).toThrow(NoteUnavailableError);
  expect(document.content.getId()).toBe('document/content');
  expect(metadataListeners.size).toBe(0);
  expect(content.listeners.size).toBe(0);
});

it('observes recovery when subscribed before the host starts or while it is stopped', () => {
  let active = false;
  const content = createContent();
  const document = createDocumentNote('document', { content: content.source, isActive: () => active });
  const listener = vi.fn();
  const unsubscribe = document.subscribe(listener);
  expect(document.content.getChildListType).toThrow(NoteUnavailableError);

  active = true;
  for (const notify of content.listeners) notify();
  expect(listener).toHaveBeenCalledTimes(1);
  expect(document.content.getChildListType()).toBe('bullet');
  active = false;
  for (const notify of content.listeners) notify();
  expect(listener).toHaveBeenCalledTimes(2);
  expect(document.content.getChildListType).toThrow(NoteUnavailableError);
  active = true;
  for (const notify of content.listeners) notify();
  expect(listener).toHaveBeenCalledTimes(3);
  expect(document.content.getChildListType()).toBe('bullet');
  unsubscribe();
  expect(content.listeners.size).toBe(0);
});

it('releases a source subscription when its first notification disposes the host', () => {
  const content = createContent();
  const controller = new AbortController();
  const document = createDocumentNote('document', {
    signal: controller.signal,
    content: {
      ...content.source,
      subscribe: (listener) => {
        content.listeners.add(listener);
        listener();
        return () => { content.listeners.delete(listener); };
      },
    },
  });
  const listener = vi.fn(() => {
    if (controller.signal.aborted) expect(document.getChildren).toThrow(NoteUnavailableError);
    else controller.abort();
  });

  const unsubscribe = document.subscribe(listener);

  expect(listener).toHaveBeenCalledTimes(2);
  expect(content.listeners.size).toBe(0);
  unsubscribe();
});

it('lets an acknowledged rename finish after closure but rejects new operations on that host', async () => {
  let acknowledge!: () => void;
  const { metadata } = createMetadata(new Promise<void>((resolve) => { acknowledge = resolve; }));
  const content = createContent();
  const controller = new AbortController();
  const document = createDocumentNote('document', { metadata, content: content.source, signal: controller.signal });
  const rename = document.rename('Accepted');
  controller.abort();
  acknowledge();

  await expect(rename).resolves.toBe(document);
  expect(metadata.getText()).toBe('Accepted');
  expect(document.getText).toThrow(NoteUnavailableError);
  expect(document.getParent).toThrow(NoteUnavailableError);
  expect(document.canRename()).toBe(false);
  await expect(document.rename('Too late')).rejects.toBeInstanceOf(NoteUnavailableError);
  await expect(document.content.appendChildren([{ text: 'Too late' }])).rejects.toBeInstanceOf(NoteUnavailableError);
  expect(metadata.rename).toHaveBeenCalledTimes(1);
  expect(content.source.appendChildren).not.toHaveBeenCalled();
});
