import { matchesPathQuery, tokenizeQuery } from './query-match';

const ENDS_IN_WORD_CHARACTER = /[\p{L}\p{M}\p{N}]$/u;

function beginsAWord(text: string, token: string): boolean {
  for (let index = text.indexOf(token); index !== -1; index = text.indexOf(token, index + 1)) {
    if (!ENDS_IN_WORD_CHARACTER.test(text.slice(0, index))) return true;
  }
  return false;
}

function nameRank(name: string, tokens: readonly string[]): number {
  const folded = name.toLocaleLowerCase();
  if (folded.replace(/\s+/gu, ' ').trimStart().startsWith(tokens.join(' '))) return 0;
  return tokens.every((token) => beginsAWord(folded, token)) ? 1 : 2;
}

/**
 * The entries whose name matches the query as a document name does, ordered by rank: names
 * starting with the whole query, then names in which every token starts a word, then the
 * rest. Entries of equal rank keep their order.
 */
export function rankNameMatches<T>(entries: readonly T[], query: string, nameOf: (entry: T) => string): T[] {
  const tokens = tokenizeQuery(query);
  const matches = entries.filter((entry) => matchesPathQuery([nameOf(entry)], query));
  if (tokens.length === 0) return matches;
  const ranks = new Map(matches.map((entry) => [entry, nameRank(nameOf(entry), tokens)]));
  return matches.sort((left, right) => ranks.get(left)! - ranks.get(right)!);
}
