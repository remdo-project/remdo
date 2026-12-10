import { Anchor, Avatar, Button, Group, InputBase, Stack, Text, VisuallyHidden } from '@mantine/core';
import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button as AriaButton, ComboBox, Input, ListBox, ListBoxItem, ListBoxSection, Popover, Select, SelectValue } from 'react-aria-components';
import { Icon } from '#client/ui/Icon';
import { RemdoDialog } from '#client/ui/RemdoDialog';
import { createDocumentPath, createLinkFragment } from '#document-routes';
import { CopyField } from './CopyField';
import { TokensPageLink } from './TokensPageLink';
import { tokenScope, useNotebookApps, useNotebookTokens } from './use-notebook-access';
import type { AppRole } from './use-notebook-access';
import { NoAccountError, useNotebooks } from './use-notebooks';
import type { LinkRole, MemberRole, NotebookEntry, NotebookLink, NotebookMember } from './use-notebooks';

type ShareState =
  | { status: 'idle' | 'pending' }
  | { status: 'error' | 'success'; message: string };

const ROLE_LABELS: Record<AppRole, string> = { none: 'No access', view: 'Can view', edit: 'Can edit' };

const MEMBER_ROLES: MemberRole[] = ['view', 'edit'];

const LINK_ROLES: LinkRole[] = ['none', 'view'];

const CAN: Record<AppRole, string> = { none: "can't open", view: 'can view', edit: 'can edit' };

const REMOVE = 'remove';

function RoleSelect<Role extends AppRole>({ label, value, onChange, onRemove, isDisabled, roles }: {
  label: string;
  value: Role;
  onChange: (role: Role) => void;
  onRemove?: () => void;
  isDisabled?: boolean;
  roles: readonly Role[];
}) {
  const openRef = useRef(false);
  const choose = (key: unknown) => {
    // A closed select also steps through its options by arrow key or typed letter.
    if (key === REMOVE) {
      if (openRef.current) onRemove?.();
    } else if (key !== value) onChange(key as Role);
  };
  return (
    <Select
      aria-label={label}
      className="document-share-role"
      isDisabled={isDisabled}
      onChange={choose}
      onOpenChange={(isOpen) => { openRef.current = isOpen; }}
      value={value}
    >
      <AriaButton className="document-share-role-button">
        <SelectValue />
        <Icon aria-hidden icon={IconChevronDown} size={14} />
      </AriaButton>
      <Popover className="document-share-suggestions document-share-role-options" placement="bottom end">
        <ListBox className="document-share-suggestions-list">
          {roles.map((role) => <ListBoxItem className="document-share-suggestion" id={role} key={role}>{ROLE_LABELS[role]}</ListBoxItem>)}
          {onRemove && (
            <ListBoxSection className="document-share-role-remove">
              <ListBoxItem className="document-share-suggestion" id={REMOVE}>Remove access</ListBoxItem>
            </ListBoxSection>
          )}
        </ListBox>
      </Popover>
    </Select>
  );
}

function linkUrl(notebookId: string, link: NotebookLink | null) {
  return link?.key ? `${location.origin}${createDocumentPath(notebookId)}${createLinkFragment(link.key)}` : null;
}

function LinkSection({ notebook, link }: { notebook: NotebookEntry; link: NotebookLink }) {
  const [state, setState] = useState<ShareState>({ status: 'idle' });
  const pending = state.status === 'pending';
  const url = linkUrl(notebook.getId(), link);

  const change = async (apply: () => Promise<NotebookLink>, done: string) => {
    setState({ status: 'pending' });
    try {
      // A change made elsewhere at the same moment can leave the link otherwise than asked.
      const changed = await apply();
      setState({ status: 'success', message: changed.role === 'view' ? done : 'The link no longer opens this notebook.' });
    } catch (failure) {
      setState({ status: 'error', message: failure instanceof Error ? failure.message : 'Could not change the link.' });
    }
  };

  return (
    <Stack gap="xs">
      <Text component="h3" fw={500}>Link</Text>
      <Group wrap="nowrap">
        <Text style={{ flex: 1 }}>Anyone with the link</Text>
        <RoleSelect
          isDisabled={pending}
          label="Access for anyone with the link"
          onChange={(role) => {
            void change(() => notebook.setLinkRole(role), 'Anyone with the link can view this notebook.');
          }}
          roles={LINK_ROLES}
          value={link.role}
        />
      </Group>
      {url
        ? (
            <>
              <CopyField label="Link to this notebook" value={url} />
              <Text c="dimmed" size="sm">
                Anyone who has it can read this notebook without an account.
                {' '}
                <Anchor
                  c="dark.0"
                  component="button"
                  disabled={pending}
                  inherit
                  onClick={() => { void change(notebook.resetLink, 'The link was reset. The old one no longer opens this notebook.'); }}
                  type="button"
                  underline="always"
                >
                  Reset link
                </Anchor>
                {' '}to cut off everyone who has it.
              </Text>
            </>
          )
        : <Text c="dimmed" size="sm">Only the people above can open this notebook.</Text>}
      {state.status === 'success' && <Text c="green" role="status" size="sm">{state.message}</Text>}
      {state.status === 'error' && <Text c="red" role="alert" size="sm">{state.message}</Text>}
    </Stack>
  );
}

/** What to do for an address no account uses: mail them the link from the user's own client. */
function NoAccount({ address, name, url }: { address: string; name: string; url: string | null }) {
  // RFC 6068 keeps the address's `@` literal.
  const to = address.split('@').map(encodeURIComponent).join('@');
  const mailto = url && `mailto:${to}?subject=${encodeURIComponent(name)}&body=${encodeURIComponent(url)}`;
  return (
    <Text role="status" size="sm">
      No account uses this address.
      {' '}
      {mailto
        ? (
            <>
              <Anchor c="dark.0" href={mailto} inherit underline="always">Email them the link ↗</Anchor>
              {' '}from your own mail app.
            </>
          )
        : 'Turn on the link below to send it to them.'}
    </Text>
  );
}

export function NotebookShareDialog({ notebookId, onClose }: { notebookId: string; onClose: () => void }) {
  const { notebooks, loading } = useNotebooks();
  const notebook = notebooks.find((listed) => listed.getId() === notebookId);
  // Until both lists hold the notebook, its role is unknown, as when one rereads before the other.
  const listed = notebook?.getSharing() ? notebook : undefined;
  // A notebook that leaves the list keeps the name and role it was last listed with.
  const [known, setKnown] = useState({ name: '', owner: false });
  if (listed && (listed.getText() !== known.name || listed.canShareWith() !== known.owner)) {
    setKnown({ name: listed.getText(), owner: listed.canShareWith() });
  }
  const { name, owner } = known;
  const [email, setEmail] = useState('');
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const [emailFormat, setEmailFormat] = useState<'idle' | 'valid' | 'invalid'>('idle');
  const [state, setState] = useState<ShareState | { status: 'no-account'; address: string }>({ status: 'idle' });
  const [role, setRole] = useState<MemberRole>('edit');
  const [roleChange, setRoleChange] = useState<ShareState>({ status: 'idle' });
  const pending = state.status === 'pending';
  const recipients = listed?.getMembers() ?? [];
  const link = listed?.getLink();
  const validEmailFormat = emailFormat === 'valid' && state.status === 'idle';
  const emailError = state.status === 'error'
    ? state.message
    : emailFormat === 'invalid'
      ? (email.trim() ? 'Enter a valid email address.' : 'Enter an email address.')
      : null;
  const suggestions = listed?.getSharingSuggestions() ?? [];
  const suggestionSearchText = new Map(suggestions.map((person) => [person.email, `${person.name || ''} ${person.email}`]));

  useLayoutEffect(() => {
    if (emailInputRef.current?.validity.valid) setEmailFormat('valid');
  }, [email]);

  const changeEmail = (value: string) => {
    setEmail(value);
    setEmailFormat(previous => value === email ? previous : previous === 'invalid' && email.trim() && value.trim() ? 'invalid' : 'idle');
    setState({ status: 'idle' });
  };

  const submit = async () => {
    const recipient = email.trim();
    if (!recipient) return;
    if (!notebook) {
      setState({ status: 'error', message: `${recipient}: This notebook is no longer available.` });
      return;
    }
    setState({ status: 'pending' });
    setRoleChange({ status: 'idle' });
    try {
      const member = await notebook.shareWith(recipient, role);
      setEmail('');
      setSelectedContactId(null);
      setEmailFormat('idle');
      setState({
        status: 'success',
        message: `${member.email} has access. They ${CAN[member.role]} this notebook. No email was sent.`,
      });
    } catch (failure) {
      if (failure instanceof NoAccountError) {
        setState({ status: 'no-account', address: recipient });
        return;
      }
      const message = failure instanceof Error ? failure.message : 'Could not add access.';
      setState({ status: 'error', message: `${recipient}: ${message}` });
    }
  };

  const changeMember = async (member: NotebookMember, apply: (entry: NotebookEntry) => Promise<string>, failed: string) => {
    if (!notebook) return;
    setRoleChange({ status: 'pending' });
    setState(previous => previous.status === 'success' ? { status: 'idle' } : previous);
    try {
      setRoleChange({ status: 'success', message: await apply(notebook) });
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : failed;
      setRoleChange({ status: 'error', message: `${member.email}: ${message}` });
    }
  };

  const changeRole = (member: NotebookMember, next: MemberRole) => changeMember(member, async (entry) => {
    const changed = await entry.shareWith(member.email, next);
    return `${changed.email} ${CAN[changed.role]} this notebook.`;
  }, 'Could not change access.');

  const removeMember = (member: NotebookMember) => changeMember(member, async (entry) => {
    await entry.removeMember(member.memberUserId);
    // Their row, the select that had focus included, is gone.
    emailInputRef.current?.focus();
    return `${member.email} no longer has access.`;
  }, 'Could not remove access.');

  return (
    <RemdoDialog onClose={onClose} title={`Share “${name}”`}>
      <Stack gap="lg">
        <Stack gap="xs">
          <Text component="h3" fw={500}>{owner ? 'People with access' : 'Your access'}</Text>
          {!notebook && !loading && <Text c="dimmed" size="sm">This notebook is no longer available.</Text>}
          {listed && owner && (
            <>
              <Group wrap="nowrap">
                <Avatar color="violet" size="sm">Y</Avatar>
                <Text style={{ flex: 1 }}>You</Text>
                <Text c="dimmed" size="xs">Owner</Text>
              </Group>
              {listed.getSharing() === 'private' && <Text c="dimmed" size="sm">Only you have access.</Text>}
              {recipients.map((recipient) => (
                <Group key={recipient.memberUserId} wrap="nowrap">
                  <Avatar size="sm">{(recipient.name || recipient.email).slice(0, 1).toUpperCase()}</Avatar>
                  <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                    <Text>{recipient.name || recipient.email}</Text>
                    {recipient.name && <Text c="dimmed" size="sm">{recipient.email}</Text>}
                  </Stack>
                  <RoleSelect
                    isDisabled={roleChange.status === 'pending'}
                    label={`Access for ${recipient.name || recipient.email}`}
                    onChange={(next) => { void changeRole(recipient, next); }}
                    onRemove={() => { void removeMember(recipient); }}
                    roles={MEMBER_ROLES}
                    value={recipient.role}
                  />
                </Group>
              ))}
              {roleChange.status === 'success' && <Text c="green" role="status" size="sm">{roleChange.message}</Text>}
              {roleChange.status === 'error' && <Text c="red" role="alert" size="sm">{roleChange.message}</Text>}
            </>
          )}
          {listed && !owner && (
            <Text c="dimmed" size="sm">
              {listed.getRole() === 'view' ? 'You can view this notebook.' : 'You can edit and rename this notebook.'}
              {' '}Only its owner can add people.
            </Text>
          )}
        </Stack>

        {owner && (
          <form aria-busy={pending} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <Stack gap="xs">
              <ComboBox
                allowsCustomValue
                aria-label="Add a person by email"
                autoFocus
                defaultFilter={(address, query) => Boolean(query.trim()) && (suggestionSearchText.get(address) ?? '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())}
                inputValue={email}
                isDisabled={pending}
                onChange={(key) => {
                  const person = suggestions.find((contact) => contact.userId === key);
                  setSelectedContactId(person?.userId ?? null);
                  if (person) changeEmail(person.email);
                }}
                onInputChange={(value) => {
                  setSelectedContactId(null);
                  changeEmail(value);
                }}
                value={selectedContactId}
              >
                <InputBase
                  className="document-share-email"
                  component={Input}
                  data-format-valid={validEmailFormat || undefined}
                  description={(
                    <>
                      Needs an account on this RemDo server and can&apos;t invite others. Can view reads the notebook; Can edit also changes and renames it. No email is sent.
                      {validEmailFormat && <VisuallyHidden>Valid email format</VisuallyHidden>}
                      <span className="document-share-email-feedback">
                        {emailError && <span role="alert">{emailError}</span>}
                      </span>
                    </>
                  )}
                  disabled={pending}
                  error={Boolean(emailError)}
                  label="Add a person by email"
                  onBlur={(event) => {
                    setEmailFormat(event.currentTarget.value.trim() ? (event.currentTarget.validity.valid ? 'valid' : 'invalid') : 'idle');
                  }}
                  onInvalid={(event) => {
                    event.preventDefault();
                    setEmailFormat('invalid');
                    event.currentTarget.focus();
                  }}
                  pattern={String.raw`.+@(?:localhost|.+\..+)`}
                  ref={emailInputRef}
                  required
                  rightSection={validEmailFormat ? <Icon color="var(--mantine-color-green-4)" icon={IconCheck} size={18} /> : null}
                  rightSectionPointerEvents="none"
                  type="email"
                />
                <Popover className="document-share-suggestions" offset={4} placement="bottom start">
                  <ListBox aria-label="People from sharing" className="document-share-suggestions-list">
                    {suggestions.map((person) => (
                      <ListBoxItem
                        aria-label={person.name ? `${person.name}, ${person.email}` : person.email}
                        className="document-share-suggestion"
                        id={person.userId}
                        key={person.userId}
                        textValue={person.email}
                      >
                        <span className="document-share-suggestion-name">{person.name || person.email}</span>
                        {person.name && <span className="document-share-suggestion-email">{person.email}</span>}
                      </ListBoxItem>
                    ))}
                  </ListBox>
                </Popover>
              </ComboBox>
              <Group align="stretch" gap="xs">
                <RoleSelect isDisabled={pending} label="Access to give" onChange={setRole} roles={MEMBER_ROLES} value={role} />
                <Button className="document-share-add" color="violet" loading={pending} type="submit">Add access</Button>
              </Group>
              {email.trim() && state.status === 'idle' && !emailError && <Text c="dimmed" size="sm">Not added yet. Select Add access.</Text>}
              {state.status === 'success' && <Text c="green" role="status" size="sm">{state.message}</Text>}
              {state.status === 'no-account' && <NoAccount address={state.address} name={name} url={listed ? linkUrl(listed.getId(), listed.getLink()) : null} />}
            </Stack>
          </form>
        )}

        {owner && listed && link && <LinkSection link={link} notebook={listed} />}
        {listed && <YourAppsAndTokens notebookId={notebookId} />}

        <Group justify="flex-end">
          <Button onClick={onClose} variant="default">Close</Button>
        </Group>
      </Stack>
    </RemdoDialog>
  );
}

function YourAppsAndTokens({ notebookId }: { notebookId: string }) {
  const { access, setRole } = useNotebookApps(notebookId);
  const tokens = useNotebookTokens(notebookId);
  const [change, setChange] = useState<ShareState>({ status: 'idle' });
  if (!access) return null;

  const changeRole = async (next: AppRole) => {
    setChange({ status: 'pending' });
    try {
      const changed = await setRole(next);
      setChange({ status: 'success', message: `Your apps ${CAN[changed.role]} this notebook.` });
    } catch {
      setChange({ status: 'error', message: 'Could not change what your apps can do.' });
    }
  };

  return (
    <Stack gap="xs">
      <Text component="h3" fw={500}>Your apps and tokens</Text>
      <Group wrap="nowrap">
        <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
          <Text>Your apps</Text>
          <Text c="dimmed" size="sm" truncate>{access.apps.join(', ') || 'None connected yet'}</Text>
        </Stack>
        {access.allNotebooks
          ? <Text c="dimmed" size="xs">{ROLE_LABELS[access.role]} · all notebooks</Text>
          : (
              <RoleSelect
                isDisabled={change.status === 'pending' || access.roles.length < 2}
                label="Access for your apps"
                onChange={(next) => { void changeRole(next); }}
                roles={access.roles}
                value={access.role}
              />
            )}
      </Group>
      {tokens.map((token) => (
        <Group key={token.id} wrap="nowrap">
          <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
            <Text truncate>{token.name}</Text>
            <Text c="dimmed" size="sm">Access token · Can view</Text>
          </Stack>
          <Text c="dimmed" size="xs">{tokenScope(token)}</Text>
        </Group>
      ))}
      {change.status === 'success' && <Text c="green" role="status" size="sm">{change.message}</Text>}
      {change.status === 'error' && <Text c="red" role="alert" size="sm">{change.message}</Text>}
      <Text c="dimmed" size="sm">
        Only you see these. They act as you, so they never do more than you can. Manage them on the
        {' '}<TokensPageLink>Apps and tokens</TokensPageLink> page.
      </Text>
    </Stack>
  );
}
