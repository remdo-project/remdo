import { Anchor, Button, Divider, Group, Stack, Text, TextInput } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import { RemdoDialog } from '#client/ui/RemdoDialog';
import { api, requireData } from '#platform/http/api-client';
import type { components } from '#platform/http/api-schema';
import { cloneCommand } from './clone-command';
import type { NotebookEntry } from './use-notebooks';

const TOKENS_PAGE = '/accounts/apps-and-tokens/';

type ListedToken = components['schemas']['NotebookAccessToken'];

type TokenState =
  | { status: 'idle' | 'pending' | 'failed' | 'full' }
  | { status: 'created'; token: string };

function lastUse(lastUsedAt: string | null) {
  if (!lastUsedAt) return 'Never used';
  const day = new Date(lastUsedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return `Last used ${day}`;
}

const notebookTokensKey = (notebookId: string) => ['notebook-tokens', notebookId];

function useNotebookTokens(notebookId: string): ListedToken[] {
  const { data } = useQuery({
    queryKey: notebookTokensKey(notebookId),
    queryFn: async ({ signal }) => requireData(
      await api.GET('/api/notebooks/{notebook_id}/tokens', { params: { path: { notebook_id: notebookId } }, signal }),
    ),
  });
  // Without the list, the dialog still creates a token.
  return data ?? [];
}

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
  const queryClient = useQueryClient();
  const tokens = useNotebookTokens(note.getId());
  const hasTokens = tokens.length > 0;
  const [tokenState, setTokenState] = useState<TokenState>({ status: 'idle' });
  const pending = tokenState.status === 'pending';

  const createToken = async () => {
    setTokenState({ status: 'pending' });
    const result = await api.POST('/api/tokens').catch(() => null);
    if (result?.data) {
      setTokenState({ status: 'created', token: result.data.token });
      void queryClient.invalidateQueries({ queryKey: notebookTokensKey(note.getId()) });
    } else {
      setTokenState({ status: result?.response.status === 409 ? 'full' : 'failed' });
    }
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
          {hasTokens && (
            <Stack gap={4}>
              <Text c="dimmed" size="sm">Your tokens that can view this notebook:</Text>
              <Stack component="ul" gap={4} m={0} p={0} style={{ listStyle: 'none' }}>
                {tokens.map((token) => (
                  <Group component="li" gap="xs" justify="space-between" key={token.id} wrap="nowrap">
                    <Text size="sm" truncate>{token.name}</Text>
                    <Text c="dimmed" size="xs" style={{ flexShrink: 0 }}>
                      {token.notebookId === null ? 'All notebooks' : 'Only this notebook'}
                      {' · '}
                      {lastUse(token.lastUsedAt)}
                    </Text>
                  </Group>
                ))}
              </Stack>
            </Stack>
          )}
          <Group justify="flex-end">{tokensPage('Manage apps and tokens')}</Group>
          {tokenState.status === 'created'
            ? (
                <Stack gap={4} role="status">
                  <CopyField label="Your new access token" value={tokenState.token} />
                  <Text c="dimmed" size="sm">
                    Copy it now: RemDo won&apos;t show it again. It reads every notebook you can open.
                  </Text>
                </Stack>
              )
            : (
                <Stack gap="xs">
                  {hasTokens && (
                    <Text c="dimmed" size="sm">
                      If Git on this computer saved one of them, you&apos;re set. RemDo can&apos;t show a token
                      again, so otherwise create a new one.
                    </Text>
                  )}
                  <div>
                    <Button loading={pending} onClick={() => { void createToken(); }} variant="default">
                      Create access token
                    </Button>
                  </div>
                </Stack>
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
