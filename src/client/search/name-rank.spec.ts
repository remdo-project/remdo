import { describe, expect, it } from 'vitest';
import { rankNameMatches } from '#client/search/name-rank';

const rank = (names: readonly string[], query: string) => rankNameMatches(names, query, (name) => name);

describe('rankNameMatches', () => {
  it('orders a whole-query prefix, then word prefixes, then inner matches', () => {
    expect(rank(['Unplanned', 'Weekly plan', 'Plan B'], 'plan')).toEqual(['Plan B', 'Weekly plan', 'Unplanned']);
  });

  it('ranks a name as a word-prefix match only when every token starts a word', () => {
    expect(rank(['Roadmap planning', 'Project roadmap'], 'map plan')).toEqual(['Roadmap planning']);
    expect(rank(['Team roadmap 2026', 'Road trip map'], 'road map')).toEqual(['Road trip map', 'Team roadmap 2026']);
  });

  it('ranks a token holding punctuation or combining marks as a word prefix where it starts a word', () => {
    expect(rank(['Photo-do', 'My to-do list'], 'to-do')).toEqual(['My to-do list', 'Photo-do']);
    expect(rank(['अहिन्दी', 'मेरी हिन्दी'], 'हिन्दी')).toEqual(['मेरी हिन्दी', 'अहिन्दी']);
  });

  it('matches the whole query as a prefix across whitespace runs and case', () => {
    expect(rank(['My product  roadmap', 'Product roadmap'], '  PRODUCT   road')).toEqual(['Product roadmap', 'My product  roadmap']);
  });

  it('keeps the original order within a rank and drops names that do not match', () => {
    expect(rank(['Notes', 'Archive', 'Notes'], 'notes')).toEqual(['Notes', 'Notes']);
  });

  it('keeps every name in order for an empty query', () => {
    expect(rank(['b', 'a'], '  ')).toEqual(['b', 'a']);
  });
});
