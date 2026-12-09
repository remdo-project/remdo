import { Anchor, Avatar, Button, Group, InputBase, Stack, Text, VisuallyHidden } from '@mantine/core';
import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button as AriaButton, ComboBox, Input, ListBox, ListBoxItem, Popover, Select, SelectValue } from 'react-aria-components';
import { Icon } from '#client/ui/Icon';
import { RemdoDialog } from '#client/ui/RemdoDialog';
import { TOKENS_PAGE, useNotebookApps, useNotebookTokens } from './use-notebook-access';
import type { AppRole } from './use-notebook-access';
import { useNotebooks } from './use-notebooks';
import type { MemberRole, NotebookMember } from './use-notebooks';

type ShareState =
  | { status: 'idle' | 'pending' }
  | { status: 'error' | 'success'; message: string };

const ROLE_LABELS: Record<AppRole, string> = { none: 'No access', view: 'Can view', edit: 'Can edit' };

const MEMBER_ROLES: MemberRole[] = ['view', 'edit'];

const CAN: Record<AppRole, string> = { none: "can't open", view: 'can view', edit: 'can edit' };

function RoleSelect<Role extends AppRole>({ label, value, onChange, isDisabled, roles }: {
  label: string;
  value: Role;
  onChange: (role: Role) => void;
  isDisabled?: boolean;
  roles: readonly Role[];
}) {
  const items = roles.map((id) => ({ id, label: ROLE_LABELS[id] }));
  return (
    <Select
      aria-label={label}
      className="document-share-role"
      isDisabled={isDisabled}
      onChange={(key) => { if (key !== value) onChange(key as Role); }}
      value={value}
    >
      <AriaButton className="document-share-role-button">
        <SelectValue />
        <Icon aria-hidden icon={IconChevronDown} size={14} />
      </AriaButton>
      <Popover className="document-share-suggestions document-share-role-options" placement="bottom end">
        <ListBox className="document-share-suggestions-list" items={items}>
          {(role) => <ListBoxItem className="document-share-suggestion" id={role.id}>{role.label}</ListBoxItem>}
        </ListBox>
      </Popover>
    </Select>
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
  const [state, setState] = useState<ShareState>({ status: 'idle' });
  const [role, setRole] = useState<MemberRole>('edit');
  const [roleChange, setRoleChange] = useState<ShareState>({ status: 'idle' });
  const pending = state.status === 'pending';
  const recipients = listed?.getMembers() ?? [];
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
      const message = failure instanceof Error ? failure.message : 'Could not add access.';
      setState({ status: 'error', message: `${recipient}: ${message}` });
    }
  };

  const changeRole = async (member: NotebookMember, next: MemberRole) => {
    if (!notebook) return;
    setRoleChange({ status: 'pending' });
    setState(previous => previous.status === 'success' ? { status: 'idle' } : previous);
    try {
      const changed = await notebook.shareWith(member.email, next);
      setRoleChange({ status: 'success', message: `${changed.email} ${CAN[changed.role]} this notebook.` });
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Could not change access.';
      setRoleChange({ status: 'error', message: `${member.email}: ${message}` });
    }
  };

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
              {recipients.length === 0 && <Text c="dimmed" size="sm">Only you have access.</Text>}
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
            </Stack>
          </form>
        )}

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
            <Text c="dimmed" size="sm">Access token</Text>
          </Stack>
          <Text c="dimmed" size="xs">
            Can view · {token.notebookId === null ? 'all notebooks' : 'only this notebook'}
          </Text>
        </Group>
      ))}
      {change.status === 'success' && <Text c="green" role="status" size="sm">{change.message}</Text>}
      {change.status === 'error' && <Text c="red" role="alert" size="sm">{change.message}</Text>}
      <Text c="dimmed" size="sm">
        Only you see these. They act as you, so they never do more than you can. Manage them on the
        {' '}<Anchor c="dark.0" href={TOKENS_PAGE} inherit rel="noopener" target="_blank" underline="always">Apps and tokens</Anchor> page.
      </Text>
    </Stack>
  );
}
