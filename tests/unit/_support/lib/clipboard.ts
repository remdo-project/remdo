import type { SerializedListNode } from '@lexical/list';
import type { SerializedNoteListItemNode } from '#client/editor/runtime/serialized-note-types';
import type { RemdoTestApi } from '#client/editor/dev';
import type { SerializedLexicalNode } from 'lexical';
import { COPY_COMMAND, CUT_COMMAND, PASTE_COMMAND } from 'lexical';
import { findSerializedNode, getSerializedNodeChildren } from './serialized';
import { getNoteIdOf } from './note';
import type { NoteRef } from './note';

function getListNode(state: RemdoTestApi['getEditorState'] extends () => infer R ? R : never): SerializedListNode {
  const root = (state as { root?: { children?: unknown } }).root;
  const children = root && Array.isArray(root.children) ? root.children : [];
  const listNode = children.find(
    (child): child is SerializedListNode =>
      typeof child === 'object' &&
      child !== null &&
      (child as { type?: unknown }).type === 'list' &&
      Array.isArray((child as { children?: unknown }).children)
  );
  return listNode as SerializedListNode;
}

export function createDataTransfer(payload?: unknown): DataTransfer {
  const data = new Map<string, string>();
  const transfer = {
    getData(type: string) {
      return data.get(type) ?? '';
    },
    setData(type: string, value: string) {
      data.set(type, value);
    },
    files: [] as File[],
    get types() {
      return Array.from(data.keys());
    },
  } as unknown as DataTransfer;

  if (payload !== undefined) {
    transfer.setData('application/x-lexical-editor', JSON.stringify(payload));
  }
  return transfer;
}

function createClipboardEvent(
  payload?: unknown,
  type: 'paste' | 'cut' | 'copy' = 'paste'
): ClipboardEvent {
  return new ClipboardEvent(type, {
    clipboardData: createDataTransfer(payload),
  });
}

function findSerializedListItem(node: SerializedLexicalNode, noteId: string): SerializedNoteListItemNode | null {
  return findSerializedNode([node], (candidate): candidate is SerializedNoteListItemNode => (
    candidate.type === 'listitem' && (candidate as SerializedNoteListItemNode).noteId === noteId
  ));
}

export function buildClipboardPayload(remdo: RemdoTestApi, notes: NoteRef[]) {
  const listNode = getListNode(remdo.getEditorState()) as SerializedLexicalNode;
  const selectedItems = notes.map((note) => findSerializedListItem(listNode, getNoteIdOf(remdo, note))!);

  return {
    namespace: (remdo.editor as { _config?: { namespace?: string } })._config?.namespace ?? 'remdo',
    nodes: [{ ...(listNode as SerializedListNode), children: selectedItems }],
  };
}

function readClipboardPayload(clipboardEvent: ClipboardEvent, label: string) {
  const rawPayload = clipboardEvent.clipboardData?.getData('application/x-lexical-editor') ?? '';
  if (!rawPayload) {
    throw new TypeError(`Expected ${label} to populate clipboard payload.`);
  }
  return JSON.parse(rawPayload) as { namespace?: string; nodes?: unknown[] };
}

// Reads the payload populated before CUT_COMMAND removes a structural range so
// paste tests exercise the same serialized boundary as the browser clipboard.
export async function cutSelection(remdo: RemdoTestApi) {
  const clipboardEvent = createClipboardEvent(undefined, 'cut');
  await remdo.dispatchCommand(CUT_COMMAND, clipboardEvent, { expect: 'update' });
  return readClipboardPayload(clipboardEvent, 'cut');
}

export async function copySelection(remdo: RemdoTestApi) {
  const clipboardEvent = createClipboardEvent(undefined, 'copy');
  await remdo.dispatchCommand(COPY_COMMAND, clipboardEvent, { expect: 'any' });
  return readClipboardPayload(clipboardEvent, 'copy');
}

// Copies the current selection and returns the populated clipboard data so tests
// can read individual flavors (e.g. 'text/plain' for paste outside RemDo).
export async function copySelectionClipboardData(remdo: RemdoTestApi): Promise<DataTransfer> {
  const clipboardEvent = createClipboardEvent(undefined, 'copy');
  await remdo.dispatchCommand(COPY_COMMAND, clipboardEvent, { expect: 'any' });
  return clipboardEvent.clipboardData!;
}

/** Pastes plain text, with HTML when given, as a browser's clipboard holds them. */
export async function pasteText(remdo: RemdoTestApi, plain: string, html?: string) {
  const data = createDataTransfer();
  if (html !== undefined) data.setData('text/html', html);
  data.setData('text/plain', plain);
  await remdo.dispatchCommand(PASTE_COMMAND, new ClipboardEvent('paste', { clipboardData: data }));
}

export async function pastePayload(remdo: RemdoTestApi, payload: unknown) {
  await remdo.dispatchCommand(PASTE_COMMAND, createClipboardEvent(payload));
}

function normalizeIndent(node: SerializedLexicalNode): void {
  if ('indent' in node && typeof node.indent === 'number') {
    node.indent = 0;
  }
  for (const child of getSerializedNodeChildren(node)) {
    normalizeIndent(child);
  }
}

export function buildCustomClipboardPayload(remdo: RemdoTestApi, children: SerializedNoteListItemNode[]) {
  for (const child of children) {
    normalizeIndent(child);
  }

  const listNode = getListNode(remdo.getEditorState());
  return {
    namespace: (remdo.editor as { _config?: { namespace?: string } })._config?.namespace ?? 'remdo',
    nodes: [{ ...listNode, children }],
  };
}

export function getSerializedRootListNode(remdo: RemdoTestApi): SerializedListNode {
  return getListNode(remdo.getEditorState());
}
