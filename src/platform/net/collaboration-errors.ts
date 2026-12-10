/** The collaboration server refused the document: it does not exist or the user cannot open it. */
export class DocumentAccessDeniedError extends Error {}

export class CollaborationUnavailableError extends Error {}

/** The reason a client is refused when the user can't open the document, or it doesn't exist. */
export const ACCESS_DENIED = 'collaboration.access-denied';

/** The reason a notebook room's clients are refused when Django can't load its file. */
export const LOAD_REFUSED = 'collaboration.load-refused';

/** The reason a notebook room's clients are refused when the hub can't convert the room's state. */
export const STATE_REFUSED = 'collaboration.state-refused';
