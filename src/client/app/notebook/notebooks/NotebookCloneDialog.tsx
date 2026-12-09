import { Anchor, Button, Divider, Group, Stack, Text, TextInput } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { useRef, useState } from 'react';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import { RemdoDialog } from '#client/ui/RemdoDialog';
import { api } from '#platform/http/api-client';
import { cloneCommand } from './clone-command';
import type { NotebookEntry } from './use-notebooks';

const TOKENS_PAGE = '/accounts/apps-and-tokens/';

type TokenState =
  | { status: 'idle' | 'pending' | 'failed' | 'full' }
  | { status: 'created'; token: string };

function CopyField({ label, value }: { label: string; value: string }) {
  const clipboard = useClipboard();
  const inputRef = useRef<HTMLInputElement>(null);
  const copy = () => {
    clipboard.copy(value);
    // Without clipboard access, as on a plain-HTTP origin, the text stays selected to copy by hand.
    inputRef.current?.select();
  };
  return (
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label={label} autoComplete="off" readOnly ref={inputRef} style={{ flex: 1 }} value={value} />
      <Button onClick={copy} variant="default">{clipboard.copied ? 'Copied' : 'Copy'}</Button>
    </Group>
  );
}

export function NotebookCloneDialog({ note, onClose }: { note: NotebookEntry; onClose: () => void }) {
  const name = note.getText();
  const [tokenState, setTokenState] = useState<TokenState>({ status: 'idle' });
  const pending = tokenState.status === 'pending';

  const createToken = async () => {
    setTokenState({ status: 'pending' });
    const result = await api.POST('/api/tokens').catch(() => null);
    if (result?.data) setTokenState({ status: 'created', token: result.data.token });
    else setTokenState({ status: result?.response.status === 409 ? 'full' : 'failed' });
  };

  const tokensPage = (text: string) => (
    <Anchor c="dark.0" href={TOKENS_PAGE} rel="noopener" size="sm" target="_blank" underline="always">{text}</Anchor>
  );

  return (
    <RemdoDialog isDismissable={!pending} onClose={onClose} title={`Clone “${formatNavigationLabel(name)}” with Git`}>
      <Stack gap="lg">
        <Stack gap="xs">
          <Text component="h3" fw={500}>1. Clone</Text>
          <CopyField label="Clone command" value={cloneCommand(note.getId(), name)} />
        </Stack>

        <Stack gap="xs">
          <Text component="h3" fw={500}>2. When Git asks for a password</Text>
          <Text c="dimmed" size="sm">
            Any username works. The password is an access token, not your RemDo password.
          </Text>
          {tokenState.status === 'created'
            ? (
                <>
                  <Stack gap={4} role="status">
                    <CopyField label="Your new access token" value={tokenState.token} />
                    <Text c="dimmed" size="sm">
                      Copy it now: RemDo won&apos;t show it again. It reads every notebook you can open.
                    </Text>
                  </Stack>
                  <div>{tokensPage('Manage access tokens')}</div>
                </>
              )
            : (
                <Group gap="sm">
                  <Button
                    loading={pending}
                    onClick={() => { void createToken(); }}
                    variant="default"
                  >
                    Create access token
                  </Button>
                  {tokensPage('Manage access tokens')}
                </Group>
              )}
          {tokenState.status === 'failed' && <Text c="red" role="alert" size="sm">Could not create a token. Try again.</Text>}
          {tokenState.status === 'full' && (
            <Text c="red" role="alert" size="sm">
              You already have the most access tokens allowed.
              {' '}
              {tokensPage('Revoke one on the Apps and tokens page.')}
            </Text>
          )}
          <Text c="dimmed" size="sm">A Git credential helper saves the token so Git stops asking.</Text>
        </Stack>

        <Divider />
        <Text c="dimmed" size="sm">
          Later, run <code>git pull</code> in that folder for the latest edits. Read-only for now: local commits
          never reach RemDo.
        </Text>

        <Group justify="flex-end">
          <Button disabled={pending} onClick={onClose} variant="default">Close</Button>
        </Group>
      </Stack>
    </RemdoDialog>
  );
}
