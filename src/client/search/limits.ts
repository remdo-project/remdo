/** Each search group shows its first matches and says when more exist; refining the query reaches the rest. */
export const SEARCH_RESULT_LIMIT = 5;

/** Direct children each result row previews, reporting "+N more" for the remainder. */
export const CHILD_PREVIEW_LIMIT = 2;

/** The row after a group with matches beyond those shown. */
export const truncationNotice = (count: number) => `Showing the first ${count} — refine your search`;
