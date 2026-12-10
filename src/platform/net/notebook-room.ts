// Notebook rooms are named apart from editor documents, whose IDs share their alphabet.
const NOTEBOOK_ROOM_PREFIX = 'notebook:';

export const notebookRoom = (notebookId: string) => `${NOTEBOOK_ROOM_PREFIX}${notebookId}`;

export const notebookOfRoom = (room: string) => (room.startsWith(NOTEBOOK_ROOM_PREFIX) ? room.slice(NOTEBOOK_ROOM_PREFIX.length) : null);

/** Carries a notebook link's key to Django; mirrors LINK_KEY_HEADER in backend/workspaces/models.py. */
export const LINK_KEY_HEADER = 'X-Remdo-Link-Key';

// Mirrors link keys' alphabet and LINK_KEY_LENGTH in backend/workspaces/models.py loosely; some
// other characters can't travel in a header at all, and a header past the API server's limit is
// answered as a malformed request rather than refused.
export const isPossibleLinkKey = (key: string) => /^[A-Za-z0-9]{1,64}$/u.test(key);
