export const NEW_TAB_ATTRIBUTES = { rel: 'noopener noreferrer', target: '_blank' } as const;
const URL_SCHEME_PATTERN = /^([a-z][a-z\d+.-]*):/i;

/** A web address or a path opens in a new tab; other targets open in place, or not at all when Lexical renders them inert. */
export function linkAttributes(url: string): typeof NEW_TAB_ATTRIBUTES | null {
  const scheme = URL_SCHEME_PATTERN.exec(url)?.[1]?.toLowerCase();
  return scheme === undefined || scheme === 'http' || scheme === 'https' ? NEW_TAB_ATTRIBUTES : null;
}
