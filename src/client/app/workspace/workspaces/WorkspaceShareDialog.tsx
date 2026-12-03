import { Avatar, Button, Group, InputBase, Stack, Text, VisuallyHidden } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { ComboBox, Input, ListBox, ListBoxItem, Popover } from 'react-aria-components';
import { Icon } from '#client/ui/Icon';
import { RemdoDialog } from '#client/ui/RemdoDialog';
import { useWorkspaces } from './use-workspaces';

type ShareState =
  | { status: 'idle' | 'pending' }
  | { status: 'error' | 'success'; message: string };

export function WorkspaceShareDialog({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const { workspaces, loading } = useWorkspaces();
  const workspace = workspaces.find((listed) => listed.getId() === workspaceId);
  // Until both lists hold the workspace, its role is unknown, as when one rereads before the other.
  const sharing = workspace?.getSharing() && {
    name: workspace.getText(),
    owner: workspace.canShareWith(),
    recipients: workspace.getMembers(),
    suggestions: workspace.getSharingSuggestions(),
  };
  // A workspace that leaves the list keeps the name and role it was last listed with.
  const [known, setKnown] = useState({ name: '', owner: false });
  if (sharing && (sharing.name !== known.name || sharing.owner !== known.owner)) {
    setKnown({ name: sharing.name, owner: sharing.owner });
  }
  const [email, setEmail] = useState('');
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const [emailFormat, setEmailFormat] = useState<'idle' | 'valid' | 'invalid'>('idle');
  const [state, setState] = useState<ShareState>({ status: 'idle' });
  const pending = state.status === 'pending';
  const owner = sharing?.owner ?? known.owner;
  const recipients = sharing?.recipients ?? [];
  const validEmailFormat = emailFormat === 'valid' && state.status === 'idle';
  const emailError = state.status === 'error'
    ? state.message
    : emailFormat === 'invalid'
      ? (email.trim() ? 'Enter a valid email address.' : 'Enter an email address.')
      : null;
  const suggestions = sharing?.suggestions ?? [];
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
    if (!workspace) {
      setState({ status: 'error', message: `${recipient}: This workspace is no longer available.` });
      return;
    }
    setState({ status: 'pending' });
    try {
      const member = await workspace.shareWith(recipient);
      setEmail('');
      setSelectedContactId(null);
      setEmailFormat('idle');
      setState({
        status: 'success',
        message: `${member.email} has access. They can edit this workspace. No email was sent.`,
      });
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Could not add access.';
      setState({ status: 'error', message: `${recipient}: ${message}` });
    }
  };

  return (
    <RemdoDialog onClose={onClose} title={`Share “${sharing?.name ?? known.name}”`}>
      <Stack gap="lg">
        <Stack gap="xs">
          <Text component="h3" fw={500}>{owner ? 'People with access' : 'Your access'}</Text>
          {!sharing && !loading && <Text c="dimmed" size="sm">This workspace is no longer available.</Text>}
          {sharing && owner && (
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
                  <Text c="dimmed" size="xs">Can edit</Text>
                </Group>
              ))}
            </>
          )}
          {sharing && !owner && <Text c="dimmed" size="sm">You can edit and rename this workspace. Only its owner can add people.</Text>}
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
                      Needs an account on this RemDo server. Can edit and rename; cannot invite others. No email is sent.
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
              <Button className="document-share-add" color="violet" loading={pending} style={{ alignSelf: 'flex-start' }} type="submit">Add access</Button>
              {email.trim() && state.status === 'idle' && !emailError && <Text c="dimmed" size="sm">Not added yet. Select Add access.</Text>}
              {state.status === 'success' && <Text c="green" role="status" size="sm">{state.message}</Text>}
            </Stack>
          </form>
        )}

        <Group justify="flex-end">
          <Button onClick={onClose} variant="default">Close</Button>
        </Group>
      </Stack>
    </RemdoDialog>
  );
}
