import { describe, expect, it } from 'vitest';
import type { LocalRisk } from '#collaboration/unsynced-local-changes';
import { isCoveredBy, readSignOutRisk } from './sign-out-risk';

const unsynced = (account: string | null, room: string, tab: string): LocalRisk => ({ kind: 'unsynced', account, room, tab });
const refused = (account: string, room: string): LocalRisk => ({ kind: 'refused', account, room, code: 'TOO_LARGE' });

describe('sign-out risk', () => {
  it('lists each of the account\'s notebooks once, left to an open tab only while that tab holds edits', () => {
    const risk = readSignOutRisk([
      unsynced('owner', 'notebook:a', 'own'),
      refused('owner', 'notebook:a'),
      unsynced('owner', 'notebook:b', 'closed'),
      unsynced('owner', 'notebook:c', 'open'),
      unsynced('owner', 'notebook:c', 'closed'),
    ], 'owner', 'own', new Set(['own', 'open']));

    expect(risk).toEqual({
      notebooks: [
        { room: 'notebook:a', openElsewhere: false },
        { room: 'notebook:b', openElsewhere: false },
        { room: 'notebook:c', openElsewhere: true },
      ],
      otherAccounts: false,
    });
  });

  it('counts every other tab as open when the browser can\'t tell', () => {
    const risk = readSignOutRisk([unsynced('owner', 'notebook:a', 'closed')], 'owner', 'own', null);

    expect(risk.notebooks).toEqual([{ room: 'notebook:a', openElsewhere: true }]);
  });

  it('keeps work it can\'t attribute to the account unnamed', () => {
    const risk = readSignOutRisk([unsynced(null, 'remdo-unsynced:old', ''), refused('previous', 'notebook:a')], 'owner', 'own', null);

    expect(risk).toEqual({ notebooks: [], otherAccounts: true });
  });

  it('lets sign-out proceed once risk only shrank since it was shown', () => {
    const shown = { notebooks: [{ room: 'notebook:a', openElsewhere: false }], otherAccounts: false };

    expect(isCoveredBy({ notebooks: [], otherAccounts: false }, shown)).toBe(true);
    expect(isCoveredBy({ notebooks: [{ room: 'notebook:b', openElsewhere: false }], otherAccounts: false }, shown)).toBe(false);
    expect(isCoveredBy({ notebooks: [], otherAccounts: true }, shown)).toBe(false);
  });
});
