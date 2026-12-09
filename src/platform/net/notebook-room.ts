// Notebook rooms are named apart from editor documents, whose IDs share their alphabet.
const NOTEBOOK_ROOM_PREFIX = 'notebook:';

export const notebookRoom = (notebookId: string) => `${NOTEBOOK_ROOM_PREFIX}${notebookId}`;

export const notebookOfRoom = (room: string) => (room.startsWith(NOTEBOOK_ROOM_PREFIX) ? room.slice(NOTEBOOK_ROOM_PREFIX.length) : null);

/** Carries a notebook link's key to Django; mirrors LINK_KEY_HEADER in backend/workspaces/models.py. */
export const LINK_KEY_HEADER = 'X-Remdo-Link-Key';

/**
 * Whether `key` could be an issued link key, which is alphanumeric; anything else opens nothing, and
 * some characters can't travel in a header at all.
 */
export const isPossibleLinkKey = (key: string) => /^[A-Za-z0-9]+$/u.test(key);
