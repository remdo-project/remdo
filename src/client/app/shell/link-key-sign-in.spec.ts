import { afterEach, expect, it } from 'vitest';
import { forgetKeptLinkKey, keptLinkKey, linkSignIn } from './link-key-sign-in';

const signIn = () => linkSignIn({ pathname: '/n/routeDoc', search: '', hash: '#key=kept' })!;

afterEach(() => {
  forgetKeptLinkKey('routeDoc');
});

it('keeps the key for a sign-in in this tab, returning to the notebook without it', () => {
  expect(signIn().href).toBe(`/accounts/login/?${new URLSearchParams({ next: `/?${new URLSearchParams({ next: '/n/routeDoc' })}` })}`);

  signIn().keep(new MouseEvent('click'));

  expect(keptLinkKey('routeDoc')).toBe('kept');
});

it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const)('keeps nothing for a sign-in another tab or window opens with %s', (modifier) => {
  signIn().keep(new MouseEvent('click', { [modifier]: true }));

  expect(keptLinkKey('routeDoc')).toBeNull();
});

it('offers no link sign-in away from a link', () => {
  expect(linkSignIn({ pathname: '/n/routeDoc', search: '', hash: '' })).toBeNull();
  expect(linkSignIn({ pathname: '/', search: '', hash: '#key=kept' })).toBeNull();
});
