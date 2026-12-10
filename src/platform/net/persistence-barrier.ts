/**
 * Stateless messages between a client and the hub over an authorized document connection: the
 * collaboration persistence barrier, and why a notebook room's file holds none of its edits since
 * its last save, or `null` once one succeeds.
 */
export type PersistenceMessage =
  | { type: 'persist'; id: number }
  | { type: 'persisted'; id: number }
  | { type: 'persist-failed'; id: number }
  | { type: 'confirm-save' }
  | { type: 'save-refused'; code: string | null; initial?: true };

const TYPES = new Set(['persist', 'persisted', 'persist-failed']);

export function encodePersistenceMessage(message: PersistenceMessage): string {
  return JSON.stringify({ remdo: message });
}

export function decodePersistenceMessage(payload: string): PersistenceMessage | null {
  try {
    const { remdo } = JSON.parse(payload) as { remdo?: { type?: unknown; id?: unknown; code?: unknown } };
    if (remdo?.type === 'confirm-save') return { type: 'confirm-save' };
    if (remdo?.type === 'save-refused' && (remdo.code === null || typeof remdo.code === 'string')) {
      return remdo as PersistenceMessage;
    }
    if (remdo && typeof remdo.type === 'string' && TYPES.has(remdo.type) && Number.isInteger(remdo.id)) {
      return remdo as PersistenceMessage;
    }
  } catch {
    // Other stateless payloads are not persistence messages.
  }
  return null;
}
