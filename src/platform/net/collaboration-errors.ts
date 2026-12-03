/** The collaboration server refused the document: it does not exist or the user cannot open it. */
export class DocumentAccessDeniedError extends Error {}

export class CollaborationUnavailableError extends Error {}

/** The reason a workspace room's clients are refused when Django can't load its file. */
export const LOAD_REFUSED = 'collaboration.load-refused';
